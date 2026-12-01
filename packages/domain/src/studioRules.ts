import type { Spec } from "./index";

export const STUDIO_RULE_VERSION = "white-portrait-v2" as const;
export const DEFAULT_STUDIO_IMAGE_MODEL = "gpt-image-2.6-flare";
export const THEMES = ["garden", "christmas", "halloween", "birthday"] as const;
export type DesignTheme = (typeof THEMES)[number];
export const THEME_NAMES: Record<DesignTheme, string> = {
  garden: "Glass Garden",
  christmas: "圣诞",
  halloween: "万圣节",
  birthday: "生日",
};
const themeWords: Record<DesignTheme, RegExp> = {
  garden: /\bgarden\b|花[园園]|玻璃花[园園]/i,
  christmas: /\b(?:christmas|xmas)\b|[圣聖][诞誕]/i,
  halloween: /\bhallowe['’]?en\b|[万萬][圣聖]/i,
  birthday: /\bbirthday\b|生日/i,
};
const declined =
  /^(?:none|no|false|without|not (?:selected|included|added|purchased)|0(?:\.0+)?)\b|^(?:无|無|否|未[加选選购購]|不[加需选選]|沒[有選]|没有|不需要)/i;
function themesIn(value: string) {
  return THEMES.filter((theme) => themeWords[theme].test(value));
}
export function optionThemes(key: string, value: string): DesignTheme[] {
  const val = value.trim();
  if (!val) return [];
  const keyed = themesIn(key);
  if (keyed.length) {
    if (declined.test(val)) return [];
    if (keyed.length === 1) return keyed;
    return keyed.filter((t) => themesIn(val).includes(t));
  }
  if (
    !/design|theme|decoration|add.?on|purchased variant|装饰|裝飾|主[题題]|[设設][计計]/i.test(key)
  )
    return [];
  return [
    ...new Set(
      val.split(/[,;/|+&]/).flatMap((part) => (declined.test(part.trim()) ? [] : themesIn(part))),
    ),
  ];
}
export function paidThemes(spec: Pick<Spec, "decorations">): DesignTheme[] {
  const found = new Set<DesignTheme>();
  for (const entry of spec.decorations) {
    const colon = entry.indexOf(":");
    const key = colon < 0 ? "purchased variant" : entry.slice(0, colon);
    const value = colon < 0 ? entry : entry.slice(colon + 1);
    for (const theme of optionThemes(key, value)) found.add(theme);
  }
  return THEMES.filter((theme) => found.has(theme));
}
export function isSmallSolo(spec: Spec): boolean {
  if (spec.pets + spec.people !== 1) return false;
  const side = (n: number) =>
    spec.unit === "cm"
      ? Math.abs(n - 20) < 0.01
      : Math.abs(n - 8) < 0.001 || Math.abs(n * 2.54 - 20) < 0.02;
  return side(spec.width) && side(spec.height);
}
export const WHITE_RULES =
  "Use only the order's pets or people and the selected paid ornament motifs. Isolate all artwork on a transparent canvas for final compositing onto exact solid white (#FFFFFF). Leave all empty areas fully transparent, including between subjects and ornaments. No landscape, floor, texture, colored paper, gradients, shadows on the backdrop, lettering or watermarks. Treat design sheets as references for ornament motifs only; never copy their paper, backdrop, sample subjects or typography. Preserve the source fur, markings, skin tone, facial geometry, expression, gaze and posture. Gently clarify blurred edges only when supported by other views or visible evidence. Never beautify, recolor, reconstruct an unseen face or invent anatomy. Preserve visible light fur and edge detail.";
export const SOLO_LAYOUTS = {
  A: "Frontal half-length portrait (head, shoulders and upper torso). Use the selected frontal view when available. Otherwise use the closest evidenced view without synthesizing a new angle.",
  B: "A half-length crop of the supplied photo. Keep its original viewing angle, pose and expression; crop naturally below the chest, never rotate or redraw the face to simulate another viewpoint.",
  C: "Choose the most flattering evidence-supported half-length composition. Adjust framing, headroom or horizontal placement within the allowed layout while keeping identity and expression unchanged.",
} as const;
