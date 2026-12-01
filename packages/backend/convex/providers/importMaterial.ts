"use node";
import sharp from "sharp";
import { emailKey, hashBytes, normalizeSpec, usablePhoto } from "@petstudio/domain";
import type { ActionCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import type { ShopOrder } from "./shopify";

export async function storeOrder(
  ctx: ActionCtx,
  workspace: string,
  shop: string,
  order: ShopOrder,
  testCopy = false,
): Promise<Id<"orders">> {
  return await ctx.runMutation(internal.pipeline.upsertOrder, {
    order: {
      workspace,
      shop,
      externalId: order.id,
      number: order.name,
      customerEmail: testCopy ? "" : emailKey(order.email ?? ""),
      note: testCopy ? "" : (order.note ?? ""),
      updatedAt: Date.parse(order.updatedAt),
      status: order.email || testCopy ? "waiting" : "error",
      ...(!order.email && !testCopy ? { error: "Shopify 订单没有顾客邮箱，不能可靠关联来信" } : {}),
    },
    items: order.lineItems.nodes.map((item) => ({
      lineItemId: item.id,
      quantity: item.quantity,
      title: item.title,
      rawOptions: JSON.stringify({
        variant: item.variantTitle,
        attributes: testCopy
          ? item.customAttributes.filter((a) =>
              /^(?:pets?|people|glass garden|garden|glass christmas|christmas|halloween|birthday|theme|decoration|size)$/i.test(
                a.key.trim(),
              ),
            )
          : item.customAttributes,
        options: item.variant?.selectedOptions,
      }),
      spec: normalizeSpec(item),
    })),
  });
}

type Photo = { name: string; contentType: string; size: number; inline: boolean };
export function shouldLoadPhoto(photo: Photo) {
  if (/^image\//i.test(photo.contentType) && photo.size > 20 * 1024 * 1024)
    throw Error("相关照片超过 20 MiB，未继续生成");
  if (/^image\/(heic|heif)/i.test(photo.contentType))
    throw Error("相关照片为 HEIC/HEIF，请转换为 JPEG 或 PNG 后重新同步");
  return usablePhoto(photo);
}

export async function storePhoto(
  ctx: ActionCtx,
  workspace: string,
  orderId: Id<"orders">,
  messageId: Id<"messages">,
  attachmentId: string,
  meta: Photo,
  input: Uint8Array,
) {
  if (!shouldLoadPhoto({ ...meta, size: input.length })) return;
  const bytes = Buffer.from(input);
  let dimensions;
  try {
    dimensions = await sharp(bytes, { limitInputPixels: 40_000_000 }).metadata();
  } catch {
    throw Error("相关照片无法解码，未继续生成");
  }
  if (
    !usablePhoto({
      ...meta,
      size: bytes.length,
      width: dimensions.width,
      height: dimensions.height,
    })
  )
    return;
  const preview = await sharp(bytes, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize({ width: 1400, height: 1400, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
  const storageId = await ctx.storage.store(
    new Blob([new Uint8Array(bytes)], { type: meta.contentType }),
  );
  let previewId: Id<"_storage"> | undefined;
  let used = false;
  try {
    previewId = await ctx.storage.store(
      new Blob([new Uint8Array(preview)], { type: "image/jpeg" }),
    );
    const r = await ctx.runMutation(internal.pipeline.attachAsset, {
      workspace,
      orderId,
      storageId,
      previewId,
      hash: hashBytes(bytes),
      name: meta.name,
      contentType: meta.contentType,
      size: bytes.length,
      width: dimensions.width!,
      height: dimensions.height!,
      sources: [{ messageId, attachmentId }],
    });
    used = r.used;
  } finally {
    if (!used) {
      await ctx.storage.delete(storageId);
      if (previewId) await ctx.storage.delete(previewId);
    }
  }
}
