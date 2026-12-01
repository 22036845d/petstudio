import { v } from "convex/values";
import {
  query,
  internalQuery,
  internalMutation,
  action,
  internalAction,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { connectionDoc, connectionFields } from "./schema";
import { member, fail } from "./access";
import { hash } from "@petstudio/domain";
import { seal, unseal } from "./vault";
import { GraphClient } from "./providers/graph";
import {
  acquireShopifyToken,
  resolveShopifyToken,
  type ExternalCredentials,
} from "./providers/shopifyAuth";
import { ordersPage } from "./providers/shopify";
export const list = query({
  args: {},
  returns: v.object({
    connections: v.array(
      v.object({
        provider: v.string(),
        account: v.string(),
        enabled: v.boolean(),
        lastSuccess: v.optional(v.number()),
        lastError: v.optional(v.string()),
      }),
    ),
    modelConfigured: v.boolean(),
    microsoftConfigured: v.boolean(),
    gmailTestWorkspace: v.boolean(),
  }),
  handler: async (ctx) => {
    const { workspace } = await member(ctx);
    const rows = await ctx.db
      .query("connections")
      .withIndex("by_workspace_provider", (q) => q.eq("workspace", workspace))
      .collect();
    return {
      connections: rows.map(({ provider, account, enabled, lastSuccess, lastError }) => ({
        provider,
        account,
        enabled,
        lastSuccess,
        lastError,
      })),
      modelConfigured: Boolean(process.env.OPENAI_API_KEY),
      microsoftConfigured: Boolean(process.env.MICROSOFT_CLIENT_ID),
      gmailTestWorkspace: workspace === "gmail-test",
    };
  },
});
export const get = internalQuery({
  args: { id: v.id("connections") },
  returns: v.union(v.null(), connectionDoc),
  handler: async (ctx, a) => await ctx.db.get(a.id),
});
export const forWorkspace = internalQuery({
  args: { workspace: v.string() },
  returns: v.array(connectionDoc),
  handler: async (ctx, a) =>
    await ctx.db
      .query("connections")
      .withIndex("by_workspace_provider", (q) => q.eq("workspace", a.workspace))
      .collect(),
});
export const save = internalMutation({
  args: connectionFields,
  returns: v.id("connections"),
  handler: async (ctx, a) => {
    const row = await ctx.db
      .query("connections")
      .withIndex("by_workspace_provider", (q) =>
        q.eq("workspace", a.workspace).eq("provider", a.provider),
      )
      .unique();
    if (row) {
      if (row.account !== a.account)
        fail("ACCOUNT_CHANGE", "已有连接属于另一商店或邮箱，请由管理员迁移");
      await ctx.db.patch(row._id, a);
      return row._id;
    }
    return await ctx.db.insert("connections", a);
  },
});
export const update = internalMutation({
  args: {
    id: v.id("connections"),
    sealed: v.optional(v.string()),
    cursor: v.optional(v.string()),
    watermark: v.optional(v.number()),
    lastSuccess: v.optional(v.number()),
    lastError: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { id, ...a }) => {
    await ctx.db.patch(id, a);
    return null;
  },
});
export const token = internalAction({
  args: { id: v.id("connections") },
  returns: v.string(),
  handler: async (ctx, { id }): Promise<string> => {
    const c = await ctx.runQuery(internal.connections.get, { id });
    if (!c || !c.enabled) throw Error("外部连接不可用");
    if (c.provider === "gmail") throw Error("此邮箱使用 Gmail 测试连接");
    const scope = `${c.workspace}:${c.provider}:${c.account}`,
      secret = await unseal(scope, c.sealed);
    if (c.provider === "shopify") {
      try {
        const result = await resolveShopifyToken(c.account, secret);
        if (result.renewed)
          await ctx.runMutation(internal.connections.update, {
            id,
            sealed: await seal(scope, result.credentials),
            lastError: "",
          });
        return result.credentials.accessToken!;
      } catch (error) {
        await ctx.runMutation(internal.connections.update, {
          id,
          lastError: error instanceof Error ? error.message : "Shopify 授权不可用",
        });
        throw error;
      }
    }
    if (secret.accessToken && secret.expiresAt && secret.expiresAt > Date.now() + 90000)
      return secret.accessToken;
    if (!secret.refreshToken) throw Error("Microsoft 授权需要重新连接");
    let result;
    try {
      result = await exchange({ grant_type: "refresh_token", refresh_token: secret.refreshToken });
    } catch (error) {
      await ctx.runMutation(internal.connections.update, {
        id,
        lastError: error instanceof Error ? error.message : "授权需要重新连接",
      });
      throw error;
    }
    const encrypted = await seal(scope, {
      accessToken: result.access_token,
      refreshToken: result.refresh_token ?? secret.refreshToken,
      expiresAt: Date.now() + result.expires_in * 1000,
    });
    await ctx.runMutation(internal.connections.update, { id, sealed: encrypted, lastError: "" });
    return result.access_token;
  },
});
export async function exchange(params: Record<string, string>) {
  const id = process.env.MICROSOFT_CLIENT_ID;
  if (!id) throw Error("缺少 MICROSOFT_CLIENT_ID");
  const body = new URLSearchParams({
    ...params,
    client_id: id,
    scope: "offline_access User.Read Mail.ReadWrite Mail.Send",
  });
  if (process.env.MICROSOFT_CLIENT_SECRET)
    body.set("client_secret", process.env.MICROSOFT_CLIENT_SECRET);
  const tenant = process.env.MICROSOFT_TENANT ?? "consumers";
  if (!/^(consumers|common|[a-f0-9-]{36})$/i.test(tenant)) throw Error("Microsoft tenant 配置无效");
  const r = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    body,
    signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw Error(`Microsoft 授权失败 (${r.status})，请重新连接`);
  return (await r.json()) as { access_token: string; refresh_token?: string; expires_in: number };
}
export const createState = internalMutation({
  args: { stateHash: v.string(), verifier: v.string() },
  returns: v.null(),
  handler: async (ctx, a) => {
    const { workspace } = await member(ctx);
    await ctx.db.insert("oauthStates", {
      workspace,
      ...a,
      expiresAt: Date.now() + 600000,
      used: false,
    });
    return null;
  },
});
export const consumeState = internalMutation({
  args: { stateHash: v.string() },
  returns: v.object({ workspace: v.string(), verifier: v.string() }),
  handler: async (ctx, a) => {
    const state = await ctx.db
      .query("oauthStates")
      .withIndex("by_state", (q) => q.eq("stateHash", a.stateHash))
      .unique();
    if (!state || state.used || state.expiresAt < Date.now())
      fail("INVALID_OAUTH_STATE", "授权链接已失效");
    await ctx.db.patch(state._id, { used: true });
    return { workspace: state.workspace, verifier: state.verifier };
  },
});
export const beginMicrosoft = action({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    if (!process.env.MICROSOFT_CLIENT_ID) throw Error("请先在服务端配置 Microsoft 应用 client ID");
    const state = crypto.randomUUID() + crypto.randomUUID(),
      verifier = (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "");
    const digest = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    );
    const challenge = btoa(String.fromCharCode(...digest))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    await ctx.runMutation(internal.connections.createState, { stateHash: hash(state), verifier });
    const url = new URL(
      `https://login.microsoftonline.com/${process.env.MICROSOFT_TENANT ?? "consumers"}/oauth2/v2.0/authorize`,
    );
    url.search = new URLSearchParams({
      client_id: process.env.MICROSOFT_CLIENT_ID,
      response_type: "code",
      redirect_uri: `${process.env.CONVEX_SITE_URL}/oauth/microsoft`,
      scope: "offline_access User.Read Mail.ReadWrite Mail.Send",
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      prompt: "select_account",
    }).toString();
    return url.toString();
  },
});
export const bootstrap = internalAction({
  args: {
    workspace: v.string(),
    provider: v.optional(v.union(v.literal("shopify"), v.literal("microsoft"))),
  },
  returns: v.array(v.string()),
  handler: async (ctx, { workspace, provider }) => {
    const done: string[] = [];
    const shop = process.env.SHOPIFY_SHOP,
      token = process.env.SHOPIFY_ADMIN_TOKEN;
    const clientId = process.env.SHOPIFY_CLIENT_ID,
      clientSecret = process.env.SHOPIFY_CLIENT_SECRET;
    if (provider !== "microsoft" && shop && (token || (clientId && clientSecret))) {
      const credentials: ExternalCredentials =
        clientId && clientSecret
          ? await acquireShopifyToken(shop, clientId, clientSecret)
          : { accessToken: token };
      if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) throw Error("无效 Shopify 商店域名");
      const r = await fetch(`https://${shop}/admin/api/2026-10/graphql.json`, {
        method: "POST",
        headers: {
          "X-Shopify-Access-Token": credentials.accessToken!,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query: "{ shop { id myshopifyDomain } }" }),
        signal: AbortSignal.timeout(30000),
      });
      const data = (await r.json()) as { data?: { shop: { myshopifyDomain: string } } };
      if (!r.ok || data.data?.shop.myshopifyDomain !== shop) throw Error("Shopify 授权验证失败");
      await ordersPage(shop, credentials.accessToken!, Date.now() - 30 * 86400000, undefined, 1);
      await ctx.runMutation(internal.connections.save, {
        workspace,
        provider: "shopify",
        account: shop,
        sealed: await seal(`${workspace}:shopify:${shop}`, credentials),
        enabled: true,
        watermark: Date.now() - 30 * 86400000,
        lastSuccess: Date.now(),
        lastError: "",
      });
      done.push("shopify");
    }
    if (provider !== "shopify" && process.env.MICROSOFT_REFRESH_TOKEN) {
      const tokens = await exchange({
        grant_type: "refresh_token",
        refresh_token: process.env.MICROSOFT_REFRESH_TOKEN,
      });
      const me = await new GraphClient(tokens.access_token).request<{
        mail?: string;
        userPrincipalName: string;
      }>("/me?$select=mail,userPrincipalName");
      const account = (me.mail ?? me.userPrincipalName).toLowerCase();
      await ctx.runMutation(internal.connections.save, {
        workspace,
        provider: "microsoft",
        account,
        sealed: await seal(`${workspace}:microsoft:${account}`, {
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token ?? process.env.MICROSOFT_REFRESH_TOKEN,
          expiresAt: Date.now() + tokens.expires_in * 1000,
        }),
        enabled: true,
        watermark: Date.now() - 30 * 86400000,
      });
      done.push("microsoft");
    }
    return done;
  },
});
type ShopifyVerification = {
  account: string;
  source: "stored_runtime_credentials";
  sampleFound: boolean;
  customerEmailAvailable: boolean;
  lineItemCount: number;
  purchasedVariantAvailable: boolean;
  customAttributeNames: string[];
};
/** Deployment-owner smoke check. Returns field availability, never customer data or tokens. */
export const verifyShopify = internalAction({
  args: { workspace: v.string(), number: v.optional(v.string()) },
  returns: v.object({
    account: v.string(),
    source: v.literal("stored_runtime_credentials"),
    sampleFound: v.boolean(),
    customerEmailAvailable: v.boolean(),
    lineItemCount: v.number(),
    purchasedVariantAvailable: v.boolean(),
    customAttributeNames: v.array(v.string()),
  }),
  handler: async (ctx, { workspace, number }): Promise<ShopifyVerification> => {
    const rows = await ctx.runQuery(internal.connections.forWorkspace, { workspace });
    const connection = rows.find((c) => c.provider === "shopify" && c.enabled);
    if (!connection) throw Error("此工作区尚未连接 Shopify");
    const token = await ctx.runAction(internal.connections.token, { id: connection._id });
    const page = await ordersPage(
      connection.account,
      token,
      Date.now() - 30 * 86400000,
      undefined,
      number ? 10 : 1,
      undefined,
      number,
    );
    const order = number
      ? page.nodes.find((o) => o.name.replace(/^#/, "") === number.replace(/^#/, ""))
      : page.nodes[0];
    return {
      account: connection.account,
      source: "stored_runtime_credentials" as const,
      sampleFound: Boolean(order),
      customerEmailAvailable: Boolean(order?.email),
      lineItemCount: order?.lineItems.nodes.length ?? 0,
      purchasedVariantAvailable: Boolean(order?.lineItems.nodes.some((item) => item.variantTitle)),
      customAttributeNames: [
        ...new Set(
          order?.lineItems.nodes.flatMap((item) => item.customAttributes.map((a) => a.key)) ?? [],
        ),
      ],
    };
  },
});
