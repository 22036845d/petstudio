import { z } from "zod";
import {
  isSmallSolo,
  optionThemes,
  paidThemes,
  THEME_NAMES,
  type DesignTheme,
} from "./studioRules";
import type { Spec, DesignChoice } from "./index";

export const LAYERED_HEAD_VERSION = "square-pet-head-v3" as const;
export const HEAD_PORTRAIT_VERSION = "square-pet-head-openai-v4" as const;
export function isHeadPortraitVersion(version?: string) {
  return version === HEAD_PORTRAIT_VERSION || version === LAYERED_HEAD_VERSION;
}
export const CANVASES = ["square", "portrait", "landscape"] as const;
export type CanvasFormat = (typeof CANVASES)[number];
export type DesignLayout = "original" | "topCorners";
export const CANVAS_NAMES: Record<CanvasFormat, string> = {
  square: "方形",
  portrait: "竖幅",
  landscape: "横幅",
};
export const HEAD_PORTRAIT_PROMPT = [
  "你为 Uncle Pet Museum 的画家制作宠物肖像构图参考。你会收到订单要求、该顾客的宠物照片，以及程序为当前订单选定的店铺装饰模板。",
  "先从本订单的照片中自动选出一张主照片。顾客指定了照片时用指定照片；否则选择表情自然、眼睛和鼻口清楚、耳朵轮廓完整，裁近后还能看清特征的一张。以这张照片确定宠物的姿势、表情、耳形、眼神和花纹方向。其他照片只用于核实细节。",
  "在正方形画面中保留完整头顶和双耳，下边缘自然落在上胸，露出少量肩膀和胸毛，不出现前腿、爪子和下半身。让脸在 20 × 20 cm 的画幅上足够大。清除原照片里的地板、家具和杂物。保留宠物原有的表情和独特特征，例如歪耳、不对称花纹、张嘴或吐舌。原图没拍到的身体部位不要补画。",
  "如果订单有装饰，按选定模板的原始设计排版。圣诞模板沿用素材里已有的枝叶、蝴蝶结、松果和挂饰；Glass Garden 沿用所选花卉模板自己的花材、颜色、疏密和位置。只有模板中实际存在的元素才能出现在构图里。保留模板原有的留白和层次，避免花叶或挂饰遮住眼睛、鼻口和耳尖。遇到位置冲突，先微调宠物的位置和大小。宠物的耳朵可以自然挡住后方的一小段枝叶。",
  "自动输出 A、B、C 三个方形候选。三版使用同一张宠物主图和同一款装饰。A 最接近店铺标准示例；B 稍近，突出眼神；C 稍松，多留一点胸毛和装饰周围的空白。三个版本都要保住完整耳朵、自然表情和主要装饰。",
].join("\n\n");
export const HEAD_LABELS = {
  A: "标准头肩",
  B: "稍近 · 突出眼神",
  C: "稍松 · 多留胸毛与空白",
} as const;
export function usesHeadPortrait(spec: Spec) {
  return (
    spec.pets === 1 &&
    spec.people === 0 &&
    isSmallSolo(spec) &&
    paidThemes(spec).every((t) => t === "garden" || t === "christmas")
  );
}
const u = z.number().min(0).max(1000);
export const pointSchema = z.object({ x: u, y: u });
export const boxSchema = z.object({ left: u, top: u, right: u, bottom: u });
export const geometrySchema = z.object({
  head: boxSchema,
  eyes: pointSchema,
  chestEndY: u,
  frontOutline: z.array(pointSchema).min(8).max(100),
  exclusions: z
    .array(z.object({ part: z.string(), points: z.array(pointSchema).min(3).max(60) }))
    .max(6),
  requestedFrame: boxSchema.nullable(),
  frameQuote: z.string().nullable(),
});
export type HeadGeometry = z.infer<typeof geometrySchema>;
export type HeadBox = z.infer<typeof boxSchema>;
export const templateRequestSchema = z.object({
  theme: z.enum(["christmas", "garden"]),
  name: z.string(),
  quote: z.string(),
});
export type TemplateRequest = z.infer<typeof templateRequestSchema>;
export type TemplateOption = {
  designId: string;
  theme: DesignTheme;
  name: string;
  fileName?: string;
  defaultFor?: CanvasFormat[];
  canvases?: CanvasFormat[];
};
const normalized = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\.(?:png|jpe?g|webp)$/i, "")
    .replace(/[\s·:：#_-]+/g, "")
    .trim();
function styleAliases(d: TemplateOption) {
  return [
    d.designId,
    d.name,
    d.fileName ?? "",
    d.name.replace(/^\s*\d+\s*[·.:-]\s*/, ""),
    d.name.match(/^\s*(\d+)\s*[·.:-]/)?.[1] ?? "",
  ]
    .filter(Boolean)
    .map(normalized);
}
function purchasedStyle(spec: Spec, theme: DesignTheme, entries: TemplateOption[]) {
  for (const quote of spec.decorations) {
    const separator = quote.indexOf(":");
    const key = separator < 0 ? "purchased variant" : quote.slice(0, separator);
    const value = (separator < 0 ? quote : quote.slice(separator + 1)).trim();
    if (!optionThemes(key, value).includes(theme)) continue;
    const numbered =
      value.match(
        /(?:#|(?:style|design|template|no\.|款式|编号|編號)\s*[:#.-]?\s*)(\d+[a-z]?)(?!\w)/i,
      ) ?? value.match(/^\s*(\d+[a-z]?)\s*(?:号|號|款)?$/i);
    if (numbered) return { name: numbered[1]!, quote };
    const val = normalized(value);
    const found = entries.find((d) => styleAliases(d).some((s) => s === val));
    if (found) return { name: value, quote };
  }
}
export function chooseHeadTemplates(
  spec: Spec,
  requests: TemplateRequest[],
  library: TemplateOption[],
  sourceTexts: string[],
  pinnedIds: string[] = [],
): DesignChoice[] {
  return paidThemes(spec).map((theme) => {
    const entries = library.filter(
      (d) => d.theme === theme && (!d.canvases || d.canvases.includes("square")),
    );
    const pinned = entries.find((d) => pinnedIds.includes(d.designId));
    if (pinned)
      return { theme, designId: pinned.designId, reasonZh: "本次试构图指定使用 " + pinned.name };
    const req =
      [...requests]
        .reverse()
        .find(
          (r) =>
            r.theme === theme &&
            r.name.trim() &&
            r.quote.trim() &&
            sourceTexts.some((t) => normalized(t).includes(normalized(r.quote))) &&
            normalized(r.quote).includes(normalized(r.name)) &&
            !/^(?:glassgarden|glasschristmas|christmas|garden|圣诞|花园)$/.test(normalized(r.name)),
        ) ?? purchasedStyle(spec, theme, entries);
    const where =
      "请在「设置 → 装饰参考图库 → " + THEME_NAMES[theme] + "」上传对应原件并启用方形画幅。";
    if (req) {
      if (
        !req.quote.trim() ||
        !sourceTexts.some((t) => normalized(t).includes(normalized(req.quote)))
      )
        throw Error("指定装饰款式缺少可核实的原文。");
      const token = normalized(req.name);
      const matches = entries.filter((d) => token && styleAliases(d).includes(token));
      if (matches.length !== 1)
        throw Error(
          "未找到唯一可用的" + THEME_NAMES[theme] + "方形款「" + req.name + "」。" + where,
        );
      return {
        theme,
        designId: matches[0]!.designId,
        reasonZh: "顾客或订单指定「" + req.quote + "」",
      };
    }
    const defaults = entries.filter((d) => d.defaultFor?.includes("square"));
    if (defaults.length !== 1)
      throw Error(
        "缺少" + THEME_NAMES[theme] + "的方形默认款。" + where + " 然后点「设为方形默认款」。",
      );
    return {
      theme,
      designId: defaults[0]!.designId,
      reasonZh: "使用工作室为此主题设置的方形默认款",
    };
  });
}

// Older snapshots attributed an explicit staff note to the customer. Keep the stored
// evidence intact and label it from the note and actual message text when displaying it.
export function photoSelectionReason(
  reason: string,
  notes: string | undefined,
  messages: ReadonlyArray<{ text: string }>,
) {
  const quote = /^顾客指定「([^」]+)」/.exec(reason)?.[1];
  if (!quote || !notes?.includes(quote) || messages.some((m) => m.text.includes(quote)))
    return reason;
  return reason.replace(/^顾客指定/, "订单或工作室补充说明指定");
}
