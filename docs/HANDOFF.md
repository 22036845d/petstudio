# PetStudio handoff

Last updated: 2026-12-01, Asia/Hong_Kong.

## Current code

A separate `petstudio` monorepo was created next to the existing `replydesk`; original handoff files were preserved. The new repository contains only the requested composition/reply workflow. Auth, imports, snapshots, three candidate jobs, protected files, linked send intent, realtime Web/Expo screens, tests and deployment configuration are implemented.

Local endpoints assigned during this run: Convex client `http://127.0.0.1:3212`, Convex HTTP/auth `http://127.0.0.1:3213`, Web `http://localhost:5174`, exported Expo Web test client `http://localhost:8083`. These are local services, not a cloud deployment. Restart them with the documented commands if they have stopped.

## Verified local delivery

`pnpm check`, the business test suite, the production Web build, real local Better Auth/WebSocket integration and Web + Expo Web E2E checks passed. iOS Hermes bytecode and Android development JavaScript exports completed. LAN reachability for both backend endpoints was verified. A later real OpenAI batch is recorded below. The public GitHub repository, hosted CI, Vercel and Convex Cloud have since been verified. Physical-phone and production Graph checks remain open. See `VERIFICATION.md` for exact conditions.

The deployed square single-pet preset uses the same source pixels across the three framings. Christmas 50 is the square default. The operator will select the Garden default under **设置 → 装饰参考图库**. A private sample can be selected and edited without a customer recipient. See the headshot section of [the verification record](VERIFICATION.md).

## External evidence

Authorized chat tools confirmed the Shopify store's purchased size/subject fields and `Pets`, `People`, `Glass Garden` attributes. An associated Outlook message reported `hasAttachments=false` but contained an inline JPEG; its bytes were successfully materialized. The public sample includes only the authorized pet material. Customer identity and the original email stay private. This established field and attachment behavior. A subsequent dedicated PetStudio Shopify app was installed with only `read_orders`; the local Convex backend acquired its own token and successfully read a recent order through encrypted stored credentials. Shopify runtime authorization is verified both locally and on Convex Cloud.

The upstream MIT source and current official Convex/Better Auth, Expo, Shopify, Microsoft Graph and OpenAI image documentation were inspected. The Shopify runtime GraphQL operation validates against API `2026-10`. GitHub Actions pinned refs were resolved against the official repositories.

## Hosted workflow and remaining checks

The [production studio](https://petstudio-lyart.vercel.app), [public example](https://petstudio-lyart.vercel.app/demo), [repository and CI](https://github.com/22036845d/petstudio/actions) are live. The real three-image batch has been migrated to Convex Cloud. A separate Better Auth membership grants the operator access to the Gmail test workspace. Its credentials stay outside the repository.

- The backend reads the bound Gmail test copy over IMAP and authenticates to SMTP. Syncing again returned the original batch. The operator can choose an image, edit the reply and click Send to the designated studio mailbox. Verify the stored sent copy and the recipient’s attachment before recording delivery.
- Production Outlook needs Microsoft Entra application registration with personal-account support and delegated mailbox consent. Microsoft’s unusual-sign-in SMS verification blocked the mailbox-owner login. The Gmail workflow can be used independently.
- Open the Expo app on an SDK 58-compatible phone using the same Convex Cloud endpoints. Verify native login, image rendering and selection synchronization while the web editor contains unsaved text.

The [deployment guide](DEPLOYMENT.md) documents the environment names, callbacks and runtime setup.

## Known implementation bounds to revisit with live inputs

- Initial import reads recent inbox changes and necessary related conversation context. It does not claim all-folder/archive coverage or webhook delivery. Pagination is bounded; excessive contexts stop with a visible error instead of silently truncating a paid generation.
- JPEG/PNG/WebP are supported. Oversized/HEIC inputs fail explicitly; HEIC conversion and larger original-file delivery need follow-up if present in live orders.
- Vision grouping across multiple artwork units is schema checked and provenance tracked, but real same-pet/multi-person edge cases still require supplier validation. A model can make an identity mistake; the UI does not promise exact facial/marking preservation.
- Unknown sends remain blocked from blind resubmission. Reconciliation searches the existing immutable draft ID and bounded sent/draft records. A draft that remains unconfirmed may require operator diagnosis; no exactly-once guarantee is claimed.
- The public sample includes only authorized, metadata-stripped pet images and a drawing request. Private workspace email headers and send records remain protected.
