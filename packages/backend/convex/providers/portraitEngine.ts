"use node";
import { createHash } from "node:crypto";
import type { ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { matteSession, MATTE_ENGINE, MATTE_RESOURCES } from "./headMatte";
export function portraitEngine(ctx: ActionCtx) {
  return matteSession(async () => {
    const spec = MATTE_RESOURCES.weights;
    const id = await ctx.runQuery(internal.portraitResources.find, { version: MATTE_ENGINE });
    const stored = id ? await ctx.storage.get(id) : null;
    let weights: Uint8Array<ArrayBuffer>;
    if (stored) weights = new Uint8Array(await stored.arrayBuffer());
    else {
      const r = await fetch(spec.url, { signal: AbortSignal.timeout(45000) });
      if (!r.ok) throw Error("无法取得前景分割模型（" + r.status + "），原照片已保留。");
      weights = new Uint8Array(await r.arrayBuffer());
    }
    if (createHash("sha256").update(weights).digest("hex") !== spec.sha)
      throw Error("前景模型校验失败。");
    if (!stored) {
      const next = await ctx.storage.store(
        new Blob([weights], { type: "application/octet-stream" }),
      );
      let keep = false;
      try {
        keep =
          (await ctx.runMutation(internal.portraitResources.remember, {
            version: MATTE_ENGINE,
            storageId: next,
          })) === next;
      } finally {
        if (!keep) await ctx.storage.delete(next);
      }
    }
    return weights;
  });
}
