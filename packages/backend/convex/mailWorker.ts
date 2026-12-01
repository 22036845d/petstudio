"use node";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { GraphClient, GraphError, assertReplySource, sendReply } from "./providers/graph";
import { gmailBinding, matchesRelay } from "./providers/gmailBinding";
import { lookupMail, replyOptions, submitReply, replyId, matchesSent } from "./providers/gmail";
export const send = internalAction({
  args: { attemptId: v.id("sendAttempts") },
  returns: v.null(),
  handler: async (ctx, a) => {
    const row = await ctx.runMutation(internal.mail.claim, a);
    if (!row?.runId) return null;
    let sideEffect = false;
    try {
      const {
        connection,
        order,
        source: frozenSource,
      } = await ctx.runQuery(internal.mail.context, a);
      if (!connection.enabled) throw Error("邮箱连接已停用");
      if (connection.provider === "gmail") {
        const binding = gmailBinding(row.workspace, row.sourceExternalId);
        if (!binding || !matchesRelay(binding, order, frozenSource))
          throw Error("Gmail 测试来信与订单不符");
        const original = await lookupMail(binding, row.sourceExternalId, "inbox");
        if (!original) throw Error("Gmail 测试原邮件已不存在");
        const preview = await ctx.storage.get(row.previewId);
        if (!preview) throw Error("所选图片不存在");
        const options = replyOptions(
          binding,
          original,
          row,
          Buffer.from(await preview.arrayBuffer()),
        );
        await ctx.runMutation(internal.mail.progress, {
          ...a,
          runId: row.runId,
          status: "attaching",
        });
        await ctx.runMutation(internal.mail.progress, {
          ...a,
          runId: row.runId,
          status: "submitting",
          providerId: options.messageId,
        });
        sideEffect = true;
        await submitReply(binding, options);
        await ctx.runMutation(internal.mail.progress, {
          ...a,
          runId: row.runId,
          status: "accepted",
          providerId: options.messageId,
        });
        await ctx.scheduler.runAfter(5000, internal.mailWorker.reconcile, a);
        return null;
      }
      const graph = new GraphClient(
        await ctx.runAction(internal.connections.token, { id: connection._id }),
      );
      const source = await graph.message(row.sourceExternalId);
      assertReplySource(source, order.customerEmail, connection.account, row.recipients);
      const preview = await ctx.storage.get(row.previewId);
      if (!preview || preview.size >= 3_000_000)
        throw Error("所选图片不存在或超过附件大小限制，未发送");
      const imageBase64 = Buffer.from(await preview.arrayBuffer()).toString("base64");
      sideEffect = true;
      const draftId = await sendReply(
        graph,
        {
          sourceId: row.sourceExternalId,
          body: row.body,
          recipients: row.recipients,
          intent: row.dedupeKey,
          imageBase64,
          imageHash: row.imageHash,
          draftId: row.draftId,
          attachmentId: row.attachmentId,
        },
        {
          saveDraft: async (draftId) => {
            await ctx.runMutation(internal.mail.progress, {
              ...a,
              runId: row.runId!,
              status: "attaching",
              draftId,
            });
          },
          saveAttachment: async (attachmentId) => {
            await ctx.runMutation(internal.mail.progress, {
              ...a,
              runId: row.runId!,
              status: "attaching",
              attachmentId,
            });
          },
          beforeSend: async () => {
            await ctx.runMutation(internal.mail.progress, {
              ...a,
              runId: row.runId!,
              status: "submitting",
            });
          },
        },
      );
      await ctx.runMutation(internal.mail.progress, {
        ...a,
        runId: row.runId,
        status: "accepted",
        draftId,
      });
      await ctx.scheduler.runAfter(5000, internal.mailWorker.reconcile, a);
    } catch (e) {
      const unknown =
        sideEffect && (!(e instanceof GraphError) || e.status >= 500 || e.status === 408);
      try {
        await ctx.runMutation(internal.mail.progress, {
          ...a,
          runId: row.runId,
          status: unknown ? "unknown" : "failed",
          error: unknown
            ? "请求结果待核实，没有创建第二封邮件"
            : e instanceof Error
              ? e.message
              : "发送失败",
        });
      } catch {
        /* Lease already expired: retain unknown. */
      }
      if (unknown) await ctx.scheduler.runAfter(5000, internal.mailWorker.reconcile, a);
    }
    return null;
  },
});
export const reconcile = internalAction({
  args: { attemptId: v.id("sendAttempts") },
  returns: v.null(),
  handler: async (ctx, a) => {
    try {
      const { attempt, connection, order, source } = await ctx.runQuery(internal.mail.context, a);
      if (attempt.status === "confirmed") return null;
      if (connection.provider === "gmail") {
        const binding = gmailBinding(attempt.workspace, attempt.sourceExternalId);
        if (!binding || !matchesRelay(binding, order, source)) throw Error("测试连接与原邮件不符");
        const id = replyId(binding, attempt.dedupeKey),
          mail = await lookupMail(binding, id, "sent");
        const preview = await ctx.storage.get(attempt.previewId);
        const confirmed = Boolean(
          mail &&
          preview &&
          matchesSent(binding, mail, attempt, new Uint8Array(await preview.arrayBuffer())),
        );
        await ctx.runMutation(internal.mail.reconciliation, {
          ...a,
          confirmed,
          providerId: id,
          ...(confirmed ? {} : { error: "Gmail 已发送记录尚未核实，请稍后重查" }),
        });
        return null;
      }
      const graph = new GraphClient(
        await ctx.runAction(internal.connections.token, { id: connection._id }),
      );
      let found = null;
      if (attempt.draftId) {
        try {
          found = await graph.message(attempt.draftId);
        } catch (e) {
          if (!(e instanceof GraphError) || e.status !== 404) throw e;
        }
      }
      if (!found) found = await graph.findIntent(attempt.dedupeKey, attempt.createdAt);
      if (found && !found.isDraft && found.sentDateTime) {
        await ctx.runMutation(internal.mail.reconciliation, {
          ...a,
          confirmed: true,
          providerId: found.id,
        });
      } else {
        await ctx.runMutation(internal.mail.reconciliation, {
          ...a,
          confirmed: false,
          ...(found ? { draftId: found.id } : {}),
          error: found
            ? "已找到原回复草稿，尚未确认已发送；为避免重复投递，未重新调用 send"
            : "尚未找到已发送记录，状态待核实；没有重发",
        });
      }
    } catch {
      await ctx.runMutation(internal.mail.reconciliation, {
        ...a,
        confirmed: false,
        error: "暂时无法连接邮箱核实状态；没有重发",
      });
    }
    return null;
  },
});
