import { createAuthClient } from "better-auth/react";
import { convexClient, crossDomainClient } from "@convex-dev/better-auth/client/plugins";
import { ConvexReactClient } from "convex/react";
const deployment = import.meta.env.VITE_CONVEX_URL;
const authSite = import.meta.env.VITE_CONVEX_SITE_URL;
if (!deployment || !authSite)
  throw new Error("请配置 PetStudio 的 Convex 地址，或先运行 pnpm init:local。");
export const authClient = createAuthClient({
  baseURL: authSite,
  plugins: [convexClient(), crossDomainClient()],
});
export const convex = new ConvexReactClient(deployment, { expectAuth: true });
