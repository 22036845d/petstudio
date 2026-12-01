import { v } from "convex/values";
import {
  hash,
  isContentChange,
  stripQuoted,
  materialRequirements,
  paidThemes,
  THEME_NAMES,
  STUDIO_RULE_VERSION,
  DEFAULT_STUDIO_IMAGE_MODEL,
  usesHeadPortrait,
  HEAD_PORTRAIT_VERSION,
  chooseHeadTemplates,
} from "@petstudio/domain";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { artworkAccess, member, fail } from "./access";
import { gmailDeliveryTarget } from "./providers/gmailBinding";
import { getSettings } from "./settings";
import {
  spec,
  orderFields,
  messageFields,
  assetFields,
  orderDoc,
  artworkDoc,
  assetDoc,
  snapshotDoc,
  messageDoc,
  batchDoc,
  candidateDoc,
  sendDoc,
  designTheme,
} from "./schema";

export async function createBatch(
  ctx: MutationCtx,
  artwork: Doc<"artworks">,
  notes?: string,
  manualKey?: string,
): Promise<Id<"batches"> | null> {
  const allAssets = await ctx.db
    .query("assets")
    .withIndex("by_order", (q) => q.eq("orderId", artwork.orderId))
    .collect();
  const allMessages = await ctx.db
    .query("messages")
    .withIndex("by_order", (q) => q.eq("orderId", artwork.orderId))
    .collect();
  const order = await ctx.db.get(artwork.orderId);
  // A historical studio copy and a later customer original can share the same Shopify order.
  // Only complete incoming messages in the active source participate in a new paid snapshot.
  const native = allMessages.some(
    (m) => !m.originalOutlookId && (!m.gmailDirect || m.gmailImportComplete),
  );
  const messages = allMessages.filter(
    (m) => (!native || !m.originalOutlookId) && (!m.gmailDirect || m.gmailImportComplete),
  );
  const usable = new Set(messages.map((m) => m._id));
  const assets =
    order?.origin === "studioSample"
      ? allAssets
      : allAssets.filter((a) => a.sources.some((s) => usable.has(s.messageId)));
  if (!artwork.spec || !assets.length || (!messages.length && order?.origin !== "studioSample")) {
    await ctx.db.patch(artwork._id, {
      status: "waiting",
      error: !artwork.spec
        ? "未能识别已购买尺寸或主体数量"
        : !assets.length
          ? "尚无可用顾客照片"
          : "没有可关联的顾客来信",
    });
    return null;
  }
  const relevant = messages.filter((m) => m.relevant);
  const head = usesHeadPortrait(artwork.spec);
  const policy = head ? HEAD_PORTRAIT_VERSION : STUDIO_RULE_VERSION;
  const latest = artwork.latestSnapshot ? await ctx.db.get(artwork.latestSnapshot) : null;
  const copyToCustomer =
    native &&
    latest &&
    (latest.mailScope === "copy" ||
      (!latest.mailScope &&
        latest.messageIds.some((id) =>
          allMessages.some((m) => m._id === id && m.originalOutlookId),
        )));
  const combinedNotes = [order?.note, notes ?? (copyToCustomer ? undefined : artwork.operatorNotes)]
    .filter(Boolean)
    .join("\n");
  const contentHash = hash({
    spec: artwork.spec,
    assets: assets.map((a) => a.hash).sort(),
    requirements: materialRequirements(relevant),
    notes: combinedNotes,
  });
  const settings = await getSettings(ctx, artwork.workspace);
  // A deliberate manual regeneration owns this input version too. A later cron must
  // not charge again merely because the last request key was manual instead of auto.
  const sameMaterial = !manualKey && latest?.hash === contentHash && artwork.latestBatch;
  const missingTemplate =
    head && artwork.status === "error" && artwork.error?.includes("装饰参考图库");
  if (sameMaterial && !missingTemplate) return sameMaterial;
  if (
    manualKey &&
    latest?.hash === contentHash &&
    latest.promptVersion === settings.promptVersion &&
    latest.studioRuleVersion === policy &&
    artwork.latestBatch
  ) {
    const batch = await ctx.db.get(artwork.latestBatch);
    const candidates = await ctx.db
      .query("candidates")
      .withIndex("by_batch", (q) => q.eq("batchId", artwork.latestBatch!))
      .collect();
    if (
      batch?.state === "arranging" ||
      candidates.some((c) => c.status === "queued" || c.status === "generating")
    )
      return artwork.latestBatch;
  }
  const requestKey = manualKey
    ? `manual:${manualKey}`
    : `auto:${contentHash}:${artwork.latestSnapshot ?? "initial"}`;
  const existing = await ctx.db
    .query("batches")
    .withIndex("by_request", (q) => q.eq("artworkId", artwork._id).eq("requestKey", requestKey))
    .unique();
  if (existing) {
    const previous = await ctx.db.get(existing.snapshotId);
    if (previous?.hash !== contentHash) fail("INTENT_CONFLICT", "同一生成请求不能更改输入资料");
    return existing._id;
  }
  const designLibrary = [];
  for (const theme of paidThemes(artwork.spec)) {
    const all = await ctx.db
      .query("designs")
      .withIndex("by_workspace_theme_active", (q) =>
        q.eq("workspace", artwork.workspace).eq("theme", theme).eq("active", true),
      )
      .collect();
    const available = head ? all.filter((d) => !d.canvases || d.canvases.includes("square")) : all;
    if (!available.length && !head) {
      const reason =
        "已购买" +
        THEME_NAMES[theme] +
        "，工作区还没有启用的对应设计图。请在设置中上传后同步订单。";
      if (manualKey) fail("MISSING_DESIGN", reason);
      await ctx.db.patch(artwork._id, { status: "error", error: reason });
      return null;
    }
    designLibrary.push(
      ...available.map((d) => ({
        designId: d._id,
        theme: d.theme,
        name: d.name,
        hash: d.hash,
        storageId: d.storageId,
        originalStorageId: d.originalStorageId,
        canvases: d.canvases,
        layout: d.layout,
        fileName: d.fileName,
        defaultFor: d.defaultFor,
        width: d.width,
        height: d.height,
      })),
    );
  }
  const imageModel = process.env.STUDIO_IMAGE_MODEL ?? DEFAULT_STUDIO_IMAGE_MODEL;
  const analysisModel = process.env.ANALYSIS_MODEL ?? "gpt-4.1-mini";
  const generationInputHash = hash({
    material: contentHash,
    policy,
    pinnedDesignIds: artwork.sampleDesignIds,
    imageModel,
    analysisModel,
    arrange: settings.arrangePrompt,
    compose: settings.composePrompt,
    designs: designLibrary
      .map((d) => [
        d.theme,
        d.hash,
        d.name,
        d.layout ?? "original",
        (d.defaultFor ?? []).join(","),
        (d.canvases ?? []).join(","),
      ])
      .sort((a, b) => a.join("/").localeCompare(b.join("/"))),
  });
  if (sameMaterial) {
    if (latest?.generationInputHash === generationInputHash) return sameMaterial;
    // An unrelated catalog change must not start another paid analysis for a still-missing style.
    const error = artwork.error ?? "";
    for (const theme of paidThemes(artwork.spec)) {
      if ((theme !== "garden" && theme !== "christmas") || !error.includes(THEME_NAMES[theme]))
        continue;
      const style = error.match(/方形款「([^」]+)」/)?.[1];
      try {
        chooseHeadTemplates(
          { ...artwork.spec, decorations: ["theme: " + theme] },
          style ? [{ theme, name: style, quote: style }] : [],
          designLibrary,
          style ? [style] : [],
          artwork.sampleDesignIds,
        );
      } catch {
        return sameMaterial;
      }
    }
  }
  const snapshotId = await ctx.db.insert("snapshots", {
    mailScope: messages.some((m) => m.originalOutlookId) ? "copy" : "customer",
    studioRuleVersion: policy,
    pinnedDesignIds: artwork.sampleDesignIds,
    imageModel,
    generationInputHash,
    designLibrary,
    workspace: artwork.workspace,
    artworkId: artwork._id,
    hash: contentHash,
    spec: artwork.spec,
    assetIds: assets.map((a) => a._id),
    messageIds: relevant.map((m) => m._id),
    notes: combinedNotes,
    arrangePrompt: settings.arrangePrompt,
    composePrompt: settings.composePrompt,
    promptVersion: settings.promptVersion,
    model: analysisModel,
  });
  const batchId = await ctx.db.insert("batches", {
    workspace: artwork.workspace,
    artworkId: artwork._id,
    snapshotId,
    requestKey,
    state: "arranging",
    createdAt: Date.now(),
  });
  for (const label of ["A", "B", "C"] as const)
    await ctx.db.insert("candidates", {
      workspace: artwork.workspace,
      artworkId: artwork._id,
      batchId,
      label,
      status: "queued",
      attempts: 0,
    });
  await ctx.db.patch(artwork._id, {
    ...(copyToCustomer && !notes ? { operatorNotes: undefined } : {}),
    latestSnapshot: snapshotId,
    latestBatch: batchId,
    status: "arranging",
    error: undefined,
    updatedAt: Date.now(),
  });
  await ctx.scheduler.runAfter(0, internal.workers.arrange, { batchId });
  await ctx.scheduler.runAfter(5 * 60 * 1000, internal.jobs.arrangementExpired, { batchId });
  return batchId;
}
export const upsertOrder = internalMutation({
  args: {
    order: v.object(orderFields),
    items: v.array(
      v.object({
        lineItemId: v.string(),
        quantity: v.number(),
        title: v.string(),
        rawOptions: v.string(),
        spec: v.union(spec, v.null()),
      }),
    ),
  },
  returns: v.id("orders"),
  handler: async (ctx, { order, items }) => {
    let record = await ctx.db
      .query("orders")
      .withIndex("by_identity", (q) =>
        q
          .eq("workspace", order.workspace)
          .eq("shop", order.shop)
          .eq("externalId", order.externalId),
      )
      .unique();
    const orderId = record ? record._id : await ctx.db.insert("orders", order);
    if (record)
      await ctx.db.patch(orderId, {
        ...order,
        ...(record.customerEmail && !order.customerEmail
          ? { customerEmail: record.customerEmail, note: record.note }
          : {}),
        status: record.status,
      });
    for (const item of items) {
      if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20)
        fail("UNSUPPORTED_QUANTITY", "画作购买数量须为 1–20");
      for (let unitIndex = 0; unitIndex < item.quantity; unitIndex++) {
        const previous = await ctx.db
          .query("artworks")
          .withIndex("by_item", (q) =>
            q.eq("orderId", orderId).eq("lineItemId", item.lineItemId).eq("unitIndex", unitIndex),
          )
          .unique();
        const data = {
          workspace: order.workspace,
          orderId,
          lineItemId: item.lineItemId,
          unitIndex,
          title: item.title,
          rawOptions: item.rawOptions,
          spec: item.spec,
          updatedAt: Date.now(),
        };
        if (previous) await ctx.db.patch(previous._id, data);
        else
          await ctx.db.insert("artworks", {
            ...data,
            status: "waiting",
            customerApproval: "pending",
          });
      }
    }
    return orderId;
  },
});
export const upsertMessage = internalMutation({
  args: { ...messageFields },
  returns: v.id("messages"),
  handler: async (ctx, a) => {
    const order = await ctx.db.get(a.orderId);
    if (
      !order ||
      order.origin === "studioSample" ||
      order.workspace !== a.workspace ||
      (a.provider === "gmail"
        ? !gmailDeliveryTarget(order, a)
        : order.customerEmail.toLowerCase() !== a.from.toLowerCase()) ||
      (a.provider !== "gmail" && a.from.toLowerCase() === a.account.toLowerCase())
    )
      fail("BAD_ASSOCIATION", "顾客来信归属不明确");
    const old = await ctx.db
      .query("messages")
      .withIndex("by_external", (q) =>
        q.eq("workspace", a.workspace).eq("account", a.account).eq("externalId", a.externalId),
      )
      .unique();
    if (old) {
      if (old.orderId !== a.orderId) fail("CROSS_ORDER", "邮件已归属另一订单");
      return old._id;
    }
    const text = stripQuoted(a.original);
    return await ctx.db.insert("messages", { ...a, text, relevant: isContentChange(text) });
  },
});
export const attachAsset = internalMutation({
  args: assetFields,
  returns: v.object({ id: v.id("assets"), used: v.boolean() }),
  handler: async (ctx, a) => {
    const order = await ctx.db.get(a.orderId);
    if (!order || order.workspace !== a.workspace) fail("NOT_FOUND", "订单不存在");
    for (const source of a.sources) {
      const m = await ctx.db.get(source.messageId);
      if (!m || m.orderId !== order._id || m.workspace !== a.workspace)
        fail("BAD_ASSOCIATION", "照片来源不属于订单");
    }
    const old = await ctx.db
      .query("assets")
      .withIndex("by_hash", (q) => q.eq("orderId", a.orderId).eq("hash", a.hash))
      .unique();
    if (old) {
      const sources = [...old.sources];
      for (const s of a.sources)
        if (!sources.some((x) => x.messageId === s.messageId && x.attachmentId === s.attachmentId))
          sources.push(s);
      await ctx.db.patch(old._id, { sources });
      return { id: old._id, used: false };
    }
    return { id: await ctx.db.insert("assets", a), used: true };
  },
});
export const finalize = internalMutation({
  args: { orderId: v.id("orders") },
  returns: v.array(v.id("batches")),
  handler: async (ctx, { orderId }) => {
    const items = await ctx.db
      .query("artworks")
      .withIndex("by_order", (q) => q.eq("orderId", orderId))
      .collect();
    const batches: Id<"batches">[] = [];
    for (const item of items) {
      const id = await createBatch(ctx, item);
      if (id) batches.push(id);
    }
    return batches;
  },
});
// Wake only failed, affected portraits when a studio member supplies their missing template.
export const resumeTemplates = internalMutation({
  args: { workspace: v.string(), theme: designTheme, cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { workspace, theme, cursor }) => {
    const page = await ctx.db
      .query("artworks")
      .withIndex("by_status", (q) => q.eq("workspace", workspace).eq("status", "error"))
      .paginate({ numItems: 12, cursor: cursor ?? null });
    for (const artwork of page.page) {
      if (
        artwork.spec &&
        usesHeadPortrait(artwork.spec) &&
        paidThemes(artwork.spec).includes(theme) &&
        artwork.error?.includes("装饰参考图库")
      )
        await createBatch(ctx, artwork);
    }
    if (!page.isDone)
      await ctx.scheduler.runAfter(0, internal.pipeline.resumeTemplates, {
        workspace,
        theme,
        cursor: page.continueCursor,
      });
    return null;
  },
});
export const regenerate = mutation({
  args: { artworkId: v.id("artworks"), requestKey: v.string(), notes: v.string() },
  returns: v.union(v.null(), v.id("batches")),
  handler: async (ctx, a) => {
    const { artwork } = await artworkAccess(ctx, a.artworkId);
    if (a.notes.length > 12000 || !a.requestKey || a.requestKey.length > 150)
      fail("INVALID_INPUT", "补充要求或请求标识无效");
    await ctx.db.patch(artwork._id, { operatorNotes: a.notes });
    return await createBatch(ctx, artwork, a.notes, a.requestKey);
  },
});
export const list = query({
  args: { includeCovers: v.optional(v.boolean()) },
  returns: v.array(
    v.object({
      order: orderDoc,
      artworks: v.array(
        v.object({
          ...artworkDoc.fields,
          coverCandidateId: v.optional(v.id("candidates")),
        }),
      ),
    }),
  ),
  handler: async (
    ctx,
    { includeCovers },
  ): Promise<
    {
      order: Doc<"orders">;
      artworks: (Doc<"artworks"> & { coverCandidateId?: Id<"candidates"> })[];
    }[]
  > => {
    const { workspace } = await member(ctx);
    const orders = await ctx.db
      .query("orders")
      .withIndex("by_workspace", (q) => q.eq("workspace", workspace))
      .order("desc")
      .take(100);
    return Promise.all(
      orders.map(async (order) => {
        const artworks = await ctx.db
          .query("artworks")
          .withIndex("by_order", (q) => q.eq("orderId", order._id))
          .collect();
        if (!includeCovers) return { order, artworks };
        return {
          order,
          artworks: await Promise.all(
            artworks.map(async (art) => {
              const current = art.latestBatch
                ? await ctx.db
                    .query("candidates")
                    .withIndex("by_batch", (q) => q.eq("batchId", art.latestBatch!))
                    .collect()
                : [];
              const ready = current.filter(
                (c) =>
                  c.status === "completed" && c.workspace === workspace && c.artworkId === art._id,
              );
              const cover =
                ready.find((c) => c._id === art.selectedCandidate) ??
                ready.sort((a, b) => a.label.localeCompare(b.label))[0] ??
                (await ctx.db
                  .query("candidates")
                  .withIndex("by_artwork_status", (q) =>
                    q.eq("artworkId", art._id).eq("status", "completed"),
                  )
                  .order("desc")
                  .first());
              return {
                ...art,
                coverCandidateId: cover?.workspace === workspace ? cover._id : undefined,
              };
            }),
          ),
        };
      }),
    );
  },
});
export const detail = query({
  args: { artworkId: v.id("artworks") },
  returns: v.object({
    artwork: artworkDoc,
    order: orderDoc,
    assets: v.array(assetDoc),
    messages: v.array(messageDoc),
    batches: v.array(batchDoc),
    candidates: v.array(candidateDoc),
    snapshot: v.union(v.null(), snapshotDoc),
    sends: v.array(sendDoc),
  }),
  handler: async (ctx, { artworkId }) => {
    const { artwork } = await artworkAccess(ctx, artworkId);
    const order = await ctx.db.get(artwork.orderId);
    if (!order) fail("NOT_FOUND", "订单不存在");
    const batches = await ctx.db
      .query("batches")
      .withIndex("by_artwork", (q) => q.eq("artworkId", artworkId))
      .order("desc")
      .take(20);
    return {
      artwork,
      order,
      assets: await ctx.db
        .query("assets")
        .withIndex("by_order", (q) => q.eq("orderId", order._id))
        .collect(),
      messages: await ctx.db
        .query("messages")
        .withIndex("by_order", (q) => q.eq("orderId", order._id))
        .order("desc")
        .collect(),
      batches,
      candidates: (
        await Promise.all(
          batches.map((b) =>
            ctx.db
              .query("candidates")
              .withIndex("by_batch", (q) => q.eq("batchId", b._id))
              .collect(),
          ),
        )
      ).flat(),
      snapshot: artwork.latestSnapshot ? await ctx.db.get(artwork.latestSnapshot) : null,
      sends: await ctx.db
        .query("sendAttempts")
        .withIndex("by_artwork", (q) => q.eq("artworkId", artworkId))
        .order("desc")
        .take(30),
    };
  },
});
export const batchSnapshot = query({
  args: { batchId: v.id("batches") },
  returns: v.union(snapshotDoc, v.null()),
  handler: async (ctx, { batchId }) => {
    const batch = await ctx.db.get(batchId);
    if (!batch) fail("NOT_FOUND", "找不到批次");
    await artworkAccess(ctx, batch.artworkId);
    return ctx.db.get(batch.snapshotId);
  },
});
export const select = mutation({
  args: { candidateId: v.id("candidates") },
  returns: v.null(),
  handler: async (ctx, { candidateId }) => {
    const candidate = await ctx.db.get(candidateId);
    if (!candidate) fail("NOT_FOUND", "找不到构图");
    await artworkAccess(ctx, candidate.artworkId);
    if (candidate.status !== "completed") fail("NOT_READY", "只能选择已完成的构图");
    await ctx.db.patch(candidate.artworkId, { selectedCandidate: candidateId });
    return null;
  },
});
export const sourceData = internalQuery({
  args: { batchId: v.id("batches") },
  returns: v.object({
    batch: batchDoc,
    snapshot: snapshotDoc,
    artwork: artworkDoc,
    assets: v.array(assetDoc),
    messages: v.array(messageDoc),
    siblings: v.array(artworkDoc),
  }),
  handler: async (ctx, { batchId }) => {
    const batch = await ctx.db.get(batchId);
    if (!batch) fail("NOT_FOUND", "找不到生成批次");
    const snapshot = await ctx.db.get(batch.snapshotId),
      artwork = await ctx.db.get(batch.artworkId);
    if (!snapshot || !artwork) fail("NOT_FOUND", "资料快照缺失");
    const assets = await Promise.all(snapshot.assetIds.map((id) => ctx.db.get(id))),
      messages = await Promise.all(snapshot.messageIds.map((id) => ctx.db.get(id)));
    if (assets.some((x) => !x) || messages.some((x) => !x)) fail("MISSING_SOURCE", "原始资料缺失");
    return {
      batch,
      snapshot,
      artwork,
      assets: assets.filter((x): x is Doc<"assets"> => x !== null),
      messages: messages.filter((x): x is Doc<"messages"> => x !== null),
      siblings: await ctx.db
        .query("artworks")
        .withIndex("by_order", (q) => q.eq("orderId", artwork.orderId))
        .collect(),
    };
  },
});
