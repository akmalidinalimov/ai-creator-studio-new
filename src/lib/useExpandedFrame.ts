import { useCallback, useEffect, useState, type CSSProperties, type RefObject } from "react";
import { useMiniApp } from "@/lib/telegram/MiniAppContext";
import { useTelegramBackOverride } from "@/lib/telegram/useTelegramBackButton";
import { expandedFrameStyle } from "@/lib/mediaGeometry";
import { reportClientError } from "@/lib/beacon";

/**
 * "Expand to full screen" for an embedded player that must NOT be re-mounted (moving an iframe in the DOM reloads it
 * and loses the playback position) — 2026-12-05: inside the Telegram Mini App the player's own full-screen button does
 * nothing (Telegram's webview does not grant element full screen to an embedded iframe), so students and teachers
 * could not expand lessons.
 *
 * The SAME element is restyled `position: fixed` over the whole viewport (rotated to landscape on a portrait phone),
 * and in Telegram (Bot API 8.0+) the Mini App itself goes full screen so Telegram's header disappears too.
 *   • an ancestor with a transform/filter/contain would trap a fixed child inside itself, and one with a z-index would
 *     paint siblings over it — those properties are lifted for the duration and restored on exit;
 *   • Telegram's native ← and Escape exit the expanded view (never navigate away mid-lesson);
 *   • page scroll is locked while expanded; resize / rotation re-fits the frame.
 */
export function useExpandedFrame(ref: RefObject<HTMLElement | null>) {
  const { webApp } = useMiniApp();
  const [expanded, setExpanded] = useState(false);
  const [vp, setVp] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));

  const exit = useCallback(() => setExpanded(false), []);
  const enter = useCallback(() => setExpanded(true), []);
  useTelegramBackOverride(expanded, exit);

  useEffect(() => {
    if (!expanded) return;
    const el = ref.current;
    const restore: Array<() => void> = [];
    // lift trapping ancestors
    for (let a = el?.parentElement ?? null; a && a !== document.body; a = a.parentElement) {
      const cs = getComputedStyle(a);
      const backdrop = (cs as CSSStyleDeclaration & { backdropFilter?: string }).backdropFilter;
      const traps = cs.transform !== "none" || cs.filter !== "none" || (backdrop && backdrop !== "none") ||
        cs.perspective !== "none" || /paint|layout|strict|content/.test(cs.contain || "") ||
        /transform|filter|perspective/.test(cs.willChange || "");
      const stacks = cs.position !== "static" && cs.zIndex !== "auto";
      if (!traps && !stacks) continue;
      const s = a.style;
      const old = {
        transform: s.transform, filter: s.filter, perspective: s.perspective, contain: s.contain, willChange: s.willChange,
        backdropFilter: s.getPropertyValue("backdrop-filter"), zIndex: s.zIndex,
      };
      if (traps) {
        s.transform = "none"; s.filter = "none"; s.perspective = "none"; s.contain = "none"; s.willChange = "auto";
        s.setProperty("backdrop-filter", "none");
      }
      if (stacks) s.zIndex = "2147483000";
      restore.push(() => {
        s.transform = old.transform; s.filter = old.filter; s.perspective = old.perspective; s.contain = old.contain;
        s.willChange = old.willChange; s.zIndex = old.zIndex;
        if (old.backdropFilter) s.setProperty("backdrop-filter", old.backdropFilter); else s.removeProperty("backdrop-filter");
      });
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    restore.push(() => { document.body.style.overflow = prevOverflow; });

    // Telegram full screen (Bot API 8.0+): only exit it later if WE entered it
    let enteredTg = false;
    // graceful is not silent: a client that refuses full screen still gets the CSS cover, but it is DB-visible
    // (client_error_events → client_error_watchdog) so a broken Telegram version shows up before complaints do
    const onFsFailed = () => {
      try { reportClientError({ type: "video_error", message: "tg_fullscreen_failed", extra: { version: webApp?.version } }); } catch { /* ignore */ }
    };
    try { webApp?.onEvent?.("fullscreenFailed", onFsFailed); } catch { /* ignore */ }
    restore.push(() => { try { webApp?.offEvent?.("fullscreenFailed", onFsFailed); } catch { /* ignore */ } });
    try {
      if (webApp?.isVersionAtLeast?.("8.0") && webApp.requestFullscreen && !webApp.isFullscreen) {
        webApp.requestFullscreen();
        enteredTg = true;
      }
    } catch { /* older client: the CSS full screen alone still covers the Mini App viewport */ }
    restore.push(() => { if (enteredTg) { try { webApp?.exitFullscreen?.(); } catch { /* ignore */ } } });

    const fit = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    fit();
    window.addEventListener("resize", fit);
    window.addEventListener("orientationchange", fit);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setExpanded(false); };
    window.addEventListener("keydown", onKey);
    restore.push(() => {
      window.removeEventListener("resize", fit);
      window.removeEventListener("orientationchange", fit);
      window.removeEventListener("keydown", onKey);
    });
    return () => { for (const r of restore.reverse()) r(); };
  }, [expanded, ref, webApp]);

  const style: CSSProperties | undefined = expanded ? expandedFrameStyle(vp.w, vp.h) : undefined;
  return { expanded, enter, exit, style };
}
