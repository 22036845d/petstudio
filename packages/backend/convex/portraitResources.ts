import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
export const find = internalQuery({
  args: { version: v.string() },
  returns: v.union(v.id("_storage"), v.null()),
  handler: async (ctx, { version }) =>
    (
      await ctx.db
        .query("portraitResources")
        .withIndex("by_version", (q) => q.eq("version", version))
        .unique()
    )?.storageId ?? null,
});
export const remember = internalMutation({
  args: { version: v.string(), storageId: v.id("_storage") },
  returns: v.id("_storage"),
  handler: async (ctx, a) => {
    const old = await ctx.db
      .query("portraitResources")
      .withIndex("by_version", (q) => q.eq("version", a.version))
      .unique();
    if (old) return old.storageId;
    await ctx.db.insert("portraitResources", a);
    return a.storageId;
  },
});
