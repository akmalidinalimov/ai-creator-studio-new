// End-to-end (component level, real React + DOM events) for the two 2026-12-05 Mini App complaints:
//   1. lesson video: tapping "full screen" did nothing inside Telegram;
//   2. teacher homework photo: pinch-zoom "jumps and gets too close".
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const fakeWebApp = {
  version: "8.0",
  isFullscreen: false,
  isVersionAtLeast: (v: string) => Number(v) <= 8,
  requestFullscreen: vi.fn(),
  exitFullscreen: vi.fn(),
  disableVerticalSwipes: vi.fn(),
};
vi.mock("@/lib/telegram/MiniAppContext", () => ({
  useMiniApp: () => ({ isMiniApp: true, webApp: fakeWebApp, initData: "x" }),
}));
vi.mock("@/lib/beacon", () => ({ reportClientError: vi.fn() }));
vi.mock("@/lib/teacherApi", () => ({
  resolveSubmissionMedia: vi.fn(async () => ({ items: [{ index: 0, kind: "photo", url: "https://img.test/hw.jpg" }] })),
  fetchSubmissionMediaBlob: vi.fn(),
}));

import { BunnyVideoPlayer } from "@/components/BunnyVideoPlayer";
import { GradePhoto } from "@/components/teacher/GradePhoto";
import { activeTelegramBackOverride } from "@/lib/telegram/useTelegramBackButton";

beforeAll(() => {
  // jsdom has no PointerEvent: a MouseEvent carrying pointerId is all the handlers read
  if (!("PointerEvent" in window)) {
    class PE extends MouseEvent {
      pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
    }
    // @ts-expect-error test polyfill
    window.PointerEvent = PE;
  }
});

function phone(w = 390, h = 844) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: h });
}

describe("lesson video: our own full-screen button", () => {
  beforeEach(() => { vi.clearAllMocks(); fakeWebApp.isFullscreen = false; phone(); });

  it("expands the SAME player over the whole screen (landscape on a portrait phone), Telegram full screen; ← exits", () => {
    const { container } = render(
      <div data-testid="anim" style={{ transform: "translateY(0px)" }}>
        <BunnyVideoPlayer libraryId="1" videoGuid="g" />
      </div>,
    );
    const iframe = container.querySelector("iframe")!;
    const src = iframe.getAttribute("src");
    expect(iframe.getAttribute("allow")).toContain("fullscreen");

    fireEvent.click(screen.getByRole("button", { name: "To'liq ekran" }));
    const frame = iframe.parentElement as HTMLElement;
    expect(frame.style.position).toBe("fixed");
    expect(frame.style.width).toBe("844px"); // rotated: width = screen height
    expect(frame.style.height).toBe("390px");
    expect(frame.style.transform).toBe("translateX(390px) rotate(90deg)");
    expect(fakeWebApp.requestFullscreen).toHaveBeenCalledTimes(1);
    // a transformed ancestor would trap position:fixed — lifted while expanded
    expect((screen.getByTestId("anim") as HTMLElement).style.transform).toBe("none");
    // not re-mounted: same iframe node, same src (playback position kept)
    expect(container.querySelector("iframe")).toBe(iframe);
    expect(iframe.getAttribute("src")).toBe(src);
    expect(document.body.style.overflow).toBe("hidden");

    // Telegram's native ← closes the expanded view (does not navigate away from the lesson)
    const back = activeTelegramBackOverride();
    expect(back).not.toBeNull();
    act(() => back!());
    expect(frame.style.position).toBe("");
    expect(fakeWebApp.exitFullscreen).toHaveBeenCalledTimes(1);
    expect((screen.getByTestId("anim") as HTMLElement).style.transform).toBe("translateY(0px)"); // restored
    expect(document.body.style.overflow).toBe("");
    expect(activeTelegramBackOverride()).toBeNull();
  });

  it("landscape phone / desktop: full viewport without rotation; the button toggles back", () => {
    phone(1280, 720);
    const { container } = render(<BunnyVideoPlayer libraryId="1" videoGuid="g" />);
    fireEvent.click(screen.getByRole("button", { name: "To'liq ekran" }));
    const frame = container.querySelector("iframe")!.parentElement as HTMLElement;
    expect(frame.style.width).toBe("1280px");
    expect(frame.style.transform).toBe("none");
    fireEvent.click(screen.getByRole("button", { name: "Kichraytirish" }));
    expect(frame.style.position).toBe("");
  });

  it("does not exit Telegram full screen it did not enter", () => {
    fakeWebApp.isFullscreen = true;
    render(<BunnyVideoPlayer libraryId="1" videoGuid="g" />);
    fireEvent.click(screen.getByRole("button", { name: "To'liq ekran" }));
    fireEvent.click(screen.getByRole("button", { name: "Kichraytirish" }));
    expect(fakeWebApp.requestFullscreen).not.toHaveBeenCalled();
    expect(fakeWebApp.exitFullscreen).not.toHaveBeenCalled();
  });
});

