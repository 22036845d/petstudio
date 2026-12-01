# Deployment and independent service authorization

The running instance uses [Vercel](https://petstudio-lyart.vercel.app) and [Convex Cloud](https://dashboard.convex.dev/t/qq2108168307/petstudio/affable-fly-175). Its client endpoint is `https://affable-fly-175.convex.cloud`, and its Better Auth / HTTP endpoint is `https://affable-fly-175.convex.site`. Follow the steps below for another installation.

## Convex Cloud

Create a dedicated project in your Convex account. From `packages/backend`, run `pnpm exec convex login`, configure its development deployment with `pnpm exec convex dev`, then deploy the reviewed code with `pnpm exec convex deploy`. Check the CLI's selected project/deployment before proceeding.

Set server variables listed in the root `.env.example` through the Convex dashboard or `convex env set NAME --prod` (enter secrets privately). Use distinct random `BETTER_AUTH_SECRET` and 32-byte base64 `CONNECTION_SEAL_KEY`. Production must leave `ENABLE_TEST_FIXTURES=false`. The encryption key binds stored credentials to workspace, provider and account; losing it requires reconnecting external accounts.

After signing up, the user cannot access business data until the deployment owner provisions membership:

```sh
pnpm exec convex run --prod members:grant '{"subject":"BETTER_AUTH_USER_ID","workspace":"uncle-pet-museum","name":"Simon"}'
```

Membership cannot be granted from public Web/Expo APIs. Use the same account or separately provisioned operators on both clients.

## Vercel and GitHub

Publish this repository only after checking the staged files. `.env*`, `.demo`, `.convex`, build outputs, private screenshots and test logs are ignored. Do not add the parent handoff directory or the old ReplyDesk history.

Import the repository into Vercel with the repository root as Root Directory. The checked-in `vercel.json` installs the frozen pnpm lockfile, builds `apps/web`, and serves its SPA. Set:

- `VITE_CONVEX_URL=https://YOUR-PRODUCTION-DEPLOYMENT.convex.cloud`
- `VITE_CONVEX_SITE_URL=https://YOUR-PRODUCTION-DEPLOYMENT.convex.site`

The build rejects missing/non-HTTPS deployment URLs on Vercel. Set Convex `SITE_URL` to the final Vercel HTTPS origin and redeploy. Verify fresh login on the final URL before sharing it. `CONVEX_DEPLOY_KEY` is only needed if automating backend deployment; never expose it through frontend variables.

The GitHub Actions workflow runs formatting, lint, strict types, business tests and the Web build. A local pass is not a hosted CI pass: link the actual run only after publishing and observing it.

## Shopify

Create/install an Admin API integration for the store with `read_orders`. The query reads order ID/name/email/note, item ID/title/quantity, the purchased `variantTitle`, and `customAttributes`. It does not read addresses or payment details, mutate orders, or use current product variants as the purchased specification. API version is pinned to `2026-10`.

For a new integration, create **PetStudio** in the Shopify Dev Dashboard under the **same organization as the store**. Release a non-embedded app version with only `read_orders`, then install it on the intended store. The app URL may use Shopify's default app home while the separate PetStudio deployment is being prepared. New legacy custom apps cannot be created in the store admin after January 1, 2026.

Set `SHOPIFY_SHOP`, `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET` on Convex, then run `connections:bootstrap` with the intended workspace using the deployment-owner CLI. Client credentials are exchanged server-side for a short-lived token. The provider's actual expiry is stored with the encrypted credentials, and a new token is acquired before expiry. This method requires the app and store to belong to the same Shopify organization; `shop_not_permitted` is a setup error, not a reason to retry indefinitely. If they belong to different organizations, an authorization-code installation flow is required and is not yet implemented for Shopify.

Bootstrap verifies the domain against the shop API and reads one recent order with the actual production query before marking the connection usable. It encrypts credentials and never returns tokens or customer data. The query must have access to the protected customer email field; if Shopify requires a separate approval for this app, complete it before treating the connection as verified. An existing legacy integration can optionally use `SHOPIFY_ADMIN_TOKEN` instead. Chat connector access does not substitute for either runtime connection.

Use the canonical `myshopifyDomain` returned by the shop API for `SHOPIFY_SHOP`, which can differ from the familiar admin/storefront domain. After bootstrap, the deployment owner can run `connections:verifyShopify` with the workspace to check real order field availability without returning customer data.

The initial import is bounded to recent orders; Shopify's standard order access window still applies. Do not request `read_all_orders` unless a later business requirement warrants it. No import, image generation or customer email is triggered merely by verifying the connection.

## Gmail inbox and existing studio copies

A connected Gmail mailbox can receive new customer originals. Set `GMAIL_ACCOUNT` and the server-only `GMAIL_APP_PASSWORD`, run `pnpm exec convex run --prod gmailInbox:connect '{"workspace":"WORKSPACE"}'` from the backend package, then enable background collection under **设置与连接**. On first activation the mailbox watermark is set to the current time. Convex polls every five minutes, including when all clients are closed. The worker checks the original sender against the Shopify buyer and the order number or verified conversation, stores the material, then finalizes the order automatically. Replies reread the original headers, respect Reply-To, and use In-Reply-To and References. Server-side content hashes, thread binding and send-intent deduplication apply to new mail.

Existing studio copies retain their registered recipient and stay separate from customer originals in new image batches. [Existing copy bindings](GMAIL-TEST.md). A separate mailbox does not receive messages delivered only to Outlook. Where an operator independently enables a narrow server-side redirect, `GMAIL_REDIRECT_MAILBOX` can explicitly allow that single original recipient. The importer also requires Gmail's Delivered-To trace, the actual original customer From, and an independently matching Shopify order. A manually forwarded message body cannot substitute for those checks.

## Personal Outlook / Microsoft Graph

Register an application supporting personal Microsoft accounts (or personal + organizational accounts). For the verified personal-mailbox use case, `MICROSOFT_TENANT=consumers`; a deliberately configured multi-tenant app can use `common`.

Register this exact Web callback:

```text
https://YOUR-PRODUCTION-DEPLOYMENT.convex.site/oauth/microsoft
```

Set the application client ID and confidential Web client secret server-side. Use **授权 Outlook 邮箱** in Settings. The authorization-code flow uses PKCE, an expiring single-use state, and delegated `User.Read`, `Mail.ReadWrite`, `Mail.Send`, `offline_access`. Tokens are encrypted in Convex and refreshed server-side. A connector's chat authorization is not reused.

The sender is the connected mailbox. Replies use the associated customer's incoming message and its `replyTo`, not a new subject or reply-all. The sequence is createReply → update final body/recipient → attach the selected JPEG → send. The preview is below 3 MB, and the original remains stored. Graph 202 Accepted is displayed as submitted, then reconciled against the same immutable message ID or a hidden intent marker in bounded sent/draft searches. Unknown results are not blindly resent. Exactly-once delivery, receipt and reading are not claimed.

## Model API and paid smoke test

Set `OPENAI_API_KEY`, `ANALYSIS_MODEL` and `IMAGE_MODEL` server-side. The default image adapter uses the Images Edits endpoint with actual reference image files and one independent call per A/B/C. It does not invoke the chat image-generation tool. No provider call is made by unit tests.

Before the first real test, use one authorized sample and a named test mailbox. Verify all three returned images, paid counts, markings, requested placement, and forbidden decorations. Inspect generation request IDs and stored model/prompt versions. Then use a genuine incoming message from the test mailbox and click Send in the app; verify its conversation, body and attachment in Sent Items and the test inbox. Record the evidence privately. Never use a customer's mailbox for development testing.

## Private design references

Open Settings and upload each design under its actual theme. A design becomes available within the signed-in workspace. Disabling it excludes it from new batches and keeps previous snapshots readable. The original and its normalized visual reference stay in Convex Storage. The backend reads the selected source bytes from private storage during production generation.

New 20 cm square single-pet portraits use OpenAI vision analysis and three independent reference-image edits. Select square defaults under **设置 → 装饰参考图库**. Christmas 50 uses the upper corners and flower templates keep their original layout. Archived v3 snapshots retain their layered processing if an existing job resumes.

All new batches pin their image model from `STUDIO_IMAGE_MODEL`, with `gpt-image-2.6-flare` as the default. It must support reference image edits, PNG output and transparent backgrounds. The Dec 1 test deployment’s existing `gpt-image-2` rejected transparent edit requests. The new model returned a usable alpha channel. Older snapshots retain their previous generation path. [OpenAI image prompting guide](https://developers.openai.com/api/docs/guides/image-prompting)

## HD exports for existing candidates

New candidate generation schedules the HD export automatically. To upgrade a previously completed candidate, the deployment operator can run `pnpm exec convex run --prod highDefinition:prepare '{"candidateId":"CANDIDATE_ID"}'` from the backend package. The action verifies the saved source on write and skips an existing HD delivery. It reuses the private composition and does not select a candidate, change a batch or create a send attempt.

## Expo

Use Expo Go compatible with SDK 58, or an SDK 58 development build. Set both `EXPO_PUBLIC_` endpoints to the same Convex deployment as Web. Run `pnpm dev:mobile` and scan the QR code. Better Auth uses the `petstudio` scheme and SecureStore. Add only the exact development origin required by your Expo Go session to Convex `ADDITIONAL_TRUSTED_ORIGINS`; do not allow arbitrary origins.

For local LAN testing, run `pnpm mobile:lan` to verify both endpoints, set the Expo environment to the Mac's LAN IP and add the exact Expo Go origin. Alternatively, replace **both** loopback endpoint addresses manually, retaining the actual assigned ports. Keep `pnpm dev:backend` and Metro running. The repository provides actual React Native screens; Expo Web tests are a separate browser check and do not prove physical iOS/Android execution.

## Official references used

- [Convex + Better Auth, React](https://labs.convex.dev/better-auth/framework-guides/react) and [Expo](https://labs.convex.dev/better-auth/framework-guides/expo)
- [Convex actions](https://docs.convex.dev/functions/actions), [scheduled functions](https://docs.convex.dev/scheduling/scheduled-functions), [convex-test](https://docs.convex.dev/testing/convex-test), and [Vercel hosting](https://docs.convex.dev/production/hosting/vercel)
- [Shopify orders, pinned API 2026-10](https://shopify.dev/docs/api/admin-graphql/2026-10/queries/orders)
- [Shopify Dev Dashboard app creation](https://shopify.dev/docs/apps/build/dev-dashboard/create-apps-using-dev-dashboard) and [same-organization client credentials](https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant)
- [Graph createReply](https://learn.microsoft.com/en-us/graph/api/message-createreply?view=graph-rest-1.0), [attachment limits](https://learn.microsoft.com/en-us/graph/api/message-post-attachments?view=graph-rest-1.0), [send semantics](https://learn.microsoft.com/en-us/graph/api/message-send?view=graph-rest-1.0), and [message delta synchronization](https://learn.microsoft.com/en-us/graph/delta-query-messages)
- [OpenAI runtime image generation/editing](https://developers.openai.com/api/docs/guides/image-generation) and [Expo SDK reference](https://docs.expo.dev/versions/latest/)

### Hosted native preview

The Vercel build exports the Expo SDK 58 Android and iOS bundles from the mobile app. The `/phone` page opens a platform-specific Expo Go manifest over HTTPS. Assets have content hashes and the native code contains only the public Convex endpoints. Configure `PETSTUDIO_MOBILE_ORIGIN` if the public hostname differs from Vercel's production domain. Supply the same `VITE_CONVEX_URL` and `VITE_CONVEX_SITE_URL` as Web, or their `EXPO_PUBLIC_` equivalents at build time. Add the exact `exp://<public-host>` and `exps://<public-host>` origins to the backend's existing `ADDITIONAL_TRUSTED_ORIGINS`. The hosted preview needs no local Metro server. [Expo manifest protocol](https://docs.expo.dev/technical-specs/expo-updates-1/)
