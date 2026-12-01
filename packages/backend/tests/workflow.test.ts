import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { DEFAULT_REPLY } from "@petstudio/domain";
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
  it("accepts the owner's pinned relay, deduplicates its batch and freezes one reply to the test sender", async () => {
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
    vi.stubEnv("GMAIL_TEST_BINDING", JSON.stringify(binding));
    const t = convexTest(schema, modules),
      account = t.withIdentity({ subject: "operator" });
    await t.mutation(internal.members.grant, { subject: "operator", workspace, name: "Operator" });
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
      from: sender,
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
    expect(await account.mutation(api.mail.request, { ...args, intentKey: "another-client" })).toBe(
      intent,
    );
    const result = await t.query(internal.mail.context, { attemptId: intent });
    expect(result.connection.provider).toBe("gmail");
    expect(result.attempt.recipients).toEqual([sender]);
    expect(result.attempt.body).toBe(args.body);
    expect(result.attempt.candidateId).toBe(chosen._id);
  });
});
