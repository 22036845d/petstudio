import { createClient, type GenericCtx } from "@convex-dev/better-auth";
import { convex, crossDomain } from "@convex-dev/better-auth/plugins";
import { expo } from "@better-auth/expo";
import { betterAuth } from "better-auth/minimal";
import { components } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import authConfig from "./auth.config";

export const authComponent = createClient<DataModel>(components.betterAuth);
export const createAuth = (ctx: GenericCtx<DataModel>) => {
  const siteUrl = process.env.SITE_URL ?? "http://localhost:5173";
  return betterAuth({
    baseURL: process.env.CONVEX_SITE_URL,
    trustedOrigins: [
      siteUrl,
      "petstudio://",
      ...(process.env.ADDITIONAL_TRUSTED_ORIGINS?.split(",").filter(Boolean) ?? []),
    ],
    database: authComponent.adapter(ctx),
    emailAndPassword: { enabled: true, requireEmailVerification: false, minPasswordLength: 12 },
    plugins: [expo(), crossDomain({ siteUrl }), convex({ authConfig })],
  });
};
