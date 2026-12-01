import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { DEFAULT_REPLY, HEAD_PORTRAIT_VERSION, LAYERED_HEAD_VERSION } from "@petstudio/domain";
import { seal } from "../convex/vault";
const modules = import.meta.glob("../convex/**/*.ts");
const spec = {
  width: 12,
  height: 8,
  unit: "in" as const,
  pets: 1,
  people: 0,
  decorations: [],
  prohibitions: [],
};
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
async function setup() {
  const t = convexTest(schema, modules);
  await t.mutation(internal.members.grant, {
    subject: "owner",
    workspace: "studio",
    name: "Operator",
  });
  const owner = t.withIdentity({ subject: "owner" });
  const orderId = await t.mutation(internal.pipeline.upsertOrder, {
    order: {
      workspace: "studio",
      shop: "one.myshopify.com",
      externalId: "gid://shopify/Order/1",
      number: "#100",
      customerEmail: "customer@example.test",
      note: "",
      updatedAt: 1,
      status: "waiting",
    },
    items: [
      { lineItemId: "item", quantity: 1, title: "Portrait", rawOptions: "12x8 / 1 Pet", spec },
    ],
  });
  const art = (await owner.query(api.pipeline.list, {}))[0]!.artworks[0]!;
  const messageId = await t.mutation(internal.pipeline.upsertMessage, {
    workspace: "studio",
    orderId,
    account: "studio@example.test",
    externalId: "incoming",
    conversationId: "thread",
    internetMessageId: "<incoming@example.test>",
    replyTo: ["reply@example.test"],
    from: "customer@example.test",
    to: ["studio@example.test"],
    subject: "Order #100",
    original: "Plain background please",
    text: "",
    receivedAt: 1,
    relevant: true,
  });
  const storageId = await t.run(
    async (ctx) =>
      await ctx.storage.store(new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" })),
  );
  const photo = {
    workspace: "studio",
    orderId,
    storageId,
    hash: "photo-hash",
    name: "pet.jpg",
    contentType: "image/jpeg",
    size: 10000,
    width: 600,
    height: 800,
    sources: [{ messageId, attachmentId: "attachment" }],
  };
  const asset = await t.mutation(internal.pipeline.attachAsset, photo);
  await t.mutation(internal.connections.save, {
    workspace: "studio",
    provider: "microsoft",
    account: "studio@example.test",
    sealed: "encrypted",
    enabled: true,
    watermark: 0,
  });
  return { t, owner, orderId, art, messageId, storageId, photo, asset };
}
async function ready() {
  const f = await setup();
  const [batchId] = await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
  const detail = await f.owner.query(api.pipeline.detail, { artworkId: f.art._id });
  const [a, b, c] = detail.candidates;
  await f.t.run(async (ctx) => {
    for (const x of [a!, b!, c!])
      await ctx.db.patch(x._id, {
        status: "completed",
        storageId: f.storageId,
        previewId: f.storageId,
        contentHash: `hash-${x.label}`,
        model: "test-fixture",
      });
  });
  return { ...f, batchId: batchId!, a: a!, b: b!, c: c! };
}
describe("automatic import pipeline", () => {
  it("deduplicates regeneration clicks with different client keys while the same input is in flight", async () => {
    const f = await setup();
    const first = await f.owner.mutation(api.pipeline.regenerate, {
      artworkId: f.art._id,
      notes: "",
      requestKey: "web",
    });
    const second = await f.owner.mutation(api.pipeline.regenerate, {
      artworkId: f.art._id,
      notes: "",
      requestKey: "phone",
    });
    expect(first).toBe(second);
    expect(
      (await f.owner.query(api.pipeline.detail, { artworkId: f.art._id })).batches,
    ).toHaveLength(1);
  });
  it("preserves manual corrections and does not regenerate them on the next automatic sync", async () => {
    const f = await setup();
    await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
    const manual = await f.owner.mutation(api.pipeline.regenerate, {
      artworkId: f.art._id,
      notes: "Keep extra space at the top",
      requestKey: "manual-correction",
    });
    await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
    const d = await f.owner.query(api.pipeline.detail, { artworkId: f.art._id });
    expect(d.batches).toHaveLength(2);
    expect(d.artwork.latestBatch).toBe(manual);
    expect(d.snapshot?.notes).toContain("Keep extra space at the top");
  });
  it("repeated forwarded instructions keep provenance without creating another charged batch", async () => {
    const f = await setup();
    await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
    const m = (await f.owner.query(api.pipeline.detail, { artworkId: f.art._id })).messages[0]!;
    const { _id: _, _creationTime: __, ...fields } = m;
    await f.t.mutation(internal.pipeline.upsertMessage, {
      ...fields,
      externalId: "forwarded-copy",
      receivedAt: 2,
      original: "Plain background please\nOn Mon, Casey wrote:\nolder text",
    });
    await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
    const result = await f.owner.query(api.pipeline.detail, { artworkId: f.art._id });
    expect(result.messages).toHaveLength(2);
    expect(result.batches).toHaveLength(1);
  });
  it("automatically creates exactly A/B/C with a scheduled organizer and immutable input snapshot", async () => {
    const f = await setup();
    const ids = await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
    const d = await f.owner.query(api.pipeline.detail, { artworkId: f.art._id });
    expect(ids).toHaveLength(1);
    expect(d.candidates.map((c) => c.label).sort()).toEqual(["A", "B", "C"]);
    expect(d.artwork.status).toBe("arranging");
    expect(d.snapshot?.assetIds).toEqual([f.asset.id]);
    expect(d.snapshot?.messageIds).toEqual([f.messageId]);
    const tasks = await f.t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(tasks.some((x) => x.name.includes("workers:arrange"))).toBe(true);
  });
  it("repeated sync and duplicate attachments do not create paid generation batches", async () => {
    const f = await setup();
    await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
    const duplicate = await f.t.mutation(internal.pipeline.attachAsset, {
      ...f.photo,
      name: "copy.jpg",
    });
    await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
    const d = await f.owner.query(api.pipeline.detail, { artworkId: f.art._id });
    expect(duplicate.used).toBe(false);
    expect(d.assets).toHaveLength(1);
    expect(d.batches).toHaveLength(1);
    expect(d.candidates).toHaveLength(3);
  });
  it("thank-you creates no new batch, explicit change creates a new immutable snapshot", async () => {
    const f = await setup();
    await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
    const m = (await f.owner.query(api.pipeline.detail, { artworkId: f.art._id })).messages[0]!;
    const { _id: _, _creationTime: __, ...fields } = m;
    await f.t.mutation(internal.pipeline.upsertMessage, {
      ...fields,
      externalId: "thanks",
      receivedAt: 2,
      original: "Thank you!",
    });
    await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
    expect(
      (await f.owner.query(api.pipeline.detail, { artworkId: f.art._id })).batches,
    ).toHaveLength(1);
    await f.t.mutation(internal.pipeline.upsertMessage, {
      ...fields,
      externalId: "change",
      receivedAt: 3,
      original: "Please remove the lead.",
    });
    await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
    expect(
      (await f.owner.query(api.pipeline.detail, { artworkId: f.art._id })).batches,
    ).toHaveLength(2);
  });
  it("creates separate artworks for purchased quantity, never more pets", async () => {
    const f = await setup();
    await f.t.mutation(internal.pipeline.upsertOrder, {
      order: {
        workspace: "studio",
        shop: "one.myshopify.com",
        externalId: "gid://shopify/Order/1",
        number: "#100",
        customerEmail: "customer@example.test",
        note: "",
        updatedAt: 2,
        status: "waiting",
      },
      items: [{ lineItemId: "item", quantity: 2, title: "Portrait", rawOptions: "", spec }],
    });
    const rows = (await f.owner.query(api.pipeline.list, {}))[0]!.artworks;
    expect(rows).toHaveLength(2);
    expect(rows.every((a) => a.spec?.pets === 1)).toBe(true);
  });
  it("keeps ordinary conflict assumptions visible and proceeds without a review gate", async () => {
    const f = await setup();
    const [batchId] = await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
    await f.t.mutation(internal.jobs.arranged, {
      batchId: batchId!,
      result: {
        summaryZh: "按已购买规格",
        requirements: [{ text: "Plain background", sourceMessageId: f.messageId }],
        assumptions: ["采用最新原文要求"],
        upgrades: ["加花园需另行收费，本批不添加"],
        subjects: [
          {
            id: "pet",
            kind: "pet",
            description: "pet",
            assetIds: [f.asset.id],
            primaryAssetId: f.asset.id,
            reason: "clear",
          },
        ],
        referenceAssetIds: [f.asset.id],
        exclusions: [],
        prohibitions: [],
        placement: [],
      },
    });
    const d = await f.owner.query(api.pipeline.detail, { artworkId: f.art._id });
    expect(d.artwork.status).toBe("generating");
    expect(d.snapshot?.arrangement?.assumptions).toContain("采用最新原文要求");
  });
  it("retries only the failed candidate and enforces the configured cap", async () => {
    const f = await ready();
    await f.t.run(async (ctx) => {
      await ctx.db.patch(f.batchId, { state: "generating" });
      await ctx.db.patch(f.b._id, { status: "failed", attempts: 1 });
    });
    await f.owner.mutation(api.jobs.retry, { candidateId: f.b._id });
    const d = await f.owner.query(api.pipeline.detail, { artworkId: f.art._id });
    expect(d.candidates.find((c) => c.label === "A")?.status).toBe("completed");
    expect(d.candidates.find((c) => c.label === "B")?.status).toBe("queued");
    await f.t.run(async (ctx) => {
      await ctx.db.patch(f.b._id, { status: "failed", attempts: 2 });
    });
    await expect(f.owner.mutation(api.jobs.retry, { candidateId: f.b._id })).rejects.toThrow(
      "上限",
    );
  });
});
describe("authorization and send intent", () => {
  it("uses a small authorized reference preview while retaining an oversized original", async () => {
    const f = await ready();
    const original = await f.t.run((ctx) =>
      ctx.storage.store(new Blob([new Uint8Array(9 * 1024 * 1024)], { type: "image/jpeg" })),
    );
    await f.t.run(async (ctx) => {
      await ctx.db.patch(f.asset.id, { storageId: original, previewId: f.storageId });
    });
    expect((await f.owner.action(api.files.read, { assetId: f.asset.id })).bytes.byteLength).toBe(
      3,
    );
    await expect(
      f.owner.action(api.files.read, { assetId: f.asset.id, original: true }),
    ).rejects.toThrow("原图已保留");
  });
  it("blocks unauthenticated and other-workspace orders, photos and sending", async () => {
    const f = await ready();
    await expect(f.t.query(api.pipeline.list, {})).rejects.toThrow();
    await f.t.mutation(internal.members.grant, {
      subject: "intruder",
      workspace: "other",
      name: "Other",
    });
    const other = f.t.withIdentity({ subject: "intruder" });
    await expect(other.query(api.pipeline.detail, { artworkId: f.art._id })).rejects.toThrow();
    await expect(other.action(api.files.read, { assetId: f.asset.id })).rejects.toThrow();
    await expect(
      other.mutation(api.mail.request, {
        artworkId: f.art._id,
        candidateId: f.a._id,
        sourceMessageId: f.messageId,
        body: "test",
        intentKey: "x",
      }),
    ).rejects.toThrow();
  });
  it("quick send atomically selects the clicked candidate, freezes the edited reply and deduplicates both buttons", async () => {
    const f = await ready();
    await f.owner.mutation(api.pipeline.select, { candidateId: f.a._id });
    const args = {
      artworkId: f.art._id,
      candidateId: f.b._id,
      sourceMessageId: f.messageId,
      body: "Click-time text 👍🏻\nSecond line",
      intentKey: "card-B",
      selectAndSend: true,
    };
    const [first, second] = await Promise.all([
      f.owner.mutation(api.mail.request, args),
      f.owner.mutation(api.mail.request, { ...args, intentKey: "second-tab" }),
    ]);
    expect(first).toBe(second);
    expect(
      await f.owner.mutation(api.mail.request, {
        ...args,
        intentKey: "editor",
        selectAndSend: false,
      }),
    ).toBe(first);
    await expect(
      f.owner.mutation(api.mail.request, { ...args, candidateId: f.c._id, intentKey: "card-C" }),
    ).rejects.toThrow("已有发送记录");
    const d = await f.owner.query(api.pipeline.detail, { artworkId: f.art._id });
    expect(d.artwork.selectedCandidate).toBe(f.b._id);
    expect(d.artwork.customerApproval).toBe("pending");
    expect(d.sends).toHaveLength(1);
    expect(d.sends[0]).toMatchObject({
      body: args.body,
      sourceMessageId: f.messageId,
      candidateId: f.b._id,
      imageHash: "hash-B",
      recipients: ["reply@example.test"],
    });
  });
  it("keeps the original selection when quick send fails and targets the last verified inbound email", async () => {
    const f = await ready();
    await f.owner.mutation(api.pipeline.select, { candidateId: f.a._id });
    const outgoing = await f.t.run(async (ctx) => {
      const message = await ctx.db.get(f.messageId);
      const { _id, _creationTime, ...fields } = message!;
      return ctx.db.insert("messages", {
        ...fields,
        receivedAt: fields.receivedAt + 10,
        externalId: "our-notification",
        from: fields.account,
      });
    });
    expect((await f.owner.query(api.mail.target, { artworkId: f.art._id }))?.sourceMessageId).toBe(
      f.messageId,
    );
    await expect(
      f.owner.mutation(api.mail.request, {
        artworkId: f.art._id,
        candidateId: f.b._id,
        sourceMessageId: outgoing,
        body: "Hi",
        intentKey: "invalid",
        selectAndSend: true,
      }),
    ).rejects.toThrow("顾客来信");
    const d = await f.owner.query(api.pipeline.detail, { artworkId: f.art._id });
    expect(d.artwork.selectedCandidate).toBe(f.a._id);
    expect(d.sends).toHaveLength(0);
  });
  it("uses completed private artwork covers and retains the prior selection when creating a new batch", async () => {
    const f = await ready();
    const cover = async () =>
      (await f.owner.query(api.pipeline.list, { includeCovers: true }))[0]!.artworks[0]!
        .coverCandidateId;
    expect(await cover()).toBe(f.a._id);
    await f.owner.mutation(api.pipeline.select, { candidateId: f.b._id });
    expect(await cover()).toBe(f.b._id);
    await f.t.run((ctx) => ctx.db.patch(f.batchId, { state: "ready" }));
    await f.owner.mutation(api.pipeline.regenerate, {
      artworkId: f.art._id,
      notes: "More space",
      requestKey: "new",
    });
    const result = await f.owner.query(api.pipeline.detail, { artworkId: f.art._id });
    expect(result.artwork.selectedCandidate).toBe(f.b._id);
    expect([f.a._id, f.b._id, f.c._id]).toContain(await cover());
    await expect(
      f.t.action(api.highDefinition.orderThumbnail, { candidateId: f.b._id }),
    ).rejects.toThrow("登录");
  });
  it("builds customer summaries only from the original email and keeps the stored source separate from operator instructions", async () => {
    const f = await ready(),
      text = "Please keep the two pets together and remove the background.";
    const batch = await f.t.run((ctx) => ctx.db.get(f.batchId));
    await f.t.run(async (ctx) => {
      await ctx.db.patch(f.messageId, { text });
      await ctx.db.patch(batch!.snapshotId, {
        notes: "STAFF_ONLY",
        arrangement: {
          summaryZh: "system assumption",
          requirements: [],
          assumptions: ["unsupported pose"],
          subjects: [],
          upgrades: [],
          referenceAssetIds: [],
          exclusions: [],
          prohibitions: [],
          placement: [],
        },
      });
    });
    const point = {
      textZh: "保留两只宠物的合照，去掉背景。",
      sourceMessageId: f.messageId,
      quote: text,
    };
    vi.stubEnv("OPENAI_API_KEY", "test");
    const fetcher = vi.fn(async (_url: unknown, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      expect(JSON.parse(body.messages[1].content)).toEqual({ sentences: { S1: text } });
      return Response.json({
        choices: [
          {
            message: { content: JSON.stringify({ S1: { requested: true, textZh: point.textZh } }) },
          },
        ],
      });
    });
    vi.stubGlobal("fetch", fetcher);
    await f.t.action(internal.workers.summarizeExisting, { batchId: f.batchId });
    await f.t.action(internal.workers.summarizeExisting, { batchId: f.batchId });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const data = await f.owner.query(api.pipeline.detail, { artworkId: f.art._id });
    expect(data.snapshot?.arrangement?.customerBrief).toEqual([point]);
    expect(data.sends).toHaveLength(0);
  });
  it("selection never sends; send freezes the final edited body and selected attachment", async () => {
    const f = await ready();
    await f.owner.mutation(api.pipeline.select, { candidateId: f.b._id });
    expect((await f.owner.query(api.pipeline.detail, { artworkId: f.art._id })).sends).toHaveLength(
      0,
    );
    const id = await f.owner.mutation(api.mail.request, {
      artworkId: f.art._id,
      candidateId: f.b._id,
      sourceMessageId: f.messageId,
      body: "My actual final text ❤️\nLine 2",
      intentKey: "send",
    });
    const row = await f.t.run((ctx) => ctx.db.get(id));
    expect(row?.body).toBe("My actual final text ❤️\nLine 2");
    expect(row?.candidateId).toBe(f.b._id);
    expect(row?.recipients).toEqual(["reply@example.test"]);
    expect(row?.imageHash).toBe("hash-B");
    expect(
      (await f.owner.query(api.pipeline.detail, { artworkId: f.art._id })).artwork.customerApproval,
    ).toBe("pending");
  });
  it("rejects a stale selection and preserves the first submitted text across clients", async () => {
    const f = await ready();
    const intent = {
      artworkId: f.art._id,
      sourceMessageId: f.messageId,
      candidateId: f.a._id,
      intentKey: "web-stale",
      body: "Approved text",
    };
    await f.owner.mutation(api.pipeline.select, { candidateId: f.b._id });
    await expect(f.owner.mutation(api.mail.request, intent)).rejects.toThrow("所选构图已改变");
    expect((await f.owner.query(api.pipeline.detail, { artworkId: f.art._id })).sends).toHaveLength(
      0,
    );
    await f.owner.mutation(api.mail.request, { ...intent, candidateId: f.b._id });
    await expect(
      f.owner.mutation(api.mail.request, {
        ...intent,
        candidateId: f.b._id,
        intentKey: "phone",
        body: "Other text",
      }),
    ).rejects.toThrow("已有发送记录");
  });
  it("deduplicates double-click and cross-device requests with different client keys", async () => {
    const f = await ready();
    await f.owner.mutation(api.pipeline.select, { candidateId: f.a._id });
    const args = {
      artworkId: f.art._id,
      candidateId: f.a._id,
      sourceMessageId: f.messageId,
      body: "Final",
      intentKey: "web",
    };
    const first = await f.owner.mutation(api.mail.request, args),
      second = await f.owner.mutation(api.mail.request, args),
      third = await f.owner.mutation(api.mail.request, { ...args, intentKey: "mobile" });
    expect(first).toBe(second);
    expect(first).toBe(third);
    expect((await f.owner.query(api.pipeline.detail, { artworkId: f.art._id })).sends).toHaveLength(
      1,
    );
  });
  it("changing defaults cannot rewrite a send snapshot", async () => {
    const f = await ready();
    await f.owner.mutation(api.pipeline.select, { candidateId: f.a._id });
    const id = await f.owner.mutation(api.mail.request, {
      artworkId: f.art._id,
      candidateId: f.a._id,
      sourceMessageId: f.messageId,
      body: DEFAULT_REPLY,
      intentKey: "send",
    });
    await f.owner.mutation(api.settings.save, { defaultReply: "Future only" });
    expect((await f.t.run((ctx) => ctx.db.get(id)))?.body).toBe(DEFAULT_REPLY);
  });
  it("claims one worker, rejects illegal transitions and never blindly retries an unknown send", async () => {
    const f = await ready();
    await f.owner.mutation(api.pipeline.select, { candidateId: f.a._id });
    const id = await f.owner.mutation(api.mail.request, {
      artworkId: f.art._id,
      candidateId: f.a._id,
      sourceMessageId: f.messageId,
      body: "Test",
      intentKey: "send",
    });
    const row = await f.t.mutation(internal.mail.claim, { attemptId: id });
    expect(await f.t.mutation(internal.mail.claim, { attemptId: id })).toBeNull();
    await expect(
      f.t.mutation(internal.mail.progress, {
        attemptId: id,
        runId: row!.runId!,
        status: "accepted",
      }),
    ).rejects.toThrow("非法");
    await f.t.mutation(internal.mail.expire, { attemptId: id, runId: row!.runId! });
    expect((await f.t.run((ctx) => ctx.db.get(id)))?.status).toBe("unknown");
    await expect(f.owner.mutation(api.mail.retry, { attemptId: id })).rejects.toThrow("核实");
  });
  it("cannot send a failed or another artwork's candidate", async () => {
    const f = await ready();
    await f.t.run(async (ctx) => {
      await ctx.db.patch(f.a._id, { status: "failed" });
    });
    await expect(
      f.owner.mutation(api.mail.request, {
        artworkId: f.art._id,
        candidateId: f.a._id,
        sourceMessageId: f.messageId,
        body: "Test",
        intentKey: "send",
      }),
    ).rejects.toThrow("已完成");
  });
});
describe("durable send worker with a controlled Graph transport", () => {
  async function configured() {
    const f = await ready();
    await f.owner.mutation(api.pipeline.select, { candidateId: f.b._id });
    vi.stubEnv("CONNECTION_SEAL_KEY", btoa("12345678901234567890123456789012"));
    const encrypted = await seal("studio:microsoft:studio@example.test", {
      accessToken: "mock-token",
      expiresAt: Date.now() + 3600000,
    });
    await f.t.run(async (ctx) => {
      const c = await ctx.db.query("connections").first();
      await ctx.db.patch(c!._id, { sealed: encrypted });
    });
    const id = await f.owner.mutation(api.mail.request, {
      artworkId: f.art._id,
      candidateId: f.b._id,
      sourceMessageId: f.messageId,
      body: "Exact edited body ❤️\nLine two",
      intentKey: "worker-intent",
    });
    return { ...f, id };
  }
  const source = {
    id: "incoming",
    subject: "Order #100",
    conversationId: "thread",
    body: { content: "Photos", contentType: "Text" },
    from: { emailAddress: { address: "customer@example.test" } },
    toRecipients: [{ emailAddress: { address: "studio@example.test" } }],
    replyTo: [{ emailAddress: { address: "reply@example.test" } }],
    receivedDateTime: "2026-12-01T00:00:00Z",
  };
  it("records 202 as accepted, then confirms the same provider record without another createReply", async () => {
    const f = await configured(),
      calls: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("/incoming?")) return Response.json(source);
      if (url.endsWith("/createReply")) return Response.json({ ...source, id: "draft" });
      if (url.endsWith("/attachments")) return Response.json({ id: "attached" });
      if (url.endsWith("/send")) return new Response(null, { status: 202 });
      if (url.includes("/draft?"))
        return Response.json({
          ...source,
          id: "draft",
          isDraft: false,
          sentDateTime: "2026-12-01T01:00:00Z",
        });
      return new Response(null, { status: 204 });
    });
    await f.t.action(internal.mailWorker.send, { attemptId: f.id });
    expect((await f.t.run((ctx) => ctx.db.get(f.id)))?.status).toBe("accepted");
    await f.t.action(internal.mailWorker.reconcile, { attemptId: f.id });
    const final = await f.t.run((ctx) => ctx.db.get(f.id));
    expect(final?.status).toBe("confirmed");
    expect(final?.body).toBe("Exact edited body ❤️\nLine two");
    expect(calls.filter((c) => c.includes("/createReply"))).toHaveLength(1);
    expect(calls.filter((c) => c.endsWith("/send"))).toHaveLength(1);
  });
  it("keeps a send timeout unknown and reconciles the existing draft instead of sending twice", async () => {
    const f = await configured(),
      calls: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("/incoming?")) return Response.json(source);
      if (url.endsWith("/createReply")) return Response.json({ ...source, id: "draft" });
      if (url.endsWith("/attachments")) return Response.json({ id: "attached" });
      if (url.endsWith("/send")) throw new Error("simulated connection timeout");
      if (url.includes("/draft?")) return Response.json({ ...source, id: "draft", isDraft: true });
      return new Response(null, { status: 204 });
    });
    await f.t.action(internal.mailWorker.send, { attemptId: f.id });
    expect((await f.t.run((ctx) => ctx.db.get(f.id)))?.status).toBe("unknown");
    await f.t.action(internal.mailWorker.reconcile, { attemptId: f.id });
    await expect(f.owner.mutation(api.mail.retry, { attemptId: f.id })).rejects.toThrow("核实");
    expect(calls.filter((c) => c.includes("/createReply"))).toHaveLength(1);
    expect(calls.filter((c) => c.endsWith("/send"))).toHaveLength(1);
  });
});

