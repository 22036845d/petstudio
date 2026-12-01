"use node";
import sharp from "sharp";
import type { HeadGeometry, DesignLayout } from "@petstudio/domain";
export const PORTRAIT_EDGE = 1536;
type Tile = { input: Buffer; left: number; top: number };
type Rect = { left: number; top: number; width: number; height: number };
export type PortraitLabel = "A" | "B" | "C";
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Strip only connected neutral paper on the template. Pet RGB never enters this routine. */
async function paperLayer(bytes: Uint8Array) {
  const { data, info } = await sharp(Buffer.from(bytes), { limitInputPixels: 40000000 })
    .rotate()
    .resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const w = info.width,
    h = info.height,
    n = w * h,
    seen = new Uint8Array(n),
    queue = new Int32Array(n);
  let end = 0;
  const add = (p: number) => {
    if (seen[p]) return;
    seen[p] = 1;
    const i = p * 4,
      r = data[i]!,
      g = data[i + 1]!,
      b = data[i + 2]!;
    if (
      data[i + 3] === 0 ||
      (Math.min(r, g, b) >= 244 && Math.max(r, g, b) - Math.min(r, g, b) <= 9)
    ) {
      data[i + 3] = 0;
      queue[end++] = p;
    }
  };
  for (let x = 0; x < w; x++) {
    add(x);
    add((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    add(y * w);
    add(y * w + w - 1);
  }
  // A continuous floral border may enclose its own white paper center.
  add(Math.floor(h / 2) * w + Math.floor(w / 2));
  for (let i = 0; i < end; i++) {
    const p = queue[i]!,
      x = p % w;
    if (x > 0) add(p - 1);
    if (x < w - 1) add(p + 1);
    if (p >= w) add(p - w);
    if (p < n - w) add(p + w);
  }
  return { data, w, h };
}
function inkBounds(data: Buffer, w: number, h: number, from: number, to: number): Rect | null {
  let l = to,
    r = from - 1,
    t = h,
    b = -1;
  for (let y = 0; y < h; y++)
    for (let x = from; x < to; x++)
      if (data[(y * w + x) * 4 + 3]! > 16) {
        l = Math.min(l, x);
        r = Math.max(r, x);
        t = Math.min(t, y);
        b = Math.max(b, y);
      }
  return b < 0 ? null : { left: l, top: t, width: r - l + 1, height: b - t + 1 };
}
export async function templateLayer(bytes: Uint8Array, layout: DesignLayout, edge = PORTRAIT_EDGE) {
  const { data, w, h } = await paperLayer(bytes),
    raw = { width: w, height: h, channels: 4 as const };
  if (layout === "original") {
    return sharp(data, { raw })
      .resize(edge, edge, { fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 0 } })
      .png()
      .toBuffer();
  }
  const mid = Math.floor(w / 2);
  const left = inkBounds(data, w, h, 0, mid),
    right = inkBounds(data, w, h, mid, w);
  if (!left || !right)
    throw Error("圣诞上角模板缺少左侧或右侧装饰，请检查原始素材或改用保留原排版。");
  // An actual zero-ink seam is required: never split a continuous branch or hanging ornament.
  for (let y = 0; y < h; y++)
    if (data[(y * w + mid) * 4 + 3]! > 16)
      throw Error("两组装饰没有留出中缝，请选用「保留原排版」或上传独立角饰原件。");
  const scale = Math.min(
    ((h > w ? 0.94 : 1) * edge) / w,
    edge / Math.max(left.top + left.height, right.top + right.height),
  );
  const tiles: Tile[] = [];
  for (const [index, b] of [left, right].entries()) {
    const width = Math.max(1, Math.round(b.width * scale)),
      height = Math.max(1, Math.round(b.height * scale));
    tiles.push({
      input: await sharp(data, { raw })
        .extract(b)
        .resize(width, height, { fit: "fill" })
        .png()
        .toBuffer(),
      top: Math.min(edge - height, Math.round(b.top * scale)),
      left:
        index === 0
          ? Math.round(b.left * scale)
          : edge - width - Math.round((w - b.left - b.width) * scale),
    });
  }
  return sharp({
    create: {
      width: edge,
      height: edge,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 0 },
    },
  })
    .composite(tiles)
    .png()
    .toBuffer();
}
export function portraitFrame(
  w: number,
  h: number,
  g: HeadGeometry,
  label: PortraitLabel,
  dx = 0,
  dy = 0,
) {
  if (g.requestedFrame) {
    const q = g.requestedFrame,
      l = (q.left * w) / 1000,
      r = (q.right * w) / 1000,
      t = (q.top * h) / 1000,
      b = (q.bottom * h) / 1000;
    const side = Math.max(r - l, b - t) * { A: 1.07, B: 1.015, C: 1.135 }[label];
    return { left: (l + r - side) / 2, top: (t + b - side) / 2, side };
  }
  const b = g.head,
    l = (b.left * w) / 1000,
    r = (b.right * w) / 1000,
    t = (b.top * h) / 1000,
    chin = (b.bottom * h) / 1000;
  const standard = Math.max((chin - t) / 0.685, (r - l) / 0.785);
  // All variants end above the first legs. When very little chest is visible, lower the
  // subject in the white canvas instead of fabricating anatomy.
  const side = standard * { A: 1, B: 0.925, C: 1.083 }[label],
    margin = { A: 0.105, B: 0.085, C: 0.125 }[label];
  const top = Math.min(t - (margin + dy) * side, (g.chestEndY * h) / 1000 - side);
  const anchor = (0.74 * g.eyes.x * w) / 1000 + (0.26 * (l + r)) / 2;
  const left = clamp(anchor - (0.5 + dx) * side, r - 0.97 * side, l - 0.03 * side);
  return { left, top, side };
}
async function squareTile(
  input: Buffer,
  frame: { left: number; top: number; side: number },
  w: number,
  h: number,
  edge: number,
): Promise<Tile> {
  const x = clamp(Math.round(frame.left), 0, w - 1),
    y = clamp(Math.round(frame.top), 0, h - 1);
  const right = clamp(Math.round(frame.left + frame.side), x + 1, w),
    bottom = clamp(Math.round(frame.top + frame.side), y + 1, h);
  const left = clamp(Math.round(((x - frame.left) * edge) / frame.side), 0, edge - 1),
    top = clamp(Math.round(((y - frame.top) * edge) / frame.side), 0, edge - 1);
  const width = clamp(Math.round(((right - x) * edge) / frame.side), 1, edge - left),
    height = clamp(Math.round(((bottom - y) * edge) / frame.side), 1, edge - top);
  return {
    input: await sharp(input)
      .extract({ left: x, top: y, width: right - x, height: bottom - y })
      .resize(width, height, { fit: "fill" })
      .png()
      .toBuffer(),
    left,
    top,
  };
}
export async function renderHead(
  cutout: Buffer,
  decor: Buffer | undefined,
  g: HeadGeometry,
  label: PortraitLabel,
  edge = PORTRAIT_EDGE,
) {
  const meta = await sharp(cutout).metadata(),
    w = meta.width!,
    h = meta.height!;
  const pw = 240,
    ph = Math.max(1, Math.round((pw * h) / w)),
    petMask = await sharp(cutout)
      .extractChannel("alpha")
      .resize(pw, ph, { fit: "fill" })
      .raw()
      .toBuffer();
  if (!g.requestedFrame) {
    const left = clamp(Math.floor(((g.head.left - 70) * pw) / 1000), 0, pw - 1),
      right = clamp(Math.ceil(((g.head.right + 70) * pw) / 1000), left + 1, pw);
    const lo = clamp(
        Math.floor(((g.head.top - (g.head.bottom - g.head.top) * 0.2) * ph) / 1000),
        0,
        ph - 1,
      ),
      hi = Math.floor((g.eyes.y * ph) / 1000);
    for (let y = lo; y < hi; y++) {
      let count = 0;
      for (let x = left; x < right; x++) if (petMask[y * pw + x]! > 155) count++;
      if (count >= Math.max(2, (right - left) * 0.018)) {
        g = { ...g, head: { ...g.head, top: (y * 1000) / ph } };
        break;
      }
    }
  }
  let frame = portraitFrame(w, h, g, label);
  if (decor && !g.requestedFrame) {
    const sz = 96,
      { data: ink } = await sharp(decor)
        .ensureAlpha()
        .resize(sz, sz, { fit: "fill" })
        .raw()
        .toBuffer({ resolveWithObject: true });
    let best = Infinity;
    for (const dx of [0, -0.018, 0.018, -0.035, 0.035, -0.052, 0.052])
      for (const dy of [0, 0.012, 0.026, 0.038]) {
        const f = portraitFrame(w, h, g, label, dx, dy);
        let overlap = 0,
          total = 0;
        const covered = new Float64Array(64),
          mass = new Float64Array(64);
        for (let y = 0; y < sz; y++)
          for (let x = 0; x < sz; x++) {
            const i = (y * sz + x) * 4,
              weight = ink[i + 3]! / 255;
            if (weight < 0.1) continue;
            const sx = Math.floor(((f.left + ((x + 0.5) * f.side) / sz) * pw) / w),
              sy = Math.floor(((f.top + ((y + 0.5) * f.side) / sz) * ph) / h);
            const importance = weight * (1 + Math.min(1, Math.max(0, ink[i]! - ink[i + 1]!) / 80));
            const occ = sx >= 0 && sx < pw && sy >= 0 && sy < ph ? petMask[sy * pw + sx]! / 255 : 0;
            const bin = Math.floor((y * 8) / sz) * 8 + Math.floor((x * 8) / sz);
            mass[bin] = mass[bin]! + importance;
            covered[bin] = covered[bin]! + occ * importance;
            total += importance;
            overlap += importance * occ;
          }
        let local = 0;
        for (let i = 0; i < mass.length; i++)
          if (mass[i]! > 12) local += (covered[i]! / mass[i]!) ** 3;
        const cost =
          (0.55 * overlap) / Math.max(total, 1) + 0.48 * local + 0.65 * Math.abs(dx) + 0.32 * dy;
        if (cost < best) {
          best = cost;
          frame = f;
        }
      }
  }
  const pet = await squareTile(cutout, frame, w, h, edge),
    overlays: Tile[] = [];
  if (decor) overlays.push({ input: decor, left: 0, top: 0 });
  overlays.push(pet);
  const png = await sharp({
    create: { width: edge, height: edge, channels: 3, background: "#ffffff" },
  })
    .composite(overlays)
    .png()
    .toBuffer();
  return { png, frame };
}
