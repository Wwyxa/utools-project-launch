import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addAppEscapeRequestListener, requestAppEscape } from "../src/lib/escape";

class TestWindow extends EventTarget {}

beforeEach(() => {
  vi.stubGlobal("window", new TestWindow());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("app escape listeners", () => {
  it("runs priority listeners before page-level listeners", () => {
    const order: string[] = [];
    const stopBubbleListener = addAppEscapeRequestListener((event) => {
      order.push("bubble");
      event.detail.handle();
    });
    const stopPriorityListener = addAppEscapeRequestListener((event) => {
      order.push("priority");
      event.detail.handle();
    }, true);

    expect(requestAppEscape({ key: "Escape" } as KeyboardEvent)).toBe(true);
    expect(order).toEqual(["priority"]);

    stopBubbleListener();
    stopPriorityListener();
  });
});
