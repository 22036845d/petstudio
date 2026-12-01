"use node";
import { storeOrder, storePhoto, shouldLoadPhoto } from "./providers/importMaterial";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { associateMail, emailKey, stripQuoted } from "@petstudio/domain";
import { gmailBindings } from "./providers/gmailBinding";
import { ordersPage } from "./providers/shopify";
import { GraphClient, type GraphMessage } from "./providers/graph";
type MailPage = { value: GraphMessage[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string };
type Attachment = {
  id: string;
  name: string;
  contentType: string;
  size: number;
  isInline: boolean;
  "@odata.type": string;
  contentBytes?: string;
};
export const run = internalAction({
  args: { runId: v.id("syncRuns"), workspace: v.string(), manual: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { runId, workspace, manual = false }) => {
    let imported = 0;
    const touched = new Set<Id<"orders">>();
    try {
      const connections = await ctx.runQuery(internal.connections.forWorkspace, { workspace }),
        shop = connections.find((c) => c.provider === "shopify" && c.enabled),
        mail = connections.find((c) => c.provider === "microsoft" && c.enabled),
        gmail = connections.find((c) => c.provider === "gmail" && c.enabled);
      const errors: string[] = [];
      if (gmail) {
        try {
          imported += await ctx.runAction(internal.gmailInbox.poll, { workspace, manual });
        } catch (e) {
          errors.push(e instanceof Error ? e.message : "Gmail 收件失败");
        }
        if (manual)
          for (const b of gmailBindings(workspace)) {
            try {
              await ctx.runAction(internal.gmailTest.syncOne, {
                workspace,
                messageId: b.rfcMessageId,
              });
            } catch (e) {
              errors.push(b.number + " " + (e instanceof Error ? e.message : "来信读取失败"));
            }
          }
        if (!mail) {
          await ctx.runMutation(internal.sync.finish, {
            runId,
            imported,
            ...(errors.length ? { error: errors.join(" / ") } : {}),
          });
          return null;
        }
      }
      if (!shop || !mail) throw Error("Shopify 或 Outlook 未连接");
      const shopToken = await ctx.runAction(internal.connections.token, { id: shop._id }),
        graph = new GraphClient(await ctx.runAction(internal.connections.token, { id: mail._id }));
      const syncAt = Date.now();
      let after = shop.cursor || undefined;
      for (let page = 0; page < 4; page++) {
        const orders = await ordersPage(shop.account, shopToken, shop.watermark - 120000, after);
        for (const order of orders.nodes) {
          const orderId = await storeOrder(ctx, workspace, shop.account, order);
          touched.add(orderId);
        }
        after = orders.pageInfo.hasNextPage ? (orders.pageInfo.endCursor ?? undefined) : undefined;
        if (!after) break;
      }
      await ctx.runMutation(internal.connections.update, {
        id: shop._id,
        ...(after ? { cursor: after } : { cursor: "", watermark: syncAt }),
        lastSuccess: syncAt,
      });
      const records = await ctx.runQuery(internal.sync.records, { workspace }),
        identities = records.map(({ order, messages }) => ({
          shop: order.shop,
          externalId: order.externalId,
          number: order.number,
          customerEmail: order.customerEmail,
          conversationIds: [...new Set(messages.map((m) => m.conversationId))],
        }));
      const select =
        "id,subject,conversationId,internetMessageId,body,from,toRecipients,replyTo,receivedDateTime,internetMessageHeaders";
      let next: string | undefined =
        mail.cursor ||
        `/me/mailFolders/inbox/messages/delta?$select=${select}&$filter=${encodeURIComponent(`receivedDateTime ge ${new Date(mail.watermark).toISOString()}`)}&$top=50`;
      const mails: GraphMessage[] = [];
      let checkpoint = next;
      for (let page = 0; page < 3 && next; page++) {
        const result: MailPage = await graph.request(next);
        mails.push(...result.value.filter((m) => m.from && m.body));
        checkpoint = result["@odata.deltaLink"] ?? result["@odata.nextLink"] ?? checkpoint;
        next = result["@odata.nextLink"];
      }
      // Include necessary prior context for any changed order. Only matching threads, never the entire mailbox.
      const threads = new Set<string>();
      for (const m of mails) {
        const order = associateMail(
          {
            id: m.id,
            subject: m.subject,
            conversationId: m.conversationId,
            from: m.from?.emailAddress.address ?? "",
            to: m.toRecipients.map((x) => x.emailAddress.address),
            replyTo: m.replyTo?.map((x) => x.emailAddress.address) ?? [],
            text: m.body.content,
            receivedAt: Date.parse(m.receivedDateTime),
          },
          identities,
          shop.account,
          mail.account,
        );
        if (order) threads.add(m.conversationId);
      }
      for (const thread of threads) {
        let url: string | undefined =
          `/me/messages?$select=${select}&$top=50&$filter=${encodeURIComponent(`conversationId eq '${thread.replaceAll("'", "''")}'`)}`;
        for (let page = 0; url && page < 4; page++) {
          const result: MailPage = await graph.request(url);
          mails.push(...result.value);
          url = result["@odata.nextLink"];
        }
        if (url) throw Error("相关会话超过 200 封，本次未截断生成；需要扩大该会话读取范围");
      }
      const unique = [...new Map(mails.map((m) => [m.id, m])).values()].sort(
        (a, b) => Date.parse(a.receivedDateTime) - Date.parse(b.receivedDateTime),
      );
      for (const m of unique) {
        if (/^(automatic reply|auto.?reply|out of office|自動回覆|自动回复)/i.test(m.subject))
          continue;
        if (
          m.internetMessageHeaders?.some(
            (h) => h.name.toLowerCase() === "auto-submitted" && h.value.toLowerCase() !== "no",
          )
        )
          continue;
        const identity = {
          id: m.id,
          subject: m.subject,
          conversationId: m.conversationId,
          from: m.from?.emailAddress.address ?? "",
          to: m.toRecipients.map((x) => x.emailAddress.address),
          replyTo: m.replyTo?.map((x) => x.emailAddress.address) ?? [],
          text: m.body.content,
          receivedAt: Date.parse(m.receivedDateTime),
        };
        const match = associateMail(identity, identities, shop.account, mail.account);
        if (!match) continue;
        const order = records.find(
          (r) => r.order.shop === match.shop && r.order.externalId === match.externalId,
        )!.order;
        const messageId = await ctx.runMutation(internal.pipeline.upsertMessage, {
          workspace,
          orderId: order._id,
          account: mail.account,
          externalId: m.id,
          conversationId: m.conversationId,
          internetMessageId: m.internetMessageId ?? "",
          from: emailKey(identity.from),
          to: identity.to.map(emailKey),
          replyTo: identity.replyTo.map(emailKey),
          subject: m.subject,
          original: m.body.content,
          text: stripQuoted(m.body.content),
          receivedAt: identity.receivedAt,
          relevant: true,
        });
        touched.add(order._id);
        // hasAttachments=false can still have customer inline photos. Always enumerate.
        let path: string | undefined =
          `/me/messages/${encodeURIComponent(m.id)}/attachments?$select=id,name,contentType,size,isInline&$top=50`;
        for (let page = 0; path && page < 4; page++) {
          const list: { value: Attachment[]; "@odata.nextLink"?: string } =
            await graph.request(path);
          for (const meta of list.value) {
            const photo = {
              name: meta.name,
              contentType: meta.contentType,
              size: meta.size,
              inline: meta.isInline,
            };
            if (
              meta["@odata.type"] !== "#microsoft.graph.fileAttachment" ||
              !shouldLoadPhoto(photo)
            )
              continue;
            const full = await graph.request<Attachment>(
              `/me/messages/${encodeURIComponent(m.id)}/attachments/${encodeURIComponent(meta.id)}`,
            );
            if (!full.contentBytes) throw Error("相关图片附件无法读取，未继续生成");
            await storePhoto(
              ctx,
              workspace,
              order._id,
              messageId,
              meta.id,
              photo,
              Buffer.from(full.contentBytes, "base64"),
            );
          }
          path = list["@odata.nextLink"];
        }
        if (path) throw Error("邮件附件超过处理范围，保留同步游标等待扩展；未触发不完整生成");
        imported++;
      }
      // All pages/context in this run are committed before any paid generation is scheduled.
      for (const orderId of touched) await ctx.runMutation(internal.pipeline.finalize, { orderId });
      await ctx.runMutation(internal.connections.update, {
        id: mail._id,
        cursor: checkpoint,
        lastSuccess: Date.now(),
      });
      await ctx.runMutation(internal.sync.finish, {
        runId,
        imported,
        ...(errors.length ? { error: errors.join(" / ") } : {}),
      });
    } catch (e) {
      await ctx.runMutation(internal.sync.finish, {
        runId,
        imported,
        error: e instanceof Error ? e.message : "同步失败",
      });
    }
    return null;
  },
});
