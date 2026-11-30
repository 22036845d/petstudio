import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { api } from "../packages/backend/convex/_generated/api.js";
import {
  localOnly,
  login,
  accountsFile,
  ConvexHttpClient,
  ConvexClient,
  url,
  root,
} from "./runtime.mjs";
localOnly();
const accounts = JSON.parse(readFileSync(accountsFile, "utf8"));
const [first, second] = await Promise.all(accounts.map(login));
const { client: web } = first,
  { client: mobile } = second;
const checks = [];
await assert.rejects(new ConvexHttpClient(url).query(api.pipeline.list, {}));
checks.push("Unauthenticated order access rejected");
const list = await web.query(api.pipeline.list, {}),
  artworkId = list[0].artworks[0]._id;
const data = await web.query(api.pipeline.detail, { artworkId });
assert.equal(data.candidates.length, 3);
assert.equal(data.snapshot.model, "SYNTHETIC_TEST_FIXTURE");
checks.push("Two real Better Auth sessions share the same local Convex workspace");
const file = await mobile.action(api.files.read, { assetId: data.assets[0]._id });
assert.ok(file.bytes.byteLength > 100);
await assert.rejects(
  new ConvexHttpClient(url).action(api.files.read, { assetId: data.assets[0]._id }),
);
checks.push("Authenticated image bytes readable, anonymous photo access rejected");
const listener = new ConvexClient(url);
listener.setAuth(async () => second.token);
const updates = [];
const stop = listener.onUpdate(api.pipeline.detail, { artworkId }, (d) => updates.push(d));
const target = data.candidates.find((c) => c._id !== data.artwork.selectedCandidate);
await web.mutation(api.pipeline.select, { candidateId: target._id });
const end = Date.now() + 15000;
while (!updates.some((d) => d.artwork.selectedCandidate === target._id) && Date.now() < end)
  await new Promise((r) => setTimeout(r, 100));
assert.ok(updates.some((d) => d.artwork.selectedCandidate === target._id));
checks.push(
  "Selection changed in one session reaches the second via a live WebSocket subscription",
);
stop();
await listener.close();
assert.equal(
  (await mobile.query(api.pipeline.detail, { artworkId })).sends.length,
  data.sends.length,
);
checks.push("Selecting a candidate does not create a send attempt");
mkdirSync(root + "/test-results", { recursive: true });
writeFileSync(
  root + "/test-results/integration.json",
  JSON.stringify(
    {
      at: new Date().toISOString(),
      environment: "real local Convex + Better Auth; synthetic images, no provider sending",
      checks,
    },
    null,
    2,
  ),
);
console.log(checks.join("\n"));
