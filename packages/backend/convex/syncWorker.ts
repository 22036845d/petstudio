"use node";
import sharp from "sharp";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  normalizeSpec,
  associateMail,
  usablePhoto,
  hashBytes,
  emailKey,
  stripQuoted,
} from "@petstudio/domain";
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
  args: { runId: v.id("syncRuns"), workspace: v.string() },
  returns: v.null(),
  handler: async (ctx, { runId, workspace }) => {
    let imported = 0;
    const touched = new Set<Id<"orders">>();
    try {
      const connections = await ctx.runQuery(internal.connections.forWorkspace, { workspace }),
        shop = connections.find((c) => c.provider === "shopify" && c.enabled),
        mail = connections.find((c) => c.provider === "microsoft" && c.enabled);
      if (!shop || !mail) throw Error("Shopify 或 Outlook 未连接");
      const shopToken = await ctx.runAction(internal.connections.token, { id: shop._id }),
        graph = new GraphClient(await ctx.runAction(internal.connections.token, { id: mail._id }));
      const syncAt = Date.now();
      let after = shop.cursor || undefined;
      for (let page = 0; page < 4; page++) {
        const orders = await ordersPage(shop.account, shopToken, shop.watermark - 120000, after);
        for (const order of orders.nodes) {
          const orderId = await ctx.runMutation(internal.pipeline.upsertOrder, {
            order: {
              workspace,
              shop: shop.account,
              externalId: order.id,
              number: order.name,
              customerEmail: emailKey(order.email ?? ""),
              note: order.note ?? "",
              updatedAt: Date.parse(order.updatedAt),
              status: order.email ? "waiting" : "error",
              ...(!order.email ? { error: "Shopify 订单没有顾客邮箱，不能可靠关联来信" } : {}),
            },
            items: order.lineItems.nodes.map((item) => ({
              lineItemId: item.id,
              quantity: item.quantity,
              title: item.title,
              rawOptions: JSON.stringify({
                variant: item.variantTitle,
                attributes: item.customAttributes,
                options: item.variant?.selectedOptions,
              }),
              spec: normalizeSpec(item),
            })),
          });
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
            if (meta.contentType.startsWith("image/") && meta.size > 20 * 1024 * 1024)
              throw Error("相关邮件有超过 20 MiB 的照片，本次未忽略后继续生成；请提供可处理版本");
            if (/image\/(heic|heif)/i.test(meta.contentType))
              throw Error(
                "相关邮件包含 HEIC/HEIF 原图，当前预处理不支持；请转换为 JPEG/PNG 后重新同步",
              );
            if (
              meta["@odata.type"] !== "#microsoft.graph.fileAttachment" ||
              !usablePhoto({
                contentType: meta.contentType,
                size: meta.size,
                name: meta.name,
                inline: meta.isInline,
              })
            )
              continue;
            const full = await graph.request<Attachment>(
              `/me/messages/${encodeURIComponent(m.id)}/attachments/${encodeURIComponent(meta.id)}`,
            );
            if (!full.contentBytes) throw Error("相关图片附件暂时无法读取，未触发不完整生成");
            const bytes = new Uint8Array(Buffer.from(full.contentBytes, "base64"));
            let dimensions;
            try {
              dimensions = await sharp(Buffer.from(bytes)).metadata();
            } catch {
              throw Error("相关图片附件无法解码，未静默忽略该照片");
            }
            if (
              !usablePhoto({
                contentType: meta.contentType,
                size: bytes.length,
                width: dimensions.width,
                height: dimensions.height,
                name: meta.name,
                inline: meta.isInline,
              })
            )
              continue;
            const storageId = await ctx.storage.store(
              new Blob([bytes], { type: meta.contentType }),
            );
            const previewBytes = await sharp(Buffer.from(bytes))
              .rotate()
              .resize({ width: 1400, height: 1400, fit: "inside", withoutEnlargement: true })
              .jpeg({ quality: 85 })
              .toBuffer();
            const previewId = await ctx.storage.store(
              new Blob([new Uint8Array(previewBytes)], { type: "image/jpeg" }),
            );
            let used = false;
            try {
              const result = await ctx.runMutation(internal.pipeline.attachAsset, {
                workspace,
                orderId: order._id,
                storageId,
                previewId,
                hash: hashBytes(bytes),
                name: meta.name,
                contentType: meta.contentType,
                size: bytes.length,
                width: dimensions.width!,
                height: dimensions.height!,
                sources: [{ messageId, attachmentId: meta.id }],
              });
              used = result.used;
            } finally {
              if (!used) {
                await ctx.storage.delete(storageId);
                await ctx.storage.delete(previewId);
              }
            }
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
      await ctx.runMutation(internal.sync.finish, { runId, imported });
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
