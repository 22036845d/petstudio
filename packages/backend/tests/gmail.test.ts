import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parseMail,
  verifiedIncoming,
  replyOptions,
  matchesSent,
  replyId,
} from "../convex/providers/gmail";
import { gmailBinding, matchesRelay, type GmailBinding } from "../convex/providers/gmailBinding";
import nodemailer from "nodemailer";
import { buffer } from "node:stream/consumers";
import type { Readable } from "node:stream";
const parseTransport = async (raw: Buffer | Readable) =>
  parseMail(Buffer.isBuffer(raw) ? raw : await buffer(raw));
import { hashBytes } from "@petstudio/domain";
const b: GmailBinding = {
  workspace: "gmail-test",
  shop: "sample.myshopify.com",
  orderGid: "gid://shopify/Order/1",
  number: "#100",
  account: "operator@gmail.com",
  sender: "test@example.test",
  subject: "[PetStudio Test] Order #100",
  rfcMessageId: "<in@example.test>",
  originalOutlookId: "source-a",
};
const jpg = Buffer.from([255, 216, 255, 1, 2, 3, 4, 255, 217]);
const frozen = {
  sourceExternalId: b.rfcMessageId,
  recipients: [b.sender],
  subject: b.subject,
  body: "Changed line 1\n顾客 👍🏻 & <text>\n\n",
  imageHash: "candidate-A",
  dedupeKey: "one-click",
};
async function source(replyTo?: string) {
  const mailer = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: "windows",
  });
  const mail = await mailer.sendMail({
    from: b.sender,
    to: b.account,
    messageId: b.rfcMessageId,
    subject: b.subject,
    replyTo,
    text: "Keep both pets together.",
    attachments: [
      {
        filename: "both.jpg",
        content: jpg,
        contentType: "image/jpeg",
        cid: "reference",
        contentDisposition: "inline",
      },
    ],
  });
  return await parseTransport(mail.message);
}
afterEach(() => vi.unstubAllEnvs());
describe("Gmail temporary runtime", () => {
  it("reads the copied text and an inline JPEG from the original MIME", async () => {
    const m = await source();
    expect(verifiedIncoming(b, m).internetMessageId).toBe(b.rfcMessageId);
    expect(m.attachments).toHaveLength(1);
    expect(hashBytes(m.attachments[0]!.content)).toBe(hashBytes(jpg));
    expect(m.text).toContain("both pets together");
  });
  it("requires the pinned order, workspace, mailbox and exact source even when numbers match", async () => {
    const m = verifiedIncoming(b, await source()),
      order = { workspace: b.workspace, shop: b.shop, externalId: b.orderGid, number: b.number };
    expect(matchesRelay(b, order, m)).toBe(true);
    for (const change of [
      { shop: "other.myshopify.com" },
      { workspace: "live" },
      { externalId: "gid://shopify/Order/99" },
    ])
      expect(matchesRelay(b, { ...order, ...change }, m)).toBe(false);
    for (const change of [
      { internetMessageId: "<other@example.test>" },
      { account: "other@gmail.com" },
      { to: ["elsewhere@gmail.com"] },
      { from: "other@example.test" },
    ])
      expect(matchesRelay(b, order, { ...m, ...change })).toBe(false);
    vi.stubEnv("GMAIL_TEST_BINDING", JSON.stringify(b));
    expect(gmailBinding("real-orders")).toBeNull();
  });
  it("blocks a copied or forged Reply-To from redirecting a test reply to a customer", async () => {
    const m = await source("unrelated@example.test");
    expect(() => verifiedIncoming(b, m)).toThrow();
    const ok = await source();
    expect(() =>
      replyOptions(b, ok, { ...frozen, recipients: ["unrelated@example.test"] }, jpg),
    ).toThrow();
  });
  it("threads a single frozen reply, transmits the actual JPEG and reconciles only matching Sent bytes", async () => {
    const options = replyOptions(b, await source(), frozen, jpg);
    expect(options.to).toBe(b.sender);
    expect(options.text).toBe(frozen.body);
    expect(options.messageId).toBe(replyId(b, frozen.dedupeKey));
    expect(options.references).toContain(b.rfcMessageId);
    const smtp = nodemailer.createTransport({
      streamTransport: true,
      buffer: true,
      newline: "windows",
    });
    const delivered = await parseTransport((await smtp.sendMail(options)).message);
    expect(delivered.inReplyTo).toBe(b.rfcMessageId);
    expect(delivered.attachments[0]?.filename).toBe("petstudio-candidate-A.jpg");
    expect(matchesSent(b, delivered, frozen, jpg)).toBe(true);
    expect(matchesSent(b, delivered, { ...frozen, body: "different" }, jpg)).toBe(false);
    expect(matchesSent(b, delivered, frozen, Buffer.from([0]))).toBe(false);
  });
});

describe("multiple private incoming exercises", () => {
  const registrations = [1, 2].map((i) => ({
    number: "#20" + i,
    orderGid: "gid://shopify/Order/" + (20 + i),
    originalOutlookId: "original-" + i,
    subject: "Exercise " + i,
    rfcMessageId: "<exercise-" + i + "@example.test>",
  }));
  it("keeps the legacy source and explicitly pins each new source and its self-addressed reply", () => {
    vi.stubEnv("GMAIL_TEST_BINDING", JSON.stringify(b));
    vi.stubEnv("GMAIL_TEST_REPLAYS", JSON.stringify(registrations));
    expect(gmailBinding(b.workspace, b.rfcMessageId)).toEqual(b);
    const r = gmailBinding(b.workspace, registrations[0]!.rfcMessageId)!;
    expect(r.sender).toBe(b.account);
    expect(gmailBinding("live", r.rfcMessageId)).toBeNull();
    expect(gmailBinding(b.workspace, "<unknown@example.test>")).toBeNull();
    const m = {
      externalId: r.rfcMessageId,
      internetMessageId: r.rfcMessageId,
      from: r.account,
      to: [r.account],
      replyTo: [r.account],
      account: r.account,
      subject: r.subject,
    };
    const o = { workspace: r.workspace, shop: r.shop, externalId: r.orderGid, number: r.number };
    expect(matchesRelay(r, o, m)).toBe(true);
    expect(matchesRelay(gmailBinding(b.workspace, registrations[1]!.rfcMessageId), o, m)).toBe(
      false,
    );
    expect(matchesRelay(r, o, { ...m, replyTo: ["customer@example.test"] })).toBe(false);
  });
  it("rejects overlapping order IDs and addresses supplied by the replay manifest", () => {
    vi.stubEnv("GMAIL_TEST_BINDING", JSON.stringify(b));
    for (const invalid of [
      [registrations[0], registrations[0]],
      [{ ...registrations[0], sender: "elsewhere@example.test" }],
    ]) {
      vi.stubEnv("GMAIL_TEST_REPLAYS", JSON.stringify(invalid));
      expect(() => gmailBinding(b.workspace)).toThrow("配置");
    }
  });
});
