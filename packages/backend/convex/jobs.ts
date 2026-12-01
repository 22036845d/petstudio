import { LAYERED_HEAD_VERSION } from "@petstudio/domain";
import { v } from "convex/values";
import { verifyDesignChoices } from "@petstudio/domain";
import { internalMutation, internalQuery, mutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { arrangement, candidateDoc, headLayers, hdDelivery } from "./schema";
import { artworkAccess, fail } from "./access";
import { getSettings } from "./settings";
export const arrangementExpired = internalMutation({
  args: { batchId: v.id("batches") },
  returns: v.null(),
  handler: async (ctx, { batchId }) => {
    const b = await ctx.db.get(batchId);
    if (b?.state === "arranging")
      await ctx.scheduler.runAfter(0, internal.jobs.arrangementFailed, {
        batchId,
        error: "资料整理超时，未继续收费生成；请检查服务后重新尝试",
      });
    return null;
  },
});
export const arranged = internalMutation({
  args: { batchId: v.id("batches"), result: arrangement, layers: v.optional(headLayers) },
  returns: v.boolean(),
  handler: async (ctx, { batchId, result, layers }) => {
    const batch = await ctx.db.get(batchId);
    if (!batch || batch.state !== "arranging") return false;
    const snapshot = await ctx.db.get(batch.snapshotId);
    if (!snapshot || snapshot.arrangement) return false;
    if (snapshot.studioRuleVersion) {
      try {
        verifyDesignChoices(
          snapshot.spec,
          result.designSelections ?? [],
          snapshot.designLibrary ?? [],
        );
      } catch {
        fail("INVALID_DESIGN", "所选装饰与已购主题或本批设计快照不匹配");
      }
    }
    if (
      snapshot.studioRuleVersion === LAYERED_HEAD_VERSION &&
      (!layers ||
        result.subjects[0]?.primaryAssetId !== layers.mainAssetId ||
        !snapshot.assetIds.includes(layers.mainAssetId))
    )
      fail("INVALID_LAYER", "主照片与宠物图层不匹配");
    await ctx.db.patch(snapshot._id, {
      arrangement: result,
      ...(layers ? { headLayers: layers } : {}),
    });
    if (result.customerBrief === undefined)
      await ctx.scheduler.runAfter(0, internal.workers.summarizeExisting, { batchId });
    await ctx.db.patch(batchId, { state: "generating" });
    const art = await ctx.db.get(batch.artworkId);
    if (art?.latestBatch === batchId) await ctx.db.patch(art._id, { status: "generating" });
    await ctx.scheduler.runAfter(0, internal.jobs.dispatch, {});
    return true;
  },
});
// Enrich the operator display for snapshots generated before customer summaries existed.
export const saveCustomerBrief = internalMutation({
  args: {
    snapshotId: v.id("snapshots"),
    refresh: v.optional(v.boolean()),
    points: v.array(
      v.object({ textZh: v.string(), sourceMessageId: v.string(), quote: v.string() }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { snapshotId, points, refresh }) => {
    const snap = await ctx.db.get(snapshotId);
    if (
      snap?.arrangement &&
      (refresh || snap.arrangement.customerBrief === undefined) &&
      points.every((p) => snap.messageIds.some((id) => id === p.sourceMessageId))
    ) {
      await ctx.db.patch(snapshotId, {
        arrangement: { ...snap.arrangement, customerBrief: points },
      });
    }
    return null;
  },
});
export const arrangementFailed = internalMutation({
  args: { batchId: v.id("batches"), error: v.string() },
  returns: v.null(),
  handler: async (ctx, a) => {
    const b = await ctx.db.get(a.batchId);
    if (!b || b.state !== "arranging") return null;
    await ctx.db.patch(b._id, { state: "error", error: a.error });
    const cs = await ctx.db
      .query("candidates")
      .withIndex("by_batch", (q) => q.eq("batchId", b._id))
      .collect();
    for (const c of cs) await ctx.db.patch(c._id, { status: "failed", error: a.error });
    const art = await ctx.db.get(b.artworkId);
    if (art?.latestBatch === b._id)
      await ctx.db.patch(art._id, { status: "error", error: a.error });
    return null;
  },
});
export const dispatch = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const running = await ctx.db
      .query("candidates")
      .withIndex("by_status", (q) => q.eq("status", "generating"))
      .collect();
    const queued = await ctx.db
      .query("candidates")
      .withIndex("by_status", (q) => q.eq("status", "queued"))
      .take(100);
    for (const c of queued) {
      const b = await ctx.db.get(c.batchId);
      if (b?.state !== "generating") continue;
      const s = await getSettings(ctx, c.workspace);
      if (running.filter((r) => r.workspace === c.workspace).length >= s.maxConcurrency) continue;
      const runId = `${c._id}:${c.attempts + 1}`;
      await ctx.db.patch(c._id, {
        status: "generating",
        attempts: c.attempts + 1,
        runId,
        startedAt: Date.now(),
        error: undefined,
      });
      running.push(c);
      await ctx.scheduler.runAfter(0, internal.workers.generate, { candidateId: c._id, runId });
      await ctx.scheduler.runAfter(6 * 60 * 1000, internal.jobs.expire, {
        candidateId: c._id,
        runId,
      });
    }
    return null;
  },
});
export const get = internalQuery({
  args: { candidateId: v.id("candidates") },
  returns: v.union(v.null(), candidateDoc),
  handler: async (ctx, a) => await ctx.db.get(a.candidateId),
});
export const complete = internalMutation({
  args: {
    candidateId: v.id("candidates"),
    runId: v.string(),
    providerOriginalId: v.optional(v.id("_storage")),
    storageId: v.id("_storage"),
    previewId: v.id("_storage"),
    contentHash: v.string(),
    model: v.string(),
    prompt: v.string(),
    providerId: v.string(),
  },
  returns: v.boolean(),
  handler: async (ctx, a) => {
    const c = await ctx.db.get(a.candidateId);
    if (!c || c.status !== "generating" || c.runId !== a.runId || c.storageId) return false;
    const peers = await ctx.db
      .query("candidates")
      .withIndex("by_batch", (q) => q.eq("batchId", c.batchId))
      .collect();
    if (peers.some((p) => p.contentHash === a.contentHash))
      fail("DUPLICATE_RESULT", "供应商返回了重复图片，不能当作不同候选");
    const { candidateId: _, ...result } = a;
    await ctx.db.patch(c._id, result);
    await ctx.scheduler.runAfter(0, internal.highDefinition.prepare, {
      candidateId: c._id,
      runId: a.runId,
    });
    return true;
  },
});
// Publish the exact same bytes to the viewer and future send intents. Rechecks handle
// concurrent upgrades, stale leases and replayed requests without replacing sent media.
export const finishHd = internalMutation({
  args: {
    candidateId: v.id("candidates"),
    sourceId: v.id("_storage"),
    sourceHash: v.string(),
    runId: v.optional(v.string()),
    delivery: hdDelivery,
  },
  returns: v.boolean(),
  handler: async (ctx, a) => {
    const c = await ctx.db.get(a.candidateId);
    if (!c || c.delivery || c.storageId !== a.sourceId || c.contentHash !== a.sourceHash)
      return false;
    const peers = await ctx.db
      .query("candidates")
      .withIndex("by_batch", (q) => q.eq("batchId", c.batchId))
      .collect();
    if (peers.some((p) => p._id !== c._id && p.delivery?.hash === a.delivery.hash))
      fail("DUPLICATE_RESULT", "三张高清构图不可相同");
    if (a.runId === undefined) {
      if (c.status !== "completed") return false;
      await ctx.db.patch(c._id, { delivery: a.delivery });
      return true;
    }
    if (c.status !== "generating" || c.runId !== a.runId) return false;
    await ctx.db.patch(c._id, {
      delivery: a.delivery,
      status: "completed",
      finishedAt: Date.now(),
      error: undefined,
    });
    const art = await ctx.db.get(c.artworkId);
    if (art?.latestBatch === c.batchId && art.status !== "submitted")
      await ctx.db.patch(art._id, { status: "ready", error: undefined });
    if (peers.every((p) => p._id === c._id || p.status === "completed"))
      await ctx.db.patch(c.batchId, { state: "ready" });
    await ctx.scheduler.runAfter(0, internal.jobs.dispatch, {});
    return true;
  },
});
export const failed = internalMutation({
  args: { candidateId: v.id("candidates"), runId: v.string(), error: v.string() },
  returns: v.null(),
  handler: async (ctx, a) => {
    const c = await ctx.db.get(a.candidateId);
    if (c?.status === "generating" && c.runId === a.runId) {
      await ctx.db.patch(c._id, { status: "failed", error: a.error, finishedAt: Date.now() });
      const peers = await ctx.db
        .query("candidates")
        .withIndex("by_batch", (q) => q.eq("batchId", c.batchId))
        .collect();
      const art = await ctx.db.get(c.artworkId);
      if (
        art?.latestBatch === c.batchId &&
        peers.every((p) => p._id === c._id || p.status === "failed")
      )
        await ctx.db.patch(art._id, { status: "error", error: a.error });
      await ctx.scheduler.runAfter(0, internal.jobs.dispatch, {});
    }
    return null;
  },
});
export const expire = internalMutation({
  args: { candidateId: v.id("candidates"), runId: v.string() },
  returns: v.null(),
  handler: async (ctx, a) => {
    const c = await ctx.db.get(a.candidateId);
    if (c?.status === "generating" && c.runId === a.runId) {
      await ctx.db.patch(c._id, {
        status: "failed",
        error: c.storageId
          ? "高清导出超时。原构图已保存，重试会直接导出本张高清图。"
          : "生成超时，提供方结果未知；不会自动重复收费。可在确认后重试本张。",
      });
      await ctx.scheduler.runAfter(0, internal.jobs.dispatch, {});
    }
    return null;
  },
});
export const retry = mutation({
  args: { candidateId: v.id("candidates") },
  returns: v.null(),
  handler: async (ctx, a) => {
    const c = await ctx.db.get(a.candidateId);
    if (!c) fail("NOT_FOUND", "构图不存在");
    await artworkAccess(ctx, c.artworkId);
    const s = await getSettings(ctx, c.workspace);
    if (c.status !== "failed") return null;
    if (c.attempts >= s.maxAttempts) fail("RETRY_LIMIT", "已达本张尝试上限，请检查原因");
    const b = await ctx.db.get(c.batchId);
    if (b?.state === "error")
      fail("ARRANGEMENT_FAILED", "资料整理失败，请检查连接或补充资料后重新生成");
    await ctx.db.patch(c._id, { status: "queued", error: undefined });
    await ctx.scheduler.runAfter(0, internal.jobs.dispatch, {});
    return null;
  },
});

export const batchSpec = internalQuery({
  args: { batchId: v.id("batches") },
  returns: v.object({ width: v.number(), height: v.number() }),
  handler: async (ctx, { batchId }) => {
    const b = await ctx.db.get(batchId),
      s = b ? await ctx.db.get(b.snapshotId) : null;
    if (!s) fail("MISSING_SNAPSHOT", "缺少原批次的购买画幅");
    return { width: s.spec.width, height: s.spec.height };
  },
});
