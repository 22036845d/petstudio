import { describe, expect, it } from "vitest";
import { supportedBrief, asksAboutPhotoSuitability } from "./customerBrief";

describe("customer drawing brief", () => {
  it("retains an explicit request to confirm the photos are usable without promoting gift context to a request", () => {
    expect(asksAboutPhotoSuitability("Please let me know if these photos are okay :)")).toBe(true);
    expect(asksAboutPhotoSuitability("These photos are from our Christmas party.")).toBe(false);
    expect(asksAboutPhotoSuitability("Please confirm the delivery date.")).toBe(false);
  });
  it("keeps grounded bullet points and excludes staff notes, other orders and invented quotes", () => {
    const source = [
      { id: "mail-1", text: "Please keep the blue collar. I prefer the second picture." },
    ];
    const point = {
      textZh: "保留蓝色项圈",
      quote: "keep the blue collar",
      sourceMessageId: "mail-1",
    };
    expect(
      supportedBrief(
        [
          point,
          point,
          { ...point, textZh: "换背景", quote: "change the background" },
          { ...point, sourceMessageId: "order-note" },
          { ...point, sourceMessageId: "other-order" },
        ],
        source,
      ),
    ).toEqual([point]);
  });
});
