import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { createBatch } from "./pipeline";
import { member, fail } from "./access";
import { gmailBinding, matchesRelay } from "./providers/gmailBinding";
import { headGeometry } from "./schema";
import { hash, THEME_NAMES, geometrySchema, HEAD_PORTRAIT_VERSION } from "@petstudio/domain";
export const register = internalMutation({
  args: {
    title: v.string(),
    name: v.string(),
    theme: v.union(v.literal("plain"), v.literal("christmas"), v.literal("garden")),
    designId: v.optional(v.id("designs")),
    notes: v.string(),
    digest: v.string(),
    storageId: v.id("_storage"),
    previewId: v.id("_storage"),
    size: v.number(),
    width: v.number(),
    height: v.number(),
    contentType: v.string(),
  },
  returns: v.object({ artworkId: v.id("artworks"), created: v.boolean() }),
  handler: async (ctx, a) => {
    const { workspace } = await member(ctx),
      shop = "petstudio-samples";
    if (a.designId) {
      const design = await ctx.db.get(a.designId);
      if (
        !design ||
        design.workspace !== workspace ||
        !design.active ||
        design.theme !== a.theme ||
        (design.canvases && !design.canvases.includes("square"))
      )
        fail("INVALID_DESIGN", "本工作区没有这款适用于方形的已购主题模板。");
    }
    const externalId = hash({
      source: a.digest,
      theme: a.theme,
      design: a.designId,
      notes: a.notes,
      title: a.title,
    });
    const old = await ctx.db
      .query("orders")
      .withIndex("by_identity", (q) =>
        q.eq("workspace", workspace).eq("shop", shop).eq("externalId", externalId),
      )
      .unique();
    if (old) {
      const art = await ctx.db
        .query("artworks")
        .withIndex("by_order", (q) => q.eq("orderId", old._id))
        .first();
      if (!art) fail("MISSING_ARTWORK", "试构图记录不完整。");
      return { artworkId: art._id, created: false };
    }
    const orderId = await ctx.db.insert("orders", {
      workspace,
      shop,
      externalId,
      origin: "studioSample",
      number: a.title,
      customerEmail: "",
      note: "",
      updatedAt: Date.now(),
      status: "waiting",
    });
    const spec = {
      width: 20,
      height: 20,
      unit: "cm" as const,
      pets: 1,
      people: 0,
      decorations: a.theme === "plain" ? [] : ["theme: " + a.theme],
      prohibitions: [],
    };
    const artworkId = await ctx.db.insert("artworks", {
      workspace,
      orderId,
      lineItemId: "private-sample",
      unitIndex: 0,
      title: a.title,
      rawOptions:
        "私有试构图 · 20 × 20 cm · 一只宠物 · " +
        (a.theme === "plain" ? "普通白底" : THEME_NAMES[a.theme]),
      spec,
      operatorNotes: a.notes,
      sampleDesignIds: a.designId ? [a.designId] : [],
      status: "waiting",
      customerApproval: "pending",
      updatedAt: Date.now(),
    });
    await ctx.db.insert("assets", {
      workspace,
      orderId,
      hash: a.digest,
      name: a.name,
      storageId: a.storageId,
      previewId: a.previewId,
      contentType: a.contentType,
      size: a.size,
      width: a.width,
      height: a.height,
      sources: [],
    });
    const art = await ctx.db.get(artworkId);
    if (!art) fail("MISSING_ARTWORK", "试构图记录不存在。");
    await createBatch(ctx, art);
    return { artworkId, created: true };
  },
});

