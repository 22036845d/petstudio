import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  STUDIO_RULE_VERSION,
  LAYERED_HEAD_VERSION,
  HEAD_PORTRAIT_VERSION,
} from "@petstudio/domain";
export const spec = v.object({
  width: v.number(),
  height: v.number(),
  unit: v.union(v.literal("in"), v.literal("cm")),
  pets: v.number(),
  people: v.number(),
  decorations: v.array(v.string()),
  prohibitions: v.array(v.string()),
});
export const designTheme = v.union(
  v.literal("garden"),
  v.literal("christmas"),
  v.literal("halloween"),
  v.literal("birthday"),
);
export const canvasFormat = v.union(
  v.literal("square"),
  v.literal("portrait"),
  v.literal("landscape"),
);
export const templateLayout = v.union(v.literal("original"), v.literal("topCorners"));
const templateOptions = {
  canvases: v.optional(v.array(canvasFormat)),
  defaultFor: v.optional(v.array(canvasFormat)),
  layout: v.optional(templateLayout),
  fileName: v.optional(v.string()),
  width: v.optional(v.number()),
  height: v.optional(v.number()),
};
const point = v.object({ x: v.number(), y: v.number() });
const frameBox = v.object({
  left: v.number(),
  top: v.number(),
  right: v.number(),
  bottom: v.number(),
});
export const headGeometry = v.object({
  head: frameBox,
  eyes: point,
  chestEndY: v.number(),
  frontOutline: v.array(point),
  exclusions: v.array(v.object({ part: v.string(), points: v.array(point) })),
  requestedFrame: v.union(frameBox, v.null()),
  frameQuote: v.union(v.string(), v.null()),
});
export const headLayers = v.object({
  mainAssetId: v.id("assets"),
  cutoutId: v.id("_storage"),
  decorationId: v.optional(v.id("_storage")),
  engine: v.string(),
  geometryModel: v.string(),
  geometry: headGeometry,
});
export const designFields = {
  ...templateOptions,
  workspace: v.string(),
  theme: designTheme,
  name: v.string(),
  hash: v.string(),
  active: v.boolean(),
  storageId: v.id("_storage"),
  originalStorageId: v.id("_storage"),
};
export const designEntry = v.object({
  ...templateOptions,
  originalStorageId: v.optional(v.id("_storage")),
  designId: v.id("designs"),
  theme: designTheme,
  name: v.string(),
  hash: v.string(),
  storageId: v.id("_storage"),
});
export const designSelection = v.object({
  theme: designTheme,
  designId: v.string(),
  reasonZh: v.string(),
});
export const arrangement = v.object({
  designSelections: v.optional(v.array(designSelection)),
  softReferenceIds: v.optional(v.array(v.string())),
  frontReferenceId: v.optional(v.union(v.string(), v.null())),
  customerBrief: v.optional(
    v.array(v.object({ textZh: v.string(), quote: v.string(), sourceMessageId: v.string() })),
  ),
  summaryZh: v.string(),
  requirements: v.array(v.object({ text: v.string(), sourceMessageId: v.string() })),
  assumptions: v.array(v.string()),
  upgrades: v.array(v.string()),
  subjects: v.array(
    v.object({
      id: v.string(),
      kind: v.union(v.literal("pet"), v.literal("person")),
      description: v.string(),
      assetIds: v.array(v.string()),
      primaryAssetId: v.string(),
      reason: v.string(),
    }),
  ),
  referenceAssetIds: v.array(v.string()),
  exclusions: v.array(v.object({ assetId: v.string(), reason: v.string() })),
  prohibitions: v.array(v.string()),
  placement: v.array(v.string()),
});
export const orderStatus = v.union(
  v.literal("waiting"),
  v.literal("arranging"),
  v.literal("generating"),
  v.literal("ready"),
  v.literal("submitted"),
  v.literal("error"),
);
export const candidateStatus = v.union(
  v.literal("queued"),
  v.literal("generating"),
  v.literal("completed"),
  v.literal("failed"),
);
export const sendStatus = v.union(
  v.literal("queued"),
  v.literal("creating"),
  v.literal("attaching"),
  v.literal("submitting"),
  v.literal("accepted"),
  v.literal("confirmed"),
  v.literal("failed"),
  v.literal("unknown"),
);
export const orderFields = {
  origin: v.optional(v.literal("studioSample")),
  workspace: v.string(),
  shop: v.string(),
  externalId: v.string(),
  number: v.string(),
  customerEmail: v.string(),
  note: v.string(),
  updatedAt: v.number(),
  status: orderStatus,
  error: v.optional(v.string()),
};
export const artworkFields = {
  sampleDesignIds: v.optional(v.array(v.id("designs"))),
  workspace: v.string(),
  orderId: v.id("orders"),
  lineItemId: v.string(),
  unitIndex: v.number(),
  title: v.string(),
  rawOptions: v.string(),
  spec: v.union(spec, v.null()),
  status: orderStatus,
  error: v.optional(v.string()),
  latestSnapshot: v.optional(v.id("snapshots")),
  latestBatch: v.optional(v.id("batches")),
  selectedCandidate: v.optional(v.id("candidates")),
  operatorNotes: v.optional(v.string()),
  customerApproval: v.union(v.literal("pending"), v.literal("confirmed")),
  updatedAt: v.number(),
};
export const messageFields = {
  gmailDirect: v.optional(v.boolean()),
  gmailDeliveredTo: v.optional(v.string()),
  gmailImportComplete: v.optional(v.boolean()),
  provider: v.optional(v.union(v.literal("gmail"), v.literal("microsoft"))),
  originalOutlookId: v.optional(v.string()),
  workspace: v.string(),
  orderId: v.id("orders"),
  account: v.string(),
  externalId: v.string(),
  conversationId: v.string(),
  internetMessageId: v.string(),
  replyTo: v.array(v.string()),
  from: v.string(),
  to: v.array(v.string()),
  subject: v.string(),
  original: v.string(),
  text: v.string(),
  receivedAt: v.number(),
  relevant: v.boolean(),
};
export const assetFields = {
  workspace: v.string(),
  orderId: v.id("orders"),
  storageId: v.id("_storage"),
  previewId: v.optional(v.id("_storage")),
  hash: v.string(),
  name: v.string(),
  contentType: v.string(),
  size: v.number(),
  width: v.number(),
  height: v.number(),
  sources: v.array(v.object({ messageId: v.id("messages"), attachmentId: v.string() })),
};
export const snapshotFields = {
  mailScope: v.optional(v.union(v.literal("customer"), v.literal("copy"))),
  imageModel: v.optional(v.string()),
  generationInputHash: v.optional(v.string()),
  studioRuleVersion: v.optional(
    v.union(
      v.literal(STUDIO_RULE_VERSION),
      v.literal(LAYERED_HEAD_VERSION),
      v.literal(HEAD_PORTRAIT_VERSION),
    ),
  ),
  sourceStudy: v.optional(
    v.object({
      keepOutline: v.optional(v.array(point)),
      priorBatchId: v.id("batches"),
      assetId: v.id("assets"),
      sourceHash: v.string(),
      model: v.string(),
      geometry: headGeometry,
    }),
  ),
  headLayers: v.optional(headLayers),
  geometryModel: v.optional(v.string()),
  pinnedDesignIds: v.optional(v.array(v.id("designs"))),
  designLibrary: v.optional(v.array(designEntry)),
  workspace: v.string(),
  artworkId: v.id("artworks"),
  hash: v.string(),
  spec,
  assetIds: v.array(v.id("assets")),
  messageIds: v.array(v.id("messages")),
  notes: v.string(),
  arrangement: v.optional(arrangement),
  arrangePrompt: v.string(),
  composePrompt: v.string(),
  promptVersion: v.number(),
  model: v.string(),
};
export const batchFields = {
  workspace: v.string(),
  artworkId: v.id("artworks"),
  snapshotId: v.id("snapshots"),
  requestKey: v.string(),
  state: v.union(
    v.literal("arranging"),
    v.literal("generating"),
    v.literal("ready"),
    v.literal("error"),
  ),
  error: v.optional(v.string()),
  createdAt: v.number(),
};
export const hdDelivery = v.object({
  version: v.literal("luminance-hd-v1"),
  storageId: v.id("_storage"),
  hash: v.string(),
  width: v.number(),
  height: v.number(),
});
export const candidateFields = {
  delivery: v.optional(hdDelivery),
  providerOriginalId: v.optional(v.id("_storage")),
  workspace: v.string(),
  artworkId: v.id("artworks"),
  batchId: v.id("batches"),
  label: v.union(v.literal("A"), v.literal("B"), v.literal("C")),
  status: candidateStatus,
  attempts: v.number(),
  runId: v.optional(v.string()),
  storageId: v.optional(v.id("_storage")),
  previewId: v.optional(v.id("_storage")),
  contentHash: v.optional(v.string()),
  model: v.optional(v.string()),
  prompt: v.optional(v.string()),
  providerId: v.optional(v.string()),
  startedAt: v.optional(v.number()),
  finishedAt: v.optional(v.number()),
  error: v.optional(v.string()),
};
export const settingsFields = {
  workspace: v.string(),
  defaultReply: v.string(),
  arrangePrompt: v.string(),
  composePrompt: v.string(),
  promptVersion: v.number(),
  maxConcurrency: v.number(),
  maxAttempts: v.number(),
  syncEnabled: v.boolean(),
  mode: v.union(v.literal("live"), v.literal("test")),
};
export const sendFields = {
  workspace: v.string(),
  artworkId: v.id("artworks"),
  batchId: v.id("batches"),
  candidateId: v.id("candidates"),
  sourceMessageId: v.id("messages"),
  sourceExternalId: v.string(),
  connectionId: v.id("connections"),
  recipients: v.array(v.string()),
  subject: v.string(),
  imageHash: v.string(),
  previewId: v.id("_storage"),
  body: v.string(),
  intentKey: v.string(),
  dedupeKey: v.string(),
  status: sendStatus,
  draftId: v.optional(v.string()),
  providerId: v.optional(v.string()),
  runId: v.optional(v.string()),
  attachmentId: v.optional(v.string()),
  error: v.optional(v.string()),
  createdAt: v.number(),
  submittedAt: v.optional(v.number()),
  confirmedAt: v.optional(v.number()),
  reconciledAt: v.optional(v.number()),
};
export const connectionFields = {
  workspace: v.string(),
  provider: v.union(v.literal("shopify"), v.literal("microsoft"), v.literal("gmail")),
  account: v.string(),
  sealed: v.string(),
  enabled: v.boolean(),
  lastSuccess: v.optional(v.number()),
  lastError: v.optional(v.string()),
  cursor: v.optional(v.string()),
  watermark: v.number(),
};
export const orderDoc = v.object({
  _id: v.id("orders"),
  _creationTime: v.number(),
  ...orderFields,
});
export const artworkDoc = v.object({
  _id: v.id("artworks"),
  _creationTime: v.number(),
  ...artworkFields,
});
export const messageDoc = v.object({
  _id: v.id("messages"),
  _creationTime: v.number(),
  ...messageFields,
});
export const assetDoc = v.object({
  _id: v.id("assets"),
  _creationTime: v.number(),
  ...assetFields,
});
export const snapshotDoc = v.object({
  _id: v.id("snapshots"),
  _creationTime: v.number(),
  ...snapshotFields,
});
export const batchDoc = v.object({
  _id: v.id("batches"),
  _creationTime: v.number(),
  ...batchFields,
});
export const candidateDoc = v.object({
  _id: v.id("candidates"),
  _creationTime: v.number(),
  ...candidateFields,
});
export const sendDoc = v.object({
  _id: v.id("sendAttempts"),
  _creationTime: v.number(),
  ...sendFields,
});
export const connectionDoc = v.object({
  _id: v.id("connections"),
  _creationTime: v.number(),
  ...connectionFields,
});
export const settingsDoc = v.object({
  _id: v.id("settings"),
  _creationTime: v.number(),
  ...settingsFields,
});
export default defineSchema({
  portraitResources: defineTable({ version: v.string(), storageId: v.id("_storage") }).index(
    "by_version",
    ["version"],
  ),
  designs: defineTable(designFields)
    .index("by_workspace_theme_active", ["workspace", "theme", "active"])
    .index("by_content", ["workspace", "theme", "hash"]),
  members: defineTable({ subject: v.string(), workspace: v.string(), name: v.string() }).index(
    "by_subject",
    ["subject"],
  ),
  orders: defineTable(orderFields)
    .index("by_identity", ["workspace", "shop", "externalId"])
    .index("by_workspace", ["workspace", "updatedAt"]),
  artworks: defineTable(artworkFields)
    .index("by_order", ["orderId"])
    .index("by_item", ["orderId", "lineItemId", "unitIndex"])
    .index("by_status", ["workspace", "status"]),
  messages: defineTable(messageFields)
    .index("by_external", ["workspace", "account", "externalId"])
    .index("by_thread", ["workspace", "account", "conversationId"])
    .index("by_order", ["orderId", "receivedAt"]),
  assets: defineTable(assetFields)
    .index("by_hash", ["orderId", "hash"])
    .index("by_order", ["orderId"]),
  snapshots: defineTable(snapshotFields).index("by_artwork_hash", ["artworkId", "hash"]),
  batches: defineTable(batchFields)
    .index("by_artwork", ["artworkId", "createdAt"])
    .index("by_request", ["artworkId", "requestKey"]),
  candidates: defineTable(candidateFields)
    .index("by_artwork_status", ["artworkId", "status"])
    .index("by_batch", ["batchId"])
    .index("by_status", ["status"]),
  settings: defineTable(settingsFields).index("by_workspace", ["workspace"]),
  connections: defineTable(connectionFields).index("by_workspace_provider", [
    "workspace",
    "provider",
  ]),
  sendAttempts: defineTable(sendFields)
    .index("by_intent", ["workspace", "intentKey"])
    .index("by_dedupe", ["workspace", "dedupeKey"])
    .index("by_artwork", ["artworkId", "createdAt"])
    .index("by_status", ["status"]),
  inboxRetries: defineTable({
    connectionId: v.id("connections"),
    messageId: v.string(),
    threadId: v.string(),
    receivedAt: v.number(),
    attempts: v.number(),
    nextAt: v.number(),
    error: v.string(),
    stopped: v.boolean(),
  })
    .index("by_message", ["connectionId", "messageId"])
    .index("by_due", ["connectionId", "stopped", "nextAt"]),
  syncRuns: defineTable({
    workspace: v.string(),
    state: v.union(v.literal("running"), v.literal("completed"), v.literal("failed")),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
    error: v.optional(v.string()),
    imported: v.number(),
  }).index("by_workspace", ["workspace", "startedAt"]),
  oauthStates: defineTable({
    workspace: v.string(),
    stateHash: v.string(),
    verifier: v.string(),
    expiresAt: v.number(),
    used: v.boolean(),
  }).index("by_state", ["stateHash"]),
});
