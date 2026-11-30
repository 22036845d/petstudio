import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { DEFAULT_REPLY, ARRANGE_PROMPT, COMPOSE_PROMPT } from "@petstudio/domain";
import { fail } from "./access";
export const resetSendTest = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (process.env.ENABLE_TEST_FIXTURES !== "true") fail("FIXTURES_DISABLED", "测试数据未启用");
    const order = await ctx.db
      .query("orders")
      .withIndex("by_identity", (q) =>
        q
          .eq("workspace", "fixture-studio")
          .eq("shop", "fixture.myshopify.com")
          .eq("externalId", "fixture-order"),
      )
      .unique();
    if (!order) return null;
    const artworks = await ctx.db
      .query("artworks")
      .withIndex("by_order", (q) => q.eq("orderId", order._id))
      .collect();
    for (const a of artworks) {
      const sends = await ctx.db
        .query("sendAttempts")
        .withIndex("by_artwork", (q) => q.eq("artworkId", a._id))
        .collect();
      for (const s of sends)
        if (s.workspace === "fixture-studio" && s.sourceExternalId === "fixture-incoming-message")
          await ctx.db.delete(s._id);
      await ctx.db.patch(a._id, { status: "ready", selectedCandidate: undefined });
    }
    const settings = await ctx.db
      .query("settings")
      .withIndex("by_workspace", (q) => q.eq("workspace", "fixture-studio"))
      .unique();
    if (settings) await ctx.db.patch(settings._id, { defaultReply: DEFAULT_REPLY });
    return null;
  },
});
// Internal-only, opt-in fixtures. No real customer, provider credentials or model outputs.
export const seed = internalMutation({
  args: { files: v.array(v.id("_storage")) },
  returns: v.id("artworks"),
  handler: async (ctx, { files }) => {
    if (process.env.ENABLE_TEST_FIXTURES !== "true" || files.length !== 4)
      fail("FIXTURES_DISABLED", "合成测试数据未启用");
    const workspace = "fixture-studio";
    const existing = await ctx.db
      .query("orders")
      .withIndex("by_identity", (q) =>
        q
          .eq("workspace", workspace)
          .eq("shop", "fixture.myshopify.com")
          .eq("externalId", "fixture-order"),
      )
      .unique();
    if (existing) {
      const art = await ctx.db
        .query("artworks")
        .withIndex("by_order", (q) => q.eq("orderId", existing._id))
        .first();
      if (art) return art._id;
    }
    const settings = await ctx.db
      .query("settings")
      .withIndex("by_workspace", (q) => q.eq("workspace", workspace))
      .unique();
    if (!settings)
      await ctx.db.insert("settings", {
        workspace,
        defaultReply: DEFAULT_REPLY,
        arrangePrompt: ARRANGE_PROMPT,
        composePrompt: COMPOSE_PROMPT,
        promptVersion: 1,
        maxConcurrency: 2,
        maxAttempts: 2,
        syncEnabled: false,
        mode: "test",
      });
    const orderId = await ctx.db.insert("orders", {
      workspace,
      shop: "fixture.myshopify.com",
      externalId: "fixture-order",
      number: "#TEST-100",
      customerEmail: "customer@example.test",
      note: "合成测试数据",
      updatedAt: Date.now(),
      status: "ready",
    });
    const spec = {
      width: 12,
      height: 8,
      unit: "in" as const,
      pets: 1,
      people: 0,
      decorations: [],
      prohibitions: [],
    };
    const artworkId = await ctx.db.insert("artworks", {
      workspace,
      orderId,
      lineItemId: "fixture-line",
      unitIndex: 0,
      title: "合成测试画作",
      rawOptions: "12 × 8 inches / 1 Pet / Glass Garden: None",
      spec,
      status: "ready",
      customerApproval: "pending",
      updatedAt: Date.now(),
    });
    const messageId = await ctx.db.insert("messages", {
      workspace,
      orderId,
      account: "studio@example.test",
      externalId: "fixture-incoming-message",
      conversationId: "fixture-thread",
      internetMessageId: "fixture-message",
      replyTo: ["customer@example.test"],
      from: "customer@example.test",
      to: ["studio@example.test"],
      subject: "Order #TEST-100 · Synthetic test only",
      original: "Please keep the plain background. Synthetic fixture, not a customer order.",
      text: "Please keep the plain background. Synthetic fixture, not a customer order.",
      receivedAt: Date.now(),
      relevant: true,
    });
    const assetId = await ctx.db.insert("assets", {
      workspace,
      orderId,
      storageId: files[0]!,
      hash: "fixture-reference",
      name: "synthetic-reference.png",
      contentType: "image/png",
      size: 2000,
      width: 900,
      height: 600,
      sources: [{ messageId, attachmentId: "fixture-attachment" }],
    });
    const snapshotId = await ctx.db.insert("snapshots", {
      workspace,
      artworkId,
      hash: "fixture-snapshot",
      spec,
      assetIds: [assetId],
      messageIds: [messageId],
      notes: "合成测试，未经模型生成",
      arrangePrompt: ARRANGE_PROMPT,
      composePrompt: COMPOSE_PROMPT,
      promptVersion: 1,
      model: "SYNTHETIC_TEST_FIXTURE",
      arrangement: {
        summaryZh: "这是用于验证登录、界面、私有图片和实时同步的合成样本，未调用图片模型。",
        requirements: [{ text: "Plain background", sourceMessageId: messageId }],
        assumptions: ["合成测试数据，不能作为真实生成成果"],
        upgrades: [],
        subjects: [
          {
            id: "pet",
            kind: "pet",
            description: "测试猫图形",
            assetIds: [assetId],
            primaryAssetId: assetId,
            reason: "本测试只有一张参考图",
          },
        ],
        referenceAssetIds: [assetId],
        exclusions: [],
        prohibitions: [],
        placement: [],
      },
    });
    const batchId = await ctx.db.insert("batches", {
      workspace,
      artworkId,
      snapshotId,
      requestKey: "fixture",
      state: "ready",
      createdAt: Date.now(),
    });
    for (const [i, label] of (["A", "B", "C"] as const).entries())
      await ctx.db.insert("candidates", {
        workspace,
        artworkId,
        batchId,
        label,
        status: "completed",
        attempts: 0,
        storageId: files[i + 1]!,
        previewId: files[i + 1]!,
        contentHash: `synthetic-${label}`,
        model: "SYNTHETIC_TEST_FIXTURE",
        providerId: "none",
        finishedAt: Date.now(),
      });
    await ctx.db.patch(artworkId, { latestBatch: batchId, latestSnapshot: snapshotId });
    await ctx.db.insert("connections", {
      workspace,
      provider: "microsoft",
      account: "studio@example.test",
      sealed: "no-real-credentials",
      enabled: true,
      watermark: 0,
    });
    return artworkId;
  },
});
