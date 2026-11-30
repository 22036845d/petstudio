import { ConvexError } from "convex/values";
import type { QueryCtx, MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
export function fail(code: string, message: string): never {
  throw new ConvexError({ code, message });
}
export async function member(ctx: QueryCtx | MutationCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) fail("UNAUTHENTICATED", "请先登录");
  const user = await ctx.db
    .query("members")
    .withIndex("by_subject", (q) => q.eq("subject", identity.subject))
    .unique();
  if (!user) fail("FORBIDDEN", "账号尚未获工作区授权");
  return user;
}
export async function artworkAccess(ctx: QueryCtx | MutationCtx, id: Id<"artworks">) {
  const user = await member(ctx);
  const artwork = await ctx.db.get(id);
  if (!artwork || artwork.workspace !== user.workspace) fail("NOT_FOUND", "找不到画作");
  return { user, artwork };
}
export function bounded(value: string, max: number, label: string) {
  if (!value.trim() || value.length > max)
    fail("INVALID_INPUT", `${label}不能为空，且最多 ${max} 字符`);
  return value;
}
