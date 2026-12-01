import { describe, it, expect } from "vitest";
import {
  compositionPrompt,
  isSmallSolo,
  normalizeSpec,
  optionThemes,
  paidThemes,
  LEGACY_COMPOSE_PROMPT,
  type Arrangement,
  type Spec,
} from "./index";
const base: Spec = {
  width: 20,
  height: 20,
  unit: "cm",
  pets: 1,
  people: 0,
  decorations: [],
  prohibitions: [],
};
const arranged: Arrangement = {
  summaryZh: "",
  requirements: [],
  assumptions: [],
  upgrades: [],
  subjects: [],
  referenceAssetIds: ["one"],
  exclusions: [],
  prohibitions: [],
  placement: [],
  frontReferenceId: "one",
};
describe("studio portrait rules", () => {
  it("uses three half-length strategies for the 20 cm or marketed 8 inch solo pet/person only", () => {
    for (const s of [
      base,
      { ...base, pets: 0, people: 1 },
      { ...base, unit: "in" as const, width: 8, height: 8 },
    ]) {
      expect(isSmallSolo(s)).toBe(true);
      const prompts = (["A", "B", "C"] as const).map((l) => compositionPrompt(s, arranged, l, ""));
      expect(prompts[0]).toContain("Frontal half-length");
      expect(prompts[1]).toContain("original viewing angle");
      expect(prompts[2]).toContain("half-length composition");
      for (const p of prompts) expect(p).toContain("#FFFFFF");
    }
    for (const s of [
      { ...base, pets: 2 },
      { ...base, people: 1 },
      { ...base, height: 30 },
      { ...base, width: 30, height: 30 },
    ]) {
      expect(isSmallSolo(s)).toBe(false);
      expect(compositionPrompt(s, arranged, "A", "")).not.toContain("Frontal half-length");
    }
  });
  it("does not invent a frontal view or reuse the old background default for new snapshots", () => {
    const p = compositionPrompt(
      base,
      { ...arranged, frontReferenceId: null },
      "A",
      LEGACY_COMPOSE_PROMPT,
    );
    expect(p).toContain("no verified frontal reference");
    expect(p).not.toContain("replace backgrounds only when requested");
    expect(compositionPrompt(base, arranged, "A", LEGACY_COMPOSE_PROMPT, true)).toContain(
      "replace backgrounds only when requested",
    );
  });
  it("reads a people-only purchased option and recognizes only paid themes, including Halloween and birthday", () => {
    const s = normalizeSpec({
      id: "i",
      title: "Portrait",
      quantity: 2,
      variantTitle: "20 × 20 cm / 1 Person",
      customAttributes: [
        { key: "Glass Garden", value: "None" },
        { key: "Gift note", value: "add garden" },
      ],
      variant: {
        selectedOptions: [
          { name: "Halloween", value: "Yes" },
          { name: "Theme", value: "Birthday" },
        ],
      },
    });
    expect(s).toMatchObject({ people: 1, pets: 0 });
    expect(paidThemes(s!)).toEqual(["halloween", "birthday"]);
    expect(optionThemes("Theme", "No Christmas / Glass Garden")).toEqual(["garden"]);
    expect(optionThemes("圣诞", "不加购")).toEqual([]);
    expect(optionThemes("主题", "万圣节")).toEqual(["halloween"]);
    expect(optionThemes("Halloween", "Not selected")).toEqual([]);
  });
});

it("requires one design of each purchased theme and rejects substituting another theme or a foreign design ID", async () => {
  const { verifyDesignChoices } = await import("./index");
  const paid = { ...base, decorations: ["Glass Garden: yes", "Theme: Christmas"] };
  const catalog = [
    { theme: "garden" as const, designId: "g" },
    { theme: "christmas" as const, designId: "x" },
  ];
  const choices = catalog.map((x) => ({ ...x, reasonZh: "与主体色调协调" }));
  expect(() => verifyDesignChoices(paid, choices, catalog)).not.toThrow();
  expect(() => verifyDesignChoices(paid, [choices[0]!, choices[0]!], catalog)).toThrow();
  expect(() =>
    verifyDesignChoices(
      paid,
      [choices[0]!, { ...choices[1]!, designId: "another-store" }],
      catalog,
    ),
  ).toThrow();
  expect(() => verifyDesignChoices(base, choices, catalog)).toThrow();
});
