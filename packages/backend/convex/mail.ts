import { v } from "convex/values";
import { hash, emailKey } from "@petstudio/domain";
import { query, mutation, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { artworkAccess, fail, bounded } from "./access";
import { gmailDeliveryTarget } from "./providers/gmailBinding";
import { messageDoc, sendDoc, sendStatus, connectionDoc, orderDoc } from "./schema";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
async function sourceScope(ctx: QueryCtx, batchId: Id<"batches"> | undefined) {
  const batch = batchId && (await ctx.db.get(batchId));
  const snap = batch && (await ctx.db.get(batch.snapshotId));
  if (!snap) return null;
  if (snap.mailScope) return snap.mailScope;
  if (snap.workspace !== "gmail-test") return "customer";
  const evidence = await Promise.all(snap.messageIds.map((id) => ctx.db.get(id)));
  return evidence.some((m) => m && !m.originalOutlookId) ? "customer" : "copy";
}

function belongsToCustomer(order: Doc<"orders">, source: Doc<"messages">) {
  return (
    source.workspace === order.workspace &&
    source.orderId === order._id &&
    (source.provider === "gmail"
      ? (!source.gmailDirect || Boolean(source.gmailImportComplete)) &&
        Boolean(gmailDeliveryTarget(order, source))
      : emailKey(source.from) === emailKey(order.customerEmail) &&
        emailKey(source.from) !== emailKey(source.account))
  );
}
export const target = query({
  args: { artworkId: v.id("artworks"), batchId: v.optional(v.id("batches")) },
  returns: v.union(
    v.null(),
    v.object({
      sourceMessageId: v.id("messages"),
      gmailTest: v.boolean(),
      mailboxConnected: v.boolean(),
      recipients: v.array(v.string()),
      subject: v.string(),
    }),
  ),
  handler: async (ctx, a) => {
    const { artwork } = await artworkAccess(ctx, a.artworkId);
    const order = await ctx.db.get(artwork.orderId);
    if (!order || order.workspace !== artwork.workspace || order.origin === "studioSample")
      return null;
    if (a.batchId && (await ctx.db.get(a.batchId))?.artworkId !== artwork._id)
      fail("NOT_FOUND", "找不到本画作的批次");
    const scope = await sourceScope(ctx, a.batchId ?? artwork.latestBatch);
    const messages = ctx.db
      .query("messages")
      .withIndex("by_order", (q) => q.eq("orderId", artwork.orderId))
      .order("desc");
    let message: Doc<"messages"> | undefined;
    for await (const candidate of messages) {
      if (
        (!scope || scope === (candidate.originalOutlookId ? "copy" : "customer")) &&
        belongsToCustomer(order, candidate)
      ) {
        message = candidate;
        break;
      }
    }
    if (!message) return null;
    const connection = await ctx.db
      .query("connections")
      .withIndex("by_workspace_provider", (q) =>
        q.eq("workspace", artwork.workspace).eq("provider", message.provider ?? "microsoft"),
      )
      .unique();
    return {
      sourceMessageId: message._id,
      gmailTest: message.provider === "gmail" && !message.gmailDirect,
      mailboxConnected: Boolean(
        connection?.enabled && emailKey(connection.account) === emailKey(message.account),
      ),
      recipients: message.replyTo.length ? message.replyTo : [message.from],
      subject: message.subject,
    };
  },
});
export const request = mutation({
  args: {
    artworkId: v.id("artworks"),
    candidateId: v.id("candidates"),
    sourceMessageId: v.id("messages"),
    body: v.string(),
    intentKey: v.string(),
    selectAndSend: v.optional(v.boolean()),
  },
  returns: v.id("sendAttempts"),
  handler: async (ctx, a) => {
    const { user, artwork } = await artworkAccess(ctx, a.artworkId);
    bounded(a.body, 20000, "回复正文");
    bounded(a.intentKey, 150, "发送标识");
    const previous = await ctx.db
      .query("sendAttempts")
      .withIndex("by_intent", (q) => q.eq("workspace", user.workspace).eq("intentKey", a.intentKey))
      .unique();
    if (previous) {
      if (
        previous.artworkId !== artwork._id ||
        previous.candidateId !== a.candidateId ||
        previous.body !== a.body ||
        previous.sourceMessageId !== a.sourceMessageId
      )
        fail("INTENT_CONFLICT", "同一发送意图不能更改正文、图片或邮件");
      return previous._id;
    }
    const candidate = await ctx.db.get(a.candidateId),
      source = await ctx.db.get(a.sourceMessageId),
      order = await ctx.db.get(artwork.orderId);
    if (order?.origin === "studioSample")
      fail("NO_ORIGINAL_MAIL", "这是私有试构图，没有已核实的顾客原邮件。请从对应的真实订单发送。");
    if (
      !candidate ||
      candidate.artworkId !== artwork._id ||
      candidate.workspace !== user.workspace ||
      candidate.status !== "completed" ||
      !candidate.previewId ||
      !candidate.contentHash
    )
      fail("INVALID_CANDIDATE", "只能发送本画作已完成的构图");
    if (
      !source ||
      !order ||
      order.workspace !== user.workspace ||
      !belongsToCustomer(order, source)
    )
      fail("INVALID_SOURCE", "必须回复本订单对应的顾客来信");
    const scope = await sourceScope(ctx, candidate.batchId);
    if (scope && scope !== (source.originalOutlookId ? "copy" : "customer"))
      fail("SOURCE_SCOPE", "此批构图和所选来信来自不同的邮件来源，请选用对应批次。");
    const connection = await ctx.db
      .query("connections")
      .withIndex("by_workspace_provider", (q) =>
        q.eq("workspace", user.workspace).eq("provider", source.provider ?? "microsoft"),
      )
      .unique();
    if (!connection?.enabled || emailKey(connection.account) !== emailKey(source.account))
      fail("NO_MAILBOX", "邮箱授权失效或与原邮件不符");
    const dedupeKey = hash({
      artworkId: artwork._id,
      batchId: candidate.batchId,
      sourceMessageId: source._id,
    });
    const existing = await ctx.db
      .query("sendAttempts")
      .withIndex("by_dedupe", (q) => q.eq("workspace", user.workspace).eq("dedupeKey", dedupeKey))
      .unique();
    if (existing) {
      if (existing.candidateId !== a.candidateId || existing.body !== a.body)
        fail("ALREADY_SUBMITTED", "这批构图已有发送记录。请查看记录中的图片和正文。");
      return existing._id;
    }
    if (artwork.selectedCandidate !== candidate._id) {
      if (!a.selectAndSend)
        fail("SELECTION_CHANGED", "当前所选构图已改变。请查看最新选择后再发送。");
      await ctx.db.patch(artwork._id, { selectedCandidate: candidate._id });
    }
    const id = await ctx.db.insert("sendAttempts", {
      workspace: user.workspace,
      artworkId: artwork._id,
      batchId: candidate.batchId,
      candidateId: candidate._id,
      sourceMessageId: source._id,
      sourceExternalId: source.externalId,
      connectionId: connection._id,
      recipients: (source.replyTo.length ? source.replyTo : [source.from]).map(emailKey),
      subject: source.subject,
      imageHash: candidate.delivery?.hash ?? candidate.contentHash,
      previewId: candidate.delivery?.storageId ?? candidate.previewId,
      body: a.body,
      intentKey: a.intentKey,
      dedupeKey,
      status: "queued",
      createdAt: Date.now(),
    });
    await ctx.scheduler.runAfter(0, internal.mailWorker.send, { attemptId: id });
    return id;
  },
});
export const claim = internalMutation({
  args: { attemptId: v.id("sendAttempts") },
  returns: v.union(v.null(), sendDoc),
  handler: async (ctx, { attemptId }) => {
    const row = await ctx.db.get(attemptId);
    if (!row || row.status !== "queued") return null;
    const runId = `${row._id}:${Date.now()}`;
    await ctx.db.patch(attemptId, {
      status: row.draftId ? "attaching" : "creating",
      runId,
      error: undefined,
    });
    await ctx.scheduler.runAfter(180000, internal.mail.expire, { attemptId, runId });
    return { ...row, status: row.draftId ? ("attaching" as const) : ("creating" as const), runId };
  },
});
export const context = internalQuery({
  args: { attemptId: v.id("sendAttempts") },
  returns: v.object({
    attempt: sendDoc,
    connection: connectionDoc,
    order: orderDoc,
    source: messageDoc,
  }),
  handler: async (ctx, a) => {
    const attempt = await ctx.db.get(a.attemptId);
    if (!attempt) fail("NOT_FOUND", "发送记录不存在");
    const art = await ctx.db.get(attempt.artworkId),
      connection = await ctx.db.get(attempt.connectionId);
    const order = art ? await ctx.db.get(art.orderId) : null;
    const source = await ctx.db.get(attempt.sourceMessageId);
    if (
      !connection ||
      !order ||
      !source ||
      source.workspace !== attempt.workspace ||
      source.orderId !== order._id ||
      source.externalId !== attempt.sourceExternalId ||
      (source.provider ?? "microsoft") !== connection.provider ||
      emailKey(source.account) !== emailKey(connection.account) ||
      connection.workspace !== attempt.workspace ||
      order.workspace !== attempt.workspace
    )
      fail("BAD_SCOPE", "发送权限不匹配");
    return { attempt, connection, order, source };
  },
});
export const progress = internalMutation({
  args: {
    attemptId: v.id("sendAttempts"),
    runId: v.string(),
    status: sendStatus,
    draftId: v.optional(v.string()),
    attachmentId: v.optional(v.string()),
    error: v.optional(v.string()),
    providerId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { attemptId, runId, ...patch }) => {
    const row = await ctx.db.get(attemptId);
    if (!row || row.runId !== runId || ["confirmed", "failed", "unknown"].includes(row.status))
      fail("STALE_SEND", "发送执行已停止，请先核实状态");
    const legal: Record<string, string[]> = {
      creating: ["attaching", "unknown", "failed"],
      attaching: ["attaching", "submitting", "unknown", "failed"],
      submitting: ["accepted", "unknown", "failed"],
      accepted: ["confirmed", "unknown"],
    };
    if (!legal[row.status]?.includes(patch.status)) fail("INVALID_TRANSITION", "非法发送状态变更");
    await ctx.db.patch(attemptId, {
      ...patch,
      ...(patch.status === "accepted" ? { submittedAt: Date.now() } : {}),
      ...(patch.status === "confirmed" ? { confirmedAt: Date.now() } : {}),
    });
    if (patch.status === "accepted" || patch.status === "confirmed")
      await ctx.db.patch(row.artworkId, { status: "submitted" });
    return null;
  },
});
export const expire = internalMutation({
  args: { attemptId: v.id("sendAttempts"), runId: v.string() },
  returns: v.null(),
  handler: async (ctx, a) => {
    const row = await ctx.db.get(a.attemptId);
    if (row?.runId === a.runId && ["creating", "attaching", "submitting"].includes(row.status)) {
      await ctx.db.patch(row._id, {
        status: "unknown",
        error: "请求超时，投递状态待核实；不会创建第二封邮件",
      });
      await ctx.scheduler.runAfter(0, internal.mailWorker.reconcile, { attemptId: row._id });
    }
    return null;
  },
});
export const reconciliation = internalMutation({
  args: {
    attemptId: v.id("sendAttempts"),
    confirmed: v.boolean(),
    draftId: v.optional(v.string()),
    providerId: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, a) => {
    const row = await ctx.db.get(a.attemptId);
    if (!row || row.status === "confirmed") return null;
    await ctx.db.patch(row._id, {
      status: a.confirmed ? "confirmed" : "unknown",
      draftId: a.draftId ?? row.draftId,
      providerId: a.providerId ?? row.providerId,
      error: a.confirmed ? undefined : (a.error ?? "暂未找到已发送记录，请稍后再次核实；没有重发"),
      reconciledAt: Date.now(),
      ...(a.confirmed ? { confirmedAt: Date.now() } : {}),
    });
    if (a.confirmed) await ctx.db.patch(row.artworkId, { status: "submitted" });
    return null;
  },
});
export const check = mutation({
  args: { attemptId: v.id("sendAttempts") },
  returns: v.null(),
  handler: async (ctx, a) => {
    const row = await ctx.db.get(a.attemptId);
    if (!row) fail("NOT_FOUND", "发送记录不存在");
    await artworkAccess(ctx, row.artworkId);
    if (!["accepted", "unknown"].includes(row.status)) return null;
    await ctx.scheduler.runAfter(0, internal.mailWorker.reconcile, a);
    return null;
  },
});
export const retry = mutation({
  args: { attemptId: v.id("sendAttempts") },
  returns: v.null(),
  handler: async (ctx, a) => {
    const row = await ctx.db.get(a.attemptId);
    if (!row) fail("NOT_FOUND", "发送记录不存在");
    await artworkAccess(ctx, row.artworkId);
    if (row.status !== "failed") fail("RECONCILE_REQUIRED", "状态未知时必须先核实，不能直接重发");
    await ctx.db.patch(row._id, { status: "queued", error: undefined });
    await ctx.scheduler.runAfter(0, internal.mailWorker.send, a);
    return null;
  },
});
