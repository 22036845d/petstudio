import { describe, it, expect } from "vitest";
import {
  normalizeSpec,
  hash,
  associateMail,
  stripQuoted,
  isContentChange,
  usablePhoto,
  compositionPrompt,
  DEFAULT_REPLY,
  updateDraft,
  htmlBody,
  verifyArrangement,
  type Arrangement,
  type MailIdentity,
} from "./index";
const spec = {
  width: 12,
  height: 8,
  unit: "in" as const,
  pets: 1,
  people: 0,
  decorations: [],
  prohibitions: [],
};
const arrangement: Arrangement = {
  summaryZh: "一只宠物",
  requirements: [{ text: "plain background", sourceMessageId: "m" }],
  assumptions: ["最新要求优先"],
  upgrades: [],
  subjects: [
    {
      id: "pet-1",
      kind: "pet",
      description: "tabby",
      assetIds: ["a"],
      primaryAssetId: "a",
      reason: "清晰",
    },
  ],
  referenceAssetIds: ["a"],
  exclusions: [],
  prohibitions: ["no flowers"],
  placement: ["left"],
};
describe("paid specifications", () => {
  it("recognizes a purchased Christmas theme without inferring it from customer email", () => {
    const s = normalizeSpec({
      id: "i",
      title: "Portrait",
      quantity: 1,
      variantTitle: "8 × 8 inches / 1 Pet / Christmas",
      customAttributes: [
        { key: "Pets", value: "1" },
        { key: "People", value: "0" },
        { key: "Theme", value: "Christmas" },
      ],
    });
    expect(s?.decorations.some((d) => d.includes("Christmas"))).toBe(true);
  });
  it("reads the store's real attribute names; purchase quantity is not pet count", () => {
    expect(
      normalizeSpec({
        id: "i",
        title: "Portrait",
        quantity: 3,
        variantTitle: "12 × 8 inches / 1 Pet",
        customAttributes: [
          { key: "Pets", value: "1" },
          { key: "People", value: "0" },
          { key: "Glass Garden", value: "None" },
        ],
      }),
    ).toEqual(spec);
  });
  it("rejects missing size or unknown subject count rather than inventing facts", () => {
    expect(
      normalizeSpec({
        id: "i",
        title: "Portrait",
        quantity: 1,
        variantTitle: null,
        customAttributes: [],
      }),
    ).toBeNull();
  });
  it("keeps hard specs and prohibitions identical in three different layout prompts", () => {
    const prompts = (["A", "B", "C"] as const).map((l) =>
      compositionPrompt(spec, arrangement, l, ""),
    );
    expect(new Set(prompts).size).toBe(3);
    for (const p of prompts) {
      expect(p).toContain('"pets":1');
      expect(p).toContain("no flowers");
      expect(p).toContain('"left"');
    }
  });
});
describe("association and change detection", () => {
  it("ignores signed acknowledgements and shipping questions while retaining actual composition changes", () => {
    expect(isContentChange("Thank you so much!\n\nAlex")).toBe(false);
    expect(isContentChange("When will my portrait be ready for shipping?")).toBe(false);
    expect(isContentChange("Thank you, but please make the background warmer.")).toBe(true);
  });
  const orders = [
    { shop: "one", externalId: "1", number: "#1085", customerEmail: "customer@example.test" },
    { shop: "one", externalId: "2", number: "#1086", customerEmail: "customer@example.test" },
    { shop: "two", externalId: "3", number: "#1085", customerEmail: "customer@example.test" },
  ];
  const mail: MailIdentity = {
    id: "m",
    subject: "Re: Order #1085 confirmed",
    from: "customer@example.test",
    to: ["studio@example.test"],
    replyTo: [],
    conversationId: "t",
    text: "plain background",
    receivedAt: 1,
  };
  it("isolates same customer multi-order and same number across stores", () => {
    expect(associateMail(mail, orders, "one", "studio@example.test")?.externalId).toBe("1");
    expect(associateMail(mail, orders, "two", "studio@example.test")?.externalId).toBe("3");
  });
  it("does not use email alone or reply to the store itself", () => {
    expect(
      associateMail({ ...mail, subject: "Photos" }, orders, "one", "studio@example.test"),
    ).toBeNull();
    expect(
      associateMail({ ...mail, from: "studio@example.test" }, orders, "one", "studio@example.test"),
    ).toBeNull();
  });
  it("uses a known conversation only when it identifies one order", () => {
    expect(
      associateMail(
        { ...mail, subject: "Pictures" },
        [{ ...orders[0]!, conversationIds: ["t"] }, orders[1]!],
        "one",
        "studio@example.test",
      )?.externalId,
    ).toBe("1");
  });
  it("strips quoted history and ignores a thank-you without losing a new instruction", () => {
    expect(stripQuoted("Plain background please\nOn Mon, Casey wrote:\nadd flowers")).toBe(
      "Plain background please",
    );
    expect(isContentChange("perfect! thank you so much. I'm excited to see it.")).toBe(false);
    expect(isContentChange("Thanks! Please remove the flowers.")).toBe(true);
  });
  it("includes inline customer JPEGs but excludes pixels/logos", () => {
    expect(
      usablePhoto({
        contentType: "image/jpeg",
        size: 464901,
        width: 1600,
        height: 1200,
        name: "IMG_8188.jpeg",
        inline: true,
      }),
    ).toBe(true);
    expect(
      usablePhoto({
        contentType: "image/png",
        size: 3000,
        width: 1,
        height: 1,
        name: "tracking.png",
        inline: true,
      }),
    ).toBe(false);
  });
  it("hashes unordered object keys consistently", () => {
    expect(hash({ a: 1, b: 2 })).toBe(hash({ b: 2, a: 1 }));
    expect(hash({ a: 2 })).not.toBe(hash({ a: 1 }));
  });
});
describe("structured model output", () => {
  it("retains ordinary conflict assumptions without introducing an approval state", () => {
    expect(verifyArrangement(arrangement, spec, ["a"], ["m"]).assumptions).toEqual([
      "最新要求优先",
    ]);
  });
  it("requires a primary photo for every paid subject", () => {
    expect(() => verifyArrangement({ ...arrangement, subjects: [] }, spec, ["a"], ["m"])).toThrow(
      "主体",
    );
  });
  it("rejects invented photo IDs, unknown provenance and silently dropped photos", () => {
    expect(() =>
      verifyArrangement({ ...arrangement, referenceAssetIds: ["fake"] }, spec, ["a"], ["m"]),
    ).toThrow();
    expect(() => verifyArrangement(arrangement, spec, ["a", "b"], ["m"])).toThrow("未解释");
    expect(() => verifyArrangement(arrangement, spec, ["a"], ["other"])).toThrow("来源");
  });
});
describe("editable reply", () => {
  it("preserves the exact default punctuation and emoji", () => {
    expect(DEFAULT_REPLY).toBe(
      "I’d suggest this composition 👍🏻 It will look really beautiful when it’s painted, and the overall effect will be great. Would this be okay with you? 😊❤️",
    );
  });
  it("does not overwrite local text on template or image changes", () => {
    const draft = updateDraft(
      { body: DEFAULT_REPLY, dirty: false },
      { type: "edit", value: "My final reply 😊\nSecond line" },
    );
    expect(updateDraft(draft, { type: "template", value: "new default" })).toEqual(draft);
    expect(updateDraft(draft, { type: "selection" })).toEqual(draft);
  });
  it("escapes HTML while retaining emoji and line breaks", () => {
    expect(htmlBody("I’d ❤️\n<paint> & you")).toBe(
      '<div style="white-space:pre-wrap">I’d ❤️<br>&lt;paint&gt; &amp; you</div>',
    );
  });
});
