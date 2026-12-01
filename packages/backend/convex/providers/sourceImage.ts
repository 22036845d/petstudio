"use node";
// Adapted from decorate-with-convex/convex/generate/lib.ts, Mike Cann, MIT (2025).
// PetStudio keeps originals private and normalizes references without overwriting them.
import sharp from "sharp";
// Leave the Node action memory budget for foreground inference and encoded originals.
sharp.cache(false);
sharp.concurrency(1);
import type { ActionCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
export async function loadSourceImage(
  ctx: Pick<ActionCtx, "storage">,
  storageId: Id<"_storage">,
  maxEdge = 2000,
): Promise<Buffer> {
  const blob = await ctx.storage.get(storageId);
  if (!blob || blob.size > 20 * 1024 * 1024) throw Error("原图缺失或超过 20 MiB，未静默忽略该照片");
  return sharp(Buffer.from(await blob.arrayBuffer()), { limitInputPixels: 40_000_000, pages: 1 })
    .rotate()
    .resize(maxEdge, maxEdge, { fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer();
}