describe("teacher homework photo: pinch-zoom lightbox", () => {
  beforeEach(() => { vi.clearAllMocks(); phone(400, 800); });

  async function openLightbox() {
    render(<GradePhoto submissionId="s1" media={null} alt="Uy vazifasi" />);
    fireEvent.click(await screen.findByRole("button", { name: "Rasmni kattalashtirish" }));
    const dialog = await screen.findByRole("dialog");
    dialog.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 800, right: 400, bottom: 800, x: 0, y: 0, toJSON() {} });
    const img = dialog.querySelector("img") as HTMLImageElement;
    Object.defineProperty(img, "offsetWidth", { configurable: true, value: 400 });
    Object.defineProperty(img, "offsetHeight", { configurable: true, value: 300 });
    return { dialog, img };
  }
  const scaleOf = (img: HTMLImageElement) => Number(/scale\(([\d.]+)\)/.exec(img.style.transform)?.[1]);
  const down = (el: Element, id: number, x: number, y: number) => fireEvent.pointerDown(el, { pointerId: id, clientX: x, clientY: y });
  const move = (el: Element, id: number, x: number, y: number) => fireEvent.pointerMove(el, { pointerId: id, clientX: x, clientY: y });
  const up = (el: Element, id: number, x: number, y: number) => fireEvent.pointerUp(el, { pointerId: id, clientX: x, clientY: y });

  it("a pinch zooms smoothly by the finger distance — lifting the fingers does NOT snap to 2.5x or close it", async () => {
    const { dialog, img } = await openLightbox();
    // first finger on the photo, second finger on the dark backdrop (the old code never saw this one)
    down(img, 1, 150, 400);
    down(dialog, 2, 250, 400);              // distance 100
    move(dialog, 2, 300, 400);              // distance 150 → 1.5x
    expect(scaleOf(img)).toBeCloseTo(1.5, 5);
    up(dialog, 2, 300, 400);
    up(img, 1, 150, 400);
    // a second quick pinch-lift (two "taps" within 300 ms in the old code → 2.5x)
    down(img, 1, 150, 400); down(dialog, 2, 250, 400); up(dialog, 2, 250, 400); up(img, 1, 150, 400);
    expect(scaleOf(img)).toBeCloseTo(1.5, 5);
    expect(screen.queryByRole("dialog")).not.toBeNull(); // still open
  });

  it("double-tap toggles 1x ↔ 2.5x; a single tap on the backdrop closes", async () => {
    const { dialog, img } = await openLightbox();
    down(img, 1, 200, 400); up(img, 1, 200, 400);
    down(img, 1, 200, 400); up(img, 1, 200, 400);
    expect(scaleOf(img)).toBeCloseTo(2.5, 5);
    await new Promise((r) => setTimeout(r, 320));
    down(img, 1, 200, 400); up(img, 1, 200, 400);
    down(img, 1, 200, 400); up(img, 1, 200, 400);
    expect(scaleOf(img)).toBe(1);
    await new Promise((r) => setTimeout(r, 320));
    down(dialog, 1, 20, 20); up(dialog, 1, 20, 20);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("panning a zoomed photo cannot fling it off screen", async () => {
    const { img } = await openLightbox();
    down(img, 1, 200, 400); up(img, 1, 200, 400); down(img, 1, 200, 400); up(img, 1, 200, 400); // 2.5x
    down(img, 1, 200, 400);
    move(img, 1, 2200, 400); // drag 2000px right
    up(img, 1, 2200, 400);
    const tx = Number(/translate\(([-\d.]+)px/.exec(img.style.transform)?.[1]);
    expect(tx).toBeLessThanOrEqual((400 * 2.5 - 400) / 2 + 0.001); // ≤ 300px: the edge stays on screen
  });

  it("✕ and Telegram's ← close the viewer", async () => {
    await openLightbox();
    act(() => activeTelegramBackOverride()!());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
