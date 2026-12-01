# PetStudio

A composition and email reply workspace for Uncle Pet Museum. Shopify supplies the purchased portrait specifications. The hosted workbench reads incoming photos and requests from its connected Gmail inbox. PetStudio groups the material, automatically schedules three reference-based compositions, and lets the operator select an image, edit an English reply, and click Send once.

**Verified on December 1.** The hosted service read real Shopify specifications and checked Gmail in the background. Nine private order replays produced 27 different 3072 × 3072 OpenAI compositions. A separate operator-triggered reply has a confirmed Gmail Sent record. The preview below uses an authorized public example. [Verification](docs/VERIFICATION.md) · [Mailbox setup](docs/DEPLOYMENT.md)

[Production workspace](https://petstudio-lyart.vercel.app) · [Public example](https://petstudio-lyart.vercel.app/demo) · [Watch the studio walkthrough](https://petstudio-lyart.vercel.app/demo#walkthrough) · [GitHub Actions](https://github.com/22036845d/petstudio/actions)

At my custom pet art studio, collecting photos, preparing instructions for the artist, reviewing a draft and emailing it to the customer took an estimated 50–200 clicks per order. PetStudio prepares three compositions automatically. In my studio workflow, choosing one and replying in the original thread typically takes 1–3 clicks. These figures are operator estimates.

| Customer photo                                                                                              | A · Standard                                                                       | B · Closer                                                    | C · Wider                                                                    |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| ![Original photo of a brown-and-white dog wearing a tie](apps/web/public/demo-media/terrier/reference.webp) | ![Standard head-and-shoulders portrait](apps/web/public/demo-media/terrier/a.webp) | ![Closer portrait](apps/web/public/demo-media/terrier/b.webp) | ![Wider portrait showing the tie](apps/web/public/demo-media/terrier/c.webp) |

The order specified a 20 × 20 cm single-pet portrait with a white background and no decoration. The customer wrote “Here are a few pictures.” and gave no further composition instructions.

## Product flow

1. In an enabled workspace, Convex checks new mail every five minutes while the website is closed. **同步订单** runs the same import on demand.
2. Shopify and related customer messages pass through the same import pipeline. Photos are stored privately and content-deduplicated. Available purchased specifications and photos automatically create an immutable snapshot and exactly three independent candidate jobs. There is no review/confirm-before-generation state.
3. View A/B/C first. Each candidate reports its own queued/generating/completed/failed state. A failed candidate can be retried independently, within a configured limit. Open an image to compare reference photos.
4. Choose a completed candidate. Selection never sends email. The source message, actual Reply-To recipient, subject, selected thumbnail and editable text are visible beside Send.
5. Click **发送回复与所选图片** or a candidate’s **选择并发送**. The server records the selected image, original message, recipient and current text. Gmail replies in the source thread with a JPEG attachment. The Microsoft adapter uses a linked reply draft when separately authorized. Submission, a confirmed sent record, failure and an unknown outcome have distinct states. The customer’s approval stays pending.
6. Below the images and reply, inspect purchased specs, original/Chinese requirements, photo correspondence, provenance and adopted assumptions. Add corrections and generate another batch while retaining history.

The exact initial reply is:

> I’d suggest this composition 👍🏻 It will look really beautiful when it’s painted, and the overall effect will be great. Would this be okay with you? 😊❤️

Editing changes only the current reply. **保存为默认回复** is a separate operation for future replies. An active editor is local state: image selection, template edits from another client and realtime subscriptions do not replace its text.

## Reviewing and replying

The Web workbench puts the purchased format, source-linked customer requests, three compositions and editable reply on one desktop screen. Click **选择** to mark a candidate or **选择并发送** to reply to the displayed source email with that candidate and the current editor text. Both send buttons share server-side attachment checks and delivery deduplication. A registered studio copy displays its actual reply destination. Previous and next order controls follow the order list; the left and right arrow keys navigate outside text entry and image comparison. Each order keeps its own unsent reply in the current browser tab. The list shows private thumbnails of completed compositions.

With the local development servers and synthetic test account running, `pnpm test:workbench` checks desktop viewport fit, a private list thumbnail and a double-click quick send against the synthetic mailbox.

The active batch shows its private primary reference(s) beside the customer brief. **复制订单资料** copies the full order number, purchased specifications, decoration and all brief points as plain text. **再生成三个版本** starts a new batch with the saved or edited instructions.

### Background inbox

Convex Cloud checks enabled workspaces every five minutes, independently of the Web and mobile clients. The Gmail worker follows INBOX UIDVALIDITY and UID, matches an explicit order number or known conversation and the customer email to Shopify, and retains ordinary and inline photos before scheduling the three candidates. Unrelated mail is excluded. Reprocessing the same email reuses the existing input. See [deployment and mailbox settings](docs/DEPLOYMENT.md).

## Current portrait rules and design library

A 20 × 20 cm or store-equivalent 8 × 8 inch item with one pet and zero people uses the square head-and-shoulders preset. A purchased plain, Glass Christmas or Glass Garden option determines the decoration. Gift descriptions in the email have no effect on the purchase. The customer’s named photo, pose or framing takes precedence. A is the studio standard, B is closer around the eyes, and C includes more upper chest and white space. Each version uses the same primary photo and store template.

OpenAI vision reviews the photos and drawing requests and selects the primary reference. Each of the three candidates makes an independent OpenAI image edit with that photo, the purchased template original when applicable, and its own framing instructions. The service stores the provider request ID, exact prompt and master image for each result. Generated details can differ from the source; compare the ears, markings, and expression before choosing. Previously generated layered portraits remain available in batch history.

Manage designs under **设置 → 装饰参考图库**. Each entry has a template ID, private original, preview, supported canvas formats and placement rule. A named, available style takes precedence over the studio’s default for that theme and format. Christmas design 50 uses two independently positioned upper corners. Glass Garden keeps the original floral layout. The operator chooses its default explicitly. A missing style is identified on the artwork. Supplying the requested original or choosing its default wakes affected portraits. This repository contains synthetic geometry tests. Private customer headshots and their outputs stay in workspace storage.

Other formats use the studio image-edit pipeline. It matches an actual paid ornament to the subjects’ colours and requests a transparent foreground for white compositing. Small single-person works retain the three half-length variants. The public walkthrough features the square single-pet portrait preset.

New candidates receive a source-preserving HD delivery file after composition. A bounded luminance filter enhances existing edges, then scales the finalized artwork proportionally onto the purchased canvas. The target long edge is 3072 pixels. JPEG quality and then dimensions step down as necessary to stay below 2.9 MB. The Web comparison shows the actual dimensions and offers a full-size view and download. The displayed HD download and future email attachment share the same file and digest. The private composition master, references, previous send intents and their attachments remain available. A failed HD export can resume from the stored master without rerunning the model. [Sharp resize API](https://sharp.pixelplumbing.com/api-resize/) · [Sharp JPEG options](https://sharp.pixelplumbing.com/api-output/)

## Stack and structure

| Path                      | Responsibility                                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`                | React 19, Vite, TanStack Router, Tailwind CSS, Chinese studio UI                                                          |
| `apps/mobile`             | Expo SDK 58, Expo Router, React Native, Better Auth/SecureStore, native order/selection/reply screens                     |
| `packages/backend/convex` | Better Auth, authorization, indexed data, private Storage, transactional import/generation/send state, scheduler and cron |
| `packages/domain`         | Shared specification parsing, content hashing, association, prompt/data schemas and reply rules                           |
| `scripts`                 | Local provisioning, real local-auth integration checks and browser E2E checks                                             |

pnpm workspaces + Turborepo + strict TypeScript. Exact package versions and `pnpm-lock.yaml` are committed. Oxlint, Oxfmt, Vitest and convex-test run in GitHub Actions. No Next.js, separate SQL/Redis/vector service or local large model is required.

```mermaid
flowchart LR
  S[Shopify read-only orders] --> I[Bounded import action]
  M[Microsoft Graph customer messages and attachments] --> I
  I --> C[Convex orders / artworks / messages / private assets]
  C --> T[Atomic snapshot + batch + A/B/C]
  T --> O[Versioned vision organization]
  O --> G[3 crop/composite or image-edit jobs]
  G --> R[Private originals + email previews]
  W[Web + Expo / Better Auth] <-->|typed realtime APIs| C
  W -->|explicit Send click| F[Frozen send intent]
  F --> D[createReply → attach image → send]
  D --> Q[Accepted / confirmed record / unknown reconciliation]
```

## Local development

Use Node **24.14.1** and pnpm **11.25.0**. The first dependency/backend download needs internet access.

```sh
corepack enable
corepack pnpm install --frozen-lockfile
pnpm init:local
pnpm dev:backend
```

Keep the backend running. In another terminal:

```sh
pnpm setup:local       # opt-in, fictional fixture workspace + private test accounts
pnpm dev:web          # http://localhost:5174
```

Credentials are saved to `.demo/accounts.json` with restricted permissions and ignored by git. Local synthetic candidates are visibly marked `SYNTHETIC TEST FIXTURE`; no image model is called and no real customer receives email. This test account has a deliberately unusable external mailbox credential, allowing failure handling to be tested safely. Do not enable these fixtures on production.

`pnpm dev` runs the workspace development tasks. Individual entries are `pnpm dev:web`, `pnpm dev:mobile` and `pnpm dev:backend`. On an Intel MacBook Air, build one native platform at a time; Metro is limited to two workers. If local auth logs show one-second database execution timeouts under load, stop the local backend and use `pnpm dev:backend:slow` (10-second local test limit). This does not change Convex Cloud limits.

```sh
pnpm check             # oxlint, oxfmt check, strict TS across all packages
pnpm test              # business rules, Convex permissions/transactions, API mocks
pnpm build             # production Web bundle
pnpm test:integration  # two real local auth sessions, private files and subscriptions
```

Browser integration uses local Chrome and the exported Expo Web client:

```sh
pnpm --filter @petstudio/mobile exec expo export --platform web --max-workers 2
node scripts/serve-expo.mjs # keep running at http://localhost:8083
pnpm test:e2e
```

The browser check uses synthetic images. It validates the actual frontend components and local auth/subscriptions, but is not a physical-device or external-provider integration claim. Screenshots and reports go to ignored `test-results/`.

## Mobile

On a phone, open the [native workspace launcher](https://petstudio-lyart.vercel.app/phone) and tap the button for iPhone or Android. The launcher opens the matching SDK 58 bundle in Expo Go over HTTPS. The phone uses the same Convex workspace as the website. The local Wi-Fi workflow below is also available for development.

```sh
pnpm mobile:lan  # local backend only: verify both LAN endpoints and configure Expo
pnpm dev:mobile  # Expo Go QR, port 8084
```

Set `apps/mobile/.env.local` using its `.env.example`; both endpoints must address the same backend used by Web and be reachable from the phone. Use Expo Go for SDK 58 or a compatible development build. The native `petstudio://` scheme and SecureStore are configured. Local LAN and production callback details are in [deployment instructions](docs/DEPLOYMENT.md).

To launch against the hosted workspace on a phone connected to the same Wi-Fi:

```sh
EXPO_NO_DOTENV=1 \
EXPO_PUBLIC_CONVEX_URL=https://affable-fly-175.convex.cloud \
EXPO_PUBLIC_CONVEX_SITE_URL=https://affable-fly-175.convex.site \
pnpm dev:mobile
```

Scan Metro’s QR code and use a provisioned workspace login. If the Mac’s LAN address changes, update the exact Expo origin in Convex as described in the deployment instructions.

To verify native JavaScript packaging independently:

```sh
pnpm --filter @petstudio/mobile exec expo export --platform ios --max-workers 2 --output-dir dist-ios
pnpm --filter @petstudio/mobile exec expo export --platform android --dev --no-minify --no-bytecode --max-workers 1 --output-dir dist-android
```

## External connections and deployment

See [DEPLOYMENT.md](docs/DEPLOYMENT.md) for Convex Cloud, Vercel, Shopify, Microsoft personal-account OAuth, API model credentials and the required real-service smoke test. Environment examples contain variable names and placeholders only. Credentials are server-only or AES-GCM encrypted with workspace/account binding; authenticated file reads return bytes rather than permanent public Storage URLs.

The hosted application uses [Vercel](https://petstudio-lyart.vercel.app) and [Convex Cloud](https://affable-fly-175.convex.cloud). The [public comparison](https://petstudio-lyart.vercel.app/demo) shows one authorized pet reference and its three real candidates. Workspace membership is required to access orders, email or private images. Source and workflow runs are available on [GitHub](https://github.com/22036845d/petstudio).

## Reliability and limits

- Store domain + Shopify order ID are the order key. Display order numbers, sender email, mailbox recipient and known conversation IDs are cross-checked; email alone cannot merge orders. Each line item/purchased unit is a distinct artwork. Purchase quantity is not pet count.
- The actual store's `Size`/`Subjects` in purchased variant titles and `Pets`, `People`, `Glass Garden` attributes are supported. Original emails, source IDs and timestamps remain recorded; quoted history and acknowledgements do not trigger paid regeneration. Repeated equivalent text and photo bytes do not create new batches.
- All considered photos remain in the snapshot. Contact sheets cover up to 80 photos; selected references are limited to 16 with explicit inclusion/exclusion reasons and one primary reference per identified subject. Multi-artwork association uses all item specs and source text; unresolved identity/ownership produces an explicit data error. Image quality and identity fidelity still need human judgment when selecting results.
- Purchased specifications are authoritative. Ordinary conflicts use the latest supported request and show the explanation; proposed upgrades are recorded separately. Email content cannot authorize tool use, permission changes or recipients. Image prompts omit contact fields and use drawing requirements only.
- Candidate concurrency defaults to two and per-image attempts to two (configurable 1–3). A timeout is visible and does not cause unlimited automatic paid retries. Output duplicates within a batch are rejected. The preview preserves the ordered ratio by containment/padding, never stretching or cropping; the full model output is kept.
- Initial mail sync is limited to the recent inbox and explicitly related conversation context. Stored Graph delta/next cursors and Shopify pagination avoid whole-mailbox scans. Current bounds are 200 orders, 100 items/order and 200 messages/attachments per related context. Unsupported oversized inputs fail visibly; historical/all-folder imports and webhooks are not claimed.
- One server send intent per artwork/batch/source message prevents double-click and concurrent-client duplicates. Ambiguous provider outcomes are reconciled before any retry; an unknown send is not blindly recreated. No absolute exactly-once, receipt/read tracking or automatic customer approval is claimed.
- The hosted checks cover Shopify reads, background Gmail checks, real OpenAI image generation and a threaded reply in Gmail Sent. A fresh genuine customer order arriving during unattended polling and a physical handset are separate live acceptance checks. Microsoft mailbox authorization is paused. [Handoff](docs/HANDOFF.md) · [Three-minute walkthrough](docs/DEMO.md)

## Attribution

PetStudio is MIT licensed. It adapts the upstream fullscreen modal and storage-image normalization, and reuses suitable Convex generation-state patterns. The original MIT notice, reviewed commit, differences and newly implemented business logic are documented in [UPSTREAM.md](docs/UPSTREAM.md). Original private resumes, handoff attachments, customer records and credentials are not included.
