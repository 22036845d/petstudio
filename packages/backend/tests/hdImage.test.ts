import { expect, it } from "vitest";
import sharp from "sharp";
import { hdImage, MAIL_IMAGE_LIMIT } from "../convex/providers/hdImage";

it("keeps white margins, subject position and solid colours while increasing a soft edge's contrast", async () => {
  const w = 256,
    h = 192,
    buf = Buffer.alloc(w * h * 3, 255);
  for (let y = 32; y < 160; y++)
    for (let x = 32; x < 224; x++) {
      const t = Math.round(55 + 110 / (1 + Math.exp(-(x - 128) / 1.9)));
      const i = (y * w + x) * 3;
      buf[i] = t + 16;
      buf[i + 1] = t;
      buf[i + 2] = t - 17;
    }
  const png = await sharp(buf, { raw: { width: w, height: h, channels: 3 } })
    .png()
    .toBuffer();
  const hd = await hdImage(png, { width: 20, height: 20 });
  const ref = await sharp(png)
    .resize(3072, 3072, { fit: "contain", background: "white", kernel: "lanczos3" })
    .raw()
    .toBuffer();
  const pixels = await sharp(hd.jpeg).raw().toBuffer();
  const at = (b: Buffer, x: number, y: number) => [
    ...b.subarray((y * 3072 + x) * 3, (y * 3072 + x) * 3 + 3),
  ];
  expect([hd.width, hd.height]).toEqual([3072, 3072]);
  expect(hd.jpeg.length).toBeLessThan(MAIL_IMAGE_LIMIT);
  expect(at(pixels, 100, 100)).toEqual([255, 255, 255]);
  expect(at(pixels, 1536, 383)).toEqual([255, 255, 255]);
  for (const x of [950, 2030])
    for (let c = 0; c < 3; c++)
      expect(Math.abs(at(pixels, x, 1536)[c]! - at(ref, x, 1536)[c]!)).toBeLessThanOrEqual(2);
  const contrast = (b: Buffer) => at(b, 1562, 1536)[1]! - at(b, 1510, 1536)[1]!;
  expect(contrast(pixels)).toBeGreaterThan(contrast(ref));
  const centre = (b: Buffer) => {
    for (let x = 1450; x < 1620; x++) if (at(b, x, 1536)[1]! >= 110) return x;
    return 0;
  };
  expect(Math.abs(centre(pixels) - centre(ref))).toBeLessThanOrEqual(2);
});

it(
  "keeps a rectangular purchased aspect ratio, and fits a high-entropy image into one actual JPEG attachment",
  { timeout: 60000 },
  async () => {
    const w = 1200,
      h = 800,
      p = Buffer.alloc(w * h * 3);
    let state = 21;
    for (let i = 0; i < p.length; i++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      p[i] = state >>> 24;
    }
    const input = await sharp(p, { raw: { width: w, height: h, channels: 3 } })
      .png()
      .toBuffer();
    const hd = await hdImage(input, { width: 30, height: 20 });
    const m = await sharp(hd.jpeg).metadata();
    expect(m.format).toBe("jpeg");
    expect([m.width, m.height]).toEqual([hd.width, hd.height]);
    expect(Math.abs(hd.width / hd.height - 1.5)).toBeLessThan(0.002);
    expect(hd.jpeg.length).toBeLessThan(MAIL_IMAGE_LIMIT);
  },
);
