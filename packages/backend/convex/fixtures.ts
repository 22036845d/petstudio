"use node";
import sharp from "sharp";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
export const seed = internalAction({
  args: {},
  returns: v.id("artworks"),
  handler: async (ctx): Promise<Id<"artworks">> => {
    if (process.env.ENABLE_TEST_FIXTURES !== "true") throw Error("合成测试数据未启用");
    const files: Id<"_storage">[] = [];
    for (let i = 0; i < 4; i++) {
      const x = [450, 450, 400, 520][i]!,
        scale = [1, 1, 0.85, 1.1][i]!;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><rect width="900" height="600" fill="#f2efdf"/><text x="450" y="50" text-anchor="middle" font-family="sans-serif" font-size="18" fill="#8b9278">SYNTHETIC TEST FIXTURE · ${i === 0 ? "REFERENCE" : String.fromCharCode(64 + i)}</text><g transform="translate(${x} 310) scale(${scale})"><ellipse cy="80" rx="115" ry="125" fill="#b59c76"/><path d="M-100,-40 L-98,-175 L-20,-110 L40,-110 L104,-175 L106,-40" fill="#b59c76"/><ellipse cy="-35" rx="110" ry="100" fill="#c7ae8a"/><ellipse cx="-43" cy="-48" rx="14" ry="18" fill="#49634d"/><ellipse cx="43" cy="-48" rx="14" ry="18" fill="#49634d"/><path d="M-12,-18 L12,-18 L0,-5 Z" fill="#a47a6b"/><path d="M0,-5 L0,10 M0,10 Q-22,25 -35,10 M0,10 Q22,25 35,10" fill="none" stroke="#655d4d" stroke-width="3"/><path d="M-85,-80 L-45,-72 M85,-80 L45,-72 M-20,-120 L-12,-78 M20,-120 L12,-78" stroke="#907b5d" stroke-width="13"/><ellipse cy="100" rx="65" ry="85" fill="#e4d6bb"/></g><text x="450" y="575" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#8b9278">UI / AUTH / REALTIME TEST — NOT AN AI GENERATED PORTRAIT</text></svg>`;
      const bytes = await sharp(Buffer.from(svg)).png().toBuffer();
      files.push(await ctx.storage.store(new Blob([new Uint8Array(bytes)], { type: "image/png" })));
    }
    return await ctx.runMutation(internal.fixtureData.seed, { files });
  },
});
