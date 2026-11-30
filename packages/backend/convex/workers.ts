"use node";
import { v } from "convex/values";
import { loadSourceImage } from "./providers/sourceImage";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { compositionPrompt, hashBytes, drawingText } from "@petstudio/domain";
import { analyze, editImage, outputImages, type Reference } from "./providers/model";
import type { ActionCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
async function references(ctx: ActionCtx, assets: Doc<"assets">[]): Promise<Reference[]> {
  return await Promise.all(
    assets.map(async (a) => {
      const normalized = await loadSourceImage(ctx, a.storageId);
      return {
        id: a._id,
        name: a.name,
        contentType: a.contentType,
        bytes: new Uint8Array(normalized),
      };
    }),
  );
}
export const arrange = internalAction({
  args: { batchId: v.id("batches") },
  returns: v.null(),
  handler: async (ctx, { batchId }) => {
    try {
      const data = await ctx.runQuery(internal.pipeline.sourceData, { batchId });
      if (data.batch.state !== "arranging" || data.snapshot.arrangement) return null;
      const result = await analyze({
        spec: data.snapshot.spec,
        references: await references(ctx, data.assets),
        messages: data.messages.map((m) => ({ id: m._id, text: drawingText(m.text) })),
        notes: drawingText(data.snapshot.notes),
        rules: data.snapshot.arrangePrompt,
        model: data.snapshot.model,
        artwork: `${data.artwork.lineItemId}/${data.artwork.unitIndex + 1}`,
        siblings: data.siblings.map((a) => ({
          key: `${a.lineItemId}/${a.unitIndex + 1}`,
          title: a.title,
          spec: a.spec,
        })),
      });
      result.assumptions.push(
        "如模型画布与购买比例不同，预览采用等比缩放并留白，不拉伸或裁切主体；原始输出保留。",
      );
      await ctx.runMutation(internal.jobs.arranged, { batchId, result });
    } catch (e) {
      await ctx.runMutation(internal.jobs.arrangementFailed, {
        batchId,
        error: e instanceof Error ? e.message : "需求整理失败",
      });
    }
    return null;
  },
});
export const generate = internalAction({
  args: { candidateId: v.id("candidates"), runId: v.string() },
  returns: v.null(),
  handler: async (ctx, a) => {
    try {
      const candidate = await ctx.runQuery(internal.jobs.get, { candidateId: a.candidateId });
      if (!candidate || candidate.status !== "generating" || candidate.runId !== a.runId)
        return null;
      const data = await ctx.runQuery(internal.pipeline.sourceData, { batchId: candidate.batchId });
      const arranged = data.snapshot.arrangement;
      if (!arranged) throw Error("需求快照尚未完成");
      const refs = await references(
        ctx,
        data.assets.filter((x) => arranged.referenceAssetIds.includes(x._id)),
      );
      const prompt = compositionPrompt(
        data.snapshot.spec,
        arranged,
        candidate.label,
        data.snapshot.composePrompt,
      );
      const result = await editImage({ references: refs, spec: data.snapshot.spec, prompt });
      const images = await outputImages(result.bytes, data.snapshot.spec);
      const storageId = await ctx.storage.store(new Blob([images.original], { type: "image/png" })),
        previewId = await ctx.storage.store(new Blob([images.preview], { type: "image/jpeg" }));
      let used = false;
      try {
        used = await ctx.runMutation(internal.jobs.complete, {
          ...a,
          storageId,
          previewId,
          contentHash: hashBytes(images.original),
          model: result.model,
          prompt,
          providerId: result.providerId,
        });
      } finally {
        if (!used) {
          await ctx.storage.delete(storageId);
          await ctx.storage.delete(previewId);
        }
      }
    } catch (e) {
      await ctx.runMutation(internal.jobs.failed, {
        ...a,
        error: e instanceof Error ? e.message : "图片生成失败",
      });
    }
    return null;
  },
});
