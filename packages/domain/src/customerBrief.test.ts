import { describe, expect, it } from "vitest";
import { supportedBrief } from "./customerBrief";

describe("customer drawing brief", () => {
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
