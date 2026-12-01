"use node";
import { v } from "convex/values";
import { hashBytes } from "@petstudio/domain";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { hdImage, HD_PROFILE } from "./providers/hdImage";
import sharp from "sharp";

export const prepare = internalAction({
  args: { candidateId: v.id("candidates"), runId: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, a) => {
    const c = await ctx.runQuery(internal.jobs.get, { candidateId: a.candidateId });
    if (
      !c ||
      c.delivery ||
      !c.storageId ||
      !c.contentHash ||
      (a.runId === undefined
        ? c.status !== "completed"
        : c.status !== "generating" || c.runId !== a.runId)
    )
      return null;
    try {
      const snap = await ctx.runQuery(internal.jobs.batchSpec, { batchId: c.batchId });
      const blob = await ctx.storage.get(c.storageId);
      if (!blob) throw Error("缺少生成时保存的构图原件");
      sharp.cache(false);
      sharp.concurrency(1);
      const { jpeg, width, height } = await hdImage(new Uint8Array(await blob.arrayBuffer()), snap);
      const bytes = new Uint8Array(jpeg),
        id = await ctx.storage.store(new Blob([bytes], { type: "image/jpeg" }));
      let used = false;
      try {
        used = await ctx.runMutation(internal.jobs.finishHd, {
          ...a,
          sourceId: c.storageId,
          sourceHash: c.contentHash,
          delivery: {
            version: HD_PROFILE,
            storageId: id,
            hash: hashBytes(bytes),
            width,
            height,
          },
        });
      } finally {
        if (!used) await ctx.storage.delete(id);
      }
    } catch (error) {
      if (a.runId === undefined) throw error;
      await ctx.runMutation(internal.jobs.failed, {
        candidateId: c._id,
        runId: a.runId,
        error: "高清导出失败。原构图已保存，可重试本张高清图。",
      });
    }
    return null;
  },
});