describe("Gmail test workspace", () => {
  it.each([false, true])(
    "deduplicates the pinned import and freezes the reply to its authorized sender (self replay %s)",
    async (selfReplay) => {
      const workspace = "gmail-test",
        sender = "test-relay@example.test",
        mailbox = "operator@gmail.com";
      const binding = {
        workspace,
        shop: "one.myshopify.com",
        orderGid: "gid://shopify/Order/123",
        number: "#123",
        account: mailbox,
        sender,
        subject: "[Test] #123",
        rfcMessageId: "<one@test.example>",
        originalOutlookId: "outlook-original",
      };
      vi.stubEnv(
        "GMAIL_TEST_BINDING",
        JSON.stringify(
          selfReplay
            ? {
                ...binding,
                orderGid: "gid://shopify/Order/888",
                number: "#888",
                rfcMessageId: "<anchor@example.test>",
              }
            : binding,
        ),
      );
      if (selfReplay) {
        const { orderGid, number, subject, rfcMessageId, originalOutlookId } = binding;
        vi.stubEnv(
          "GMAIL_TEST_REPLAYS",
          JSON.stringify([{ orderGid, number, subject, rfcMessageId, originalOutlookId }]),
        );
      }
      const t = convexTest(schema, modules),
        account = t.withIdentity({ subject: "operator" });
      await t.mutation(internal.members.grant, {
        subject: "operator",
        workspace,
        name: "Operator",
      });
      const orderId = await t.mutation(internal.pipeline.upsertOrder, {
        order: {
          workspace,
          shop: binding.shop,
          externalId: binding.orderGid,
          number: binding.number,
          customerEmail: "",
          note: "",
          updatedAt: 1,
          status: "waiting",
        },
        items: [{ lineItemId: "1", quantity: 1, title: "Portrait", rawOptions: "{}", spec }],
      });
      const incoming = {
        workspace,
        orderId,
        account: mailbox,
        provider: "gmail" as const,
        originalOutlookId: binding.originalOutlookId,
        externalId: binding.rfcMessageId,
        internetMessageId: binding.rfcMessageId,
        conversationId: binding.rfcMessageId,
        subject: binding.subject,
        to: [mailbox],
        from: selfReplay ? mailbox : sender,
        replyTo: [],
        original: "Remove background",
        text: "",
        receivedAt: 1,
        relevant: true,
      };
      await expect(
        t.mutation(internal.pipeline.upsertMessage, {
          ...incoming,
          replyTo: ["customer@example.test"],
        }),
      ).rejects.toThrow();
      const messageId = await t.mutation(internal.pipeline.upsertMessage, incoming);
      const receipt = { workspace, account: mailbox, externalId: incoming.externalId };
      expect(await t.query(internal.relayReceipts.imported, receipt)).toBeNull();
      await t.mutation(internal.relayReceipts.complete, { messageId });
      expect(await t.query(internal.relayReceipts.imported, receipt)).toBe(orderId);
      const sid = await t.run(async (ctx) =>
        ctx.storage.store(new Blob([new Uint8Array([1])], { type: "image/jpeg" })),
      );
      await t.mutation(internal.pipeline.attachAsset, {
        workspace,
        orderId,
        storageId: sid,
        previewId: sid,
        hash: "same",
        name: "test.jpg",
        contentType: "image/jpeg",
        size: 10000,
        width: 600,
        height: 500,
        sources: [{ messageId, attachmentId: "one" }],
      });
      const first = await t.mutation(internal.pipeline.finalize, { orderId });
      expect(await t.mutation(internal.pipeline.finalize, { orderId })).toEqual(first);
      const {
        artworks: [art],
      } = (await account.query(api.pipeline.list, {}))[0]!;
      const data = await account.query(api.pipeline.detail, { artworkId: art!._id });
      expect(data.candidates).toHaveLength(3);
      const chosen = data.candidates[0]!;
      await t.run(async (ctx) =>
        ctx.db.patch(chosen._id, {
          status: "completed",
          previewId: sid,
          storageId: sid,
          contentHash: "result",
        }),
      );
      await account.mutation(api.pipeline.select, { candidateId: chosen._id });
      const args = {
        artworkId: art!._id,
        candidateId: chosen._id,
        sourceMessageId: messageId,
        body: "Final text 👍🏻",
        intentKey: "single",
      };
      await expect(account.mutation(api.mail.request, args)).rejects.toThrow();
      await t.mutation(internal.connections.save, {
        workspace,
        provider: "gmail",
        account: mailbox,
        enabled: true,
        sealed: "private",
        watermark: 1,
      });
      const intent = await account.mutation(api.mail.request, args);
      expect(
        await account.mutation(api.mail.request, { ...args, intentKey: "another-client" }),
      ).toBe(intent);
      const result = await t.query(internal.mail.context, { attemptId: intent });
      expect(result.connection.provider).toBe("gmail");
      expect(result.attempt.recipients).toEqual([selfReplay ? mailbox : sender]);
      expect(result.attempt.body).toBe(args.body);
      expect(result.attempt.candidateId).toBe(chosen._id);
    },
  );
});

