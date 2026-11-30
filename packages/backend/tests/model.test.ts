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
