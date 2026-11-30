import { emailKey, htmlBody } from "@petstudio/domain";
export class GraphError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export type GraphMessage = {
  id: string;
  subject: string;
  conversationId: string;
  internetMessageId?: string;
  body: { content: string; contentType: string };
  from?: { emailAddress: { address: string } };
  toRecipients: { emailAddress: { address: string } }[];
  replyTo?: { emailAddress: { address: string } }[];
  receivedDateTime: string;
  isDraft?: boolean;
  sentDateTime?: string;
  hasAttachments?: boolean;
  internetMessageHeaders?: { name: string; value: string }[];
};
export class GraphClient {
  constructor(
    private token: string,
    private transport: typeof fetch = fetch,
  ) {}
  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!path.startsWith("/") && !path.startsWith("https://graph.microsoft.com/v1.0/"))
      throw Error("拒绝非 Microsoft Graph 地址");
    const response = await this.transport(
      path.startsWith("https:") ? path : `https://graph.microsoft.com/v1.0${path}`,
      {
        ...init,
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
          Prefer: 'IdType="ImmutableId", outlook.body-content-type="text"',
          ...init.headers,
        },
        signal: AbortSignal.timeout(30000),
      },
    );
    if (!response.ok)
      throw new GraphError(response.status, `Microsoft Graph 返回 ${response.status}`);
    return (
      response.status === 202 || response.status === 204 ? undefined : await response.json()
    ) as T;
  }
  message(id: string) {
    return this.request<GraphMessage>(
      `/me/messages/${encodeURIComponent(id)}?$select=id,subject,conversationId,internetMessageId,body,from,toRecipients,replyTo,receivedDateTime,isDraft,sentDateTime`,
    );
  }
  createReply(sourceId: string, body: string, intent: string) {
    return this.request<GraphMessage>(`/me/messages/${encodeURIComponent(sourceId)}/createReply`, {
      method: "POST",
      body: JSON.stringify({
        message: {
          body: { contentType: "HTML", content: htmlBody(body) + `<!--petstudio:${intent}-->` },
        },
      }),
    });
  }
  updateDraft(id: string, body: string, recipients: string[], intent: string) {
    return this.request<void>(`/me/messages/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        body: { contentType: "HTML", content: htmlBody(body) + `<!--petstudio:${intent}-->` },
        toRecipients: recipients.map((address) => ({ emailAddress: { address } })),
        ccRecipients: [],
        bccRecipients: [],
      }),
    });
  }
  addAttachment(id: string, bytes: string, hash: string) {
    return this.request<{ id: string }>(`/me/messages/${encodeURIComponent(id)}/attachments`, {
      method: "POST",
      body: JSON.stringify({
        "@odata.type": "#microsoft.graph.fileAttachment",
        name: `petstudio-${hash}.jpg`,
        contentType: "image/jpeg",
        isInline: false,
        contentBytes: bytes,
      }),
    });
  }
  send(id: string) {
    return this.request<void>(`/me/messages/${encodeURIComponent(id)}/send`, { method: "POST" });
  }
  async findIntent(intent: string, since: number) {
    for (const folder of ["sentitems", "drafts"]) {
      let path: string | undefined =
        `/me/mailFolders/${folder}/messages?$top=50&$filter=${encodeURIComponent(`createdDateTime ge ${new Date(since - 300000).toISOString()}`)}&$select=id,body,isDraft,sentDateTime,conversationId,toRecipients&$orderby=createdDateTime desc`;
      for (let page = 0; path && page < 2; page++) {
        const data: { value: GraphMessage[]; "@odata.nextLink"?: string } = await this.request(
          path,
          { headers: { Prefer: 'IdType="ImmutableId", outlook.body-content-type="html"' } },
        );
        const found = data.value.find((m) => m.body.content.includes(`petstudio:${intent}`));
        if (found) return found;
        path = data["@odata.nextLink"];
      }
    }
    return null;
  }
}
export const replyRecipients = (m: GraphMessage): string[] =>
  (m.replyTo?.length
    ? m.replyTo.map((r) => r.emailAddress.address)
    : m.from
      ? [m.from.emailAddress.address]
      : []
  ).map(emailKey);
export function assertReplySource(
  m: GraphMessage,
  customer: string,
  mailbox: string,
  expected: string[],
) {
  const actual = replyRecipients(m);
  if (
    !m.from ||
    emailKey(m.from.emailAddress.address) !== emailKey(customer) ||
    emailKey(customer) === emailKey(mailbox) ||
    !m.toRecipients.some((r) => emailKey(r.emailAddress.address) === emailKey(mailbox)) ||
    actual.length !== expected.length ||
    actual.some((x, i) => x !== emailKey(expected[i]!)) ||
    m.isDraft
  )
    throw Error("原邮件、顾客、邮箱或 Reply-To 已变化，拒绝错误投递");
}
export type SendHooks = {
  saveDraft: (id: string) => Promise<void>;
  saveAttachment: (id: string) => Promise<void>;
  beforeSend: () => Promise<void>;
};
export async function sendReply(
  graph: GraphClient,
  input: {
    sourceId: string;
    body: string;
    recipients: string[];
    intent: string;
    imageBase64: string;
    imageHash: string;
    draftId?: string;
    attachmentId?: string;
  },
  hooks: SendHooks,
) {
  const draftId =
    input.draftId ?? (await graph.createReply(input.sourceId, input.body, input.intent)).id;
  if (!input.draftId) await hooks.saveDraft(draftId);
  await graph.updateDraft(draftId, input.body, input.recipients, input.intent);
  if (!input.attachmentId) {
    const a = await graph.addAttachment(draftId, input.imageBase64, input.imageHash);
    await hooks.saveAttachment(a.id);
  }
  await hooks.beforeSend();
  await graph.send(draftId);
  return draftId;
}
