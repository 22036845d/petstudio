import { v } from "convex/values";
import {
  query,
  mutation,
  internalQuery,
  internalMutation,
  type MutationCtx,
} from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { member, fail } from "./access";
import { designFields, designTheme } from "./schema";

export const session = internalQuery({
  args: {},
  returns: v.string(),
  handler: async (ctx) => (await member(ctx)).workspace,
});
const summary = v.object({
  _id: v.id("designs"),
  theme: designTheme,
  name: v.string(),
  active: v.boolean(),
});
export const list = query({
  args: {},
  returns: v.array(summary),
  handler: async (ctx) => {
    const { workspace } = await member(ctx);
    const rows = await ctx.db
      .query("designs")
      .withIndex("by_workspace_theme_active", (q) => q.eq("workspace", workspace))
      .collect();
    return rows.map(({ _id, theme, name, active }) => ({ _id, theme, name, active }));
  },
});
type Design = Omit<Doc<"designs">, "_id" | "_creationTime">;
async function roomFor(ctx: MutationCtx, design: Pick<Design, "workspace" | "theme">) {
  const rows = await ctx.db
    .query("designs")
    .withIndex("by_workspace_theme_active", (q) =>
      q.eq("workspace", design.workspace).eq("theme", design.theme).eq("active", true),
    )
    .take(32);
  if (rows.length >= 32) fail("CATALOG_FULL", "每个主题最多启用 32 款，请先停用旧款。");
}
async function insertDesign(ctx: MutationCtx, design: Design) {
  const old = await ctx.db
    .query("designs")
    .withIndex("by_content", (q) =>
      q.eq("workspace", design.workspace).eq("theme", design.theme).eq("hash", design.hash),
    )
    .unique();
  if (old) return { id: old._id, created: false };
  await roomFor(ctx, design);
  return { id: await ctx.db.insert("designs", design), created: true };
}
const receipt = v.object({ id: v.id("designs"), created: v.boolean() });
export const register = internalMutation({
  args: designFields,
  returns: receipt,
  handler: insertDesign,
});
// A deployment owner can explicitly provision the same studio-owned design in a second workspace.
export const copyToWorkspace = internalMutation({
  args: { sourceId: v.id("designs"), workspace: v.string() },
  returns: receipt,
  handler: async (ctx, { sourceId, workspace }) => {
    const d = await ctx.db.get(sourceId);
    if (!d || !workspace.trim()) fail("NOT_FOUND", "设计或目标工作区不存在");
    return insertDesign(ctx, {
      workspace,
      name: d.name,
      theme: d.theme,
      hash: d.hash,
      active: true,
      storageId: d.storageId,
      originalStorageId: d.originalStorageId,
    });
  },
});
export const setActive = mutation({
  args: { id: v.id("designs"), active: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { id, active }) => {
    const { workspace } = await member(ctx),
      d = await ctx.db.get(id);
    if (!d || d.workspace !== workspace) fail("NOT_FOUND", "无法访问设计图");
    if (active && !d.active) await roomFor(ctx, d);
    await ctx.db.patch(id, { active });
    return null;
  },
});
