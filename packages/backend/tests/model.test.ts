import { afterEach, describe, it, expect, vi } from "vitest";
import sharp from "sharp";
import { analyze, editImage, outputImages } from "../convex/providers/model";
const spec = {
  width: 12,
  height: 8,
  unit: "in" as const,
  pets: 1,
  people: 0,
  decorations: [],
  prohibitions: [],
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
async function image() {
  return new Uint8Array(
    await sharp({ create: { width: 60, height: 90, channels: 3, background: "#bbb" } })
      .png()
      .toBuffer(),
  );
}
describe("runtime model adapter (controlled mock)", () => {
  it("does not pretend to generate if no runtime API key exists", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    await expect(
      editImage({
        references: [{ id: "a", name: "pet.png", bytes: await image(), contentType: "image/png" }],
        spec,
        prompt: "paint",
      }),
    ).rejects.toThrow("OPENAI_API_KEY");
  });
  it("performs distinct reference-image edit requests with fixed paid aspect ratio", async () => {
    vi.stubEnv("OPENAI_API_KEY", "mock");
    vi.stubEnv("IMAGE_MODEL", "gpt-image-2");
    const bytes = await image(),
      requests: FormData[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        requests.push(init!.body as FormData);
        return Response.json(
          { data: [{ b64_json: Buffer.from(bytes).toString("base64") }] },
          { headers: { "x-request-id": `r${requests.length}` } },
        );
      }),
    );
    const results = [];
    for (const label of ["A", "B", "C"]) {
      results.push(
        await editImage({
          references: [{ id: "a", name: "pet.png", bytes, contentType: "image/png" }],
          spec,
          prompt: `candidate ${label}`,
        }),
      );
    }
    expect(requests).toHaveLength(3);
    expect(requests.map((r) => r.get("prompt"))).toEqual([
      "candidate A",
      "candidate B",
      "candidate C",
    ]);
    expect(requests.every((r) => r.get("size") === "1536x1024" && r.get("n") === "1")).toBe(true);
    expect(requests.every((r) => r.getAll("image[]").length === 1)).toBe(true);
    expect(new Set(results.map((r) => r.providerId)).size).toBe(3);
  });
  it("analyses all photos in labelled contact sheets and keeps exclusion reasons", async () => {
    vi.stubEnv("OPENAI_API_KEY", "mock");
    const bytes = await image(),
      references = Array.from({ length: 9 }, (_, i) => ({
        id: `photo-${i}`,
        name: "pet.png",
        bytes,
        contentType: "image/png",
      }));
    const result = {
      summaryZh: "一只猫，多角度照片",
      requirements: [{ text: "plain", sourceMessageId: "m" }],
      assumptions: [],
      upgrades: [],
      subjects: [
        {
          id: "cat",
          kind: "pet",
          description: "cat",
          assetIds: references.map((r) => r.id),
          primaryAssetId: "photo-0",
          reason: "clear",
        },
      ],
      referenceAssetIds: ["photo-0"],
      exclusions: [],
      prohibitions: [],
      placement: [],
    };
    const mock = vi.fn(async () =>
      Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] }),
    );
    vi.stubGlobal("fetch", mock);
    const arranged = await analyze({
      spec,
      references,
      messages: [{ id: "m", text: "plain" }],
      notes: "",
      rules: "",
      artwork: "item/1",
      siblings: [],
      model: "mock-model",
    });
    expect(arranged.subjects[0]?.assetIds).toHaveLength(9);
    const call = mock.mock.calls[0] as unknown as [string, { body: string }];
    const payload = JSON.parse(call[1].body) as { messages: { content: unknown }[] };
    const content = payload.messages[1]!.content as { type: string }[];
    expect(content.filter((c) => c.type === "image_url")).toHaveLength(2);
    expect(JSON.stringify(payload)).toContain("PHOTO 9");
  });
  it("keeps original bytes and makes a bounded aspect-correct email preview", async () => {
    const bytes = await image(),
      result = await outputImages(bytes, spec);
    expect(result.original).toEqual(bytes);
    const meta = await sharp(Buffer.from(result.preview)).metadata();
    expect(meta.width).toBe(1800);
    expect(meta.height).toBe(1200);
    expect(result.preview.length).toBeLessThan(3_000_000);
  });
});

