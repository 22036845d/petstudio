"use node";
import { v } from "convex/values";
import { internalAction, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { gmailBinding, gmailBindings, type GmailBinding } from "./providers/gmailBinding";
import { lookupMail, parseMail, verifiedIncoming, verifySmtp } from "./providers/gmail";
import { ordersPage } from "./providers/shopify";
import { storeOrder, storePhoto } from "./providers/importMaterial";
import { stripQuoted } from "@petstudio/domain";
import { seal } from "./vault";
import type { ParsedMail } from "mailparser";
import type { Id } from "./_generated/dataModel";

function configured(workspace: string, messageId?: string) {
  const b = gmailBinding(workspace, messageId);
  if (!b) throw Error("此工作区未配置指定的 Gmail 测试订单");
  return b;
}
async function importMessage(
  ctx: ActionCtx,
  b: GmailBinding,
  m: ParsedMail,
): Promise<Id<"batches">[]> {
  const headers = verifiedIncoming(b, m);
  const conns = await ctx.runQuery(internal.connections.forWorkspace, { workspace: b.workspace });
  const shop = conns.find((c) => c.provider === "shopify" && c.enabled && c.account === b.shop);
  if (!shop) throw Error("测试工作区尚未连接指定的 Shopify 商店");
  const token = await ctx.runAction(internal.connections.token, { id: shop._id });
  const page = await ordersPage(shop.account, token, 0, undefined, 1, b.orderGid);
  const order = page.nodes[0];
  if (!order || order.id !== b.orderGid || order.name !== b.number || !order.lineItems.nodes.length)
    throw Error("对应的 Shopify 订单或购买项无法核实");
  const orderId = await storeOrder(ctx, b.workspace, b.shop, order, true);
  const original = m.text ?? (typeof m.html === "string" ? m.html : "");
  if (!m.date || !Number.isFinite(m.date.valueOf())) throw Error("Gmail 来信日期无效");
  const messageId = await ctx.runMutation(internal.pipeline.upsertMessage, {
    ...headers,
    workspace: b.workspace,
    orderId,
    provider: "gmail",
    originalOutlookId: b.originalOutlookId,
    conversationId: b.rfcMessageId,
    original,
    text: stripQuoted(original),
    receivedAt: m.date.valueOf(),
    relevant: true,
  });
  for (const [i, a] of m.attachments.entries()) {
    await storePhoto(
      ctx,
      b.workspace,
      orderId,
      messageId,
      a.cid || `part-${i + 1}`,
      {
        name: a.filename || `image-${i + 1}`,
        contentType: a.contentType,
        size: a.content.length,
        inline: a.contentDisposition === "inline",
      },
      a.content,
    );
  }
  await ctx.runMutation(internal.relayReceipts.complete, { messageId });
  return await ctx.runMutation(internal.pipeline.finalize, { orderId });
}

export const connect = internalAction({
  args: { workspace: v.string() },
  returns: v.null(),
  handler: async (ctx, { workspace }) => {
    const b = configured(workspace),
      source = await lookupMail(b, b.rfcMessageId, "inbox");
    if (!source) throw Error("Gmail 未找到已登记的测试来信");
    verifiedIncoming(b, source);
    await verifySmtp(b);
    await ctx.runMutation(internal.connections.save, {
      workspace,
      provider: "gmail",
      account: b.account,
      enabled: true,
      watermark: Date.now(),
      lastSuccess: Date.now(),
      sealed: await seal(`${workspace}:gmail:${b.account}`, {}),
    });
    return null;
  },
});
async function syncPinned(ctx: ActionCtx, b: GmailBinding): Promise<Id<"batches">[]> {
  const done = await ctx.runQuery(internal.relayReceipts.imported, {
    workspace: b.workspace,
    account: b.account,
    externalId: b.rfcMessageId,
  });
  if (done) return await ctx.runMutation(internal.pipeline.finalize, { orderId: done });
  const m = await lookupMail(b, b.rfcMessageId, "inbox");
  if (!m) throw Error(b.number + " 在指定 Gmail 收件箱中未找到试跑来信");
  return await importMessage(ctx, b, m);
}
export const syncOne = internalAction({
  args: { workspace: v.string(), messageId: v.string() },
  returns: v.array(v.id("batches")),
  handler: async (ctx, a): Promise<Id<"batches">[]> =>
    syncPinned(ctx, configured(a.workspace, a.messageId)),
});
export const sync = internalAction({
  args: { workspace: v.string() },
  returns: v.array(v.id("batches")),
  handler: async (ctx, { workspace }): Promise<Id<"batches">[]> => {
    configured(workspace);
    const batches: Id<"batches">[] = [],
      errors: string[] = [];
    for (const b of gmailBindings(workspace)) {
      try {
        batches.push(...(await syncPinned(ctx, b)));
      } catch (e) {
        errors.push(b.number + " " + (e instanceof Error ? e.message : "导入失败"));
      }
    }
    if (errors.length) throw Error(errors.join(" / "));
    return batches;
  },
});
// Deployment-owner alternative for the same pinned Gmail message. Exported MIME never becomes a send credential.
export const uploadUrl = internalAction({
  args: { workspace: v.string() },
  returns: v.string(),
  handler: async (ctx, { workspace }) => {
    configured(workspace);
    return await ctx.storage.generateUploadUrl();
  },
});
export const importEml = internalAction({
  args: { workspace: v.string(), storageId: v.id("_storage") },
  returns: v.array(v.id("batches")),
  handler: async (ctx, { workspace, storageId }): Promise<Id<"batches">[]> => {
    const b = configured(workspace),
      blob = await ctx.storage.get(storageId);
    if (!blob || blob.size > 25 * 1024 * 1024) throw Error("测试邮件文件缺失或超过限制");
    if (blob.type !== "message/rfc822") throw Error("请上传原始 EML 邮件");
    try {
      const mail = await parseMail(Buffer.from(await blob.arrayBuffer()));
      return await importMessage(ctx, configured(b.workspace, mail.messageId ?? ""), mail);
    } finally {
      await ctx.storage.delete(storageId);
    }
  },
});
