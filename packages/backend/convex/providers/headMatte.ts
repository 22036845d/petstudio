"use node";
import sharp from "sharp";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import * as ort from "onnxruntime-web/wasm";
import type { HeadGeometry } from "@petstudio/domain";

export const MATTE_ENGINE = "u2netp-320/ort-wasm-1.22.0";
export const MATTE_RESOURCES = {
  weights: {
    url: "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx",
    sha: "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8",
  },
} as const;
let cached: Promise<ort.InferenceSession> | undefined;
export function matteSession(load: () => Promise<Uint8Array>) {
  if (!cached)
    cached = (async () => {
      const weights = await load();
      const dist = dirname(createRequire(import.meta.url).resolve("onnxruntime-web/wasm"));
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.wasmPaths = {
        mjs: pathToFileURL(join(dist, "ort-wasm-simd-threaded.mjs")).href,
        wasm: pathToFileURL(join(dist, "ort-wasm-simd-threaded.wasm")).href,
      };
      return ort.InferenceSession.create(weights, {
        executionProviders: ["wasm"],
        graphOptimizationLevel: "all",
      });
    })().catch((err: unknown) => {
      cached = undefined;
      throw err;
    });
  return cached;
}
const SIZE = 320;
export async function predictMatte(session: ort.InferenceSession, rgb: Buffer) {
  const n = SIZE * SIZE,
    tensor = new Float32Array(3 * n);
  let max = 1;
  for (const v of rgb) if (v > max) max = v;
  const mean = [0.485, 0.456, 0.406],
    std = [0.229, 0.224, 0.225];
  for (let c = 0; c < 3; c++)
    for (let i = 0; i < n; i++) tensor[c * n + i] = (rgb[i * 3 + c]! / max - mean[c]!) / std[c]!;
  const input = new ort.Tensor("float32", tensor, [1, 3, SIZE, SIZE]),
    outName = session.outputNames[0]!;
  try {
    const out = await session.run({ [session.inputNames[0]!]: input }, [outName]),
      bitmap = out[outName]!;
    try {
      const scores = bitmap.data as Float32Array;
      let lo = Infinity,
        hi = -Infinity;
      for (const v of scores) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      if (!(hi > lo + 0.05)) throw Error("主照片前景无法可靠分离。");
      return Float32Array.from(scores, (v) => (v - lo) / (hi - lo));
    } finally {
      bitmap.dispose();
    }
  } finally {
    input.dispose();
  }
}
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** Jointly upsample the matte against the original colours. Only alpha is changed. */
function edgeAlpha(data: Buffer, low: Buffer, score: Float32Array, w: number, h: number) {
  const alpha = Buffer.alloc(w * h),
    colorWeight = Array.from({ length: 4096 }, (_, n) => Math.exp((-n * 48) / (2 * 28 * 28)));
  for (let y = 0; y < h; y++) {
    const sy = ((y + 0.5) * SIZE) / h - 0.5,
      iy = clamp(Math.round(sy), 0, SIZE - 1);
    for (let x = 0; x < w; x++) {
      const sx = ((x + 0.5) * SIZE) / w - 0.5,
        ix = clamp(Math.round(sx), 0, SIZE - 1),
        i = y * w + x;
      let p = score[iy * SIZE + ix]!;
      if (p > 0.012 && p < 0.985) {
        let a = 0,
          weights = 0;
        for (let yy = Math.max(0, iy - 2); yy <= Math.min(SIZE - 1, iy + 2); yy++)
          for (let xx = Math.max(0, ix - 2); xx <= Math.min(SIZE - 1, ix + 2); xx++) {
            const j = yy * SIZE + xx,
              dr = data[i * 3]! - low[j * 3]!,
              dg = data[i * 3 + 1]! - low[j * 3 + 1]!,
              db = data[i * 3 + 2]! - low[j * 3 + 2]!;
            const weight =
              (0.00001 +
                colorWeight[Math.min(4095, Math.floor((dr * dr + dg * dg + db * db) / 48))]!) /
              (1 + (xx - sx) ** 2 + (yy - sy) ** 2);
            a += weight * score[j]!;
            weights += weight;
          }
        p = a / weights;
      }
      const f = clamp((p - 0.17) / 0.66, 0, 1);
      alpha[i] = Math.round(255 * f * f * (3 - 2 * f));
    }
  }
  return alpha;
}
type XY = { x: number; y: number };
/** Locate the front-ruff / rear-body junction in original pixels. Restrict the trim to the
 * identified side; both ear crests, the valley between the ears and the face retain their matte. */