describe("white backgrounds and purchased visual design inputs", () => {
  it("composites alpha to exact white while retaining solid light fur and rejects a missing matte", async () => {
    const pixels = Buffer.alloc(16 * 16 * 4, 0);
    for (let i = 5; i < 40; i++) {
      pixels[i * 4] = 249;
      pixels[i * 4 + 1] = 237;
      pixels[i * 4 + 2] = 209;
      pixels[i * 4 + 3] = 255;
    }
    const png = await sharp(pixels, { raw: { width: 16, height: 16, channels: 4 } })
      .png()
      .toBuffer();
    const { original } = await outputImages(png, spec, true);
    const rgb = await sharp(Buffer.from(original)).raw().toBuffer();
    expect([...rgb.subarray(0, 3)]).toEqual([255, 255, 255]);
    expect([...rgb.subarray(15, 18)]).toEqual([249, 237, 209]);
    await expect(outputImages(await image(), spec, true)).rejects.toThrow("透明");
    expect((await sharp(png).metadata()).hasAlpha).toBe(true);
  });
  it("submits the chosen design bytes separately from subjects, retains all 16 photos and pins image roles", async () => {
    vi.stubEnv("OPENAI_API_KEY", "mock");
    const bytes = await image(),
      calls: FormData[] = [];
    vi.stubGlobal("fetch", async (_url: unknown, init: RequestInit) => {
      calls.push(init.body as FormData);
      return Response.json({ data: [{ b64_json: Buffer.from(bytes).toString("base64") }] });
    });
    const refs = Array.from({ length: 16 }, (_, i) => ({
      id: "pet" + i,
      name: "photo.png",
      contentType: "image/png",
      bytes,
    }));
    const design = { ...refs[0]!, id: "border", theme: "garden" as const };
    const paid = { ...spec, decorations: ["Glass Garden: Yes"] };
    const r = await editImage({
      studio: true,
      references: refs,
      designs: [design],
      spec: paid,
      prompt: "test",
      model: "example-model",
      softReferenceIds: ["pet0"],
    });
    const f = calls[0]!;
    expect(f.get("model")).toBe("example-model");
    expect(f.get("background")).toBe("transparent");
    expect(f.getAll("image[]")).toHaveLength(16);
    expect(r.prompt).toContain("PHOTO 2=pet15");
    expect(r.prompt).toContain("paid garden DESIGN border");
    expect(f.get("prompt")).toBe(r.prompt);
    await expect(
      editImage({ studio: true, references: [refs[0]!], designs: [design], spec, prompt: "test" }),
    ).rejects.toThrow("已购买");
    await expect(
      editImage({ studio: true, references: [refs[0]!], spec: paid, prompt: "test" }),
    ).rejects.toThrow("已购买");
    expect(calls).toHaveLength(1);
  });
  it("enlarges and gently sharpens only a flagged soft reference and preserves its source", async () => {
    const { identityInput } = await import("../convex/providers/portraitImages");
    const bytes = await image(),
      original = Buffer.from(bytes),
      ref = { id: "p", name: "p.png", bytes, contentType: "image/png" };
    expect((await sharp(await identityInput(ref, false)).metadata()).height).toBe(90);
    expect((await sharp(await identityInput(ref, true)).metadata()).height).toBe(180);
    expect(Buffer.from(bytes)).toEqual(original);
  });
});