describe("private studio designs and immutable composition inputs", () => {
  it("automatically queues three only when the paid theme has a usable design in this workspace", async () => {
    const f = await setup(),
      paid = { ...spec, decorations: ["Halloween: Yes"] };
    await f.t.run(async (ctx) => ctx.db.patch(f.art._id, { spec: paid }));
    const common = {
      storageId: f.storageId,
      originalStorageId: f.storageId,
      active: true,
      name: "边框",
      hash: "same",
    };
    await f.t.mutation(internal.designs.register, {
      ...common,
      workspace: "other",
      theme: "halloween",
    });
    await f.t.mutation(internal.designs.register, {
      ...common,
      workspace: "studio",
      theme: "christmas",
    });
    expect(await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId })).toEqual([]);
    const missing = await f.owner.query(api.pipeline.detail, { artworkId: f.art._id });
    expect(missing.artwork.error).toContain("万圣节");
    expect(missing.candidates).toHaveLength(0);
    const own = await f.t.mutation(internal.designs.register, {
      ...common,
      workspace: "studio",
      theme: "halloween",
    });
    const [batchId] = await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
    const prior = await f.owner.query(api.pipeline.batchSnapshot, { batchId: batchId! });
    expect(prior?.studioRuleVersion).toBe("white-portrait-v2");
    expect(prior?.generationInputHash).toBeTruthy();
    expect(prior?.designLibrary?.map((d) => d.designId)).toEqual([own.id]);
    expect(
      (await f.owner.query(api.pipeline.detail, { artworkId: f.art._id })).candidates,
    ).toHaveLength(3);
    await f.owner.mutation(api.designs.setActive, { id: own.id, active: false });
    expect(await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId })).toEqual([
      batchId,
    ]);
    expect(
      (await f.owner.query(api.pipeline.batchSnapshot, { batchId: batchId! }))?.designLibrary,
    ).toEqual(prior?.designLibrary);
    const result = {
      summaryZh: "test",
      requirements: [],
      assumptions: [],
      upgrades: [],
      subjects: [],
      referenceAssetIds: [f.asset.id],
      exclusions: [],
      prohibitions: [],
      placement: [],
      designSelections: [
        { theme: "christmas" as const, designId: own.id, reasonZh: "错误的同色主题" },
      ],
    };
    await expect(
      f.t.mutation(internal.jobs.arranged, { batchId: batchId!, result }),
    ).rejects.toThrow("不匹配");
  });
  it("deduplicates studio uploads and denies other workspaces read and management access", async () => {
    const f = await setup(),
      sharp = (await import("sharp")).default;
    const bytes = new Uint8Array(
      await sharp({ create: { width: 90, height: 90, channels: 3, background: "pink" } })
        .png()
        .toBuffer(),
    ).buffer;
    const upload = { name: "粉花", theme: "garden" as const, bytes };
    await expect(f.t.action(api.designUpload.add, upload)).rejects.toThrow();
    const first = await f.owner.action(api.designUpload.add, upload);
    expect(await f.owner.action(api.designUpload.add, upload)).toEqual({
      ...first,
      created: false,
    });
    expect((await f.owner.action(api.files.read, { designId: first.id })).contentType).toBe(
      "image/webp",
    );
    const raw = await f.owner.action(api.files.read, { designId: first.id, original: true });
    expect(new Uint8Array(raw.bytes)).toEqual(new Uint8Array(bytes));
    await f.t.mutation(internal.members.grant, {
      subject: "other-user",
      workspace: "other",
      name: "Other",
    });
    const other = f.t.withIdentity({ subject: "other-user" });
    expect(await other.query(api.designs.list, {})).toEqual([]);
    await expect(other.action(api.files.read, { designId: first.id })).rejects.toThrow();
    await expect(
      other.mutation(api.designs.setActive, { id: first.id, active: false }),
    ).rejects.toThrow();
    const [id] = await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
    expect(
      (await f.owner.query(api.pipeline.batchSnapshot, { batchId: id! }))?.designLibrary,
    ).toEqual([]);
    await expect(other.query(api.pipeline.batchSnapshot, { batchId: id! })).rejects.toThrow();
  });
});

