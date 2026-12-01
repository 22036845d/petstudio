"use node";
import { v } from "convex/values";
import { internalAction, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  addresses,
  deliveredToInbox,
  inboxPage,
  mailboxClient,
  verifySmtp,
  lookupMail,
  maxMessageBytes,
  type InboxHeader,
} from "./providers/gmail";
import { seal } from "./vault";
import { z } from "zod";
import { gmailBinding } from "./providers/gmailBinding";
import { ordersPage } from "./providers/shopify";
import { storeOrder, storePhoto } from "./providers/importMaterial";
import { associateMail, emailKey, orderNumbers, stripQuoted } from "@petstudio/domain";

type Event = { messageId: string; threadId: string; receivedAt: number };
async function importOne(
  ctx: ActionCtx,
  shop: Doc<"connections">,
  mail: Doc<"connections">,
  token: string,
  event: Event,
  header?: InboxHeader,
) {
  const { workspace, account } = mail;
  // Historical copies keep their original source identity and restricted reply destination.
  if (gmailBinding(workspace, event.messageId)) return null;
  const redirect = emailKey(process.env.GMAIL_REDIRECT_MAILBOX ?? "");
  const ignoreSender = (from: string, to: string[]) =>
    from === account ||
    (!to.includes(account) && !(redirect && to.includes(redirect))) ||
    /(?:^|[.@_-])(?:no-?reply|shopify)(?:[.@_-]|$)/i.test(from);
  if (header && ignoreSender(header.from, header.to)) return null;
  let history = await ctx.runQuery(internal.sync.inboxHistory, {
    workspace,
    account,
    threadId: event.threadId,
    messageId: event.messageId,
  });
  if (history.doneOrderId) return history.doneOrderId;
  if (header && header.size > maxMessageBytes) {
    if (!history.orderGid && !orderNumbers(header.subject).length) return null;
    throw Error("订单邮件超过 25 MiB，请分开发送照片。");
  }
  const m = await lookupMail({ account }, event.messageId, "inbox");
  if (!m) return null;
  const from = addresses(m.from),
    to = addresses(m.to).concat(addresses(m.cc)),
    subject = m.subject ?? "";
  if (
    from.length !== 1 ||
    ignoreSender(from[0]!, to) ||
    /^\s*(?:fw[d]?:|automatic reply|auto.?reply|out of office|转发[：:]|轉寄[：:]|自动回复|自動回覆)/i.test(
      subject,
    ) ||
    m.headers.has("list-id") ||
    (m.headers.has("auto-submitted") &&
      String(m.headers.get("auto-submitted")).toLowerCase() !== "no")
  )
    return null;
  const redirected = !to.includes(account);
  if (redirected && !deliveredToInbox(m, account)) return null;
  const refs = [
    ...(Array.isArray(m.references) ? m.references : m.references ? [m.references] : []),
    ...(m.inReplyTo ? [m.inReplyTo] : []),
  ];
  if (refs.length)
    history = await ctx.runQuery(internal.sync.inboxHistory, {
      workspace,
      account,
      threadId: event.threadId,
      messageId: event.messageId,
      refs: refs.slice(-12),
    });
  if (history.ambiguous) throw Error("邮件的会话和回复关系涉及多个订单。");
  const original = m.text ?? (typeof m.html === "string" ? m.html : ""),
    text = stripQuoted(original);
  const nums = orderNumbers(subject + "\n" + text);
  if (nums.length > 1) throw Error("来信提到多个订单编号，无法唯一归属。");
  if (!nums.length && !history.orderGid) return null;
  const page = await ordersPage(
    shop.account,
    token,
    0,
    undefined,
    10,
    nums.length ? undefined : (history.orderGid ?? undefined),
    nums[0],
  );
  const orders = page.nodes.filter((o) => !nums.length || o.name.replace(/^#/, "") === nums[0]);
  const identity = {
    id: event.messageId,
    from: from[0]!,
    to: redirected ? [...to, account] : to,
    subject,
    text,
    conversationId: event.threadId,
    replyTo: addresses(m.replyTo),
    receivedAt: event.receivedAt,
  };
  const found = associateMail(
    identity,
    orders.map((o) => ({
      shop: shop.account,
      externalId: o.id,
      number: o.name,
      customerEmail: o.email ?? "",
      conversationIds: o.id === history.orderGid ? [event.threadId] : [],
    })),
    shop.account,
    account,
  );
  if (!found) {
    if (orders.length && (nums.length || history.orderGid))
      throw Error("来信地址与 Shopify 订单顾客不匹配，未归集或生成。");
    return null;
  }
  if (history.orderGid && found.externalId !== history.orderGid)
    throw Error("订单编号与已关联的邮件会话不一致。");
  const verified = orders.find((o) => o.id === found.externalId)!;
  const orderId = await storeOrder(ctx, workspace, shop.account, verified);
  const id = await ctx.runMutation(internal.pipeline.upsertMessage, {
    workspace,
    orderId,
    account,
    provider: "gmail",
    gmailDirect: true,
    ...(redirected ? { gmailDeliveredTo: account } : {}),
    conversationId: event.threadId,
    externalId: event.messageId,
    internetMessageId: event.messageId,
    from: emailKey(identity.from),
    to,
    replyTo: identity.replyTo,
    subject,
    original,
    text,
    receivedAt: event.receivedAt,
    relevant: true,
  });
  for (const [i, part] of m.attachments.entries()) {
    await storePhoto(
      ctx,
      workspace,
      orderId,
      id,
      part.cid || "part-" + (i + 1),
      {
        name: part.filename || "photo-" + (i + 1),
        size: part.content.length,
        inline: part.contentDisposition === "inline",
        contentType: part.contentType,
      },
      part.content,
    );
  }
  await ctx.runMutation(internal.relayReceipts.complete, { messageId: id });
  return orderId;
}

export const poll = internalAction({
  args: { workspace: v.string(), manual: v.boolean() },
  returns: v.number(),
  handler: async (ctx, { workspace, manual }): Promise<number> => {
    const connections = await ctx.runQuery(internal.connections.forWorkspace, { workspace }),
      shop = connections.find((c) => c.enabled && c.provider === "shopify"),
      mail = connections.find((c) => c.enabled && c.provider === "gmail");
    if (
      !shop ||
      !mail ||
      mail.account !== (process.env.GMAIL_ACCOUNT ?? gmailBinding(workspace)?.account)
    )
      throw Error("尚未配置此工作区的 Gmail 收件箱。");
    const previous = mail.cursor ?? "",
      page = await inboxPage(mail.account, previous, mail.watermark);
    const due = await ctx.runQuery(internal.sync.dueInbox, { connectionId: mail._id, manual });
    const events = new Map<string, { event: Event; header?: InboxHeader }>();
    for (const e of due) events.set(e.messageId, { event: e });
    for (const h of page.headers)
      events.set(h.messageId, {
        event: { messageId: h.messageId, threadId: h.threadId, receivedAt: h.receivedAt },
        header: h,
      });
    const done: string[] = [],
      failed: (Event & { error: string })[] = [];
    const touched = new Set<Id<"orders">>();
    let imported = 0;
    if (events.size) {
      const token = await ctx.runAction(internal.connections.token, { id: shop._id });
      for (const { event, header } of events.values()) {
        try {
          const id = await importOne(ctx, shop, mail, token, event, header);
          if (id) {
            touched.add(id);
            imported++;
          }
          done.push(event.messageId);
        } catch (e) {
          failed.push({ ...event, error: e instanceof Error ? e.message : "收件处理失败" });
        }
      }
    }
    for (const orderId of touched) await ctx.runMutation(internal.pipeline.finalize, { orderId });
    await ctx.runMutation(internal.sync.commitInbox, {
      connectionId: mail._id,
      previous,
      cursor: page.cursor,
      watermark: page.watermark,
      done,
      failed,
    });
    if (failed.length) throw Error("有 " + failed.length + " 封来信待处理：" + failed[0]!.error);
    return imported;
  },
});

// Deployment-owner provisioning. Verifies independent IMAP and SMTP access without sending mail.
export const connect = internalAction({
  args: { workspace: v.string() },
  returns: v.null(),
  handler: async (ctx, { workspace }) => {
    const account = z.email().parse(process.env.GMAIL_ACCOUNT).toLowerCase();
    const rows = await ctx.runQuery(internal.connections.forWorkspace, { workspace });
    const current = rows.find((r) => r.provider === "gmail");
    if (current && current.account !== account) throw Error("工作区已连接另一 Gmail 邮箱");
    const imap = mailboxClient({ account });
    try {
      await imap.connect();
      await imap.status("INBOX", { uidValidity: true, uidNext: true });
    } finally {
      if (imap.usable) await imap.logout().catch(() => imap.close());
      else imap.close();
    }
    await verifySmtp({ account });
    await ctx.runMutation(internal.connections.save, {
      workspace,
      provider: "gmail",
      account,
      enabled: true,
      watermark: current?.watermark ?? Date.now(),
      lastSuccess: Date.now(),
      sealed: await seal(workspace + ":gmail:" + account, {}),
    });
    return null;
  },
});
