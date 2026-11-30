import { v } from "convex/values";
import { action, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { member, fail } from "./access";
export const allowed = internalQuery({
  args: {
    assetId: v.optional(v.id("assets")),
    candidateId: v.optional(v.id("candidates")),
    original: v.optional(v.boolean()),
  },
  returns: v.id("_storage"),
  handler: async (ctx, a) => {
    const user = await member(ctx);
    if (Boolean(a.assetId) === Boolean(a.candidateId)) fail("INVALID_INPUT", "须指定一张图片");
    if (a.assetId) {
      const row = await ctx.db.get(a.assetId);
      if (!row || row.workspace !== user.workspace) fail("NOT_FOUND", "图片不可访问");
      return a.original ? row.storageId : (row.previewId ?? row.storageId);
    }
    const row = await ctx.db.get(a.candidateId!);
    if (
      !row ||
      row.workspace !== user.workspace ||
      row.status !== "completed" ||
      !row.storageId ||
      !row.previewId
    )
      fail("NOT_FOUND", "构图不可访问");
    return a.original ? row.storageId : row.previewId;
  },
});
export const read = action({
  args: {
    assetId: v.optional(v.id("assets")),
    candidateId: v.optional(v.id("candidates")),
    original: v.optional(v.boolean()),
  },
  returns: v.object({ bytes: v.bytes(), contentType: v.string() }),
  handler: async (ctx, a): Promise<{ bytes: ArrayBuffer; contentType: string }> => {
    const id = await ctx.runQuery(internal.files.allowed, a);
    const blob = await ctx.storage.get(id);
    if (!blob) fail("NOT_FOUND", "图片文件不存在");
    if (blob.size > 8 * 1024 * 1024)
      fail("ORIGINAL_TOO_LARGE", "完整原图已保留；当前读取接口限 8 MiB，请使用预览图查看");
    return { bytes: await blob.arrayBuffer(), contentType: blob.type };
  },
});
