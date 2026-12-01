import { v } from "convex/values";
import { mutation, query, internalMutation, internalQuery } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { member, fail } from "./access";
import { orderDoc, messageDoc } from "./schema";
async function start(ctx: MutationCtx, workspace: string) {
  const previous = await ctx.db
    .query("syncRuns")
    .withIndex("by_workspace", (q) => q.eq("workspace", workspace))
    .order("desc")
    .first();
  if (previous?.state === "running" && previous.startedAt > Date.now() - 600000)
    return previous._id;
  const mailboxProvider = workspace === "gmail-test" ? "gmail" : "microsoft";
  const connections = await ctx.db
    .query("connections")
    .withIndex("by_workspace_provider", (q) => q.eq("workspace", workspace))
    .collect();
  if (
    !connections.some((c) => c.provider === "shopify" && c.enabled) ||
    !connections.some((c) => c.provider === mailboxProvider && c.enabled)
  )
    fail(
      "CONNECTION_REQUIRED",
      mailboxProvider === "gmail" ? "请先连接测试 Gmail 和 Shopify" : "请先连接 Shopify 及 Outlook",
    );
  const runId = await ctx.db.insert("syncRuns", {
    workspace,
    state: "running",
    startedAt: Date.now(),
    imported: 0,
  });
  await ctx.scheduler.runAfter(0, internal.syncWorker.run, { runId, workspace });
  return runId;
}
export const request = mutation({
  args: {},
  returns: v.id("syncRuns"),
  handler: async (ctx) => await start(ctx, (await member(ctx)).workspace),
});
export const latest = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("syncRuns"),
      _creationTime: v.number(),
      workspace: v.string(),
      state: v.union(v.literal("running"), v.literal("completed"), v.literal("failed")),
      startedAt: v.number(),
      finishedAt: v.optional(v.number()),
      error: v.optional(v.string()),
      imported: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const { workspace } = await member(ctx);
    return await ctx.db
      .query("syncRuns")
      .withIndex("by_workspace", (q) => q.eq("workspace", workspace))
      .order("desc")
      .first();
  },
});
export const records = internalQuery({
  args: { workspace: v.string() },
  returns: v.array(v.object({ order: orderDoc, messages: v.array(messageDoc) })),
  handler: async (ctx, a) => {
    const orders = await ctx.db
      .query("orders")
      .withIndex("by_workspace", (q) => q.eq("workspace", a.workspace))
      .order("desc")
      .take(200);
    return await Promise.all(
      orders.map(async (order) => ({
        order,
        messages: await ctx.db
          .query("messages")
          .withIndex("by_order", (q) => q.eq("orderId", order._id))
          .collect(),
      })),
    );
  },
});
export const finish = internalMutation({
  args: { runId: v.id("syncRuns"), imported: v.number(), error: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, a) => {
    await ctx.db.patch(a.runId, {
      state: a.error ? "failed" : "completed",
      finishedAt: Date.now(),
      imported: a.imported,
      ...(a.error ? { error: a.error } : {}),
    });
    return null;
  },
});
export const tick = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const settings = await ctx.db.query("settings").take(100);
    for (const s of settings) {
      if (!s.syncEnabled || s.mode !== "live") continue;
      try {
        await start(ctx, s.workspace);
      } catch {
        /* Unconfigured workspaces remain visible in connection status. */
      }
    }
    return null;
  },
});
