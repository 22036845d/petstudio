"use node";
import { ImapFlow } from "imapflow";
import { simpleParser, type AddressObject, type ParsedMail } from "mailparser";
import nodemailer from "nodemailer";
import { emailKey, hashBytes, hash } from "@petstudio/domain";
import type { GmailBinding } from "./gmailBinding";
import { matchesRelay } from "./gmailBinding";

const maxMessageBytes = 25 * 1024 * 1024;
const addresses = (field?: AddressObject | AddressObject[]) =>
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
function credentials(b: GmailBinding) {
  const pass = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, "");
  if (!pass || !/^[a-zA-Z0-9]{16}$/.test(pass)) throw Error("请在服务端配置 Gmail 应用专用密码");
  return { user: b.account, pass };
}
export async function lookupMail(b: GmailBinding, id: string, location: "inbox" | "sent") {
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
  try {
    await client.connect();
    const path =
      location === "inbox"
        ? "INBOX"
        : (await client.list()).find((f) => f.specialUse === "\\Sent")?.path;
    if (!path) throw Error("Gmail 已发送文件夹不可用");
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
  } finally {
    if (client.usable) await client.logout().catch(() => client.close());
    else client.close();
  }
}
const smtp = (b: GmailBinding) =>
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
export async function verifySmtp(b: GmailBinding) {
  const transport = smtp(b);
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
}
export function replyId(b: GmailBinding, intent: string) {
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
  b: GmailBinding,
  source: ParsedMail,
  row: FrozenReply,
  preview: Buffer,
) {
  verifiedIncoming(b, source);
  if (
    row.sourceExternalId !== b.rfcMessageId ||
    row.subject !== b.subject ||
    row.recipients.length !== 1 ||
    emailKey(row.recipients[0]!) !== b.sender
  )
    throw Error("测试回复仅允许发送到已登记的转发邮箱");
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
    to: b.sender,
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
export async function submitReply(b: GmailBinding, options: ReturnType<typeof replyOptions>) {
  const transport = smtp(b);
  try {
    const sent = await transport.sendMail(options);
    if (sent.accepted.length !== 1 || emailKey(String(sent.accepted[0])) !== b.sender)
      throw Error("Gmail 未确认接收本次发送请求");
  } finally {
    transport.close();
  }
}
export function matchesSent(
  b: GmailBinding,
  mail: ParsedMail,
  row: FrozenReply,
  preview: Uint8Array,
) {
  const recipients = addresses(mail.to),
    senders = addresses(mail.from);
  const text = (s: string) => s.replace(/\r\n/g, "\n");
  const body = text(mail.text ?? ""),
    expected = text(row.body);
  return (
    mail.messageId === replyId(b, row.dedupeKey) &&
    mail.inReplyTo === b.rfcMessageId &&
    senders.length === 1 &&
    senders[0] === b.account &&
    recipients.length === 1 &&
    recipients[0] === b.sender &&
    (body === expected || body === expected + "\n") &&
    mail.attachments.length === 1 &&
    mail.attachments[0]!.contentType === "image/jpeg" &&
    hashBytes(mail.attachments[0]!.content) === hashBytes(preview)
  );
}
