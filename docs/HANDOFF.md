# PetStudio handoff

Last updated: 2026-12-01, Asia/Hong_Kong.

## Current code

A separate `petstudio` monorepo was created next to the existing `replydesk`; original handoff files were preserved. The new repository contains only the requested composition/reply workflow. Auth, imports, snapshots, three candidate jobs, protected files, linked send intent, realtime Web/Expo screens, tests and deployment configuration are implemented.

Local endpoints assigned during this run: Convex client `http://127.0.0.1:3212`, Convex HTTP/auth `http://127.0.0.1:3213`, Web `http://localhost:5174`, exported Expo Web test client `http://localhost:8083`. These are local services, not a cloud deployment. Restart them with the documented commands if they have stopped.

## Verified local delivery

`pnpm check`, the business test suite, the production Web build, real local Better Auth/WebSocket integration and Web + Expo Web E2E checks passed. iOS Hermes bytecode and Android development JavaScript exports completed. LAN reachability for both backend endpoints was verified. A later real OpenAI batch is recorded below. The public GitHub repository, hosted CI, Vercel and Convex Cloud have since been verified. Physical-phone and production Graph checks remain open. See `VERIFICATION.md` for exact conditions.

The deployed square single-pet preset sends the same primary photo and purchased template to three independent OpenAI reference-image edits. Christmas 50 is the square default. The operator will select the Garden default under **设置 → 装饰参考图库**. A private sample can be selected and edited without a customer recipient. See the headshot section of [the verification record](VERIFICATION.md).

## External evidence

Authorized chat tools confirmed the Shopify store's purchased size/subject fields and `Pets`, `People`, `Glass Garden` attributes. An associated Outlook message reported `hasAttachments=false` but contained an inline JPEG; its bytes were successfully materialized. The public sample includes only the authorized pet material. Customer identity and the original email stay private. This established field and attachment behavior. A subsequent dedicated PetStudio Shopify app was installed with only `read_orders`; the local Convex backend acquired its own token and successfully read a recent order through encrypted stored credentials. Shopify runtime authorization is verified both locally and on Convex Cloud.

The upstream MIT source and current official Convex/Better Auth, Expo, Shopify, Microsoft Graph and OpenAI image documentation were inspected. The Shopify runtime GraphQL operation validates against API `2026-10`. GitHub Actions pinned refs were resolved against the official repositories.

## Hosted workflow and remaining checks

The [production studio](https://petstudio-lyart.vercel.app), [public example](https://petstudio-lyart.vercel.app/demo), [repository and CI](https://github.com/22036845d/petstudio/actions) are live. The real three-image batch has been migrated to Convex Cloud. A separate Better Auth membership grants the operator access to the Gmail test workspace. Its credentials stay outside the repository.

- Gmail background sync is enabled on the hosted workspace. Two unattended runs completed with zero new orders. The positive import-to-three-jobs case passed with controlled inbound data. Private order replays verified real model output, and a separate explicit operator send has a confirmed Gmail Sent record.
- Microsoft mailbox authorization and mail forwarding are paused at the operator’s request. In the current setup, customer mail must reach the connected Gmail inbox to start the automated flow.
- The public [phone launcher](https://petstudio-lyart.vercel.app/phone) works over HTTPS without the Mac on the same Wi-Fi. An Android emulator reached its native sign-in screen. Android and Chrome also verified login and two-way selection using an isolated workspace. The remaining device check is on a physical handset.

The [deployment guide](DEPLOYMENT.md) documents the environment names, callbacks and runtime setup.

## Known implementation bounds to revisit with live inputs

- Initial import reads recent inbox changes and necessary related conversation context. It does not claim all-folder/archive coverage or webhook delivery. Pagination is bounded; excessive contexts stop with a visible error instead of silently truncating a paid generation.
- JPEG/PNG/WebP are supported. Oversized/HEIC inputs fail explicitly; HEIC conversion and larger original-file delivery need follow-up if present in live orders.
- Vision grouping across multiple artwork units is schema checked and provenance tracked, but real same-pet/multi-person edge cases still require supplier validation. A model can make an identity mistake; the UI does not promise exact facial/marking preservation.
- Unknown sends remain blocked from blind resubmission. Reconciliation searches the existing immutable draft ID and bounded sent/draft records. A draft that remains unconfirmed may require operator diagnosis; no exactly-once guarantee is claimed.
- The public sample includes only authorized, metadata-stripped pet images and a drawing request. Private workspace email headers and send records remain protected.
