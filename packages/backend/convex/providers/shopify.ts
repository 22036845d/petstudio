import type { LineItem } from "@petstudio/domain";
export const ORDERS_QUERY = `query PetStudioOrders($query:String!,$after:String,$first:Int!){orders(first:$first,query:$query,sortKey:UPDATED_AT,after:$after){nodes{id name email note updatedAt lineItems(first:100){nodes{id title quantity variantTitle customAttributes{key value}}pageInfo{hasNextPage endCursor}}}pageInfo{hasNextPage endCursor}}}`;
export type ShopOrder = {
  id: string;
  name: string;
  email: string | null;
  note: string | null;
  updatedAt: string;
  lineItems: { nodes: LineItem[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
};
export async function ordersPage(
  shop: string,
  token: string,
  since: number,
  after?: string,
  first = 50,
  onlyOrderGid?: string,
  displayNumber?: string,
) {
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) throw Error("Shopify 域名无效");
  if (!Number.isInteger(first) || first < 1 || first > 50) throw Error("每页订单数须为 1–50");
  if (onlyOrderGid && !/^gid:\/\/shopify\/Order\/\d+$/.test(onlyOrderGid))
    throw Error("Shopify 订单 ID 无效");
  if (displayNumber && (!/^#?\d{1,20}$/.test(displayNumber) || onlyOrderGid))
    throw Error("无效订单编号");
  const response = await fetch(`https://${shop}/admin/api/2026-10/graphql.json`, {
    method: "POST",
    headers: { "X-Shopify-Access-Token": token, "Content-Type": "application/json" },
    body: JSON.stringify({
      query: ORDERS_QUERY,
      variables: {
        query: onlyOrderGid
          ? `id:${onlyOrderGid.slice("gid://shopify/Order/".length)}`
          : displayNumber
            ? "name:" + displayNumber.replace(/^#/, "")
            : `updated_at:>='${new Date(since).toISOString()}'`,
        after: after || null,
        first,
      },
    }),
    signal: AbortSignal.timeout(30000),
  });
  const result = (await response.json()) as {
    data?: {
      orders: { nodes: ShopOrder[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } };
    };
    errors?: unknown[];
  };
  if (!response.ok || result.errors?.length || !result.data)
    throw Error(`Shopify 读取失败 (${response.status})，请核实 read_orders 权限`);
  if (result.data.orders.nodes.some((o) => o.lineItems.pageInfo.hasNextPage))
    throw Error("订单超过 100 个项目，需分页扩展；本次未截断导入");
  return result.data.orders;
}
