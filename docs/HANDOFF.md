# PetStudio handoff

Last updated: 2026-12-01, Asia/Hong_Kong.

## Current code

A separate `petstudio` monorepo was created next to the existing `replydesk`; original handoff files were preserved. The new repository contains only the requested composition/reply workflow. Auth, imports, snapshots, three candidate jobs, protected files, linked send intent, realtime Web/Expo screens, tests and deployment configuration are implemented.

Local endpoints assigned during this run: Convex client `http://127.0.0.1:3212`, Convex HTTP/auth `http://127.0.0.1:3213`, Web `http://localhost:5174`, exported Expo Web test client `http://localhost:8083`. These are local services, not a cloud deployment. Restart them with the documented commands if they have stopped.

## Verified local delivery

`pnpm check`, 56 business tests, the production Web build, real local Better Auth/WebSocket integration and Web + Expo Web E2E checks passed. iOS Hermes bytecode and Android development JavaScript exports completed. LAN reachability for both backend endpoints was verified. A later real OpenAI batch is recorded below. Physical phone, production Graph, hosting and CI require their own live checks. See `VERIFICATION.md` for exact conditions.

## External evidence

Authorized chat tools confirmed the Shopify store's purchased size/subject fields and `Pets`, `People`, `Glass Garden` attributes. An associated Outlook message reported `hasAttachments=false` but contained an inline JPEG; its bytes were successfully materialized. No private customer payload or downloaded photo was added to this repository. This established field and attachment behavior. A subsequent dedicated PetStudio Shopify app was installed with only `read_orders`; the local Convex backend acquired its own token and successfully read a recent order through encrypted stored credentials. Shopify runtime authorization is now verified locally; cloud migration is still pending.

The upstream MIT source and current official Convex/Better Auth, Expo, Shopify, Microsoft Graph and OpenAI image documentation were inspected. The Shopify runtime GraphQL operation validates against API `2026-10`. GitHub Actions pinned refs were resolved against the official repositories.

## Minimum remaining user inputs

1. Verify GitHub, Vercel and Convex project ownership and CLI access. Logged-in dashboard tabs are now present, but this project has not been published or deployed to those services.
2. A Microsoft Entra directory where an application can be registered, followed by a personal-account-capable client ID/secret and delegated mailbox consent. The currently signed-in developer account showed AADSTS16000 against Microsoft Services and no usable directory. The displayed developer-login address differs from the connected business-mailbox address; do not assume they identify the same mailbox. Signing in with the verified business address reached Microsoft unusual-sign-in SMS verification and is waiting for the owner. Whether that account already has an Azure directory remains unverified. An OpenAI project key has since been supplied privately and used for one real three-image batch. Shopify app credentials are already configured privately on the local backend.
3. Gmail is the approved temporary test mailbox. A private copy arrived with a verified JPEG, and the operator authorized public demonstration of the pet material. Gmail direct access still requires the app password. The replay generated A/B/C independently. Complete the actual single-click test reply and sent-record checks after the mailbox is connected.
4. A phone with SDK 58-compatible Expo Go or a development build to complete physical-device login, image selection and cross-client synchronization validation.

The exact environment names, callbacks and deployment steps are in `DEPLOYMENT.md`. No new product preference decision or generation approval step is needed.

## Follow-through once access is available

- Connect the dedicated Convex Cloud project, deploy the backend and set auth/encryption variables. Provision the operator membership.
- Migrate the existing Shopify application credentials to Convex Cloud and run `connections:bootstrap` with `provider: "shopify"`; then run the safe `connections:verifyShopify` check. Authorize Microsoft through Settings, configure the model, and import exactly the chosen sample for the first live test.
- Observe all three actual provider results. Inspect per-subject identity, hard specifications and source-photo mapping; record provider IDs and costs privately.
- Reply to the approved incoming test message through the app. Check final edited body, chosen JPEG, Reply-To and original conversation. Exercise a known failure and reconcile its draft before any retry.
- Publish the screened repo, observe GitHub Actions, deploy Web to Vercel and configure final origins/callbacks. Verify fresh login on the production URL.
- Verify Expo Go on a phone using the same cloud backend. Update verification evidence and resume bullets only for observed results.

## Known implementation bounds to revisit with live inputs

- Initial import reads recent inbox changes and necessary related conversation context. It does not claim all-folder/archive coverage or webhook delivery. Pagination is bounded; excessive contexts stop with a visible error instead of silently truncating a paid generation.
- JPEG/PNG/WebP are supported. Oversized/HEIC inputs fail explicitly; HEIC conversion and larger original-file delivery need follow-up if present in live orders.
- Vision grouping across multiple artwork units is schema checked and provenance tracked, but real same-pet/multi-person edge cases still require supplier validation. A model can make an identity mistake; the UI does not promise exact facial/marking preservation.
- Unknown sends remain blocked from blind resubmission. Reconciliation searches the existing immutable draft ID and bounded sent/draft records. A draft that remains unconfirmed may require operator diagnosis; no exactly-once guarantee is claimed.
- Production GitHub/Vercel/Convex URLs and hosted CI links remain unassigned. Test fixture screenshots are not production evidence.
