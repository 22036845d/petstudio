# Upstream review and attribution

Reviewed on 2026-12-01 (Hong Kong): [mikecann/decorate-with-convex](https://github.com/mikecann/decorate-with-convex), commit `3763df9bb041723cedee04fd6f531d5667169424`.

The upstream is MIT licensed, copyright Mike Cann (2025). Its complete license is retained in `THIRD_PARTY_LICENSES/decorate-with-convex.txt`. PetStudio's original work is MIT licensed separately in `LICENSE`.

Reused and adapted:

- `src/imagePage/FullscreenModal.tsx` → `apps/web/src/FullscreenModal.tsx`: Escape/backdrop close, scroll locking and fullscreen image container. PetStudio adds Chinese labels and its reference comparison layout.
- `convex/generate/lib.ts` → `packages/backend/convex/providers/sourceImage.ts`: read trusted storage IDs, bound image pixels/bytes and normalize without stretching. PetStudio adds orientation correction, multi-reference processing and original-file retention.
- The uploading → generating → generated/failed state pattern informs the new transactional snapshot/batch/candidate workflow. Uploads originate from Graph attachment bytes and private Convex Storage instead of an unrestricted browser upload endpoint.

Reimplemented for this business:

- Shopify order/item association, all related customer mail, inline attachments, content hashes and immutable requirement snapshots.
- Three independent layout jobs, paid specification normalization, source-tracked vision analysis and configurable bounded concurrency/retries.
- Linked Outlook replies, exact edited text, chosen image attachment, send-intent deduplication and ambiguous-result reconciliation.
- Better Auth, TanStack Router, the Expo client, workspace authorization, settings, business tests and CI.

The upstream uses `type-route`, `@convex-dev/auth`, single-image decorator prompts and older dependency ranges. These are not carried into PetStudio. The inherited `gpt-image-1` example is not used: the runtime adapter defaults to `gpt-image-2`, with model IDs configurable. Provider availability must still be verified with an authorized API account.

Engineering scaffolding (pinned compatible versions, Better Auth configuration, secure Expo cookie storage, strict TS and CI conventions) also reuses the user's existing ReplyDesk workspace. Its original directory and history remain untouched. Old artist assignment, FAQ approval and multi-channel inbox features are not part of this repository.

## Foreground segmentation

Archived square-pet-head-v3 snapshots run the small U²-NetP foreground model on Convex CPU actions. The U²-Net authors published the model and source under Apache 2.0. The ONNX artifact comes from the rembg model release. The application checks SHA-256 `309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8` before opening the weights and keeps them in deployment storage. ONNX Runtime Web 1.22.0 supplies the CPU WebAssembly inference backend under the MIT license. PetStudio implements source selection, face and chest framing, edge handling, store-template placement and original-pixel compositing. [U²-Net project and license](https://github.com/xuebinqin/U-2-Net) · [rembg official model release](https://github.com/danielgatis/rembg/releases/tag/v0.0.0) · [ONNX Runtime license](https://github.com/microsoft/onnxruntime/blob/main/LICENSE)
