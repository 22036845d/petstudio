"use node";
import sharp from "sharp";
import {
  HEAD_PORTRAIT_PROMPT,
  HEAD_LABELS,
  drawingText,
  type Arrangement,
} from "@petstudio/domain";
import { internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { extractPet, MATTE_ENGINE } from "./headMatte";
import { portraitEngine } from "./portraitEngine";
import { locateHead } from "./headGeometry";
import { renderHead, templateLayer, PORTRAIT_EDGE } from "./headRender";
import { loadSourceImage } from "./sourceImage";

export async function prepareHeadBatch(
  ctx: ActionCtx,
  batchId: Id<"batches">,
  snap: Doc<"snapshots">,
  assets: Doc<"assets">[],
  arranged: Arrangement,
) {
  const id = arranged.subjects[0]?.primaryAssetId;
  const source = assets.find((a) => a._id === id);
  if (!source) throw Error("本批次没有可核实的宠物主照片。");
  const photo = await loadSourceImage(ctx, source.storageId),
    geometryModel = snap.geometryModel ?? "gpt-5.4";
  const [geometry, engine] = await Promise.all([
    snap.sourceStudy?.geometry ??
      locateHead(
        photo,
        [...arranged.requirements.map((r) => r.text), snap.notes].filter(Boolean).map(drawingText),
        geometryModel,
        snap.composePrompt,
      ),
    portraitEngine(ctx),
  ]);
  const pet = await extractPet(photo, geometry, engine, snap.sourceStudy?.keepOutline);
  const ornaments = [];
  for (const choice of arranged.designSelections ?? []) {
    const row = snap.designLibrary?.find(
      (d) => d.designId === choice.designId && d.theme === choice.theme,
    );
    if (!row?.originalStorageId)
      throw Error(
        "缺少「" + (row?.name ?? choice.designId) + "」的原始模板。请在设置 → 装饰参考图库上传。",
      );
    const raw = await ctx.storage.get(row.originalStorageId);
    if (!raw) throw Error("缺少「" + row.name + "」原件，请在设置 → 装饰参考图库上传。");
    ornaments.push({
      input: await templateLayer(new Uint8Array(await raw.arrayBuffer()), row.layout ?? "original"),
      left: 0,
      top: 0,
    });
  }
  const stored: Id<"_storage">[] = [];
  let keep = false;
  try {
    const cutoutId = await ctx.storage.store(
      new Blob([new Uint8Array(pet)], { type: "image/png" }),
    );
    stored.push(cutoutId);
    let decorationId: Id<"_storage"> | undefined;
    if (ornaments.length) {
      const layer =
        ornaments.length === 1
          ? ornaments[0]!.input
          : await sharp({
              create: {
                width: PORTRAIT_EDGE,
                height: PORTRAIT_EDGE,
                channels: 4,
                background: { r: 255, g: 255, b: 255, alpha: 0 },
              },
            })
              .composite(ornaments)
              .png()
              .toBuffer();
      decorationId = await ctx.storage.store(
        new Blob([new Uint8Array(layer)], { type: "image/png" }),
      );
      stored.push(decorationId);
    }
    keep = await ctx.runMutation(internal.jobs.arranged, {
      batchId,
      result: arranged,
      layers: {
        mainAssetId: source._id,
        cutoutId,
        decorationId,
        engine: MATTE_ENGINE,
        geometryModel,
        geometry,
      },
    });
  } finally {
    if (!keep) await Promise.all(stored.map((s) => ctx.storage.delete(s)));
  }
}

export async function composeHeadCandidate(
  ctx: ActionCtx,
  snapshot: Doc<"snapshots">,
  label: "A" | "B" | "C",
) {
  const layers = snapshot.headLayers;
  if (!layers) throw Error("头肩构图的主图层尚未准备完成。");
  const pet = await ctx.storage.get(layers.cutoutId),
    decor = layers.decorationId ? await ctx.storage.get(layers.decorationId) : null;
  if (!pet || (layers.decorationId && !decor)) throw Error("本批固定图层缺失，请检查私有存储。");
  const { png, frame } = await renderHead(
    Buffer.from(await pet.arrayBuffer()),
    decor ? Buffer.from(await decor.arrayBuffer()) : undefined,
    layers.geometry,
    label,
  );
  return {
    bytes: new Uint8Array(png),
    model: layers.engine + " + Sharp",
    providerId: "composition/" + snapshot._id + "/" + label,
    prompt: [
      HEAD_PORTRAIT_PROMPT,
      snapshot.composePrompt,
      HEAD_LABELS[label],
      JSON.stringify({
        renderer: "region-matte-v2",
        mainAssetId: layers.mainAssetId,
        geometrySource: snapshot.sourceStudy ? "prior-private-source-study" : "vision",
        templates: snapshot.arrangement?.designSelections?.map((d) => d.designId) ?? [],
        frame,
      }),
    ].join("\n"),
  };
}