function trimRear(
  alpha: Buffer,
  rgb: Buffer,
  w: number,
  h: number,
  points: XY[],
  side: string,
  headWidth: number,
  lastY: number,
  eyeY: number,
  chinY: number,
) {
  const sign = side === "left" ? 1 : -1;
  const minY = Math.max(0, Math.floor(Math.min(...points.map((p) => p.y)))),
    maxY = Math.min(h - 1, Math.ceil(lastY));
  const delta = 3,
    search = Math.max(8, Math.ceil(headWidth * 0.105)),
    width = 2 * search + 1;
  const rows: { y: number; prior: number }[] = [];
  for (let y = minY; y <= maxY; y += delta) {
    const hits: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i]!,
        b = points[(i + 1) % points.length]!;
      if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y))
        hits.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
    }
    if (hits.length)
      rows.push({ y, prior: Math.round(side === "left" ? Math.min(...hits) : Math.max(...hits)) });
  }
  if (rows.length < 2) return;
  const links = new Int16Array(rows.length * width);
  let previous = new Float64Array(width);
  for (let j = 0; j < rows.length; j++) {
    const row = rows[j]!,
      next = new Float64Array(width);
    for (let k = 0; k < width; k++) {
      const x = row.prior + k - search,
        px = (v: number) => row.y * w + clamp(Math.round(v), 0, w - 1);
      const a = px(x + sign * 4),
        b = px(x - sign * 4),
        sample = px(row.prior + sign * headWidth * 0.135),
        fg = alpha[a]! / 255,
        bg = alpha[b]! / 255;
      let colour = 0;
      for (let c = 0; c < 3; c++) colour += (rgb[a * 3 + c]! - rgb[b * 3 + c]!) ** 2;
      let directional = 0;
      if (row.y > chinY) {
        let inner = 0,
          outer = 0;
        for (let c = 0; c < 3; c++) {
          inner += (rgb[a * 3 + c]! - rgb[sample * 3 + c]!) ** 2;
          outer += (rgb[b * 3 + c]! - rgb[sample * 3 + c]!) ** 2;
        }
        directional = clamp((Math.sqrt(outer) - Math.sqrt(inner)) / 135, -1, 1);
      }
      const energy =
        (0.46 * Math.abs(k - search)) / search +
        1.5 * (1 - fg) -
        1.8 * (fg - bg) -
        0.6 * Math.min(1.4, Math.sqrt(colour) / 125) -
        0.9 * directional;
      if (j === 0) {
        next[k] = energy;
        continue;
      }
      const last = rows[j - 1]!,
        center = clamp(k + row.prior - last.prior, 0, width - 1);
      let best = Infinity,
        bestK = center;
      for (let m = Math.max(0, center - 9); m <= Math.min(width - 1, center + 9); m++) {
        const score = previous[m]! + 0.055 * Math.abs(last.prior + m - (row.prior + k));
        if (score < best) {
          best = score;
          bestK = m;
        }
      }
      next[k] = energy + best;
      links[j * width + k] = bestK;
    }
    previous = next;
  }
  let k = 0;
  for (let i = 1; i < width; i++) if (previous[i]! < previous[k]!) k = i;
  const path = new Float64Array(rows.length);
  for (let j = rows.length - 1; j >= 0; j--) {
    path[j] = rows[j]!.prior + k - search;
    if (j > 0) k = links[j * width + k]!;
  }
  const smooth = Float64Array.from(path, (_, i) => {
    let v = 0,
      sum = 0;
    const sigma = Math.max(2, (headWidth * 0.023) / delta),
      extent = Math.ceil(sigma * 2.8);
    for (let j = Math.max(0, i - extent); j <= Math.min(path.length - 1, i + extent); j++) {
      const wt = Math.exp(-0.5 * ((j - i) / sigma) ** 2);
      v += wt * path[j]!;
      sum += wt;
    }
    return v / sum;
  });
  const feather = clamp(headWidth * 0.009, 2.5, 8);
  for (let y = 0, j = 0; y < h; y++) {
    while (j + 1 < rows.length && rows[j + 1]!.y <= y) j++;
    // Extend the outer side through the top/bottom only; never flatten the ear contour horizontally.
    const n = Math.min(j + 1, rows.length - 1),
      f = clamp((y - rows[j]!.y) / Math.max(1, rows[n]!.y - rows[j]!.y), 0, 1);
    const cheekRoom = headWidth * 0.034 * Math.exp(-1 * ((y - eyeY) / (headWidth * 0.38)) ** 2);
    const x0 = smooth[j]! * (1 - f) + smooth[n]! * f - sign * cheekRoom;
    for (let x = 0; x < w; x++) {
      const t = clamp((sign * (x - x0) + feather) / (2 * feather), 0, 1);
      if (t < 1) {
        const i = y * w + x;
        alpha[i] = Math.round(alpha[i]! * t * t * (3 - 2 * t));
      }
    }
  }
}
// An excluded tail or second pet may touch only one corner. Preserve foreground on the
// rest of that side, including the ear, cheek and chest away from the measured polygons.
export async function confineTrim(
  alpha: Buffer,
  before: Buffer,
  width: number,
  height: number,
  polygons: XY[][],
  fringe: number,
) {
  const shapes = polygons
    .map((points) => '<polygon points="' + points.map((p) => p.x + "," + p.y).join(" ") + '" />')
    .join("");
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    width +
    '" height="' +
    height +
    '"><g fill="white" stroke="white" stroke-linejoin="round" stroke-width="' +
    2 * fringe +
    '">' +
    shapes +
    "</g></svg>";
  const coverage = await sharp(Buffer.from(svg))
    .blur(Math.max(0.4, fringe * 0.3))
    .extractChannel("alpha")
    .raw()
    .toBuffer();
  for (let i = 0; i < alpha.length; i++)
    alpha[i] = Math.round(before[i]! + ((alpha[i]! - before[i]!) * coverage[i]!) / 255);
}
/** Keep the component containing the face and its antialiased fringe, discarding detached room objects. */
function keepFaceComponent(alpha: Buffer, w: number, h: number, eyeX: number, eyeY: number) {
  const n = w * h,
    seen = new Uint8Array(n),
    stack = new Int32Array(n);
  let end = 0;
  const add = (p: number) => {
    if (!seen[p] && alpha[p]! > 3) {
      seen[p] = 1;
      stack[end++] = p;
    }
  };
  add(clamp(Math.round(eyeY), 0, h - 1) * w + clamp(Math.round(eyeX), 0, w - 1));
  if (!end) throw Error("主照片面部未出现在前景中。");
  for (let i = 0; i < end; i++) {
    const p = stack[i]!,
      x = p % w;
    if (x) add(p - 1);
    if (x < w - 1) add(p + 1);
    if (p >= w) add(p - w);
    if (p < n - w) add(p + w);
  }
  for (let i = 0; i < n; i++) if (!seen[i]) alpha[i] = 0;
}
export async function extractPet(
  source: Uint8Array,
  g: HeadGeometry,
  session: ort.InferenceSession,
  keepOutline?: XY[],
) {
  const { data, info } = await sharp(Buffer.from(source), { limitInputPixels: 40000000 })
    .rotate()
    .flatten({ background: "white" })
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const w = info.width,
    h = info.height,
    hw = ((g.head.right - g.head.left) * w) / 1000,
    hh = ((g.head.bottom - g.head.top) * h) / 1000;
  const wideFrame = g.requestedFrame && g.requestedFrame.bottom > g.chestEndY;
  const left = wideFrame ? 0 : Math.max(0, Math.floor((g.head.left * w) / 1000 - 0.32 * hw)),
    top = wideFrame ? 0 : Math.max(0, Math.floor((g.head.top * h) / 1000 - 0.28 * hh));
  const right = wideFrame ? w : Math.min(w, Math.ceil((g.head.right * w) / 1000 + 0.32 * hw)),
    bottom = wideFrame ? h : Math.min(h, Math.ceil((g.chestEndY * h) / 1000 + 0.28 * hh));
  const width = right - left,
    height = bottom - top;
  const crop = await sharp(data, { raw: { width: w, height: h, channels: 3 } })
    .extract({ left, top, width, height })
    .raw()
    .toBuffer();
  const low = await sharp(crop, { raw: { width, height, channels: 3 } })
    .resize(SIZE, SIZE, { fit: "fill" })
    .raw()
    .toBuffer();
  const alpha = edgeAlpha(crop, low, await predictMatte(session, low), width, height);
  if (keepOutline) {
    const points = keepOutline
      .map((p) => (p.x * w) / 1000 - left + "," + ((p.y * h) / 1000 - top))
      .join(" ");
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      width +
      '" height="' +
      height +
      '"><polygon points="' +
      points +
      '" fill="white"/></svg>';
    const inside = await sharp(Buffer.from(svg))
      .blur(Math.max(0.7, hw * 0.0018))
      .extractChannel("alpha")
      .raw()
      .toBuffer();
    for (let i = 0; i < alpha.length; i++) alpha[i] = Math.round((alpha[i]! * inside[i]!) / 255);
  } else if (!wideFrame && g.frontOutline.length >= 8) {
    const outline = g.frontOutline.map((p) => ({
      x: (p.x * w) / 1000 - left,
      y: (p.y * h) / 1000 - top,
    }));
    for (const side of ["left", "right"]) {
      const regions = g.exclusions.filter(
        (r) =>
          (r.points.reduce((v, p) => v + p.x, 0) / r.points.length < g.eyes.x
            ? "left"
            : "right") === side,
      );
      if (!regions.length) continue;
      const before = Buffer.from(alpha);
      trimRear(
        alpha,
        crop,
        width,
        height,
        outline,
        side,
        hw,
        (g.chestEndY * h) / 1000 - top,
        (g.eyes.y * h) / 1000 - top,
        (g.head.bottom * h) / 1000 - top,
      );
      const polygons = regions.map((r) =>
        r.points.map((p) => ({ x: (p.x * w) / 1000 - left, y: (p.y * h) / 1000 - top })),
      );
      await confineTrim(alpha, before, width, height, polygons, Math.max(3, hw * 0.018));
    }
  }
  keepFaceComponent(
    alpha,
    width,
    height,
    (g.eyes.x * w) / 1000 - left,
    (g.eyes.y * h) / 1000 - top,
  );
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x,
        d = ((y + top) * w + x + left) * 4;
      rgba[d] = crop[i * 3]!;
      rgba[d + 1] = crop[i * 3 + 1]!;
      rgba[d + 2] = crop[i * 3 + 2]!;
      rgba[d + 3] = alpha[i]!;
    }
  const eyeX = clamp(Math.round((g.eyes.x * w) / 1000), 0, w - 1),
    eyeY = clamp(Math.round((g.eyes.y * h) / 1000), 0, h - 1);
  if (rgba[(eyeY * w + eyeX) * 4 + 3]! < 190) throw Error("主照片面部前景未能保留，已停止生成。");
  return sharp(rgba, { raw: { width: w, height: h, channels: 4 } })
    .png()
    .toBuffer();
}
