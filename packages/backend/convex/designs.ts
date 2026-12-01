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
import { internal } from "./_generated/api";
import { canvasFormat, templateLayout, designFields, designTheme } from "./schema";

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
  canvases: v.array(canvasFormat),
  defaultFor: v.array(canvasFormat),
  layout: templateLayout,
  fileName: v.optional(v.string()),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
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
    return rows.map((d) => ({
      _id: d._id,
      theme: d.theme,
      name: d.name,
      active: d.active,
      canvases: d.canvases ?? ["square", "portrait", "landscape"],
      defaultFor: d.defaultFor ?? [],
      layout: d.layout ?? "original",
      fileName: d.fileName,
      width: d.width,
      height: d.height,
    }));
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
  const id = await ctx.db.insert("designs", design);
  await ctx.scheduler.runAfter(0, internal.pipeline.resumeTemplates, {
    workspace: design.workspace,
    theme: design.theme,
  });
  return { id, created: true };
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
      canvases: d.canvases,
      layout: d.layout,
      fileName: d.fileName,
      width: d.width,
      height: d.height,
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
    await ctx.db.patch(id, { active, ...(!active ? { defaultFor: [] } : {}) });
    if (active && !d.active)
      await ctx.scheduler.runAfter(0, internal.pipeline.resumeTemplates, {
        workspace,
        theme: d.theme,
      });
    return null;
  },
});

export const configure = mutation({
  args: { id: v.id("designs"), canvases: v.array(canvasFormat), layout: templateLayout },
  returns: v.null(),
  handler: async (ctx, { id, canvases, layout }) => {
    const user = await member(ctx),
      d = await ctx.db.get(id);
    if (!d || user.workspace !== d.workspace) fail("NOT_FOUND", "找不到这款模板。");
    if (!canvases.length || new Set(canvases).size !== canvases.length)
      fail("BAD_FORMAT", "请至少选一个适用画幅。");
    if (layout === "topCorners" && d.theme !== "christmas")
      fail("BAD_LAYOUT", "独立上角布局仅用于圣诞上角素材。");
    await ctx.db.patch(id, {
      canvases,
      layout,
      defaultFor: d.defaultFor?.filter((f) => canvases.includes(f)) ?? [],
    });
    if (canvases.includes("square"))
      await ctx.scheduler.runAfter(0, internal.pipeline.resumeTemplates, {
        workspace: user.workspace,
        theme: d.theme,
      });
    return null;
  },
});
async function assignDefault(
  ctx: MutationCtx,
  d: Doc<"designs">,
  canvas: "square" | "portrait" | "landscape",
) {
  if (!d.active || (d.canvases && !d.canvases.includes(canvas)))
    fail("BAD_FORMAT", "请启用模板并勾选对应画幅。");
  const rows = await ctx.db
    .query("designs")
    .withIndex("by_workspace_theme_active", (q) =>
      q.eq("workspace", d.workspace).eq("theme", d.theme),
    )
    .collect();
  for (const row of rows)
    if (row._id !== d._id && row.defaultFor?.includes(canvas))
      await ctx.db.patch(row._id, { defaultFor: row.defaultFor.filter((f) => f !== canvas) });
  if (!d.defaultFor?.includes(canvas))
    await ctx.db.patch(d._id, { defaultFor: [...(d.defaultFor ?? []), canvas] });
}
export const setDefault = mutation({
  args: { id: v.id("designs"), canvas: canvasFormat },
  returns: v.null(),
  handler: async (ctx, { id, canvas }) => {
    const { workspace } = await member(ctx),
      d = await ctx.db.get(id);
    if (!d || d.workspace !== workspace) fail("NOT_FOUND", "找不到这款模板。");
    await assignDefault(ctx, d, canvas);
    if (canvas === "square")
      await ctx.scheduler.runAfter(0, internal.pipeline.resumeTemplates, {
        workspace,
        theme: d.theme,
      });
    return null;
  },
});
// Owner-only migration of existing private originals, matched by stored content and theme.
export const importMetadata = internalMutation({
  args: {
    workspace: v.string(),
    entries: v.array(
      v.object({
        theme: designTheme,
        hash: v.string(),
        fileName: v.string(),
        width: v.number(),
        height: v.number(),
        layout: v.optional(templateLayout),
        squareDefault: v.optional(v.boolean()),
      }),
    ),
  },
  returns: v.number(),
  handler: async (ctx, { workspace, entries }) => {
    for (const e of entries) {
      const d = await ctx.db
        .query("designs")
        .withIndex("by_content", (q) =>
          q.eq("workspace", workspace).eq("theme", e.theme).eq("hash", e.hash),
        )
        .unique();
      if (!d || e.width <= 0 || e.height <= 0) fail("NOT_FOUND", "图库原件或尺寸不匹配，未写入。");
      const canvases = d.canvases ?? ["square", "portrait", "landscape"];
      await ctx.db.patch(d._id, {
        fileName: e.fileName,
        width: e.width,
        height: e.height,
        canvases,
        layout: e.layout ?? d.layout ?? "original",
      });
      if (e.squareDefault) await assignDefault(ctx, d, "square");
    }
    return entries.length;
  },
});
