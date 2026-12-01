import { describe, expect, it } from "vitest";
import sharp from "sharp";
import type { HeadGeometry } from "@petstudio/domain";
import { portraitFrame, renderHead, templateLayer } from "../convex/providers/headRender";

const geometry: HeadGeometry = {
  head: { left: 250, top: 140, right: 720, bottom: 550 },
  eyes: { x: 479, y: 320 },
  chestEndY: 862,
  frontOutline: [],
  exclusions: [],
  requestedFrame: null,
  frameQuote: null,
};
async function tiled(
  width: number,
  height: number,
  tiles: { left: number; top: number; width: number; height: number; color: string }[],
  clear = false,
) {
  const layers = await Promise.all(
    tiles.map(async (t) => ({
      input: await sharp({
        create: { width: t.width, height: t.height, channels: 4, background: t.color },
      })
        .png()
        .toBuffer(),
      left: t.left,
      top: t.top,
    })),
  );
  return sharp({
    create: {
      width,
      height,
      channels: 4,
      background: clear ? { r: 0, g: 0, b: 0, alpha: 0 } : "#fff",
    },
  })
    .composite(layers)
    .png()
    .toBuffer();
}
async function pixel(png: Buffer, x: number, y: number) {
  return [
    ...(await sharp(png)
      .extract({ left: x, top: y, width: 1, height: 1 })
      .ensureAlpha()
      .raw()
      .toBuffer()),
  ];
}
describe("source-layer portrait compositor", () => {
  it("frames three different eye-centred views with both ears inside and above the legs", () => {
    const frames = (["A", "B", "C"] as const).map((l) => portraitFrame(1000, 1000, geometry, l));
    expect(frames[1]!.side).toBeLessThan(frames[0]!.side);
    expect(frames[2]!.side).toBeGreaterThan(frames[0]!.side);
    for (const f of frames) {
      expect(f.top).toBeLessThan(140);
      expect(f.left).toBeLessThan(250);
      expect(f.left + f.side).toBeGreaterThan(720);
      expect(f.top + f.side).toBeLessThanOrEqual(862.001);
    }
  });
  it("keeps the customer's explicitly requested area visible even where it extends beyond the default headshot", () => {
    const requested = { left: 75, top: 85, right: 865, bottom: 960 };
    for (const label of ["A", "B", "C"] as const) {
      const f = portraitFrame(
        1000,
        1000,
        { ...geometry, requestedFrame: requested, frameQuote: "include the whole body" },
        label,
      );
      expect(f.left).toBeLessThan(75);
      expect(f.top).toBeLessThan(85);
      expect(f.left + f.side).toBeGreaterThan(865);
      expect(f.top + f.side).toBeGreaterThan(960);
    }
  });
  it("moves portrait-format corner groups without flattening or chopping off the dangling ornament", async () => {
    const src = await tiled(100, 150, [
      { left: 0, top: 0, width: 18, height: 26, color: "#ff0000" },
      { left: 80, top: 0, width: 20, height: 37, color: "#0000ff" },
    ]);
    const layer = await templateLayer(src, "topCorners", 100);
    expect(await pixel(layer, 8, 20)).toEqual([255, 0, 0, 255]);
    expect(await pixel(layer, 93, 32)).toEqual([0, 0, 255, 255]);
    expect((await pixel(layer, 50, 8))[3]).toBe(0);
    expect((await pixel(layer, 92, 40))[3]).toBe(0);
  });
  it("retains original floral positions including the lower edge, and preserves opaque foreground RGB over the design", async () => {
    const src = await tiled(100, 100, [
      { left: 1, top: 75, width: 12, height: 20, color: "#00aa66" },
      { left: 34, top: 34, width: 38, height: 38, color: "#ff0000" },
    ]);
    const floral = await templateLayer(src, "original", 100);
    expect(await pixel(floral, 5, 86)).toEqual([0, 170, 102, 255]);
    expect((await pixel(floral, 5, 12))[3]).toBe(0);
    const foreground = await tiled(
      200,
      200,
      [{ left: 50, top: 28, width: 94, height: 130, color: "#263040" }],
      true,
    );
    const results = await Promise.all(
      (["A", "B", "C"] as const).map((l) => renderHead(foreground, floral, geometry, l, 100)),
    );
    expect(new Set(results.map((r) => r.png.toString("base64"))).size).toBe(3);
    for (const r of results) {
      expect(await pixel(r.png, 50, 50)).toEqual([38, 48, 64, 255]);
      expect(await pixel(r.png, 99, 99)).toEqual([255, 255, 255, 255]);
      expect(await pixel(r.png, 5, 86)).toEqual([0, 170, 102, 255]);
    }
  });
  it("rejects a two-corner setting if it would slice a continuous motif", async () => {
    const src = await tiled(100, 150, [
      { left: 0, top: 3, width: 100, height: 14, color: "#127744" },
    ]);
    await expect(templateLayer(src, "topCorners", 100)).rejects.toThrow("中缝");
  });
});

it("trims only the localized overlap and preserves the ear on the same side", async () => {
  const { confineTrim } = await import("../convex/providers/headMatte");
  const original = Buffer.alloc(80 * 80, 255),
    trimmed = Buffer.alloc(80 * 80, 0);
  await confineTrim(
    trimmed,
    original,
    80,
    80,
    [
      [
        { x: 0, y: 58 },
        { x: 30, y: 58 },
        { x: 30, y: 79 },
        { x: 0, y: 79 },
      ],
    ],
    2,
  );
  expect(trimmed[15 * 80 + 10]).toBe(255);
  expect(trimmed[69 * 80 + 15]).toBe(0);
  expect(trimmed[71 * 80 + 64]).toBe(255);
});
