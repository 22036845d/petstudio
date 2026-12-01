"use node";
import { v, ConvexError } from "convex/values";
import sharp from "sharp";
import { hashBytes } from "@petstudio/domain";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { portraitEngine } from "./providers/portraitEngine";
export const warmEngine = internalAction({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    await portraitEngine(ctx);
    return true;
  },
});
export const create = action({
  args: {
    title: v.string(),
    fileName: v.string(),
    photo: v.bytes(),
    theme: v.union(v.literal("plain"), v.literal("christmas"), v.literal("garden")),
    designId: v.optional(v.id("designs")),
    notes: v.string(),
  },
  returns: v.id("artworks"),
  handler: async (ctx, a): Promise<Id<"artworks">> => {
    await ctx.runQuery(internal.designs.session, {});
    if (
      !a.title.trim() ||
      a.title.length > 100 ||
      !a.fileName.trim() ||
      a.fileName.length > 160 ||
      a.notes.length > 12000 ||
      a.photo.byteLength > 4 * 1024 * 1024
    )
      throw new ConvexError({
        code: "INVALID_INPUT",
        message: "请提供私有试构图的名称和 4 MiB 以内的宠物原照。",
      });
    const input = sharp(Buffer.from(a.photo), { limitInputPixels: 40000000 }),
      m = await input.metadata();
    if (
      !["jpeg", "png", "webp"].includes(m.format ?? "") ||
      Math.min(m.width ?? 0, m.height ?? 0) < 80
    )
      throw new ConvexError({
        code: "INVALID_PHOTO",
        message: "宠物原照须为可读取的 JPEG、PNG 或 WebP。",
      });
    const preview = await input
      .rotate()
      .resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();
    const stored: Id<"_storage">[] = [];
    let keep = false;
    try {
      const contentType = "image/" + m.format,
        storageId = await ctx.storage.store(new Blob([a.photo], { type: contentType }));
      stored.push(storageId);
      const previewId = await ctx.storage.store(
        new Blob([new Uint8Array(preview)], { type: "image/jpeg" }),
      );
      stored.push(previewId);
      const result: { artworkId: Id<"artworks">; created: boolean } = await ctx.runMutation(
        internal.samples.register,
        {
          title: a.title.trim(),
          name: a.fileName,
          theme: a.theme,
          designId: a.designId,
          notes: a.notes,
          digest: hashBytes(new Uint8Array(a.photo)),
          storageId,
          previewId,
          size: a.photo.byteLength,
          width: m.width!,
          height: m.height!,
          contentType,
        },
      );
      keep = result.created;
      return result.artworkId;
    } finally {
      if (!keep) await Promise.all(stored.map((id) => ctx.storage.delete(id)));
    }
  },
});
