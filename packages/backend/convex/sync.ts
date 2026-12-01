import { v } from "convex/values";
import { mutation, query, internalMutation, internalQuery } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { member, fail } from "./access";
import { orderDoc, messageDoc } from "./schema";
async function start(ctx: MutationCtx, workspace: string, manual = false) {
  const previous = await ctx.db
    .query("syncRuns")
    .withIndex("by_workspace", (q) => q.eq("workspace", workspace))
    .order("desc")
    .first();
  if (previous?.state === "running" && previous.startedAt > Date.now() - 600000)
    return previous._id;
  const connections = await ctx.db
    .query("connections")
    .withIndex("by_workspace_provider", (q) => q.eq("workspace", workspace))
    .collect();
  if (
    !connections.some((c) => c.provider === "shopify" && c.enabled) ||
    !connections.some((c) => (c.provider === "gmail" || c.provider === "microsoft") && c.enabled)
  )
    fail("CONNECTION_REQUIRED", "请先连接 Shopify 和收件邮箱");
  const runId = await ctx.db.insert("syncRuns", {
    workspace,
    state: "running",
    startedAt: Date.now(),
    imported: 0,
  });
  await ctx.scheduler.runAfter(0, internal.syncWorker.run, { runId, workspace, manual });
  return runId;
}
export const request = mutation({
  args: {},
  returns: v.id("syncRuns"),
  handler: async (ctx) => await start(ctx, (await member(ctx)).workspace, true),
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

export const inboxHistory = internalQuery({
  args: {
    workspace: v.string(),
    account: v.string(),
    threadId: v.string(),
    messageId: v.string(),
    refs: v.optional(v.array(v.string())),
  },
  returns: v.object({
    ambiguous: v.boolean(),
    orderGid: v.union(v.string(), v.null()),
    doneOrderId: v.union(v.id("orders"), v.null()),
  }),
  handler: async (ctx, a) => {
    const old = await ctx.db
      .query("messages")
      .withIndex("by_external", (q) =>
        q.eq("workspace", a.workspace).eq("account", a.account).eq("externalId", a.messageId),
      )
      .unique();
    const previous = await ctx.db
      .query("messages")
      .withIndex("by_thread", (q) =>
        q.eq("workspace", a.workspace).eq("account", a.account).eq("conversationId", a.threadId),
      )
      .collect();
    for (const ref of [...new Set(a.refs ?? [])].slice(-12)) {
      const m = await ctx.db
        .query("messages")
        .withIndex("by_external", (q) =>
          q.eq("workspace", a.workspace).eq("account", a.account).eq("externalId", ref),
        )
        .unique();
      if (m) previous.push(m);
    }
    const ids = [
      ...new Set(
        previous.filter((m) => m.gmailDirect && m.gmailImportComplete).map((m) => m.orderId),
      ),
    ];
    const known = ids.length === 1 ? await ctx.db.get(ids[0]!) : null;
    return {
      ambiguous: ids.length > 1,
      orderGid: known?.workspace === a.workspace ? known.externalId : null,
      doneOrderId: old?.gmailImportComplete ? old.orderId : null,
    };
  },
});
export const dueInbox = internalQuery({
  args: { connectionId: v.id("connections"), manual: v.boolean() },
  returns: v.array(
    v.object({ messageId: v.string(), threadId: v.string(), receivedAt: v.number() }),
  ),
  handler: async (ctx, { connectionId, manual }) => {
    const rows = await ctx.db
      .query("inboxRetries")
      .withIndex("by_due", (q) =>
        q.eq("connectionId", connectionId).eq("stopped", false).lte("nextAt", Date.now()),
      )
      .take(5);
    if (manual)
      rows.push(
        ...(await ctx.db
          .query("inboxRetries")
          .withIndex("by_due", (q) => q.eq("connectionId", connectionId).eq("stopped", true))
          .take(5)),
      );
    return rows.map(({ messageId, threadId, receivedAt }) => ({ messageId, threadId, receivedAt }));
  },
});
export const commitInbox = internalMutation({
  args: {
    connectionId: v.id("connections"),
    previous: v.string(),
    cursor: v.string(),
    watermark: v.number(),
    done: v.array(v.string()),
    failed: v.array(
      v.object({
        messageId: v.string(),
        threadId: v.string(),
        receivedAt: v.number(),
        error: v.string(),
      }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, a) => {
    const conn = await ctx.db.get(a.connectionId);
    if (!conn || !conn.enabled || (conn.cursor ?? "") !== a.previous) return null;
    for (const messageId of a.done) {
      const prev = await ctx.db
        .query("inboxRetries")
        .withIndex("by_message", (q) =>
          q.eq("connectionId", a.connectionId).eq("messageId", messageId),
        )
        .unique();
      if (prev) await ctx.db.delete(prev._id);
    }
    for (const event of a.failed) {
      const prev = await ctx.db
        .query("inboxRetries")
        .withIndex("by_message", (q) =>
          q.eq("connectionId", a.connectionId).eq("messageId", event.messageId),
        )
        .unique();
      const attempts = (prev?.attempts ?? 0) + 1;
      const fields = {
        ...event,
        attempts,
        nextAt: Date.now() + Math.min(attempts, 3) * 300000,
        stopped: attempts >= 3,
      };
      if (prev) await ctx.db.patch(prev._id, fields);
      else await ctx.db.insert("inboxRetries", { connectionId: a.connectionId, ...fields });
    }
    const pending = await ctx.db
      .query("inboxRetries")
      .withIndex("by_due", (q) => q.eq("connectionId", a.connectionId))
      .first();
    await ctx.db.patch(conn._id, {
      cursor: a.cursor,
      watermark: a.watermark,
      lastSuccess: Date.now(),
      lastError: pending?.error,
    });
    return null;
  },
});

export const startAutomatic = internalMutation({
  args: { workspace: v.string() },
  returns: v.null(),
  handler: async (ctx, { workspace }) => {
    const s = await ctx.db
      .query("settings")
      .withIndex("by_workspace", (q) => q.eq("workspace", workspace))
      .unique();
    if (s?.syncEnabled && s.mode === "live") await start(ctx, workspace);
    return null;
  },
});
