import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireShopifyToken, resolveShopifyToken } from "../convex/providers/shopifyAuth";
afterEach(() => vi.restoreAllMocks());
describe("Shopify runtime credentials", () => {
  it("exchanges application credentials for the granted read_orders scope and provider expiry", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ access_token: "mock-token", scope: "read_orders", expires_in: 86399 }),
    );
    const result = await acquireShopifyToken(
      "fixture.myshopify.com",
      "client",
      "secret",
      fetcher,
      1000,
    );
    expect(result.expiresAt).toBe(86399000 + 1000);
    expect(result.scopes).toEqual(["read_orders"]);
    const call = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe("https://fixture.myshopify.com/admin/oauth/access_token");
    expect(String(call[1].body)).toContain("grant_type=client_credentials");
    expect(String(call[1].body)).not.toContain("scope=");
  });
  it("uses a valid cached token without another provider call", async () => {
    const fetcher = vi.fn();
    const r = await resolveShopifyToken(
      "fixture.myshopify.com",
      { accessToken: "cached", expiresAt: 999999 },
      fetcher,
      0,
    );
    expect(r.renewed).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("reacquires a near-expiry token with the same encrypted application credentials", async () => {
    const fetcher = vi.fn(async () =>
      Response.json({ access_token: "new", scope: "read_orders", expires_in: 3600 }),
    );
    const r = await resolveShopifyToken(
      "fixture.myshopify.com",
      { accessToken: "old", expiresAt: 100, clientId: "client", clientSecret: "secret" },
      fetcher,
      100,
    );
    expect(r.renewed).toBe(true);
    expect(r.credentials.accessToken).toBe("new");
    expect(r.credentials.clientSecret).toBe("secret");
  });
  it("refuses a token without order-read authorization", async () => {
    await expect(
      acquireShopifyToken("fixture.myshopify.com", "client", "secret", async () =>
        Response.json({ access_token: "mock", scope: "read_products", expires_in: 3600 }),
      ),
    ).rejects.toThrow("read_orders");
  });
  it("does not send application secrets to arbitrary domains", async () => {
    const fetcher = vi.fn();
    await expect(acquireShopifyToken("evil.example", "client", "secret", fetcher)).rejects.toThrow(
      "域名",
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("gives a specific error when the app and shop are not in the same organization", async () => {
    await expect(
      acquireShopifyToken("fixture.myshopify.com", "client", "secret", async () =>
        Response.json({ error: "shop_not_permitted" }, { status: 400 }),
      ),
    ).rejects.toThrow("同一 Shopify 组织");
  });
});
