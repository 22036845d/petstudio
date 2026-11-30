import { httpRouter } from "convex/server";
import { authComponent, createAuth } from "./auth";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { hash } from "@petstudio/domain";
import { exchange } from "./connections";
import { GraphClient } from "./providers/graph";
import { seal } from "./vault";
const http = httpRouter();
authComponent.registerRoutes(http, createAuth, { cors: true });
http.route({
  path: "/oauth/microsoft",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    try {
      const state = url.searchParams.get("state"),
        code = url.searchParams.get("code");
      if (!state || !code) throw Error("授权未完成");
      const session = await ctx.runMutation(internal.connections.consumeState, {
        stateHash: hash(state),
      });
      const tokens = await exchange({
        grant_type: "authorization_code",
        code,
        code_verifier: session.verifier,
        redirect_uri: `${process.env.CONVEX_SITE_URL}/oauth/microsoft`,
      });
      const me = await new GraphClient(tokens.access_token).request<{
        mail?: string;
        userPrincipalName: string;
      }>("/me?$select=mail,userPrincipalName");
      const account = (me.mail ?? me.userPrincipalName).toLowerCase();
      if (!tokens.refresh_token) throw Error("没有取得持续访问授权");
      await ctx.runMutation(internal.connections.save, {
        workspace: session.workspace,
        provider: "microsoft",
        account,
        enabled: true,
        watermark: Date.now() - 30 * 86400000,
        sealed: await seal(`${session.workspace}:microsoft:${account}`, {
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token,
          expiresAt: Date.now() + tokens.expires_in * 1000,
        }),
      });
      return new Response(null, {
        status: 302,
        headers: { Location: `${process.env.SITE_URL}/settings` },
      });
    } catch {
      return new Response("Microsoft 授权未完成。请返回 PetStudio 设置重新连接。", {
        status: 400,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
  }),
});
export default http;
