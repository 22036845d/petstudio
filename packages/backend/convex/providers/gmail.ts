"use node";
import { ImapFlow } from "imapflow";
import { simpleParser, type AddressObject, type ParsedMail } from "mailparser";
import nodemailer from "nodemailer";
import { emailKey, hashBytes, hash } from "@petstudio/domain";
import type { DeliveryTarget, GmailBinding } from "./gmailBinding";
import { matchesRelay } from "./gmailBinding";

export const maxMessageBytes = 25 * 1024 * 1024;
export const addresses = (field?: AddressObject | AddressObject[]) =>
  (Array.isArray(field) ? field : field ? [field] : []).flatMap((x) =>
    x.value.map((v) => emailKey(v.address ?? "")),
  );
export async function parseMail(bytes: Buffer) {
  if (!bytes.length || bytes.length > maxMessageBytes) throw Error("Gmail 邮件为空或超过 25 MiB");
  return await simpleParser(bytes, {
    skipImageLinks: true,
    skipTextToHtml: true,
    maxHtmlLengthToParse: 500000,
  });
}

// Gmail prepends its delivery trace. A manually forwarded body never establishes the customer identity.
export function deliveredToInbox(mail: ParsedMail, account: string) {
  const line = mail.headerLines.find((h) => h.key.toLowerCase() === "delivered-to");
  return (
    !!line &&
    line.line
      .replace(/^delivered-to:\s*/i, "")
      .trim()
      .replace(/^<|>$/g, "")
      .toLowerCase() === emailKey(account)
  );
}
export function verifiedIncoming(b: GmailBinding, mail: ParsedMail) {
  const from = addresses(mail.from);
  const header = {
    externalId: mail.messageId ?? "",
    internetMessageId: mail.messageId ?? "",
    from: from[0] ?? "",
    to: addresses(mail.to),
    replyTo: addresses(mail.replyTo),
    subject: mail.subject ?? "",
    account: b.account,
  };
  if (
    from.length !== 1 ||
    !matchesRelay(
      b,
      { workspace: b.workspace, shop: b.shop, externalId: b.orderGid, number: b.number },
      header,
    )
  )
    throw Error("来信与登记的 Gmail 测试邮件、转发人或收件人不符");
  return header;
}
function credentials(b: { account: string }) {
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, "");
  if (!pass || !/^[a-zA-Z0-9]{16}$/.test(pass)) throw Error("请在服务端配置 Gmail 应用专用密码");
  return { user: b.account, pass };
}
export function mailboxClient(b: { account: string }) {
  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: credentials(b),
    logger: false,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
    disableAutoIdle: true,
  });
  client.on("error", () => {
    /* asynchronous socket errors also reject the pending IMAP operation */
  });
  return client;
}
async function readFromFolder(client: ImapFlow, path: string, id: string) {
  const lock = await client.getMailboxLock(path, { readOnly: true });
  try {
    const uids = await client.search({ header: { "message-id": id } }, { uid: true });
    if (!uids || !uids.length) return null;
    if (uids.length !== 1) throw Error("同一邮件标识匹配到多条记录");
    const uid = uids[0]!;
    const info = await client.fetchOne(uid, { size: true }, { uid: true });
    if (!info || !info.size || info.size > maxMessageBytes) throw Error("Gmail 邮件大小无法处理");
    const data = await client.fetchOne(uid, { source: true }, { uid: true });
    if (!data || !data.source) throw Error("Gmail 原始邮件暂时无法读取");
    const mail = await parseMail(data.source);
    if (mail.messageId !== id) throw Error("Gmail 原始邮件标识发生变化");
    return mail;
  } finally {
    lock.release();
  }
}
export async function lookupMail(b: { account: string }, id: string, location: "inbox" | "sent") {
  const client = mailboxClient(b);
  try {
    await client.connect();
    if (location === "inbox") {
      const original = await readFromFolder(client, "INBOX", id);
      if (original) return original;
    }
    const folder = (await client.list()).find(
      (f) => f.specialUse === (location === "sent" ? "\\Sent" : "\\All"),
    )?.path;
    if (!folder) throw Error("Gmail 原邮件文件夹不可用");
    return await readFromFolder(client, folder, id);
  } finally {
    if (client.usable) await client.logout().catch(() => client.close());
    else client.close();
  }
}
const smtp = (b: { account: string }) =>
  nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: credentials(b),
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
export async function verifySmtp(b: { account: string }) {
  const transport = smtp(b);
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
}
export function replyId(b: { account: string }, intent: string) {
  return `<petstudio.${hash({ mailbox: b.account, intent })}@${b.account.split("@")[1]}>`;
}
type FrozenReply = {
  sourceExternalId: string;
  recipients: string[];
  subject: string;
  body: string;
  imageHash: string;
  dedupeKey: string;
};
export function replyOptions(
  b: DeliveryTarget,
  source: ParsedMail,
  row: FrozenReply,
  preview: Buffer,
) {
  const recipients = "direct" in b ? b.recipients : [b.sender];
  if ("direct" in b) {
    const from = addresses(source.from),
      to = addresses(source.to).concat(addresses(source.cc)),
      reply = addresses(source.replyTo);
    const actual = reply.length ? reply : from;
    if (
      from.length !== 1 ||
      from[0] !== b.sender ||
      (!to.includes(b.account) &&
        !(
          b.redirectAddress &&
          to.includes(b.redirectAddress) &&
          deliveredToInbox(source, b.account)
        )) ||
      source.messageId !== b.rfcMessageId ||
      source.subject !== b.subject ||
      actual.length !== recipients.length ||
      actual.some((v, i) => v !== recipients[i])
    )
      throw Error("Gmail 原邮件的寄件人或回复地址已变化");
  } else verifiedIncoming(b, source);
  if (
    row.sourceExternalId !== b.rfcMessageId ||
    row.subject !== b.subject ||
    row.recipients.length !== recipients.length ||
    row.recipients.some((x, i) => emailKey(x) !== recipients[i])
  )
    throw Error("回复地址与已核实的原邮件不符");
  if (
    preview.length < 3 ||
    preview.length >= 3000000 ||
    preview[0] !== 0xff ||
    preview[1] !== 0xd8 ||
    preview[2] !== 0xff
  )
    throw Error("所选候选的 JPEG 预览无效");
  const refs = source.references
    ? Array.isArray(source.references)
      ? source.references
      : [source.references]
    : [];
  return {
    from: b.account,
    to: recipients.length === 1 ? recipients[0]! : recipients,
    subject: /^re:/i.test(row.subject) ? row.subject : `Re: ${row.subject}`,
    inReplyTo: b.rfcMessageId,
    references: [...refs, b.rfcMessageId],
    messageId: replyId(b, row.dedupeKey),
    text: row.body,
    attachments: [
      { filename: `petstudio-${row.imageHash}.jpg`, content: preview, contentType: "image/jpeg" },
    ],
  };
}
export async function submitReply(b: DeliveryTarget, options: ReturnType<typeof replyOptions>) {
  const transport = smtp(b);
  try {
    const sent = await transport.sendMail(options);
    const expected = "direct" in b ? b.recipients : [b.sender];
    if (
      sent.accepted.length !== expected.length ||
      expected.some((x) => !sent.accepted.map((y) => emailKey(String(y))).includes(x))
    )
      throw Error("Gmail 未确认接收本次发送请求");
  } finally {
    transport.close();
  }
}
export function matchesSent(
  b: DeliveryTarget,
  mail: ParsedMail,
  row: FrozenReply,
  preview: Uint8Array,
) {
  const recipients = addresses(mail.to),
    senders = addresses(mail.from);
  const expectedRecipients = "direct" in b ? b.recipients : [b.sender];
  const text = (s: string) => s.replace(/\r\n/g, "\n");
  const body = text(mail.text ?? ""),
    expected = text(row.body);
  return (
    mail.messageId === replyId(b, row.dedupeKey) &&
    mail.inReplyTo === b.rfcMessageId &&
    senders.length === 1 &&
    senders[0] === b.account &&
    recipients.length === expectedRecipients.length &&
    recipients.every((x, i) => x === expectedRecipients[i]) &&
    (body === expected || body === expected + "\n") &&
    mail.attachments.length === 1 &&
    mail.attachments[0]!.contentType === "image/jpeg" &&
    hashBytes(mail.attachments[0]!.content) === hashBytes(preview)
  );
}

