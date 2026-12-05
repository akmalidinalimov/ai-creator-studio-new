// Pure geometry for the Mini App media viewers (2026-12-05: "video full screen does nothing" + "image pinch-zoom
// jumps and gets too close"). Kept free of React/DOM so it is unit-tested (mediaGeometry.test.ts).
import type { CSSProperties } from "react";

// ---------------------------------------------------------------- video: expanded (full-screen) frame
/**
 * The expanded player covers the whole viewport. On a portrait screen a 16:9 video would be a thin strip, so the
 * frame is turned 90° clockwise and sized to the swapped viewport: the student just turns the phone to watch.
 * (rotate about the top-left corner, then shift right by the viewport width → it lands exactly on the screen.)
 */
export function expandedFrameStyle(vw: number, vh: number): CSSProperties {
  const rotate = vh > vw;
  return {
    position: "fixed",
    top: 0,
    left: 0,
    width: rotate ? vh : vw,
    height: rotate ? vw : vh,
    zIndex: 2147483000,
    background: "#000",
    borderRadius: 0,
    aspectRatio: "auto",
    transformOrigin: "top left",
    transform: rotate ? `translateX(${vw}px) rotate(90deg)` : "none",
  };
}

// ---------------------------------------------------------------- image: pinch / pan / double-tap
export type View = { scale: number; tx: number; ty: number };
export const MIN_SCALE = 1;
export const MAX_SCALE = 5;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * Zoom to `nextScale` keeping the screen point `p` fixed under the finger(s). The image is centred at `c` and drawn as
 * `translate(tx,ty) scale(s)` with transform-origin = centre, so a screen point is  c + t + s·(u − c).
 */
export function zoomAt(v: View, nextScale: number, p: { x: number; y: number }, c: { x: number; y: number }): View {
  const s2 = clamp(nextScale, MIN_SCALE, MAX_SCALE);
  if (s2 <= MIN_SCALE) return { scale: MIN_SCALE, tx: 0, ty: 0 };
  const k = s2 / v.scale;
  return {
    scale: s2,
    tx: p.x - c.x - k * (p.x - c.x - v.tx),
    ty: p.y - c.y - k * (p.y - c.y - v.ty),
  };
}

/** One pinch step: scale by the finger-distance ratio about the midpoint, and follow the midpoint's movement. */
export function pinchStep(
  v: View,
  prev: { mid: { x: number; y: number }; dist: number },
  next: { mid: { x: number; y: number }; dist: number },
  c: { x: number; y: number },
): View {
  if (!(prev.dist > 0) || !(next.dist > 0)) return v;
  const z = zoomAt(v, v.scale * (next.dist / prev.dist), prev.mid, c);
  if (z.scale <= MIN_SCALE) return z;
  return { ...z, tx: z.tx + (next.mid.x - prev.mid.x), ty: z.ty + (next.mid.y - prev.mid.y) };
}

/** Keep a zoomed image from being dragged off screen: at most half the overflow each side. */
export function clampPan(v: View, img: { w: number; h: number }, screen: { w: number; h: number }): View {
  if (v.scale <= MIN_SCALE) return { scale: MIN_SCALE, tx: 0, ty: 0 };
  const mx = Math.max(0, (img.w * v.scale - screen.w) / 2);
  const my = Math.max(0, (img.h * v.scale - screen.h) / 2);
  return { scale: v.scale, tx: clamp(v.tx, -mx, mx) || 0, ty: clamp(v.ty, -my, my) || 0 }; // `|| 0`: no -0
}

/** A tap is a single finger that went down and up quickly without moving and was never part of a pinch. */
export function isTap(t: { ms: number; moved: number; wasMulti: boolean }): boolean {
  return !t.wasMulti && t.moved < 10 && t.ms < 300;
}
