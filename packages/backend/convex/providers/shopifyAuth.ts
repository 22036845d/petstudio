export type ExternalCredentials = {
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  clientId?: string;
  clientSecret?: string;
  scopes?: string[];
};
export async function acquireShopifyToken(
  shop: string,
  clientId: string,
  clientSecret: string,
  transport: typeof fetch = fetch,
  now = Date.now(),
): Promise<ExternalCredentials> {
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) throw Error("Shopify 商店域名无效");
  if (!clientId.trim() || !clientSecret.trim())
    throw Error("请填写 Dev Dashboard 的 Client ID 和 Client secret");
  const response = await transport(`https://${shop}/admin/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: string } | null;
    if (payload?.error === "shop_not_permitted")
      throw Error("应用与商店不在同一 Shopify 组织，需改用授权码流程，不能直接取得自家商店 token");
    throw Error(
      `Shopify 授权失败 (${response.status})：请核对应用已安装、Client ID/Secret 及所属组织`,
    );
  }
  const data = (await response.json()) as {
    access_token?: unknown;
    expires_in?: unknown;
    scope?: unknown;
  };
  if (
    typeof data.access_token !== "string" ||
    !data.access_token ||
    typeof data.expires_in !== "number" ||
    !Number.isFinite(data.expires_in) ||
    data.expires_in <= 120
  )
    throw Error("Shopify 没有返回有效的限时 token");
  const scopes =
    typeof data.scope === "string"
      ? data.scope
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  if (!scopes.includes("read_orders"))
    throw Error("应用尚未获 read_orders 权限：请发布版本并在商店批准该权限");
  return {
    accessToken: data.access_token,
    expiresAt: now + data.expires_in * 1000,
    clientId,
    clientSecret,
    scopes,
  };
}
export async function resolveShopifyToken(
  shop: string,
  secret: ExternalCredentials,
  transport: typeof fetch = fetch,
  now = Date.now(),
): Promise<{ credentials: ExternalCredentials; renewed: boolean }> {
  if (secret.accessToken && (secret.expiresAt === undefined || secret.expiresAt > now + 120000))
    return { credentials: secret, renewed: false };
  if (!secret.clientId || !secret.clientSecret)
    throw Error("Shopify token 已失效且没有应用凭证，请重新连接");
  return {
    credentials: await acquireShopifyToken(
      shop,
      secret.clientId,
      secret.clientSecret,
      transport,
      now,
    ),
    renewed: true,
  };
}