// Restore a measured, source-only private study. Regular orders and new samples always run automatically.
export const restoreStudy = internalMutation({
  args: {
    artworkId: v.id("artworks"),
    priorBatchId: v.id("batches"),
    sourceHash: v.string(),
    model: v.string(),
    keepOutline: v.optional(v.array(v.object({ x: v.number(), y: v.number() }))),
    geometry: headGeometry,
  },
  returns: v.id("batches"),
  handler: async (ctx, a) => {
    const art = await ctx.db.get(a.artworkId),
      prior = await ctx.db.get(a.priorBatchId);
    if (!art || !prior || art._id !== prior.artworkId || prior.state !== "ready")
      fail("INVALID_STUDY", "只可复用同一私有试构图已完成批次的定位。");
    const base = await ctx.db.get(prior.snapshotId),
      assetId = base?.headLayers?.mainAssetId;
    const source = assetId ? await ctx.db.get(assetId) : null;
    const order = await ctx.db.get(art.orderId),
      pinnedTrial = order?.origin !== "studioSample";
    if (pinnedTrial) {
      const messageId = source?.sources[0]?.messageId;
      const msg = messageId ? await ctx.db.get(messageId) : null;
      const binding = msg ? gmailBinding(art.workspace, msg.internetMessageId) : null;
      if (
        !order ||
        !msg ||
        msg.provider !== "gmail" ||
        msg.orderId !== art.orderId ||
        !binding ||
        binding.sender !== binding.account ||
        !matchesRelay(binding, order, msg) ||
        art.selectedCandidate ||
        (await ctx.db
          .query("sendAttempts")
          .withIndex("by_artwork", (q) => q.eq("artworkId", art._id))
          .first()) ||
        !base?.headLayers ||
        hash(base.headLayers.geometry) !== hash(a.geometry)
      )
        fail("INVALID_STUDY", "只可复用未选图的私有试跑原批次所记录的定位。");
    }

    if (
      !base ||
      !base.arrangement ||
      base.studioRuleVersion !== HEAD_PORTRAIT_VERSION ||
      !assetId ||
      !base.assetIds.includes(assetId) ||
      !source ||
      source.workspace !== art.workspace ||
      source.orderId !== art.orderId ||
      source.hash !== a.sourceHash ||
      base.arrangement.subjects[0]?.primaryAssetId !== source._id ||
      base.geometryModel !== a.model
    )
      fail("SOURCE_MISMATCH", "复用定位必须与同一份原照片、模型和资料快照匹配。");
    const g = geometrySchema.parse(a.geometry);
    if (
      g.head.right <= g.head.left ||
      g.head.bottom <= g.head.top ||
      g.eyes.x < g.head.left ||
      g.eyes.x > g.head.right ||
      g.eyes.y < g.head.top ||
      g.eyes.y > g.head.bottom ||
      g.chestEndY < g.head.bottom ||
      (!pinnedTrial && (g.requestedFrame || g.frameQuote))
    )
      fail("INVALID_STUDY", "仅可恢复具有有效耳尖、眼睛和上胸定位的标准头肩取景。");
    if (
      a.keepOutline &&
      (!pinnedTrial ||
        a.keepOutline.length < 3 ||
        a.keepOutline.length > 120 ||
        a.keepOutline.some(
          (p) => ![p.x, p.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1000),
        ))
    )
      fail("INVALID_STUDY", "外轮廓须来自同一私有试跑照片。");
    const key =
      "source-study:" +
      hash({
        renderer: "region-matte-v2",
        keepOutline: a.keepOutline,
        hash: base.generationInputHash,
        source: a.sourceHash,
        model: a.model,
        geometry: g,
      });
    const existing = await ctx.db
      .query("batches")
      .withIndex("by_request", (q) => q.eq("artworkId", art._id).eq("requestKey", "manual:" + key))
      .unique();
    if (existing) return existing._id;
    if (art.latestBatch !== prior._id) fail("STALE_STUDY", "画作已有更新的批次。");
    const next = await createBatch(ctx, art, undefined, key),
      batch = next ? await ctx.db.get(next) : null;
    const snap = batch ? await ctx.db.get(batch.snapshotId) : null;
    if (!batch || !snap || snap.generationInputHash !== base.generationInputHash)
      fail("STALE_STUDY", "当前资料或工作室模板已变更，请使用正常生成流程。");
    await ctx.db.patch(snap._id, {
      sourceStudy: {
        keepOutline: a.keepOutline,
        priorBatchId: prior._id,
        assetId: source._id,
        sourceHash: source.hash,
        model: a.model,
        geometry: g,
      },
    });
    return batch._id;
  },
});
