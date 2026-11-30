import { v } from "convex/values";
import { query, internalMutation } from "./_generated/server";
export const me = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({ subject: v.string(), workspace: v.union(v.string(), v.null()), name: v.string() }),
  ),
  handler: async (ctx) => {
    const id = await ctx.auth.getUserIdentity();
    if (!id) return null;
    const m = await ctx.db
      .query("members")
      .withIndex("by_subject", (q) => q.eq("subject", id.subject))
      .unique();
    return { subject: id.subject, workspace: m?.workspace ?? null, name: m?.name ?? "待授权账号" };
  },
});
export const grant = internalMutation({
  args: { subject: v.string(), workspace: v.string(), name: v.string() },
  returns: v.id("members"),
  handler: async (ctx, a) => {
    const m = await ctx.db
      .query("members")
      .withIndex("by_subject", (q) => q.eq("subject", a.subject))
      .unique();
    if (m) {
      await ctx.db.patch(m._id, a);
      return m._id;
    }
    return await ctx.db.insert("members", a);
  },
});
