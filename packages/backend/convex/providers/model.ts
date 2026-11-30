"use node";
import sharp from "sharp";
import { z } from "zod";
import {
  ARRANGE_PROMPT,
  arrangementSchema,
  verifyArrangement,
  canonical,
  drawingText,
  type Arrangement,
  type Spec,
} from "@petstudio/domain";
export type Reference = { id: string; bytes: Uint8Array; name: string; contentType: string };
function key() {
  const k = process.env.OPENAI_API_KEY;
  if (!k) throw Error("缺少 OPENAI_API_KEY：尚未连接真实图片模型");
  return k;
}
async function jsonRequest(body: unknown): Promise<unknown> {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(150000),
  });
  if (!res.ok) throw Error(`需求整理 API 返回 ${res.status}（请检查授权或额度）`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw Error("需求整理模型没有返回内容");
  return JSON.parse(text);
}
export async function analyze(input: {
  spec: Spec;
  references: Reference[];
  messages: { id: string; text: string }[];
  notes: string;
  rules: string;
  artwork: string;
  siblings: unknown[];
  model: string;
}): Promise<Arrangement> {
  key();
  if (input.references.length > 80)
    throw Error("本订单超过 80 张素材，暂未支持；原图保留且未触发收费生成");
  // Every original participates in a labelled contact sheet, including inline photos.
  // Groups of eight bound request image count; no subject is silently discarded.
  const sheets: string[] = [];
  for (let i = 0; i < input.references.length; i += 8) {
    const group = input.references.slice(i, i + 8);
    const tiles = await Promise.all(
      group.map(async (ref, j) => {
        const photo = await sharp(Buffer.from(ref.bytes))
          .rotate()
          .resize(384, 340, { fit: "contain", background: "white" })
          .jpeg({ quality: 85 })
          .toBuffer();
        const label = Buffer.from(
          `<svg width="384" height="44"><rect width="384" height="44" fill="white"/><text x="8" y="28" font-size="18">PHOTO ${i + j + 1}</text></svg>`,
        );
        return [
          { input: photo, left: (j % 4) * 384, top: Math.floor(j / 4) * 384 },
          { input: label, left: (j % 4) * 384, top: Math.floor(j / 4) * 384 + 340 },
        ];
      }),
    );
    const image = await sharp({
      create: {
        width: 1536,
        height: Math.ceil(group.length / 4) * 384,
        channels: 3,
        background: "white",
      },
    })
      .composite(tiles.flat())
      .jpeg({ quality: 88 })
      .toBuffer();
    sheets.push(`data:image/jpeg;base64,${image.toString("base64")}`);
  }
  const data = {
    paidSpec: input.spec,
    targetArtwork: input.artwork,
    allArtworkItems: input.siblings,
    photos: input.references.map((r, i) => ({
      label: `PHOTO ${i + 1}`,
      assetId: r.id,
      fileName: drawingText(r.name),
    })),
    customerRequirements: input.messages,
    operatorDrawingNotes: input.notes,
  };
  const result = await jsonRequest({
    model: input.model,
    messages: [
      {
        role: "system",
        content: `${ARRANGE_PROMPT}\n${input.rules}\nFor multi-artwork orders, assign only evidence-supported subjects to targetArtwork, explain exclusions belonging to other artworks. If ownership is indeterminate return no subjects; do not mix customers. Paid counts and decorations cannot be overridden. Emails here are already stripped of quoted history. Do not include contact details in the result.`,
      },
      {
        role: "user",
        content: [
          { type: "text", text: canonical(data) },
          ...sheets.map((url) => ({ type: "image_url", image_url: { url, detail: "high" } })),
        ],
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "portrait_requirements",
        strict: true,
        schema: z.toJSONSchema(arrangementSchema, { target: "draft-7" }),
      },
    },
  });
  return verifyArrangement(
    arrangementSchema.parse(result),
    input.spec,
    input.references.map((r) => r.id),
    input.messages.map((m) => m.id),
  );
}
export async function editImage(input: {
  references: Reference[];
  spec: Spec;
  prompt: string;
}): Promise<{ bytes: Uint8Array; model: string; providerId: string }> {
  key();
  if (!input.references.length || input.references.length > 16)
    throw Error("每张构图需要 1–16 张已归属的参考照片");
  const model = process.env.IMAGE_MODEL ?? "gpt-image-2",
    form = new FormData();
  form.set("model", model);
  form.set("prompt", input.prompt);
  form.set("n", "1");
  form.set("quality", process.env.IMAGE_QUALITY ?? "medium");
  form.set(
    "size",
    input.spec.width === input.spec.height
      ? "1024x1024"
      : input.spec.width > input.spec.height
        ? "1536x1024"
        : "1024x1536",
  );
  form.set("output_format", "png");
  if (model === "gpt-image-1.5") form.set("input_fidelity", "high");
  for (const ref of input.references) {
    const image = await sharp(Buffer.from(ref.bytes))
      .rotate()
      .resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
    form.append(
      "image[]",
      new Blob([new Uint8Array(image)], { type: "image/png" }),
      `${ref.id}.png`,
    );
  }
  const response = await fetch("https://api.openai.com/v1/images/edits", {
    method: "POST",
    headers: { Authorization: `Bearer ${key()}` },
    body: form,
    signal: AbortSignal.timeout(240000),
  });
  if (!response.ok) throw Error(`图片 API 返回 ${response.status}；未自动重试收费请求`);
  const data = (await response.json()) as { data?: { b64_json?: string }[] };
  const encoded = data.data?.[0]?.b64_json;
  if (!encoded || encoded.length > 40 * 1024 * 1024) throw Error("模型未返回有效图片");
  return {
    bytes: new Uint8Array(Buffer.from(encoded, "base64")),
    model,
    providerId: response.headers.get("x-request-id") ?? "unavailable",
  };
}
export async function outputImages(bytes: Uint8Array, spec: Spec) {
  // Contain + padding preserves all pixels and the purchased ratio; never stretch/crop pets.
  const width = spec.width >= spec.height ? 1800 : Math.round((1800 * spec.width) / spec.height),
    height = spec.height >= spec.width ? 1800 : Math.round((1800 * spec.height) / spec.width);
  const original = new Uint8Array(bytes),
    preview = new Uint8Array(
      await sharp(Buffer.from(bytes))
        .rotate()
        .resize(width, height, { fit: "contain", background: "white" })
        .jpeg({ quality: 90, mozjpeg: true })
        .toBuffer(),
    );
  if (preview.length >= 3_000_000) throw Error("邮件预览图超过 Graph 3 MB 限制，未进入发送步骤");
  return { original, preview };
}
