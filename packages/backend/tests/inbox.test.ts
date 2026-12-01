import { afterEach, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { internal, api } from "../convex/_generated/api";
import * as gmail from "../convex/providers/gmail";
import { gmailDeliveryTarget } from "../convex/providers/gmailBinding";
import { seal } from "../convex/vault";
import { orderNumbers, associateMail } from "@petstudio/domain";
import sharp from "sharp";
const modules = import.meta.glob("../convex/**/*.ts");
const workspace = "studio",
  account = "operator@gmail.com",
  sender = "buyer@example.test",
  redirect = "shop@outlook.com",
  shop = "pet.myshopify.com";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each([false, true])(
  "cloud inbox tick groups the original customer's text and inline photo, automatically queues three and does not send (redirect=%s)",
  { timeout: 25000 },
  async (redirected) => {
    const t = convexTest(schema, modules);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.stubEnv("CONNECTION_SEAL_KEY", Buffer.alloc(32, 6).toString("base64"));
    vi.stubEnv("GMAIL_ACCOUNT", account);
    vi.stubEnv("GMAIL_REDIRECT_MAILBOX", redirect);
    await t.mutation(internal.members.grant, { workspace, name: "Owner", subject: "owner" });
    const owner = t.withIdentity({ subject: "owner" });
    await t.mutation(internal.connections.save, {
      workspace,
      provider: "shopify",
      account: shop,
      enabled: true,
      watermark: 1,
      sealed: await seal(workspace + ":shopify:" + shop, { accessToken: "mock" }),
    });
    const conn = await t.mutation(internal.connections.save, {
      workspace,
      provider: "gmail",
      account,
      enabled: true,
      watermark: 1,
      sealed: "mail",
    });
    await owner.mutation(api.settings.save, { syncEnabled: true });
    const stamp = Date.now(),
      id = "<in-1@example.test>",
      to = redirected ? redirect : account;
    const makeHeader = (messageId: string, from: string) => ({
      messageId,
      from,
      threadId: "thread-a",
      receivedAt: stamp,
      size: 10000,
      to: [to],
      subject: "Re: Order #7001",
    });
    const scan = vi.spyOn(gmail, "inboxPage").mockResolvedValue({
      cursor: "1:11",
      watermark: stamp,
      hasMore: false,
      headers: [makeHeader(id, sender)],
    });
    const pixels = Buffer.alloc(300 * 300 * 3);
    for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 17 + (i >> 4)) % 255;
    const blob = await sharp(pixels, { raw: { width: 300, height: 300, channels: 3 } })
      .jpeg()
      .toBuffer();
    const eml = Buffer.from(
      [
        "Delivered-To: " + account,
        "From: " + sender,
        "To: " + to,
        "Subject: Re: Order #7001",
        "Message-ID: " + id,
        "Reply-To: art@example.test",
        "MIME-Version: 1.0",
        "Content-Type: multipart/mixed; boundary=pet",
        "",
        "--pet",
        "Content-Type: text/plain; charset=utf-8",
        "",
        "Please keep the collar.",
        "--pet",
        "Content-Type: image/jpeg; name=pet.jpg",
        "Content-Disposition: inline; filename=pet.jpg",
        "Content-Transfer-Encoding: base64",
        "",
        blob.toString("base64"),
        "--pet--",
      ].join("\r\n"),
    );
    vi.useRealTimers();
    const parsed = await gmail.parseMail(eml);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const read = vi.spyOn(gmail, "lookupMail").mockResolvedValue(parsed);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: unknown, opts: RequestInit) => {
        expect(["name:7001", "id:7001"]).toContain(JSON.parse(String(opts.body)).variables.query);
        return Response.json({
          data: {
            orders: {
              nodes: [
                {
                  id: "gid://shopify/Order/7001",
                  name: "#7001",
                  email: sender,
                  note: "",
                  updatedAt: new Date(stamp).toISOString(),
                  lineItems: {
                    nodes: [
                      {
                        id: "item",
                        title: "Portrait",
                        quantity: 1,
                        variantTitle: "8 x 8 in / 1 Pet / 0 People",
                        customAttributes: [],
                      },
                    ],
                    pageInfo: { hasNextPage: false, endCursor: null },
                  },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        });
      }),
    );
    await t.mutation(internal.sync.tick, {});
    const run = await owner.query(api.sync.latest, {});
    expect(run?.state).toBe("running");
    await t.action(internal.syncWorker.run, { workspace, runId: run!._id });
    const list = await owner.query(api.pipeline.list, {}),
      art = list[0]!.artworks[0]!;
    const d = await owner.query(api.pipeline.detail, { artworkId: art._id });
    expect(d.assets).toHaveLength(1);
    expect(d.snapshot?.mailScope).toBe("customer");
    expect(d.candidates.map((x) => x.label).sort()).toEqual(["A", "B", "C"]);
    expect(d.sends).toHaveLength(0);
    const m = d.messages[0]!;
    expect(m.gmailDirect && m.gmailImportComplete).toBe(true);
    expect(m.to).toEqual([to]);
    const target = await owner.query(api.mail.target, { artworkId: art._id });
    expect(target).toMatchObject({
      gmailTest: false,
      recipients: ["art@example.test"],
      sourceMessageId: m._id,
    });
    const delivery = gmailDeliveryTarget(d.order, m)!;
    const options = gmail.replyOptions(
      delivery,
      parsed,
      {
        sourceExternalId: id,
        subject: m.subject,
        recipients: target!.recipients,
        body: "My reply 👍🏻",
        dedupeKey: "intent",
        imageHash: "hash",
      },
      blob,
    );
    expect(options).toMatchObject({ inReplyTo: id, to: "art@example.test", text: "My reply 👍🏻" });
    // Re-reading the same UID after a restart does not create a second paid batch.
    await t.action(internal.gmailInbox.poll, { workspace, manual: false });
    expect(read).toHaveBeenCalledTimes(1);
    expect((await owner.query(api.pipeline.detail, { artworkId: art._id })).batches).toHaveLength(
      1,
    );
    expect((await t.query(internal.connections.get, { id: conn }))?.cursor).toBe("1:11");
    const parent = await t.query(internal.sync.inboxHistory, {
      workspace,
      account,
      threadId: "changed-thread",
      messageId: "<new@example.test>",
      refs: [id],
    });
    expect(parent).toMatchObject({ orderGid: "gid://shopify/Order/7001", ambiguous: false });
    scan.mockResolvedValue({ cursor: "1:12", watermark: stamp, hasMore: false, headers: [] });
    await t.action(internal.gmailInbox.poll, { workspace, manual: false });
    expect(read).toHaveBeenCalledTimes(1);
  },
);

it("rejects a different buyer, unrelated order numbers and redirected mail without delivery evidence", () => {
  const source = {
    workspace,
    from: sender,
    account,
    to: [redirect],
    replyTo: [sender],
    subject: "Order #77",
    gmailDirect: true,
    internetMessageId: "<a@b.test>",
    externalId: "<a@b.test>",
  };
  const order = {
    workspace,
    shop,
    number: "#77",
    externalId: "gid://shopify/Order/77",
    customerEmail: sender,
  };
  vi.stubEnv("GMAIL_REDIRECT_MAILBOX", redirect);
  expect(gmailDeliveryTarget(order, source)).toBeNull();
  expect(gmailDeliveryTarget(order, { ...source, gmailDeliveredTo: account })).not.toBeNull();
  expect(
    gmailDeliveryTarget(
      { ...order, customerEmail: "other@example.test" },
      { ...source, to: [account] },
    ),
  ).toBeNull();
  expect(orderNumbers("Order #77 · 订单编号：88")).toEqual(["77", "88"]);
  expect(
    associateMail(
      {
        id: "a",
        from: sender,
        to: [account],
        subject: "Order #77 or #88",
        text: "",
        replyTo: [],
        receivedAt: 0,
        conversationId: "x",
      },
      [order],
      shop,
      account,
    ),
  ).toBeNull();
});