it.each([20, 30])(
  "makes three OpenAI image edits for %i cm portraits using the frozen source and paid design",
  { timeout: 90000 },
  async (side) => {
    const f = await setup(),
      sharp = (await import("sharp")).default;
    const subject = new Uint8Array(
      await sharp({ create: { width: 80, height: 96, channels: 3, background: "#d1ba96" } })
        .png()
        .toBuffer(),
    );
    const template = new Uint8Array(
      await sharp({ create: { width: 86, height: 80, channels: 3, background: "#a68898" } })
        .png()
        .toBuffer(),
    );
    const drawing = {
      ...spec,
      width: side,
      height: side,
      unit: "cm" as const,
      decorations: ["Glass Garden: Yes"],
    };
    await f.t.run(async (ctx) => {
      const s = await ctx.storage.store(new Blob([subject], { type: "image/png" }));
      await ctx.db.patch(f.asset.id, { storageId: s });
      await ctx.db.patch(f.art._id, { spec: drawing });
    });
    const { id } = await f.owner.action(api.designUpload.add, {
      theme: "garden",
      name: "Pink garden",
      bytes: template.buffer,
    });
    await f.owner.mutation(api.designs.setDefault, { id, canvas: "square" });
    vi.stubEnv("OPENAI_API_KEY", "mock");
    const forms: FormData[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (String(url).endsWith("/chat/completions"))
        return Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  summaryZh: "半身",
                  requirements: [],
                  assumptions: [],
                  upgrades: [],
                  subjects: [
                    {
                      id: "pet",
                      kind: "pet",
                      description: "cream dog",
                      assetIds: [f.asset.id],
                      primaryAssetId: f.asset.id,
                      reason: "visible",
                    },
                  ],
                  referenceAssetIds: [f.asset.id],
                  exclusions: [],
                  prohibitions: [],
                  placement: [],
                  templateRequests: [],
                  requestedPhoto: null,
                  designSelections: [
                    { theme: "garden", designId: id, reasonZh: "粉花与暖色毛发搭配" },
                  ],
                  softReferenceIds: [],
                  frontReferenceId: null,
                }),
              },
            },
          ],
        });
      if (!String(url).endsWith("/images/edits")) throw Error("unexpected provider");
      forms.push(init.body as FormData);
      const raw = Buffer.alloc(32 * 32 * 4, 0);
      for (let i = 256; i < 510; i++) {
        raw[i * 4] = 100 + forms.length;
        raw[i * 4 + 3] = 255;
      }
      const img = await sharp(raw, { raw: { width: 32, height: 32, channels: 4 } })
        .png()
        .toBuffer();
      return Response.json(
        { data: [{ b64_json: img.toString("base64") }] },
        { headers: { "x-request-id": "mock-" + forms.length } },
      );
    });
    const [batchId] = await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
    await f.t.action(internal.workers.arrange, { batchId: batchId! });
    await f.owner.mutation(api.designs.setActive, { id, active: false });
    for (let wave = 0; wave < 2; wave++) {
      await f.t.mutation(internal.jobs.dispatch, {});
      const d = await f.owner.query(api.pipeline.detail, { artworkId: f.art._id });
      for (const c of d.candidates.filter((c) => c.status === "generating")) {
        await f.t.action(internal.workers.generate, { candidateId: c._id, runId: c.runId! });
        await f.t.action(internal.highDefinition.prepare, { candidateId: c._id, runId: c.runId! });
      }
    }
    const done = await f.owner.query(api.pipeline.detail, { artworkId: f.art._id });
    expect(done.candidates.map((c) => c.status)).toEqual(["completed", "completed", "completed"]);
    expect(done.snapshot?.arrangement?.designSelections?.[0]?.designId).toBe(id);
    expect(done.sends).toHaveLength(0);
    expect(forms).toHaveLength(3);
    if (side === 20) {
      expect(done.snapshot?.studioRuleVersion).toBe(HEAD_PORTRAIT_VERSION);
      expect(done.snapshot?.headLayers).toBeUndefined();
      expect(
        forms
          .map((form) => String(form.get("prompt")).match(/Only render candidate ([ABC])/)?.[1])
          .sort(),
      ).toEqual(["A", "B", "C"]);
      expect(
        forms.every((form) =>
          String(form.get("prompt")).includes("keep the original template layout"),
        ),
      ).toBe(true);
      expect(done.candidates.every((c) => c.providerId?.startsWith("mock-"))).toBe(true);
    }
    for (const form of forms) {
      expect(form.get("background")).toBe("transparent");
      expect(form.getAll("image[]")).toHaveLength(2);
      expect((form.getAll("image[]")[1] as File).name).toBe(id + ".png");
    }
    expect(new Set(done.candidates.map((c) => c.prompt)).size).toBe(3);
    expect(
      done.candidates.every(
        (c) => c.providerOriginalId && c.prompt?.includes("paid garden DESIGN"),
      ),
    ).toBe(true);
  },
);

