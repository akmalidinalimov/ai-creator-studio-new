import { describe, expect, it } from "vitest";
import { clampPan, expandedFrameStyle, isTap, pinchStep, zoomAt } from "./mediaGeometry";

// where an image-local point u lands on screen:  c + t + s·(u − c)
const screenOf = (u: { x: number; y: number }, v: { scale: number; tx: number; ty: number }, c: { x: number; y: number }) => ({
  x: c.x + v.tx + v.scale * (u.x - c.x),
  y: c.y + v.ty + v.scale * (u.y - c.y),
});

describe("expanded video frame", () => {
  it("portrait phone: rotated landscape frame exactly covering the screen", () => {
    const s = expandedFrameStyle(390, 844);
    expect(s).toMatchObject({ position: "fixed", width: 844, height: 390, transform: "translateX(390px) rotate(90deg)" });
    // corners of the rotated box: (x,y) -> rotate 90° cw about top-left = (-y, x), then +390 in x
    const corner = (x: number, y: number) => ({ x: -y + 390, y: x });
    expect(corner(0, 0)).toEqual({ x: 390, y: 0 });
    expect(corner(844, 390)).toEqual({ x: 0, y: 844 });
  });
  it("landscape / desktop: plain full-viewport, no rotation", () => {
    expect(expandedFrameStyle(1280, 720)).toMatchObject({ width: 1280, height: 720, transform: "none" });
  });
});

describe("image pinch zoom", () => {
  const c = { x: 200, y: 400 };
  it("keeps the point under the fingers still (no jump)", () => {
    const v0 = { scale: 1, tx: 0, ty: 0 };
    const p = { x: 300, y: 250 };
    const u = { x: 300, y: 250 }; // at scale 1 with no pan, screen == image-local
    const v1 = zoomAt(v0, 2, p, c);
    expect(screenOf(u, v1, c)).toEqual(p);
    const v2 = zoomAt(v1, 3.5, p, c);
    const s = screenOf(u, v2, c);
    expect(s.x).toBeCloseTo(p.x, 6);
    expect(s.y).toBeCloseTo(p.y, 6);
  });
  it("a pinch scales by the distance ratio (small finger moves = small zoom, never a jump to 2.5x)", () => {
    const v = pinchStep({ scale: 1, tx: 0, ty: 0 }, { mid: { x: 200, y: 400 }, dist: 100 }, { mid: { x: 200, y: 400 }, dist: 110 }, c);
    expect(v.scale).toBeCloseTo(1.1, 6);
  });
  it("is clamped to 1..5 and resets the pan at 1x", () => {
    expect(zoomAt({ scale: 4, tx: 50, ty: 50 }, 99, { x: 0, y: 0 }, c).scale).toBe(5);
    expect(zoomAt({ scale: 2, tx: 50, ty: 50 }, 0.5, { x: 0, y: 0 }, c)).toEqual({ scale: 1, tx: 0, ty: 0 });
  });
  it("cannot be dragged off screen", () => {
    const v = clampPan({ scale: 2, tx: 900, ty: -900 }, { w: 400, h: 300 }, { w: 400, h: 800 });
    expect(v.tx).toBe(200); // (400*2-400)/2
    expect(v.ty).toBe(0); // 300*2 < 800 → no vertical overflow
  });
  it("lifting fingers after a pinch is NOT a tap (the old double-tap → 2.5x bug)", () => {
    expect(isTap({ ms: 120, moved: 2, wasMulti: true })).toBe(false);
    expect(isTap({ ms: 120, moved: 2, wasMulti: false })).toBe(true);
    expect(isTap({ ms: 120, moved: 40, wasMulti: false })).toBe(false);
  });
});
