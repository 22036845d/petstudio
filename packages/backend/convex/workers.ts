"use node";
import { v } from "convex/values";
import { z } from "zod";
import { loadSourceImage } from "./providers/sourceImage";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  compositionPrompt,
  CUSTOMER_BRIEF_RULES,
  customerSentences,
  asksAboutPhotoSuitability,
  type BriefPoint,
  supportedBrief,
  hashBytes,
  drawingText,
  STUDIO_RULE_VERSION,
  HEAD_PORTRAIT_VERSION,
  LAYERED_HEAD_VERSION,
  isHeadPortraitVersion,
} from "@petstudio/domain";
import {
  analyze,
  jsonRequest,
  editImage,
  outputImages,
  type Reference,
  type DesignReference,
} from "./providers/model";
import { prepareHeadBatch, composeHeadCandidate } from "./providers/headBatch";
import type { ActionCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
async function references(
  ctx: ActionCtx,
  assets: Doc<"assets">[],
  forAnalysis = false,
): Promise<Reference[]> {
  const result: Reference[] = [];
  for (const asset of assets) {
    // The analysis contact sheet displays each reference at 384px. Decode one at a time;
    // the compositor independently reopens the full primary source from protected storage.
    const bytes = await loadSourceImage(ctx, asset.storageId, forAnalysis ? 520 : 2000);
    result.push({
      id: asset._id,
      name: asset.name,
      contentType: "image/png",
      bytes: new Uint8Array(bytes),
    });
  }
  return result;
}
type DesignEntry = NonNullable<Doc<"snapshots">["designLibrary"]>[number];
async function designRefs(
  ctx: ActionCtx,
  entries: DesignEntry[],
  originals = false,
): Promise<DesignReference[]> {
  return Promise.all(
    entries.map(async (d) => {
      const id = originals ? d.originalStorageId : d.storageId;
      if (!id) throw Error("缺少「" + d.name + "」模板原件，请在设置 → 装饰参考图库上传。");
      const blob = await ctx.storage.get(id);
      if (!blob) throw Error("批次使用的装饰设计原件缺失");
      return {
        id: d.designId,
        name: d.name,
        theme: d.theme,
        layout: originals ? (d.layout ?? "original") : undefined,
        contentType: blob.type,
        bytes: new Uint8Array(await blob.arrayBuffer()),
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
      const head = isHeadPortraitVersion(data.snapshot.studioRuleVersion);
      const study = data.snapshot.sourceStudy;
      const previous = study
        ? await ctx.runQuery(internal.pipeline.sourceData, { batchId: study.priorBatchId })
        : null;
      if (
        study &&
        (!previous?.snapshot.arrangement ||
          previous.artwork._id !== data.artwork._id ||
          previous.snapshot.generationInputHash !== data.snapshot.generationInputHash ||
          previous.snapshot.arrangement.subjects[0]?.primaryAssetId !== study.assetId)
      )
        throw Error("试构图定位与当前输入不一致。");
      const result =
        previous?.snapshot.arrangement ??
        (await analyze({
          headCatalog: head ? (data.snapshot.designLibrary ?? []) : undefined,
          pinnedDesignIds: data.snapshot.pinnedDesignIds,
          studio: data.snapshot.studioRuleVersion === STUDIO_RULE_VERSION,
          designs: head ? [] : await designRefs(ctx, data.snapshot.designLibrary ?? []),
          spec: data.snapshot.spec,
          references: await references(ctx, data.assets, true),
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
        }));
      if (data.snapshot.studioRuleVersion === LAYERED_HEAD_VERSION) {
        if (study?.keepOutline)
          result.assumptions.push(
            "本次试跑按同一张原照修整了前景外沿，再按原取景合成，原件及上一批均保留。",
          );
        else if (study)
          result.assumptions.push(
            "本次复用同一原照已完成的耳尖和上胸定位，重新抠图并合成三种取景。",
          );
        else
          result.assumptions.push("三个版本使用同一主照片的前景像素，固定装饰从选定模板原件合成。");
        await prepareHeadBatch(ctx, batchId, data.snapshot, data.assets, result);
        return null;
      }
      if (head)
        result.assumptions.push(
          "三版分别由 OpenAI 参考同一张宠物主照生成，并沿用本单已购的装饰款式。",
        );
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
      if (candidate.storageId && candidate.contentHash) {
        await ctx.runAction(internal.highDefinition.prepare, a);
        return null;
      }
      const data = await ctx.runQuery(internal.pipeline.sourceData, { batchId: candidate.batchId });
      const arranged = data.snapshot.arrangement;
      if (!arranged) throw Error("需求快照尚未完成");
      const head = data.snapshot.studioRuleVersion === HEAD_PORTRAIT_VERSION,
        studio = head || data.snapshot.studioRuleVersion === STUDIO_RULE_VERSION;
      const result =
        data.snapshot.studioRuleVersion === LAYERED_HEAD_VERSION
          ? await composeHeadCandidate(ctx, data.snapshot, candidate.label)
          : await (async () => {
              const refs = await references(
                ctx,
                (head ? [arranged.subjects[0]?.primaryAssetId] : arranged.referenceAssetIds).map(
                  (id) => {
                    const asset = data.assets.find((x) => x._id === id);
                    if (!asset) throw Error("已选的主体原图缺失");
                    return asset;
                  },
                ),
              );
              const designs = await designRefs(
                ctx,
                (arranged.designSelections ?? []).map((choice) => {
                  const entry = data.snapshot.designLibrary?.find(
                    (d) => d.designId === choice.designId && d.theme === choice.theme,
                  );
                  if (!entry) throw Error("所选设计不属于本批资料快照");
                  return entry;
                }),
                head,
              );
              const prompt = compositionPrompt(
                data.snapshot.spec,
                arranged,
                candidate.label,
                data.snapshot.composePrompt,
                !studio,
                head,
              );
              return await editImage({
                model: data.snapshot.imageModel,
                references: refs,
                designs,
                studio,
                softReferenceIds: arranged.softReferenceIds,
                spec: data.snapshot.spec,
                prompt,
              });
            })();
      const images = await outputImages(result.bytes, data.snapshot.spec, studio);
      const stored: Id<"_storage">[] = [];
      let used = false;
      try {
        const storageId = await ctx.storage.store(
          new Blob([images.original], { type: "image/png" }),
        );
        stored.push(storageId);
        const previewId = await ctx.storage.store(
          new Blob([images.preview], { type: "image/jpeg" }),
        );
        stored.push(previewId);
        const providerOriginalId = studio
          ? await ctx.storage.store(new Blob([new Uint8Array(result.bytes)], { type: "image/png" }))
          : undefined;
        if (providerOriginalId) stored.push(providerOriginalId);
        used = await ctx.runMutation(internal.jobs.complete, {
          ...a,
          storageId,
          previewId,
          ...(providerOriginalId ? { providerOriginalId } : {}),
          contentHash: hashBytes(images.original),
          model: result.model,
          prompt: result.prompt,
          providerId: result.providerId,
        });
      } finally {
        if (!used) await Promise.all(stored.map((id) => ctx.storage.delete(id)));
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

export const summarizeExisting = internalAction({
  args: { batchId: v.id("batches"), refresh: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { batchId, refresh }) => {
    const { snapshot, messages, artwork, siblings } = await ctx.runQuery(
      internal.pipeline.sourceData,
      {
        batchId,
      },
    );
    if (!snapshot.arrangement || (!refresh && snapshot.arrangement.customerBrief !== undefined))
      return null;
    const sources = messages.map((m) => ({ id: m._id, text: drawingText(m.text) }));
    const sentences = customerSentences(sources);
    const result: BriefPoint[] = [];
    const decisions = z.object({ requested: z.boolean(), textZh: z.string() });
    for (let start = 0; start < sentences.length; start += 24) {
      const chunk = sentences.slice(start, start + 24);
      const keys = chunk.map((_, i) => "S" + (i + 1));
      const schema = z.object(Object.fromEntries(keys.map((key) => [key, decisions])));
      const answer = schema.parse(
        await jsonRequest({
          model: snapshot.model,
          messages: [
            { role: "system", content: CUSTOMER_BRIEF_RULES },
            {
              role: "user",
              content: JSON.stringify({
                ...(siblings.length > 1
                  ? {
                      targetItem: drawingText(artwork.title),
                      otherItems: siblings
                        .filter((a) => a._id !== artwork._id)
                        .map((a) => drawingText(a.title)),
                    }
                  : {}),
                sentences: Object.fromEntries(chunk.map((s, i) => [keys[i]!, s.quote])),
              }),
            },
          ],
          response_format: {
            type: "json_schema",
            json_schema: {
              name: "customer_email_sentences",
              strict: true,
              schema: z.toJSONSchema(schema, { target: "draft-7" }),
            },
          },
        }),
      );
      for (const [i, source] of chunk.entries()) {
        const point = answer[keys[i]!]!;
        if ((point.requested || asksAboutPhotoSuitability(source.quote)) && point.textZh.trim())
          result.push({ ...source, textZh: point.textZh.trim() });
      }
    }
    await ctx.runMutation(internal.jobs.saveCustomerBrief, {
      snapshotId: snapshot._id,
      points: supportedBrief(result, sources),
      refresh,
    });
    return null;
  },
});