describe("square head portrait workflow", () => {
  it(
    "finishes three candidates pinned to a historical layered snapshot and preserves its mail isolation",
    { timeout: 90000 },
    async () => {
      const f = await setup(),
        sharp = (await import("sharp")).default;
      const photo = await sharp({
        create: {
          width: 130,
          height: 180,
          channels: 4,
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        },
      })
        .composite([
          {
            input: await sharp({
              create: { width: 72, height: 115, channels: 3, background: "#a06e55" },
            })
              .png()
              .toBuffer(),
            left: 27,
            top: 26,
          },
        ])
        .png()
        .toBuffer();
      const bright = await sharp({
        create: { width: 80, height: 80, channels: 3, background: "#fafafa" },
      })
        .png()
        .toBuffer();
      const uploaded = await f.owner.action(api.designUpload.add, {
        theme: "christmas",
        name: "50 · Ribbon",
        fileName: "ribbon.png",
        bytes: Uint8Array.from(bright).buffer,
      });
      await f.owner.mutation(api.designs.setDefault, { id: uploaded.id, canvas: "square" });
      const sample = {
        title: "Private study",
        fileName: "subject.png",
        photo: Uint8Array.from(photo).buffer,
        theme: "christmas" as const,
        notes: "Keep the visible ears.",
      };
      const id = await f.owner.action(api.portraitSample.create, sample);
      expect(await f.owner.action(api.portraitSample.create, sample)).toBe(id);
      const before = await f.owner.query(api.pipeline.detail, { artworkId: id });
      expect(before.order.origin).toBe("studioSample");
      expect(before.artwork.customerApproval).toBe("pending");
      expect(before.candidates.map((c) => c.status)).toEqual(["queued", "queued", "queued"]);
      expect(before.batches).toHaveLength(1);
      const asset = before.assets[0]!,
        batchId = before.batches[0]!._id;
      expect(before.snapshot?.designLibrary?.[0]?.originalStorageId).toBeDefined();
      // Model an in-flight snapshot created before the OpenAI head portrait migration.
      await f.t.run((ctx) =>
        ctx.db.patch(before.snapshot!._id, {
          studioRuleVersion: LAYERED_HEAD_VERSION,
          geometryModel: "gpt-5.4",
        }),
      );
      await f.owner.mutation(api.designs.setActive, { id: uploaded.id, active: false });
      const session = await import("../convex/providers/portraitEngine"),
        matte = await import("../convex/providers/headMatte");
      const engine = vi
        .spyOn(session, "portraitEngine")
        .mockResolvedValue({} as Awaited<ReturnType<typeof session.portraitEngine>>);
      const extract = vi.spyOn(matte, "extractPet").mockResolvedValue(photo);
      vi.stubEnv("OPENAI_API_KEY", "test");
      const names: string[] = [];
      vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
        if (!String(url).endsWith("/chat/completions"))
          throw Error("Unexpected image redraw or email");
        const body = JSON.parse(String(init.body));
        const name = body.response_format.json_schema.name;
        names.push(name);
        const value =
          name === "head_landmarks"
            ? {
                head: { left: 205, top: 143, right: 765, bottom: 548 },
                eyes: { x: 489, y: 297 },
                chestEndY: 817,
                frontOutline: Array.from({ length: 8 }, () => ({ x: 500, y: 400 })),
                exclusions: [],
                requestedFrame: null,
                frameQuote: null,
              }
            : {
                summaryZh: "一只宠物",
                requirements: [],
                assumptions: [],
                upgrades: [],
                subjects: [
                  {
                    id: "pet",
                    kind: "pet",
                    description: "dog",
                    assetIds: [asset._id],
                    primaryAssetId: asset._id,
                    reason: "清楚可见双眼和耳尖",
                  },
                ],
                referenceAssetIds: [asset._id],
                exclusions: [],
                prohibitions: [],
                placement: [],
                templateRequests: [],
                requestedPhoto: {
                  identifier: "subject.png",
                  quote: "Invented customer instruction",
                  assetId: asset._id,
                },
              };
        return Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] });
      });
      try {
        await f.t.action(internal.workers.arrange, { batchId });
        const organized = await f.owner.query(api.pipeline.detail, { artworkId: id });
        expect(organized.artwork.error).toBeUndefined();
        expect(organized.snapshot?.headLayers?.mainAssetId).toBe(asset._id);
        expect(organized.snapshot?.arrangement?.designSelections?.[0]?.designId).toBe(uploaded.id);
        for (let i = 0; i < 2; i++) {
          await f.t.mutation(internal.jobs.dispatch, {});
          const current = await f.owner.query(api.pipeline.detail, { artworkId: id });
          for (const c of current.candidates.filter((x) => x.status === "generating")) {
            await f.t.action(internal.workers.generate, { candidateId: c._id, runId: c.runId! });
            await f.t.action(internal.highDefinition.prepare, {
              candidateId: c._id,
              runId: c.runId!,
            });
          }
        }
        const ready = await f.owner.query(api.pipeline.detail, { artworkId: id });
        expect(ready.candidates.map((c) => c.status)).toEqual([
          "completed",
          "completed",
          "completed",
        ]);
        expect(new Set(ready.candidates.map((c) => c.contentHash)).size).toBe(3);
        expect(names).toEqual(["portrait_requirements", "head_landmarks"]);
        expect(engine).toHaveBeenCalledTimes(1);
        expect(extract).toHaveBeenCalledTimes(1);
        await f.owner.mutation(api.pipeline.select, { candidateId: ready.candidates[1]!._id });
        expect(await f.owner.query(api.mail.target, { artworkId: id })).toBeNull();
        await expect(
          f.owner.mutation(api.mail.request, {
            artworkId: id,
            candidateId: ready.candidates[1]!._id,
            sourceMessageId: f.messageId,
            body: "Final ❤️",
            intentKey: "wrong-thread",
          }),
        ).rejects.toThrow("原邮件");
        expect((await f.owner.query(api.pipeline.detail, { artworkId: id })).sends).toEqual([]);
        await expect(f.t.action(api.portraitSample.create, sample)).rejects.toThrow("登录");
        expect(organized.snapshot?.arrangement?.requirements).toEqual([
          { text: sample.notes, sourceMessageId: "order-note" },
        ]);
        const study = {
          artworkId: id,
          priorBatchId: batchId,
          sourceHash: asset.hash,
          model: organized.snapshot!.geometryModel!,
          geometry: organized.snapshot!.headLayers!.geometry,
        };
        await expect(
          f.t.mutation(internal.samples.restoreStudy, { ...study, sourceHash: "different-photo" }),
        ).rejects.toThrow("原照片");
        await expect(
          f.t.mutation(internal.samples.restoreStudy, { ...study, artworkId: f.art._id }),
        ).rejects.toThrow("同一私有");
        await expect(f.t.mutation(internal.samples.restoreStudy, study)).rejects.toThrow("已变更");
        await f.owner.mutation(api.designs.setActive, { id: uploaded.id, active: true });
        await f.owner.mutation(api.designs.setDefault, { id: uploaded.id, canvas: "square" });
        await expect(f.t.mutation(internal.samples.restoreStudy, study)).rejects.toThrow("已变更");
        expect((await f.owner.query(api.pipeline.detail, { artworkId: id })).batches).toHaveLength(
          1,
        );
      } finally {
        engine.mockRestore();
        extract.mockRestore();
      }
    },
  );
  it("recovers a missing Garden default once and keeps ready or other workspaces' portraits untouched", async () => {
    const f = await setup();
    await f.t.run((ctx) =>
      ctx.db.patch(f.art._id, {
        spec: { ...spec, width: 8, height: 8, decorations: ["theme: Glass Garden"] },
      }),
    );
    const [first] = await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId });
    await f.t.mutation(internal.jobs.arrangementFailed, {
      batchId: first!,
      error: "缺少Glass Garden的方形默认款。请在设置 → 装饰参考图库选款。",
    });
    expect(await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId })).toEqual([first]);
    const art = {
      workspace: "studio",
      theme: "garden" as const,
      active: true,
      storageId: f.storageId,
      originalStorageId: f.storageId,
    };
    const one = await f.t.mutation(internal.designs.register, {
      ...art,
      name: "Green",
      hash: "green",
    });
    const two = await f.t.mutation(internal.designs.register, {
      ...art,
      name: "Blue",
      hash: "blue",
    });
    await f.t.mutation(internal.pipeline.resumeTemplates, { workspace: "studio", theme: "garden" });
    expect(
      (await f.owner.query(api.pipeline.detail, { artworkId: f.art._id })).batches,
    ).toHaveLength(1);
    await f.t.mutation(internal.members.grant, {
      subject: "elsewhere",
      workspace: "other",
      name: "Other",
    });
    await expect(
      f.t
        .withIdentity({ subject: "elsewhere" })
        .mutation(api.designs.setDefault, { id: one.id, canvas: "square" }),
    ).rejects.toThrow("找不到");
    await f.owner.mutation(api.designs.setDefault, { id: one.id, canvas: "square" });
    await f.t.mutation(internal.pipeline.resumeTemplates, { workspace: "studio", theme: "garden" });
    const after = await f.owner.query(api.pipeline.detail, { artworkId: f.art._id });
    expect(after.batches).toHaveLength(2);
    expect(after.artwork.error).toBeUndefined();
    expect(await f.t.mutation(internal.pipeline.finalize, { orderId: f.orderId })).toEqual([
      after.artwork.latestBatch,
    ]);
    await f.owner.mutation(api.designs.setDefault, { id: two.id, canvas: "square" });
    expect(
      (await f.owner.query(api.designs.list, {}))
        .filter((d) => d.defaultFor.includes("square"))
        .map((d) => d._id),
    ).toEqual([two.id]);
    const frozen = await f.owner.query(api.pipeline.batchSnapshot, {
      batchId: after.artwork.latestBatch!,
    });
    expect(frozen?.designLibrary?.find((d) => d.defaultFor?.includes("square"))?.designId).toBe(
      one.id,
    );
    await f.owner.mutation(api.designs.configure, {
      id: two.id,
      canvases: ["landscape"],
      layout: "original",
    });
    await expect(
      f.owner.mutation(api.designs.setDefault, { id: two.id, canvas: "square" }),
    ).rejects.toThrow("画幅");
    await expect(
      f.owner.mutation(api.designs.configure, {
        id: one.id,
        canvases: ["square"],
        layout: "topCorners",
      }),
    ).rejects.toThrow("圣诞");
  });
});

