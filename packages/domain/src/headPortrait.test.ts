import { describe, expect, it } from "vitest";
import {
  chooseHeadTemplates,
  photoSelectionReason,
  normalizeSpec,
  optionThemes,
  usesHeadPortrait,
  type Spec,
  type TemplateOption,
} from "./index";

const square: Spec = {
  width: 20,
  height: 20,
  unit: "cm",
  pets: 1,
  people: 0,
  decorations: [],
  prohibitions: [],
};
const designs: TemplateOption[] = [
  { designId: "ribbon", theme: "christmas", name: "50 · 红蝴蝶结", defaultFor: ["square"] },
  {
    designId: "bells",
    theme: "christmas",
    name: "47 · 铃铛",
    fileName: "bells.png",
    canvases: ["square"],
  },
  { designId: "flowers", theme: "garden", name: "57 · 粉色花边", canvases: ["square"] },
];
describe("purchased square pet portrait", () => {
  it("enables precisely the store's two square sizes for one pet", () => {
    expect(usesHeadPortrait(square)).toBe(true);
    expect(usesHeadPortrait({ ...square, width: 8, height: 8, unit: "in" })).toBe(true);
    for (const s of [
      { ...square, pets: 0, people: 1 },
      { ...square, pets: 2 },
      { ...square, people: 1 },
      { ...square, height: 30 },
      { ...square, decorations: ["theme: Halloween"] },
    ])
      expect(usesHeadPortrait(s)).toBe(false);
  });
  it("isolates paid options from gift text, multiple-choice labels and declined variants", () => {
    const spec = normalizeSpec({
      id: "item",
      title: "Portrait",
      quantity: 4,
      variantTitle: "8 x 8 in / 1 Pet",
      customAttributes: [
        { key: "Gift note", value: "This is a Christmas gift" },
        { key: "Glass Christmas", value: "No" },
      ],
    });
    expect(spec?.pets).toBe(1);
    expect(spec?.decorations).toEqual([]);
    expect(optionThemes("Glass Christmas / Glass Garden", "Glass Garden")).toEqual(["garden"]);
    expect(
      chooseHeadTemplates(
        square,
        [{ theme: "christmas", name: "50", quote: "style 50" }],
        designs,
        ["style 50"],
      ),
    ).toEqual([]);
  });
  it("uses a named style over the studio default and gives a verifiable reason", () => {
    const s = { ...square, decorations: ["Glass Christmas: Yes"] };
    const quote = "Please use style 47.";
    expect(chooseHeadTemplates(s, [], designs, [])[0]?.designId).toBe("ribbon");
    for (const [name, evidence] of [
      ["47", quote],
      ["bells.png", "Use bells.png"],
      ["铃铛", "请使用铃铛"],
    ] as const) {
      const choice = chooseHeadTemplates(
        s,
        [{ theme: "christmas", name, quote: evidence }],
        designs,
        [evidence],
      )[0];
      expect(choice?.designId).toBe("bells");
      expect(choice?.reasonZh).toContain(evidence);
    }
    expect(
      chooseHeadTemplates(s, [{ theme: "christmas", name: "47", quote }], designs, [])[0]?.designId,
    ).toBe("ribbon");
  });
  it("recognizes a purchased design number even if vision misses it and names an unavailable file", () => {
    for (const [val, id] of [
      ["style #47", "bells"],
      ["50", "ribbon"],
    ]) {
      const decorations = ["Glass Christmas: " + val];
      expect(
        chooseHeadTemplates({ ...square, decorations }, [], designs, decorations)[0]?.designId,
      ).toBe(id);
    }
    const decorations = ["Glass Garden: #99"];
    expect(() => chooseHeadTemplates({ ...square, decorations }, [], designs, decorations)).toThrow(
      /99.*设置.*Glass Garden/,
    );
  });
  it("keeps Garden unset, accepts a named Garden and excludes incompatible formats", () => {
    const s = { ...square, decorations: ["Glass Garden: Yes"] };
    expect(() => chooseHeadTemplates(s, [], designs, [])).toThrow(/Glass Garden.*方形默认款.*设置/);
    const req = { theme: "garden" as const, name: "57", quote: "design 57" };
    expect(chooseHeadTemplates(s, [req], designs, [req.quote])[0]?.designId).toBe("flowers");
    expect(() =>
      chooseHeadTemplates(
        s,
        [req],
        designs.map((d) => ({ ...d, canvases: ["portrait"] })),
        [req.quote],
      ),
    ).toThrow("57");
  });
});

it("keeps an operator-only choice distinct from a genuine customer quote in earlier snapshots", () => {
  const r = "顾客指定「use photo 3」。";
  expect(photoSelectionReason(r, "use photo 3", [{ text: "Here are the photos." }])).toBe(
    "订单或工作室补充说明指定「use photo 3」。",
  );
  expect(photoSelectionReason(r, "use photo 3", [{ text: "please use photo 3" }])).toBe(r);
});
