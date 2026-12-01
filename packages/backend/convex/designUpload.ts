"use node";
import sharp from "sharp";
import { v, ConvexError } from "convex/values";
import { hashBytes } from "@petstudio/domain";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { designTheme, canvasFormat, templateLayout } from "./schema";

export const add = action({
  args: {
    theme: designTheme,
    name: v.string(),
    bytes: v.bytes(),
    fileName: v.optional(v.string()),
    canvases: v.optional(v.array(canvasFormat)),
    layout: v.optional(templateLayout),
  },
  returns: v.object({ id: v.id("designs"), created: v.boolean() }),
  handler: async (
    ctx,
    { theme, name, bytes, fileName, canvases, layout },
  ): Promise<{ id: Id<"designs">; created: boolean }> => {
    const workspace = await ctx.runQuery(internal.designs.session, {});
    if (
      !name.trim() ||
      name.length > 150 ||
      !bytes.byteLength ||
      bytes.byteLength > 8 * 1024 * 1024
    )
      throw new ConvexError({
        code: "INVALID_DESIGN",
        message: "请上传 8 MiB 以内的设计图并填写款名。",
      });
    if (canvases && (!canvases.length || new Set(canvases).size !== canvases.length))
      throw new ConvexError({ code: "BAD_FORMAT", message: "请选择适用画幅。" });
    if (layout === "topCorners" && theme !== "christmas")
      throw new ConvexError({ code: "BAD_LAYOUT", message: "独立上角布局仅用于圣诞素材。" });
    const input = sharp(Buffer.from(bytes), { limitInputPixels: 40000000, failOn: "error" });
    const meta = await input.metadata().catch(() => {
      throw new ConvexError({
        code: "INVALID_DESIGN",
        message: "无法读取设计图，请检查文件格式和尺寸。",
      });
    });
    if (
      !["jpeg", "png", "webp"].includes(meta.format ?? "") ||
      (meta.pages ?? 1) > 1 ||
      Math.min(meta.width ?? 0, meta.height ?? 0) < 80
    )
      throw new ConvexError({
        code: "INVALID_DESIGN",
        message: "设计图须为 JPEG、PNG 或 WebP 静态图片，短边至少 80 像素。",
      });
    const normalized = new Uint8Array(
      await input
        .rotate()
        .resize({ width: 1400, height: 1400, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 92 })
        .toBuffer(),
    );
    const originalStorageId = await ctx.storage.store(
      new Blob([bytes], { type: "image/" + meta.format }),
    );
    let storageId: Id<"_storage"> | undefined,
      keep = false;
    try {
      storageId = await ctx.storage.store(new Blob([normalized], { type: "image/webp" }));
      const result = await ctx.runMutation(internal.designs.register, {
        workspace,
        theme,
        name: name.trim(),
        fileName: fileName
          ?.split(/[\\\\/]/)
          .pop()
          ?.slice(0, 150),
        canvases: canvases ?? ["square", "portrait", "landscape"],
        layout: layout ?? "original",
        width: meta.autoOrient?.width ?? meta.width,
        height: meta.autoOrient?.height ?? meta.height,
        hash: hashBytes(normalized),
        storageId,
        originalStorageId,
        active: true,
      });
      keep = result.created;
      return result;
    } finally {
      if (!keep) {
        await ctx.storage.delete(originalStorageId);
        if (storageId) await ctx.storage.delete(storageId);
      }
    }
  },
});