it("shows eligible ornament images separately to vision, binds the design choice and records a missing frontal view", async () => {
  vi.stubEnv("OPENAI_API_KEY", "mock");
  const bytes = await image(),
    ref = { id: "p", name: "one.png", contentType: "image/png", bytes };
  const design = { ...ref, id: "d", name: "warm flowers", theme: "garden" as const };
  const result = {
    summaryZh: "暖色",
    requirements: [],
    assumptions: [],
    upgrades: [],
    subjects: [
      {
        id: "animal",
        kind: "pet",
        description: "cream fur",
        assetIds: ["p"],
        primaryAssetId: "p",
        reason: "clear",
      },
    ],
    referenceAssetIds: ["p"],
    exclusions: [],
    prohibitions: [],
    placement: [],
    softReferenceIds: ["p"],
    frontReferenceId: null,
    designSelections: [{ theme: "garden", designId: "d", reasonZh: "暖粉花色搭配乳白毛色" }],
  };
  const mock = vi.fn(async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] }),
  );
  vi.stubGlobal("fetch", mock);
  const input = {
    studio: true,
    designs: [design],
    references: [ref],
    spec: {
      ...spec,
      width: 20,
      height: 20,
      unit: "cm" as const,
      decorations: ["Glass Garden: Yes"],
    },
    messages: [],
    notes: "",
    rules: "",
    artwork: "test",
    siblings: [],
    model: "analysis",
  };
  const arranged = await analyze(input);
  expect(arranged.assumptions.join(" ")).toContain("没有可核实的正面");
  expect(arranged.assumptions.join(" ")).toContain("温和清晰化");
  const call = mock.mock.calls[0] as unknown as [string, { body: string }];
  const payload = JSON.parse(call[1].body);
  expect(
    payload.messages[1].content.filter((c: { type: string }) => c.type === "image_url"),
  ).toHaveLength(2);
  expect(payload.messages[1].content[0].text).toContain("DESIGN 1");
  expect(payload.messages[0].content).toContain("fur and people");
  result.designSelections[0]!.designId = "unknown";
  await expect(analyze(input)).rejects.toThrow("设计图库");
  await expect(analyze({ ...input, designs: [] })).rejects.toThrow("缺少");
});

it("honours a source photo named by the customer and keeps the unpaid Christmas gift order plain", async () => {
  vi.stubEnv("OPENAI_API_KEY", "mock");
  const bytes = await image(),
    refs = ["portrait", "side"].map((id) => ({
      id,
      name: id + ".png",
      contentType: "image/png",
      bytes,
    }));
  const response = {
    summaryZh: "一只宠物",
    subjects: [
      {
        id: "dog",
        kind: "pet",
        description: "dog",
        assetIds: ["portrait"],
        primaryAssetId: "portrait",
        reason: "清晰",
      },
    ],
    requirements: [],
    assumptions: [],
    upgrades: [],
    referenceAssetIds: ["portrait"],
    exclusions: [],
    prohibitions: [],
    placement: [],
    photoUse: {
      PHOTO_1: { belongs: true, reasonZh: "同一只狗的正面" },
      PHOTO_2: { belongs: true, reasonZh: "同一只狗的侧面" },
    },
    templateRequests: [],
    requestedPhoto: { identifier: "side.png", quote: "use side.png", assetId: "side" },
  };
  vi.stubGlobal("fetch", async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(response) } }] }),
  );
  const result = await analyze({
    spec: { ...spec, width: 8, height: 8 },
    references: refs,
    messages: [{ id: "incoming", text: "For a Christmas gift, use side.png." }],
    notes: "",
    rules: "",
    headCatalog: [],
    artwork: "one",
    siblings: [],
    model: "controlled",
  });
  expect(result.subjects[0]?.primaryAssetId).toBe("side");
  expect(result.referenceAssetIds[0]).toBe("side");
  expect(result.designSelections).toEqual([]);
  expect(result).not.toHaveProperty("requestedPhoto");
  expect(result).not.toHaveProperty("templateRequests");
});
