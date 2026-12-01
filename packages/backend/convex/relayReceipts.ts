import { gmailBinding, matchesRelay } from "./providers/gmailBinding";
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
export const imported = internalQuery({
  args: { workspace: v.string(), account: v.string(), externalId: v.string() },
  returns: v.union(v.id("orders"), v.null()),
  handler: async (ctx, a) => {
    const row = await ctx.db
      .query("messages")
      .withIndex("by_external", (q) =>
        q.eq("workspace", a.workspace).eq("account", a.account).eq("externalId", a.externalId),
      )
      .unique();
    if (row?.provider !== "gmail" || !row.gmailImportComplete) return null;
    const binding = gmailBinding(a.workspace, a.externalId),
      order = await ctx.db.get(row.orderId);
    if (
      !order ||
      !binding ||
      row.originalOutlookId !== binding.originalOutlookId ||
      !matchesRelay(binding, order, row)
    )
      throw Error("已登记的测试邮件和当前订单不一致");
    return row.orderId;
  },
});
export const complete = internalMutation({
  args: { messageId: v.id("messages") },
  returns: v.null(),
  handler: async (ctx, { messageId }) => {
    const m = await ctx.db.get(messageId);
    if (!m || m.provider !== "gmail" || (!m.gmailDirect && m.workspace !== "gmail-test"))
      throw Error("邮箱来信不存在");
    await ctx.db.patch(messageId, { gmailImportComplete: true });
    return null;
  },
});
