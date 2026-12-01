"use node";
import sharp from "sharp";
import { z } from "zod";
import {
  ARRANGE_PROMPT,
  DEFAULT_STUDIO_IMAGE_MODEL,
  HEAD_PORTRAIT_PROMPT,
  templateRequestSchema,
  chooseHeadTemplates,
  type TemplateOption,
  arrangementSchema,
  studioArrangementSchema,
  paidThemes,
  isSmallSolo,
  type DesignTheme,
  type DesignLayout,
  verifyArrangement,
  verifyDesignChoices,
  canonical,
  drawingText,
  type Arrangement,
  type Spec,
} from "@petstudio/domain";
import {
  sheetsFor,
  identityInput,
  onPureWhite,
  contactSheet,
  type Reference,
} from "./portraitImages";
export type { Reference } from "./portraitImages";
export type DesignReference = Reference & { theme: DesignTheme; layout?: DesignLayout };

function key() {
  const k = process.env.OPENAI_API_KEY;
  if (!k) throw Error("缺少 OPENAI_API_KEY：尚未连接真实图片模型");
  return k;
}
export async function jsonRequest(body: unknown): Promise<unknown> {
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
  studio?: boolean;
  designs?: DesignReference[];
  headCatalog?: TemplateOption[];
  pinnedDesignIds?: string[];
  artwork: string;
  siblings: unknown[];
  model: string;
}): Promise<Arrangement> {
  key();
  if (input.references.length > 80)
    throw Error("本订单超过 80 张素材，暂未支持；原图保留且未触发收费生成");
  const designs = input.designs ?? [],
    eligible = paidThemes(input.spec);
  const head = input.headCatalog !== undefined;
  if (input.studio && !head && eligible.some((theme) => !designs.some((d) => d.theme === theme)))
    throw Error("已购主题缺少可用的设计原图");
  if (designs.some((d) => !eligible.includes(d.theme))) throw Error("设计图不属于已购买主题");
  const sheets = await sheetsFor(input.references, "PHOTO"),
    designSheets = await sheetsFor(designs, "DESIGN");
  const sourceIds = [
    ...input.messages.map((m) => m.id),
    ...(input.notes.trim() ? ["order-note"] : []),
  ];
  const requestSource = z.enum(
    (sourceIds.length ? sourceIds : ["order-note"]) as [string, ...string[]],
  );
  const multiHead = head && input.references.length > 1;
  const useSchema = z.object({ belongs: z.boolean(), reasonZh: z.string().min(1) });
  const photoUseSchema = z.object(
    Object.fromEntries(input.references.map((_, i) => ["PHOTO_" + (i + 1), useSchema])),
  );
  const headSchema = arrangementSchema.extend({
    requirements: z.array(z.object({ text: z.string(), sourceMessageId: requestSource })),
    templateRequests: z.array(templateRequestSchema),
    requestedPhoto: z
      .object({ identifier: z.string(), quote: z.string(), assetId: z.string() })
      .nullable(),
  });
  const completeHeadSchema = headSchema.extend({ photoUse: photoUseSchema });
  const schema = multiHead
    ? completeHeadSchema
    : head
      ? headSchema
      : input.studio
        ? studioArrangementSchema
        : arrangementSchema;
  const sources = [...input.messages.map((m) => m.text), input.notes, ...input.spec.decorations];
  const data = {
    paidSpec: input.spec,
    ...(head
      ? {
          templateCatalog: input.headCatalog?.map((d) => ({
            theme: d.theme,
            name: d.name,
            identifier: d.designId,
            fileName: d.fileName,
          })),
        }
      : {}),
    ...(input.studio
      ? {
          eligibleDesigns: designs.map((d, i) => ({
            label: "DESIGN " + (i + 1),
            designId: d.id,
            theme: d.theme,
            name: drawingText(d.name),
          })),
          halfLengthSingle: !head && isSmallSolo(input.spec),
        }
      : {}),
    targetArtwork: input.artwork,
    allArtworkItems: input.siblings,
    photos: input.references.map((r, i) => ({
      label: `PHOTO ${i + 1}`,
      assetId: r.id,
      fileName: drawingText(r.name),
    })),
    customerRequirements: input.messages,
    operatorDrawingNotes:
      head && input.notes ? { id: "order-note", text: input.notes } : input.notes,
  };
  const result = await jsonRequest({
    model: input.model,
    messages: [
      {
        role: "system",
        content: `${ARRANGE_PROMPT}\n${input.rules}\nFor multi-artwork orders, assign only evidence-supported subjects to targetArtwork, explain exclusions belonging to other artworks. If ownership is indeterminate return no subjects; do not mix customers. Paid counts and decorations cannot be overridden. Emails here are already stripped of quoted history. Do not include contact details in the result.${head ? "\n" + HEAD_PORTRAIT_PROMPT + "\nFor photoUse, inspect EVERY numbered photo. Label each PHOTO_N as belonging to this exact pet/painting or excluded, with an evidence-based Chinese reason. A verification-only view of the same pet belongs. Use the requested numbered photo when the customer explicitly says first/second, and respect visible requested accessories. The primary photo determines the visible pose and facial features for every candidate. Choose exactly one primaryAssetId for the one pet from the pictures of this artwork. Prefer a customer-designated photo/pose/framing before the studio default. requestedPhoto is null unless a particular source photo was requested; cite its literal identifier and verbatim quote. The numbered PHOTO labels correspond to the supplied asset IDs. Other photos verify identity only. For each PURCHASED theme, extract a templateRequests entry ONLY if an actual particular style name, file or design number was explicitly requested. Include its literal name/number and verbatim evidence. A festive gift, general preference or theme name by itself is not a style choice. Return an empty list if unspecified; the program applies the stored default. Do not pick a template by colour. Never claim an order note comes from a source message; use order-note as its source ID when needed." : input.studio ? "\nMandatory studio policy: empty canvas is pure white, with only purchased ornaments. For each paid theme select exactly one eligible DESIGN by its actual motifs and colours harmonizing with all assigned pets’ fur and people’s skin/clothing. Honour an explicitly purchased style/colour. Give the reason in Chinese. Never treat DESIGN sheets as subjects, poses or scenery. No paid theme means an empty designSelections list. Include only genuinely soft selected PHOTO IDs in softReferenceIds. For a 20 cm square one-subject artwork select an evidenced frontal PHOTO ID in frontReferenceId and include it in referenceAssetIds, or return null when no frontal view is available. For every other format return null. Preserve true colours and visible features. Record a contrary customer request as an assumption in Chinese while retaining the studio’s white canvas and paid framing." : ""}`,
      },
      {
        role: "user",
        content: [
          { type: "text", text: canonical(data) },
          ...[...sheets, ...designSheets].map((url) => ({
            type: "image_url",
            image_url: { url, detail: "high" },
          })),
        ],
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "portrait_requirements",
        strict: true,
        schema: z.toJSONSchema(schema, { target: "draft-7" }),
      },
    },
  });
  const headResult = head ? headSchema.parse(result) : null;
  const parsed = headResult
    ? arrangementSchema.parse(headResult)
    : input.studio
      ? studioArrangementSchema.parse(result)
      : arrangementSchema.parse(result);
  if (head && !input.messages.length) {
    // A studio sample has no external correspondence: use its actual supplied brief verbatim.
    parsed.requirements = input.notes.trim()
      ? [{ text: input.notes, sourceMessageId: "order-note" }]
      : [];
  }
  if (multiHead && parsed.subjects.length === 1 && parsed.subjects[0]?.kind === "pet") {
    const usage = completeHeadSchema.parse(result).photoUse;
    const classified = input.references.map((r, i) => ({
      id: r.id,
      decision: usage["PHOTO_" + (i + 1)]!,
    }));
    const subject = parsed.subjects[0];
    subject.assetIds = classified.filter((r) => r.decision.belongs).map((r) => r.id);
    parsed.exclusions = classified
      .filter((r) => !r.decision.belongs)
      .map((r) => ({ assetId: r.id, reason: r.decision.reasonZh }));
    parsed.referenceAssetIds = [subject.primaryAssetId];
  }
  if (headResult?.requestedPhoto) {
    const req = headResult.requestedPhoto,
      subject = parsed.subjects[0];
    const attested =
      req.quote.trim() &&
      sources.some((t) =>
        t
          .normalize("NFKC")
          .toLowerCase()
          .includes(req.quote.trim().normalize("NFKC").toLowerCase()),
      );
    if (attested) {
      const exact = input.references.find(
        (r) => r.name.toLowerCase() === req.identifier.toLowerCase() || r.id === req.identifier,
      );
      if (
        !exact &&
        req.quote.toLowerCase().includes(req.identifier.toLowerCase()) &&
        /\.(png|jpe?g|webp|heic)$/i.test(req.identifier)
      )
        throw Error("顾客指定的主照片「" + req.identifier + "」尚未收到。");
      const id = exact?.id ?? req.assetId;
      if (!subject?.assetIds.includes(id))
        throw Error("顾客指定的照片无法归属本画作，请检查实际来信。");
      subject.primaryAssetId = id;
      const customerSource = input.messages.some((m) =>
        m.text.toLowerCase().includes(req.quote.toLowerCase()),
      );
      subject.reason =
        (customerSource ? "顾客来信指定「" : "订单或工作室补充说明指定「") + req.quote + "」。";
      parsed.referenceAssetIds = [id, ...parsed.referenceAssetIds.filter((p) => p !== id)].slice(
        0,
        16,
      );
    } else if (subject) {
      subject.reason =
        subject.assetIds.length === 1
          ? "使用本画作唯一可核实的宠物原照。"
          : "按眼睛、鼻口和耳廓的可辨识度选定本画作的主照片。";
      parsed.assumptions.push("来信未点名可核实的主照片，按工作室选图规则处理。");
    }
  }
  const arranged = verifyArrangement(
    parsed,
    input.spec,
    input.references.map((r) => r.id),
    [...input.messages.map((m) => m.id), ...(head && input.notes ? ["order-note"] : [])],
  );
  if (headResult) {
    arranged.designSelections = chooseHeadTemplates(
      input.spec,
      headResult.templateRequests,
      input.headCatalog ?? [],
      sources,
      input.pinnedDesignIds,
    );
    return arranged;
  }
  if (input.studio) {
    verifyDesignChoices(
      input.spec,
      arranged.designSelections ?? [],
      designs.map((d) => ({ designId: d.id, theme: d.theme })),
    );
    const selected = new Set(arranged.referenceAssetIds);
    if (
      arranged.softReferenceIds?.some((id) => !selected.has(id)) ||
      (arranged.frontReferenceId &&
        (!isSmallSolo(input.spec) ||
          !selected.has(arranged.frontReferenceId) ||
          !arranged.subjects[0]?.assetIds.includes(arranged.frontReferenceId)))
    )
      throw Error("清晰度或正面参考缺少对应的顾客原图");
    if (isSmallSolo(input.spec) && !arranged.frontReferenceId)
      arranged.assumptions.push(
        "照片中没有可核实的正面视角，A 使用最接近正面的原始角度，不重画五官。",
      );
    if (arranged.softReferenceIds?.length)
      arranged.assumptions.push(
        "所选原照有模糊区域，构图输入采用温和清晰化；无法从原照辨认的细节保留不确定性。",
      );
  }
  return arranged;
}
export async function editImage(input: {
  model?: string;
  references: Reference[];
  spec: Spec;
  prompt: string;
  studio?: boolean;
  designs?: DesignReference[];
  softReferenceIds?: string[];
}): Promise<{ bytes: Uint8Array; model: string; providerId: string; prompt: string }> {
  key();
  if (!input.references.length || input.references.length > 16)
    throw Error("每张构图需要 1–16 张已归属的参考照片");
  const model =
      input.model ??
      (input.studio
        ? (process.env.STUDIO_IMAGE_MODEL ?? DEFAULT_STUDIO_IMAGE_MODEL)
        : (process.env.IMAGE_MODEL ?? "gpt-image-2")),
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
  const decorations = input.designs ?? [];
  if (input.studio) {
    const required = paidThemes(input.spec);
    if (
      decorations.length !== required.length ||
      required.some((theme) => decorations.filter((d) => d.theme === theme).length !== 1)
    )
      throw Error("本次编辑必须为每个已购买的主题使用一份匹配的设计图");
  }
  if (decorations.length && !input.studio) throw Error("旧批次不接受额外的装饰输入");
  if (input.studio) form.set("background", "transparent");
  const roles: string[] = [];
  const append = (bytes: Buffer, name: string, role: string) => {
    form.append("image[]", new Blob([new Uint8Array(bytes)], { type: "image/png" }), name + ".png");
    roles.push("Input " + (roles.length + 1) + ": " + role);
  };
  const slots = 16 - decorations.length;
  const standalone = input.references.length <= slots ? input.references.length : slots - 1;
  const prepared = await Promise.all(
    input.references.map(async (p) => ({
      ...p,
      bytes: new Uint8Array(await identityInput(p, !!input.softReferenceIds?.includes(p.id))),
    })),
  );
  for (const p of prepared.slice(0, standalone))
    append(Buffer.from(p.bytes), p.id, "subject identity PHOTO " + p.id);
  if (standalone < prepared.length) {
    const rest = prepared.slice(standalone),
      labels = rest.map((_, i) => "PHOTO " + (i + 1));
    const sheet = await contactSheet(rest, labels);
    append(
      await sharp(sheet).png().toBuffer(),
      "additional-subject-views",
      "additional subject views, " + rest.map((p, i) => labels[i] + "=" + p.id).join(", "),
    );
  }
  for (const d of decorations) {
    const image = await sharp(Buffer.from(d.bytes)).rotate().png().toBuffer();
    append(
      image,
      d.id,
      "paid " +
        d.theme +
        " DESIGN " +
        d.id +
        (d.layout === "topCorners"
          ? "; anchor the two groups separately at the upper corners, keep proportions and top ornaments"
          : d.layout === "original"
            ? "; keep the original template layout and negative space"
            : "") +
        "; match its motifs and palette; ignore any scenery, paper, subjects or words in the sample",
    );
  }
  if (input.studio)
    form.set("prompt", input.prompt + "\nReference order (roles are fixed):\n" + roles.join("\n"));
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
    prompt: String(form.get("prompt")),
    providerId: response.headers.get("x-request-id") ?? "unavailable",
  };
}
export async function outputImages(bytes: Uint8Array, spec: Spec, studio = false) {
  // Contain + padding preserves all pixels and the purchased ratio; never stretch/crop pets.
  const width = spec.width >= spec.height ? 1800 : Math.round((1800 * spec.width) / spec.height),
    height = spec.height >= spec.width ? 1800 : Math.round((1800 * spec.height) / spec.width);
  const original = studio ? await onPureWhite(bytes) : new Uint8Array(bytes);
  for (const quality of [90, 80, 70]) {
    const preview = new Uint8Array(
      await sharp(Buffer.from(original))
        .rotate()
        .resize(width, height, { fit: "contain", background: "white" })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer(),
    );
    if (preview.length < 3_000_000) return { original, preview };
  }
  throw Error("邮件预览图超过 Graph 3 MB 限制，未进入发送步骤");
}
