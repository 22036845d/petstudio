"use node";
import sharp from "sharp";
export type Reference = { id: string; bytes: Uint8Array; name: string; contentType: string };
export async function contactSheet(refs: Reference[], labels: string[]): Promise<Buffer> {
  const columns = Math.min(4, refs.length),
    tile = 384;
  const overlays = await Promise.all(
    refs.map(async (ref, i) => {
      const photo = await sharp(Buffer.from(ref.bytes))
        .rotate()
        .flatten({ background: "white" })
        .resize(tile, 340, { fit: "contain", background: "white" })
        .jpeg({ quality: 88 })
        .toBuffer();
      // Labels are server-assigned indices. Original file names never enter the SVG.
      const label = Buffer.from(
        '<svg width="384" height="44"><rect width="384" height="44" fill="white"/><text x="8" y="28" font-size="18">' +
          labels[i] +
          "</text></svg>",
      );
      const left = (i % columns) * tile,
        top = Math.floor(i / columns) * tile;
      return [
        { input: photo, left, top },
        { input: label, left, top: top + 340 },
      ];
    }),
  );
  return sharp({
    create: {
      width: columns * tile,
      height: Math.ceil(refs.length / columns) * tile,
      channels: 3,
      background: "white",
    },
  })
    .composite(overlays.flat())
    .jpeg({ quality: 89 })
    .toBuffer();
}
export async function sheetsFor(refs: Reference[], prefix: "PHOTO" | "DESIGN") {
  const urls: string[] = [];
  for (let start = 0; start < refs.length; start += 8) {
    const group = refs.slice(start, start + 8);
    const bytes = await contactSheet(
      group,
      group.map((_, i) => prefix + " " + (i + start + 1)),
    );
    urls.push("data:image/jpeg;base64," + bytes.toString("base64"));
  }
  return urls;
}
export async function identityInput(ref: Reference, soft: boolean): Promise<Buffer> {
  const original = sharp(Buffer.from(ref.bytes)).rotate();
  if (!soft)
    return original
      .resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
  const m = await original.metadata(),
    longest = Math.max(m.width ?? 1, m.height ?? 1);
  const target = Math.min(2000, longest < 1200 ? longest * 2 : longest);
  // Sharp sharpens luminance; restrained gain avoids recolouring fur or skin.
  return original
    .resize({ width: target, height: target, fit: "inside", kernel: "lanczos3" })
    .sharpen({ sigma: 0.7, m1: 0.35, m2: 0.9, x1: 2, y2: 3, y3: 4 })
    .png()
    .toBuffer();
}
export async function onPureWhite(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const source = sharp(Buffer.from(bytes)),
    meta = await source.metadata();
  if (!meta.hasAlpha) throw Error("模型没有返回透明前景，未将非白底结果标为完成。");
  const alpha = await source.clone().extractChannel("alpha").raw().toBuffer();
  let clear = 0,
    solid = 0;
  for (const a of alpha) {
    if (a === 0) clear++;
    if (a >= 200) solid++;
  }
  if (clear === 0 || solid === 0) throw Error("模型返回的前景透明度异常，未交付空白或不透明背景。");
  return new Uint8Array(
    await source
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .toColourspace("srgb")
      .png()
      .toBuffer(),
  );
}