it.each([false, true])(
  "freezes the actual selected attachment across an HD upgrade (send first: %s)",
  async (sendFirst) => {
    const f = await ready(),
      sharp = (await import("sharp")).default;
    const png = new Uint8Array(
      await sharp({ create: { width: 100, height: 80, channels: 3, background: "#8e7677" } })
        .png()
        .toBuffer(),
    );
    const source = await f.t.run((ctx) =>
      ctx.storage.store(new Blob([png], { type: "image/png" })),
    );
    await f.t.run((ctx) => ctx.db.patch(f.b._id, { storageId: source }));
    const intent = {
      artworkId: f.art._id,
      candidateId: f.b._id,
      sourceMessageId: f.messageId,
      body: "Keep my text 👍🏻\nFinal line",
      intentKey: "new-hd-intent",
    };
    await f.owner.mutation(api.pipeline.select, { candidateId: f.b._id });
    const old = sendFirst ? await f.owner.mutation(api.mail.request, intent) : null;
    await f.t.action(internal.highDefinition.prepare, { candidateId: f.b._id });
    const c = await f.t.query(internal.jobs.get, { candidateId: f.b._id });
    expect(c?.delivery?.width).toBe(3072);
    const viewed = await f.owner.action(api.files.read, { candidateId: f.b._id });
    expect(viewed.contentType).toBe("image/jpeg");
    const raw = await f.owner.action(api.files.read, { candidateId: f.b._id, original: true });
    expect(new Uint8Array(raw.bytes)).toEqual(png);
    const { hashBytes } = await import("@petstudio/domain");
    expect(hashBytes(new Uint8Array(viewed.bytes))).toBe(c!.delivery!.hash);
    await expect(f.t.action(api.files.read, { candidateId: f.b._id })).rejects.toThrow();
    await f.t.action(internal.highDefinition.prepare, { candidateId: f.b._id });
    expect(
      (await f.t.query(internal.jobs.get, { candidateId: f.b._id }))?.delivery?.storageId,
    ).toBe(c!.delivery!.storageId);
    const id = await f.owner.mutation(api.mail.request, intent);
    if (old) expect(id).toBe(old);
    const row = await f.t.run((ctx) => ctx.db.get(id));
    expect(row?.previewId).toBe(sendFirst ? f.storageId : c!.delivery!.storageId);
    expect(row?.imageHash).toBe(sendFirst ? "hash-B" : c!.delivery!.hash);
    expect(row?.body).toBe(intent.body);
  },
);

it("retries the HD export from the saved candidate with no second model request", async () => {
  const f = await ready(),
    sharp = (await import("sharp")).default;
  const source = await f.t.run(async (ctx) =>
    ctx.storage.store(
      new Blob(
        [
          new Uint8Array(
            await sharp({ create: { width: 80, height: 80, channels: 3, background: "#587851" } })
              .png()
              .toBuffer(),
          ),
        ],
        { type: "image/png" },
      ),
    ),
  );
  await f.t.run((ctx) =>
    ctx.db.patch(f.a._id, { status: "generating", runId: "fresh", storageId: source }),
  );
  const calls = vi.fn(async () => {
    throw Error("Unexpected model call");
  });
  vi.stubGlobal("fetch", calls);
  await f.t.action(internal.workers.generate, { candidateId: f.a._id, runId: "fresh" });
  const c = await f.t.query(internal.jobs.get, { candidateId: f.a._id });
  expect(c?.status).toBe("completed");
  expect(c?.delivery).toBeDefined();
  expect(c?.storageId).toBe(source);
  expect(calls).not.toHaveBeenCalled();
});