export type InboxHeader = {
  messageId: string;
  threadId: string;
  receivedAt: number;
  size: number;
  from: string;
  to: string[];
  subject: string;
};
export async function inboxPage(account: string, cursor: string | undefined, since: number) {
  const client = mailboxClient({ account });
  try {
    await client.connect();
    const lock = await client.getMailboxLock("INBOX", { readOnly: true });
    try {
      const mb = client.mailbox;
      if (!mb) throw Error("Gmail 收件箱不可用");
      const validity = String(mb.uidValidity),
        end = mb.uidNext - 1,
        startTime = Math.min(Date.now(), since);
      const pieces = cursor?.match(/^(\d+):(\d+)(?::(\d+):(\d+))?$/);
      const continuing = pieces?.[1] === validity;
      const boundary = continuing ? Number(pieces?.[3] ?? 0) : end;
      const floor = continuing ? Number(pieces?.[4] ?? 0) : startTime;
      let start: number;
      if (pieces && pieces[1] === validity) start = Number(pieces[2]) + 1;
      else {
        // IMAP SINCE has day granularity. Check the immutable delivery time below.
        const found = await client.search({ since: new Date(startTime - 86400000) }, { uid: true });
        start = found && found.length ? found.reduce((a, b) => Math.min(a, b)) : end + 1;
      }
      const matches =
        start <= end ? await client.search({ uid: start + ":" + end }, { uid: true }) : [];
      const available = (matches || []).sort((a, b) => a - b),
        ids = available.slice(0, 24);
      const last = available.length > ids.length ? ids[ids.length - 1]! : end;
      const headers: InboxHeader[] = [];
      let watermark = startTime;
      if (ids.length) {
        const rows = await client.fetchAll(
          ids,
          { uid: true, envelope: true, size: true, threadId: true, internalDate: true },
          { uid: true },
        );
        for (const row of rows) {
          const env = row.envelope,
            at = new Date(row.internalDate ?? 0).valueOf();
          if (!at || (row.uid <= boundary && at < floor)) continue;
          watermark = Math.max(watermark, at);
          if (
            !env?.messageId ||
            !/^<[^<>\s]+@[^<>\s]+>$/.test(env.messageId) ||
            env.from?.length !== 1 ||
            !env.from[0]?.address
          )
            continue;
          headers.push({
            messageId: env.messageId,
            threadId: row.threadId ?? env.messageId,
            receivedAt: at,
            size: row.size ?? 0,
            from: emailKey(env.from[0].address),
            to: [...(env.to ?? []), ...(env.cc ?? [])].map((x) => emailKey(x.address ?? "")),
            subject: env.subject ?? "",
          });
        }
      }
      return {
        headers,
        cursor:
          validity +
          ":" +
          Math.max(last, 0) +
          (last < boundary ? ":" + boundary + ":" + floor : ""),
        watermark,
        hasMore: last < end,
      };
    } finally {
      lock.release();
    }
  } finally {
    if (client.usable) await client.logout().catch(() => client.close());
    else client.close();
  }
}
