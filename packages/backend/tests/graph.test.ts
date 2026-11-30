import { describe, it, expect, vi } from "vitest";
import {
  GraphClient,
  sendReply,
  assertReplySource,
  replyRecipients,
  type GraphMessage,
} from "../convex/providers/graph";
const source: GraphMessage = {
  id: "incoming",
  subject: "Re: Order #100",
  conversationId: "thread",
  body: { content: "photos", contentType: "Text" },
  from: { emailAddress: { address: "customer@example.test" } },
  toRecipients: [{ emailAddress: { address: "studio@example.test" } }],
  replyTo: [{ emailAddress: { address: "reply@example.test" } }],
  receivedDateTime: "2026-12-01T00:00:00Z",
};
function transport(failAttachment = false) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    if (url.endsWith("/createReply")) return Response.json({ ...source, id: "draft" });
    if (url.endsWith("/attachments"))
      return failAttachment
        ? new Response("", { status: 400 })
        : Response.json({ id: "attachment" });
    if (url.endsWith("/send")) return new Response(null, { status: 202 });
    return new Response(null, { status: 204 });
  };
  return { calls, client: new GraphClient("mock-token", fetcher) };
}
const input = {
  sourceId: "incoming",
  body: "My edited reply ❤️\nKeep the pose.",
  recipients: ["reply@example.test"],
  intent: "hash",
  imageBase64: "aW1hZ2U=",
  imageHash: "imagehash",
};
describe("Graph linked reply", () => {
  it("uses createReply, patches exact final body, attaches chosen image, then sends", async () => {
    const { calls, client } = transport();
    const saveDraft = vi.fn(),
      saveAttachment = vi.fn(),
      beforeSend = vi.fn();
    await sendReply(client, input, { saveDraft, saveAttachment, beforeSend });
    expect(
      calls.map((c) => c.method + " " + new URL(c.url).pathname.replace("/v1.0/me", "")),
    ).toEqual([
      "POST /messages/incoming/createReply",
      "PATCH /messages/draft",
      "POST /messages/draft/attachments",
      "POST /messages/draft/send",
    ]);
    expect(JSON.stringify(calls[1]!.body)).toContain("My edited reply ❤️<br>Keep the pose.");
    expect(JSON.stringify(calls[1]!.body)).toContain("reply@example.test");
    expect(JSON.stringify(calls[2]!.body)).toContain('"contentBytes":"aW1hZ2U="');
    expect(beforeSend).toHaveBeenCalledOnce();
    expect(saveDraft).toHaveBeenCalledWith("draft");
  });
  it("never calls send after attachment failure", async () => {
    const { calls, client } = transport(true);
    await expect(
      sendReply(client, input, {
        saveDraft: vi.fn(),
        saveAttachment: vi.fn(),
        beforeSend: vi.fn(),
      }),
    ).rejects.toThrow();
    expect(calls.some((c) => c.url.endsWith("/send"))).toBe(false);
  });
  it("uses an existing draft and attachment on a known safe retry", async () => {
    const { calls, client } = transport();
    await sendReply(
      client,
      { ...input, draftId: "existing", attachmentId: "attached" },
      { saveDraft: vi.fn(), saveAttachment: vi.fn(), beforeSend: vi.fn() },
    );
    expect(calls.length).toBe(2);
    expect(calls[0]!.url).toContain("existing");
  });
  it("respects replyTo and refuses wrong incoming account or changed recipient", () => {
    expect(replyRecipients(source)).toEqual(["reply@example.test"]);
    expect(() =>
      assertReplySource(source, "customer@example.test", "studio@example.test", [
        "reply@example.test",
      ]),
    ).not.toThrow();
    expect(() =>
      assertReplySource(source, "someone@example.test", "studio@example.test", [
        "reply@example.test",
      ]),
    ).toThrow();
    expect(() =>
      assertReplySource(source, "customer@example.test", "studio@example.test", [
        "attacker@example.test",
      ]),
    ).toThrow();
  });
  it("blocks arbitrary external nextLink URLs", async () => {
    const { client } = transport();
    await expect(client.request("https://evil.example/me")).rejects.toThrow("拒绝");
  });
  it("finds the same intent for reconciliation, without posting another draft", async () => {
    const calls: string[] = [];
    const fetcher: typeof fetch = async (input) => {
      calls.push(String(input));
      return Response.json({
        value: [
          {
            ...source,
            id: "sent",
            isDraft: false,
            sentDateTime: "2026-12-01T01:00:00Z",
            body: { content: "<!--petstudio:hash-->", contentType: "HTML" },
          },
        ],
      });
    };
    const found = await new GraphClient("test", fetcher).findIntent("hash", Date.now());
    expect(found?.id).toBe("sent");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("sentitems");
  });
});
