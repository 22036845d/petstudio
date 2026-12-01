"use node";
import sharp from "sharp";
import type { Spec } from "@petstudio/domain";

// Keep chroma fixed and bound local luminance gain. Fully white and black pixels
// stay at the endpoints. The local envelope limits overshoot along fur and ornaments.
async function clarify(rgb: Buffer, width: number, height: number) {
  const light = Buffer.allocUnsafe(width * height);
  for (let p = 0, i = 0; p < light.length; p++, i += 3) {
    light[p] = (77 * rgb[i]! + 150 * rgb[i + 1]! + 29 * rgb[i + 2]! + 128) >> 8;
  }
  const smooth = await sharp(light, { raw: { width, height, channels: 1 } })
    .blur(1.65)
    .greyscale()
    .raw()
    .toBuffer();
  const radius = 3;
  for (let y = radius; y < height - radius; y++) {
    for (let x = radius; x < width - radius; x++) {
      const p = y * width + x,
        mid = light[p]!,
        residual = mid - smooth[p]!;
      if (Math.abs(residual) <= 1) continue;
      const north = light[p - radius * width]!,
        south = light[p + radius * width]!,
        west = light[p - radius]!,
        east = light[p + radius]!;
      if (north === mid && south === mid && west === mid && east === mid) continue;
      const i = 3 * p,
        r = rgb[i]!,
        g = rgb[i + 1]!,
        b = rgb[i + 2]!;
      const lo = Math.max(
        -8,
        -Math.min(r, g, b),
        Math.min(mid, north, south, west, east) - mid - 2,
      );
      const hi = Math.min(
        8,
        255 - Math.max(r, g, b),
        Math.max(mid, north, south, west, east) - mid + 2,
      );
      const delta = Math.min(hi, Math.max(lo, Math.round(0.9 * residual)));
      rgb[i] = r + delta;
      rgb[i + 1] = g + delta;
      rgb[i + 2] = b + delta;
    }
  }
}

export const HD_PROFILE = "luminance-hd-v1" as const;
export const MAIL_IMAGE_LIMIT = 2_900_000;
export async function hdImage(input: Uint8Array, spec: Pick<Spec, "width" | "height">) {
  const { data, info } = await sharp(Buffer.from(input), { limitInputPixels: 40_000_000 })
    .rotate()
    .flatten({ background: "white" })
    .resize({ width: 3072, height: 3072, fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  await clarify(data, info.width, info.height);
  const side = Math.max(spec.width, spec.height);
  for (const edge of [3072, 2560, 2048, 1600]) {
    const width = Math.max(1, Math.round((edge * spec.width) / side)),
      height = Math.max(1, Math.round((edge * spec.height) / side));
    const output = sharp(data, {
      raw: { width: info.width, height: info.height, channels: 3 },
    }).resize(width, height, { fit: "contain", background: "white", kernel: "lanczos3" });
    for (const quality of [94, 87, 80]) {
      const jpeg = await output.clone().jpeg({ quality, chromaSubsampling: "4:4:4" }).toBuffer();
      if (jpeg.length < MAIL_IMAGE_LIMIT) return { jpeg, width, height };
    }
  }
  throw Error("高清构图超过邮件附件上限");
}
