/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as access from "../access.js";
import type * as auth from "../auth.js";
import type * as connections from "../connections.js";
import type * as crons from "../crons.js";
import type * as designUpload from "../designUpload.js";
import type * as designs from "../designs.js";
import type * as files from "../files.js";
import type * as fixtureData from "../fixtureData.js";
import type * as fixtures from "../fixtures.js";
import type * as gmailInbox from "../gmailInbox.js";
import type * as gmailTest from "../gmailTest.js";
import type * as highDefinition from "../highDefinition.js";
import type * as http from "../http.js";
import type * as jobs from "../jobs.js";
import type * as mail from "../mail.js";
import type * as mailWorker from "../mailWorker.js";
import type * as members from "../members.js";
import type * as pipeline from "../pipeline.js";
import type * as portraitResources from "../portraitResources.js";
import type * as portraitSample from "../portraitSample.js";
import type * as providers_gmail from "../providers/gmail.js";
import type * as providers_gmailBinding from "../providers/gmailBinding.js";
import type * as providers_graph from "../providers/graph.js";
import type * as providers_hdImage from "../providers/hdImage.js";
import type * as providers_headBatch from "../providers/headBatch.js";
import type * as providers_headGeometry from "../providers/headGeometry.js";
import type * as providers_headMatte from "../providers/headMatte.js";
import type * as providers_headRender from "../providers/headRender.js";
import type * as providers_importMaterial from "../providers/importMaterial.js";
import type * as providers_model from "../providers/model.js";
import type * as providers_portraitEngine from "../providers/portraitEngine.js";
import type * as providers_portraitImages from "../providers/portraitImages.js";
import type * as providers_shopify from "../providers/shopify.js";
import type * as providers_shopifyAuth from "../providers/shopifyAuth.js";
import type * as providers_sourceImage from "../providers/sourceImage.js";
import type * as relayReceipts from "../relayReceipts.js";
import type * as samples from "../samples.js";
import type * as settings from "../settings.js";
import type * as sync from "../sync.js";
import type * as syncWorker from "../syncWorker.js";
import type * as vault from "../vault.js";
import type * as workers from "../workers.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  auth: typeof auth;
  connections: typeof connections;
  crons: typeof crons;
  designUpload: typeof designUpload;
  designs: typeof designs;
  files: typeof files;
  fixtureData: typeof fixtureData;
  fixtures: typeof fixtures;
  gmailInbox: typeof gmailInbox;
  gmailTest: typeof gmailTest;
  highDefinition: typeof highDefinition;
  http: typeof http;
  jobs: typeof jobs;
  mail: typeof mail;
  mailWorker: typeof mailWorker;
  members: typeof members;
  pipeline: typeof pipeline;
  portraitResources: typeof portraitResources;
  portraitSample: typeof portraitSample;
  "providers/gmail": typeof providers_gmail;
  "providers/gmailBinding": typeof providers_gmailBinding;
  "providers/graph": typeof providers_graph;
  "providers/hdImage": typeof providers_hdImage;
  "providers/headBatch": typeof providers_headBatch;
  "providers/headGeometry": typeof providers_headGeometry;
  "providers/headMatte": typeof providers_headMatte;
  "providers/headRender": typeof providers_headRender;
  "providers/importMaterial": typeof providers_importMaterial;
  "providers/model": typeof providers_model;
  "providers/portraitEngine": typeof providers_portraitEngine;
  "providers/portraitImages": typeof providers_portraitImages;
  "providers/shopify": typeof providers_shopify;
  "providers/shopifyAuth": typeof providers_shopifyAuth;
  "providers/sourceImage": typeof providers_sourceImage;
  relayReceipts: typeof relayReceipts;
  samples: typeof samples;
  settings: typeof settings;
  sync: typeof sync;
  syncWorker: typeof syncWorker;
  vault: typeof vault;
  workers: typeof workers;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  betterAuth: import("@convex-dev/better-auth/_generated/component.js").ComponentApi<"betterAuth">;
};
