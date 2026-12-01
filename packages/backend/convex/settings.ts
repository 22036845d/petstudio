import { v } from "convex/values";
import {
  DEFAULT_REPLY,
  ARRANGE_PROMPT,
  COMPOSE_PROMPT,
  LEGACY_COMPOSE_PROMPT,
} from "@petstudio/domain";
import { mutation, query } from "./_generated/server";
import type { QueryCtx, MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { member, bounded, fail } from "./access";
import { settingsFields } from "./schema";
export async function getSettings(ctx: QueryCtx | MutationCtx, workspace: string) {
  const saved = await ctx.db
    .query("settings")
    .withIndex("by_workspace", (q) => q.eq("workspace", workspace))
    .unique();
  if (saved)
    return {
      ...saved,
      composePrompt:
        saved.composePrompt === LEGACY_COMPOSE_PROMPT ? COMPOSE_PROMPT : saved.composePrompt,
    };
  return {
    workspace,
    defaultReply: DEFAULT_REPLY,
    arrangePrompt: ARRANGE_PROMPT,
    composePrompt: COMPOSE_PROMPT,
    promptVersion: 1,
    maxConcurrency: 2,
    maxAttempts: 2,
    syncEnabled: false,
    mode: "live" as const,
  };
}
export const get = query({
  args: {},
  returns: v.object(settingsFields),
  handler: async (ctx) => {
    const { workspace } = await member(ctx);
    const s = await getSettings(ctx, workspace);
    return {
      workspace: s.workspace,
      defaultReply: s.defaultReply,
      arrangePrompt: s.arrangePrompt,
      composePrompt: s.composePrompt,
      promptVersion: s.promptVersion,
      maxConcurrency: s.maxConcurrency,
      maxAttempts: s.maxAttempts,
      syncEnabled: s.syncEnabled,
      mode: s.mode,
    };
  },
});
export const save = mutation({
  args: {
    defaultReply: v.optional(v.string()),
    arrangePrompt: v.optional(v.string()),
    composePrompt: v.optional(v.string()),
    maxConcurrency: v.optional(v.number()),
    maxAttempts: v.optional(v.number()),
    syncEnabled: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, a) => {
    const { workspace } = await member(ctx);
    const current = await getSettings(ctx, workspace);
    if (a.defaultReply !== undefined) bounded(a.defaultReply, 10000, "默认回复");
    for (const k of ["arrangePrompt", "composePrompt"] as const)
      if (a[k] !== undefined) bounded(a[k], 12000, "提示词");
    if (
      a.maxConcurrency !== undefined &&
      (!Number.isInteger(a.maxConcurrency) || a.maxConcurrency < 1 || a.maxConcurrency > 3)
    )
      fail("INVALID_INPUT", "并发数须为 1–3");
    if (
      a.maxAttempts !== undefined &&
      (!Number.isInteger(a.maxAttempts) || a.maxAttempts < 1 || a.maxAttempts > 3)
    )
      fail("INVALID_INPUT", "尝试次数须为 1–3");
    const changed =
      (a.arrangePrompt !== undefined && a.arrangePrompt !== current.arrangePrompt) ||
      (a.composePrompt !== undefined && a.composePrompt !== current.composePrompt);
    const patch = { ...a, promptVersion: current.promptVersion + (changed ? 1 : 0) };
    if ("_id" in current) await ctx.db.patch(current._id, patch);
    else await ctx.db.insert("settings", { ...current, ...patch });
    if (a.syncEnabled && !current.syncEnabled && current.mode === "live") {
      const gmail = await ctx.db
        .query("connections")
        .withIndex("by_workspace_provider", (q) =>
          q.eq("workspace", workspace).eq("provider", "gmail"),
        )
        .unique();
      if (gmail && !gmail.cursor) await ctx.db.patch(gmail._id, { watermark: Date.now() });
      await ctx.scheduler.runAfter(0, internal.sync.startAutomatic, { workspace });
    }
    return null;
  },
});
