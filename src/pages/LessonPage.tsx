import { useEffect, useRef, useState, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { supabase } from "@/integrations/supabase/client";
import { mutate, type SaveResult } from "@/lib/mutate";
import { reportClientError } from "@/lib/beacon";
import { trackVideoProgress } from "@/lib/videoProgress";
import { SB_BASE } from "@/lib/supabaseBase";
import { watchedEnough } from "@/lib/watchGate";
import { videoErrorBody, videoFetchOutcome, videoFetchStatus, videoLockOf, type VideoLock } from "@/lib/lessonVideoState";
import { useAuth } from "@/contexts/AuthContext";
import { PageShell } from "@/components/Layout";
import { Input } from "@/components/ui/input";
import { Button, Card, RewardChip, Skeleton, EmptyState, Celebrate } from "@/components/ui-kit";
import { formatXp } from "@/lib/xp";

import { BookOpen, Check, ChevronLeft, ChevronRight, Sparkles, Send } from "lucide-react";
import { toast } from "sonner";
import { ProtectedVideo } from "@/components/lesson/ProtectedVideo";
import { BunnyVideoPlayer } from "@/components/BunnyVideoPlayer";

/** Full-screen celebration overlay (Task 2.7) — same pattern as Dashboard.tsx's local
 *  CelebrationOverlay (duplicated rather than shared: ui-kit's `Celebrate` is a content block,
 *  not a dialog, and this task's scope is "modify the five screens, create nothing new"). Entrance
 *  is `motion-safe:` only (see Celebrate.tsx) — under prefers-reduced-motion it just appears. */
function CelebrationOverlay({
  emoji, title, body, xp, locale, onDismiss, closeLabel,
}: { emoji: string; title: string; body: string; xp?: number; locale: string; onDismiss: () => void; closeLabel: string }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      className="motion-safe:animate-fade-in fixed inset-0 z-50 grid place-items-center bg-background/80 p-4 backdrop-blur-sm"
      onClick={onDismiss}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-border bg-card shadow-elevated"
        onClick={(e) => e.stopPropagation()}
      >
        <Celebrate emoji={emoji} title={title} body={body} xp={xp} locale={locale} />
        <div className="px-2.5 pb-4">
          <Button variant="ghost" block onClick={onDismiss}>
            {closeLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Visible in-app back affordance for the Lesson screen (Fix 3 — a lesson deep-link left
 *  students with no on-screen way back besides the OS/Telegram back gesture, which many
 *  don't know to use). Token-styled (bg-tint), NOT the coral CTA — this is navigation, not
 *  the page's call to action. Complements (does not replace) useTelegramBackButton, which
 *  still drives Telegram's native header BackButton in Mini App mode. */
function LessonBackButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="inline-flex size-9 flex-none items-center justify-center rounded-full bg-tint text-foreground transition-colors hover:bg-tint/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      <ChevronLeft className="size-5" />
    </button>
  );
}

interface Msg { role: "user" | "assistant"; content: string }

const SUPPORTED_ASSISTANT_LANGS = ["uz", "ru", "en"] as const;
function normalizeAssistantLang(code?: string | null): "uz" | "ru" | "en" {
  const c = (code || "").toLowerCase().split("-")[0];
  return (SUPPORTED_ASSISTANT_LANGS as readonly string[]).includes(c) ? (c as any) : "uz";
}

// Fixed lesson-completion XP award — supabase/migrations/20260706090000_profile_gamification_phase1.sql
// xp_on_lesson_complete() awards a flat +20 per lesson_progress.completed_at (ref-key idempotent,
// reconciled by reconcile_all_xp()). Same constant as src/pages/Lessons.tsx (Darslar).
const LESSON_XP = 20;

/** Beacon a genuine completion-write failure (0-row RLS / DB error) so a "finished the video but
 *  got no credit" case is DB-visible — but NEVER an impersonation-preview no-op, which is an
 *  expected non-write, not a failure. Module-level + pure: adds no React dependency to any effect. */
function beaconCompletionFailure(r: SaveResult) {
  if (!r.ok && r.reason !== "impersonation_readonly") {
    reportClientError({
      type: "other",
      message: `lesson_complete_not_saved:${r.reason}`,
      extra: { reason: r.reason, dbMessage: r.message },
    });
  }
}

export default function LessonPage() {
  const { courseId, lessonId } = useParams();
  const { user, session } = useAuth();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const language = normalizeAssistantLang(i18n.language);

  // Deterministic destination (not raw history navigate(-1)) so the button behaves the same
  // whether the student clicked into the lesson from Darslar or arrived via a deep link (e.g. a
  // Telegram-sent link) with no in-app history to pop. Mirrors the notFound state's own
  // "Kursga qaytish" fallback below.
  const goBack = () => navigate(courseId ? `/course/${courseId}` : "/lessons");

  const [lesson, setLesson] = useState<any>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [showCelebrate, setShowCelebrate] = useState(false);
  const [modules, setModules] = useState<any[]>([]);
  const [completed, setCompleted] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<{ last_position_seconds: number } | null>(null);
  const [chatHistory, setChatHistory] = useState<Msg[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [protectionSettings, setProtectionSettings] = useState<any | undefined>(undefined);
  const videoRef = useRef<HTMLVideoElement>(null);
  // Furthest watched position + duration this session (also seeded from stored
  // progress) — used to gate manual "Mark complete" so a streak can't be earned
  // by clicking complete without genuinely watching.
  const watchMaxPosRef = useRef(0);
  const watchDurRef = useRef(0);
  // Access-gated video data. The browser NEVER reads raw video IDs from the
  // lessons table anymore (those columns are revoked from students — M05); the
  // only way to get a playable URL is the lesson-video-url edge function, which
  // enforces has_module_access + published + enrollment server-side.
  type VideoData = { url?: string; kind?: string; provider?: string; bunny?: { lib: string; guid: string }; locked?: boolean; lock?: VideoLock; failed?: boolean };
  const [videoData, setVideoData] = useState<VideoData | null>(null);
  const [videoAttempt, setVideoAttempt] = useState(0);

  useEffect(() => {
    if (!lessonId) return;
    let cancelled = false;
    setVideoData(null);
    (async () => {
      // Up to 3 tries before the student sees "couldn't load" (2026-10-11: weak Telegram-webview connections and an
      // expired login made 1 failed call look like a broken lesson). A 401 refreshes the login first; a network error
      // just waits and tries again.
      const waits = [1500, 4000];
      for (let i = 0; ; i++) {
        const { data, error } = await supabase.functions.invoke("lesson-video-url", { body: { lessonId } });
        if (cancelled) return;
        // Only a 403 is "not in your plan"; no network / 5xx / 401 / empty is a load failure with a retry
        // (lessonVideoState.ts: a flaky connection used to be told the lesson was outside their plan).
        const outcome = videoFetchOutcome(error, data);
        if (outcome === "locked") {
          // which lock: a student who left the course's Telegram channel + groups is told to rejoin (not "not in your plan")
          const lock = videoLockOf(await videoErrorBody(error));
          if (cancelled) return;
          setVideoData({ locked: true, lock });
          return;
        }
        if (outcome !== "failed") { setVideoData(data as VideoData); return; }
        const status = videoFetchStatus(error);
        if (i < waits.length) {
          if (status === 401) await supabase.auth.refreshSession().catch(() => undefined);
          await new Promise((r) => setTimeout(r, waits[i]));
          if (cancelled) return;
          continue;
        }
        reportClientError({
          type: "video_error",
          message: "lesson_video_url_failed",
          extra: { lessonId, status, attempt: videoAttempt, tries: i + 1 },
        });
        setVideoData({ failed: true });
        return;
      }
    })();
    return () => { cancelled = true; };
  }, [lessonId, videoAttempt]);


  // Load protection settings
  useEffect(() => {
    supabase.rpc("get_public_setting", { _key: "content_protection" }).then(({ data }) => {
      if (data) setProtectionSettings(data);
    });
  }, []);


  // Load
  useEffect(() => {
    if (!lessonId || !user || !courseId) return;
    let cancelled = false;
    setLoadError(false);
    (async () => {
      try {
        const { data: l, error: lErr } = await supabase.from("lessons")
          .select("id, title, description, module_id, position, published, video_provider, duration_seconds, modules(course_id)")
          .eq("id", lessonId).maybeSingle();
        if (lErr) throw lErr;
        if (cancelled) return;
        // A lesson that was unpublished/deleted (or a stale bot/bookmark deeplink)
        // returns null; without this the page span forever on the loading spinner.
        if (!l) { setNotFound(true); return; }
        setLesson(l);
        const { data: ms, error: mErr } = await supabase
          .from("modules")
          .select("*, lessons(id, title, position)")
          .eq("course_id", courseId)
          .order("position", { ascending: true });
        if (mErr) throw mErr;
        if (cancelled) return;
        (ms || []).forEach((m: any) => m.lessons.sort((a: any, b: any) => a.position - b.position));
        setModules(ms || []);

        // Tier lock (Phase 2): a direct URL into a module beyond the student's tier →
        // bounce to the course page. Mirrors CoursePage's lock (index >= moduleLimit).
        // NULL limit (every 4.0 student / admin / teacher) → never locked.
        const { data: lim } = await supabase.rpc("my_module_limit" as any, { _course_id: courseId });
        const moduleLimit = typeof lim === "number" ? lim : null;
        const moduleIdx = (ms || []).findIndex((m: any) => m.id === (l as any)?.module_id);
        const alwaysOpen = moduleIdx >= 0 && (ms as any[])[moduleIdx]?.always_open === true;   // e.g. a bonus module
        if (moduleLimit != null && moduleIdx >= 0 && moduleIdx >= moduleLimit && !alwaysOpen) {
          toast.error(t("lesson.tierLocked", { defaultValue: "Bu modul sizning tarifingizda mavjud emas." }));
          navigate(`/course/${courseId}`, { replace: true });
          return;
        }

        const lessonIds = (ms || []).flatMap((m: any) => m.lessons.map((x: any) => x.id));
        const { data: prog } = await supabase.from("lesson_progress").select("lesson_id, completed_at, last_position_seconds, max_position_seconds, duration_seconds_v2")
          .eq("user_id", user.id).in("lesson_id", lessonIds.length ? lessonIds : ["00000000-0000-0000-0000-000000000000"]);
        if (cancelled) return;
        setCompleted(new Set((prog || []).filter((p: any) => p.completed_at).map((p: any) => p.lesson_id)));
        const cur = (prog || []).find((p: any) => p.lesson_id === lessonId);
        setProgress(cur ? { last_position_seconds: cur.last_position_seconds ?? 0 } : null);
        // Seed the watch-gate from previously stored progress for this lesson.
        watchMaxPosRef.current = Math.max(Number(cur?.max_position_seconds) || 0, Number(cur?.last_position_seconds) || 0);
        watchDurRef.current = Number(cur?.duration_seconds_v2) || 0;

        const { data: hist } = await supabase.from("ai_chat_messages").select("role, content").eq("user_id", user.id).eq("lesson_id", lessonId).order("created_at").limit(50);
        if (cancelled) return;
        setChatHistory((hist || []) as Msg[]);
      } catch (e) {
        if (!cancelled) { console.error("[LessonPage] load failed", e); setLoadError(true); }
      }
    })();
    return () => { cancelled = true; };
    // Key on the user ID, not the user object. AuthContext now keeps the object
    // referentially stable across token refreshes, but keying on the id makes this
    // load effect immune to any future reference churn — so it can't refetch
    // progress and reload the video mid-watch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lessonId, courseId, user?.id, reloadKey]);

  // Resume position is passed into the player via props (Bunny ?t=, native HTML5 below).
  useEffect(() => {
    if (videoRef.current && progress?.last_position_seconds) {
      videoRef.current.currentTime = progress.last_position_seconds;
    }
  }, [progress, lesson]);

  // Native HTML5 <video> tracking (upload / mux). Bunny tracking is wired via player.js.
  const lastNativeTickRef = useRef<number>(0);
  useEffect(() => {
    if (!user || !lessonId) return;
    const id = setInterval(async () => {
      const v = videoRef.current; if (!v || v.paused) return;
      const cur = v.currentTime || 0;
      const dur = v.duration || 0;
      const now = Date.now();
      const delta = lastNativeTickRef.current ? Math.min(10, (now - lastNativeTickRef.current) / 1000) : 5;
      lastNativeTickRef.current = now;
      // Guarded tick: an RPC error is beaconed (once per lesson), an impersonation preview is a no-op.
      const tick = await trackVideoProgress(lessonId, { currentTime: cur, duration: dur, deltaSeconds: delta });
      if (cur > watchMaxPosRef.current) watchMaxPosRef.current = cur;
      if (dur > 0) watchDurRef.current = dur;
      if (tick.ok && tick.data?.completed) setCompleted((s) => new Set(s).add(lessonId));
      // Near-end fallback: mark complete if we're within 5s of the end.
      if (dur > 0 && cur >= dur - 5) {
        const r = await mutate(() => supabase.from("lesson_progress").upsert({
          user_id: user.id, lesson_id: lessonId, completed_at: new Date().toISOString(),
        }, { onConflict: "user_id,lesson_id" }));
        if (r.ok) setCompleted((s) => new Set(s).add(lessonId));
        else beaconCompletionFailure(r);
      }
    }, 5000);
    return () => clearInterval(id);
  }, [user, lessonId]);

  // Native <video> "ended" listener — mirrors the Bunny onEnded path.
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !user || !lessonId) return;
    const handler = async () => {
      const r = await mutate(() => supabase.from("lesson_progress").upsert({
        user_id: user.id, lesson_id: lessonId, completed_at: new Date().toISOString(),
      }, { onConflict: "user_id,lesson_id" }));
      if (r.ok) setCompleted((s) => new Set(s).add(lessonId));
      else beaconCompletionFailure(r);
    };
    v.addEventListener("ended", handler);
    return () => v.removeEventListener("ended", handler);
  }, [user, lessonId, lesson]);

  // Bunny progress callback (player.js timeupdate ~every 5s + ended)
  const lastBunnyTickRef = useRef<number>(0);
  const onBunnyTime = useCallback(async (seconds: number, duration: number) => {
    if (!user || !lessonId) return;
    const now = Date.now();
    const delta = lastBunnyTickRef.current ? Math.min(10, (now - lastBunnyTickRef.current) / 1000) : 5;
    lastBunnyTickRef.current = now;
    const tick = await trackVideoProgress(lessonId, { currentTime: seconds, duration, deltaSeconds: delta });
    if (seconds > watchMaxPosRef.current) watchMaxPosRef.current = seconds;
    if (duration > 0) watchDurRef.current = duration;
    if (tick.ok && tick.data?.completed) setCompleted((s) => new Set(s).add(lessonId));
  }, [user, lessonId]);
  const onBunnyEnded = useCallback(async () => {
    if (!user || !lessonId) return;
    const r = await mutate(() => supabase.from("lesson_progress").upsert({
      user_id: user.id, lesson_id: lessonId, completed_at: new Date().toISOString(),
    }, { onConflict: "user_id,lesson_id" }));
    if (r.ok) setCompleted((s) => new Set(s).add(lessonId));
    else beaconCompletionFailure(r);
  }, [user, lessonId]);

  // A lesson with no resolvable video source (an "upload" lesson with nothing
  // uploaded — e.g. a homework / "read the text below" lesson) is a TEXT lesson:
  // nothing to watch, and the render skips the player card. Decide only once
  // videoData has RESOLVED (null = still loading) and it isn't a tier-locked video.
  const hasPlayableVideo =
    !!videoData && !videoData.locked && !videoData.failed && (
      (videoData.provider === "bunny" && !!videoData.bunny?.lib && !!videoData.bunny?.guid) ||
      (!!videoData.url && (videoData.kind === "iframe" || videoData.kind === "hls" || videoData.kind === "mp4"))
    );
  // A FAILED load is not a text lesson: nothing may be marked done before the video could be loaded.
  const isTextLesson = !!videoData && !videoData.locked && !videoData.failed && !hasPlayableVideo;

  // Gate manual completion on GENUINELY watching the lesson — this guards BOTH the
  // "Mark complete" button and the silent completion in `goNext` ("Next" button).
  // Decision lives in the tested pure helper `watchedEnough` (src/lib/watchGate.ts).
  const watchGateOpen = () => {
    const dur = Number(videoRef.current?.duration) || watchDurRef.current || Number((progress as any)?.duration_seconds_v2) || 0;
    const pos = Math.max(
      Number(videoRef.current?.currentTime) || 0,
      watchMaxPosRef.current || 0,
      Number((progress as any)?.max_position_seconds) || 0,
    );
    return watchedEnough({ isTextLesson, durationSeconds: dur, watchedSeconds: pos });
  };

  const writeComplete = async (): Promise<SaveResult> => {
    if (!user || !lessonId) return { ok: false, reason: "error", message: "no user/lesson" };
    // Guarded write: a 0-row (RLS) or DB error must not read as a persisted completion. Only mark
    // the lesson done (optimistic checkmark) when it actually saved; a real failure is beaconed
    // (DB-visible), an impersonation preview is a silent no-op. The upsert payload/onConflict are
    // unchanged, so the server-side +20-XP trigger on completed_at fires exactly as before.
    const r = await mutate(() => supabase.from("lesson_progress").upsert({
      user_id: user.id, lesson_id: lessonId, completed_at: new Date().toISOString(),
      last_position_seconds: Math.floor(videoRef.current?.currentTime || 0),
    }, { onConflict: "user_id,lesson_id" }));
    if (r.ok) setCompleted((s) => new Set(s).add(lessonId));
    else beaconCompletionFailure(r);
    return r;
  };

  const markComplete = async () => {
    if (!user || !lessonId) return;
    if (!completed.has(lessonId) && !watchGateOpen()) {
      toast.error(t("lesson.watchMoreToComplete"));
      return;
    }
    // Celebrate only a genuinely NEW completion (the clickable "watch" step is only reachable
    // while !isCompleted, so this is effectively always true via the UI — kept explicit in case
    // markComplete is ever called again, e.g. a stale keyboard event, so it can't re-celebrate).
    const isNewCompletion = !completed.has(lessonId);
    const r = await writeComplete();
    // Gate the +20 XP celebration on the completion ACTUALLY persisting — a 0-row/RLS or DB error
    // must never fire a false celebration (writeComplete already beaconed it). Impersonation is a
    // silent no-op; a real failure gets a "try again" toast so the student can re-tap.
    if (isNewCompletion && r.ok) setShowCelebrate(true);
    else if (!r.ok && r.reason !== "impersonation_readonly") {
      toast.error(t("lesson.saveError", { defaultValue: "Saqlab bo'lmadi. Qayta urinib ko'ring." }));
    }
  };

  const flat = modules.flatMap((m) => m.lessons.map((l: any) => ({ ...l, moduleTitle: m.title })));
  const idx = flat.findIndex((l: any) => l.id === lessonId);
  const next = idx >= 0 && idx < flat.length - 1 ? flat[idx + 1] : null;

  const goNext = async () => {
    // Complete silently only if genuinely watched; otherwise just move on.
    if (user && lessonId && (completed.has(lessonId) || watchGateOpen())) {
      await writeComplete();
    }
    if (next) navigate(`/lesson/${courseId}/${next.id}`);
  };

  const sendChat = useCallback(async (text: string) => {
    if (!text.trim() || chatLoading) return;
    const userMsg: Msg = { role: "user", content: text };
    const baseHistory = chatHistory;
    setChatHistory((h) => [...h, userMsg]);
    setChatInput("");
    setChatLoading(true);

    const showRetry = () => {
      // Remove orphan empty assistant bubble (if any)
      setChatHistory((h) => h.filter((m, i) => !(i === h.length - 1 && m.role === "assistant" && !m.content)));
      toast.error(t("lesson.ai.busy"), {
        action: { label: t("common.retry"), onClick: () => { setChatHistory(baseHistory); sendChat(text); } },
      });
    };

    try {
      const url = `${SB_BASE}/functions/v1/study-assistant`;
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({ lessonId, message: text, history: chatHistory, language }),
      });

      const ct = resp.headers.get("content-type") || "";
      // Edge function now returns JSON (200) on fallback. Detect & surface retry.
      if (ct.includes("application/json")) {
        const json = await resp.json().catch(() => ({}));
        if (json?.error) {
          if (json.retryable === false) {
            toast.error(json.error);
          } else {
            showRetry();
          }
          setChatLoading(false);
          return;
        }
      }

      if (resp.status === 429) { showRetry(); setChatLoading(false); return; }
      if (!resp.ok || !resp.body) { showRetry(); setChatLoading(false); return; }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buf = ""; let acc = "";
      setChatHistory((h) => [...h, { role: "assistant", content: "" }]);
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let i: number;
          while ((i = buf.indexOf("\n")) !== -1) {
            let line = buf.slice(0, i); buf = buf.slice(i + 1);
            if (line.endsWith("\r")) line = line.slice(0, -1);
            if (!line.startsWith("data: ")) continue;
            const json = line.slice(6).trim();
            if (json === "[DONE]") continue;
            try {
              const p = JSON.parse(json);
              const c = p.choices?.[0]?.delta?.content;
              if (c) { acc += c; setChatHistory((h) => h.map((m, i2) => i2 === h.length - 1 ? { ...m, content: acc } : m)); }
            } catch { buf = line + "\n" + buf; break; }
          }
        }
        // If stream ended with no content at all, show retry
        if (!acc) showRetry();
      } catch (streamErr) {
        console.error("stream error", streamErr);
        if (acc) {
          const final = acc + "\n\n_(response interrupted)_";
          setChatHistory((h) => h.map((m, i2) => i2 === h.length - 1 ? { ...m, content: final } : m));
        } else {
          showRetry();
        }
      }
    } catch (e) {
      console.error(e);
      showRetry();
    }
    setChatLoading(false);
  }, [chatLoading, chatHistory, lessonId, language, session]);


  if (notFound) return (
    <PageShell>
      <div className="max-w-md mx-auto space-y-4">
        <LessonBackButton onClick={goBack} label={t("common.back")} />
        <div className="text-center py-16 space-y-4">
          <div className="text-4xl">📭</div>
          <h1 className="font-display text-xl font-extrabold text-foreground">{t("lesson.unavailableTitle", { defaultValue: "Dars mavjud emas" })}</h1>
          <p className="text-sm text-muted-foreground">{t("lesson.unavailableBody", { defaultValue: "Bu dars o'chirilgan yoki hozircha mavjud emas." })}</p>
          <Button variant="secondary" onClick={goBack}>
            {t("lesson.backToCourse", { defaultValue: "Kursga qaytish" })}
          </Button>
        </div>
      </div>
    </PageShell>
  );
  if (loadError) {
    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    return (
      <PageShell>
        <div className="max-w-2xl mx-auto space-y-4">
          <LessonBackButton onClick={goBack} label={t("common.back")} />
          <EmptyState
            icon={offline ? "📡" : "⚠️"}
            title={offline ? t("common.offlineTitle") : t("common.errorTitle")}
            body={offline ? t("common.offlineBody") : t("lesson.loadError")}
            cta={
              <Button variant="secondary" size="sm" onClick={() => setReloadKey((k) => k + 1)}>
                {t("common.retry")}
              </Button>
            }
          />
        </div>
      </PageShell>
    );
  }

  if (!lesson) {
    // Video + title + steps shape — matches the populated layout below so a cold start into a
    // lesson deep-link never flashes blank/janky content.
    return (
      <PageShell>
        <div className="max-w-2xl mx-auto space-y-4">
          <LessonBackButton onClick={goBack} label={t("common.back")} />
          <Skeleton className="h-3 w-40" />
          <Skeleton className="aspect-video w-full rounded-lg" />
          <div className="space-y-3">
            <Skeleton className="h-6 w-3/4" />
            <Skeleton className="h-4 w-32" />
            <div className="space-y-2 pt-1">
              <Skeleton className="h-14 w-full rounded-xl" />
              <Skeleton className="h-14 w-full rounded-xl" />
              <Skeleton className="h-14 w-full rounded-xl" />
            </div>
            <Skeleton className="h-11 w-full rounded-lg" />
          </div>
        </div>
      </PageShell>
    );
  }

  const renderPlayer = () => {
    if (videoData?.failed) {
      return (
        <div className="aspect-video w-full bg-black flex flex-col items-center justify-center gap-3 p-6 text-center text-white/80 text-sm">
          <span>{t("lesson.video.loadFailed", "Videoni yuklab bo‘lmadi. Internet aloqasini tekshirib, qayta urinib ko‘ring.")}</span>
          <Button size="sm" onClick={() => setVideoAttempt((n) => n + 1)}>
            {t("lesson.video.retry", "Qayta urinish")}
          </Button>
        </div>
      );
    }
    if (videoData?.locked && videoData.lock?.code === "not_member") {
      return (
        <div className="aspect-video w-full bg-black flex flex-col items-center justify-center gap-3 p-6 text-center text-white/85 text-sm">
          <p>
            {t("lesson.video.notMember",
              "Darslarni koʻrish uchun kurs kanalida yoki guruhingizda boʻlishingiz kerak. Qayta qoʻshiling — darslar bir necha daqiqada yana ochiladi, ballaringiz saqlanib qolgan.")}
          </p>
          {videoData.lock.joinUrl && (
            <a
              href={videoData.lock.joinUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-cta px-4 py-2 text-sm font-bold text-cta-foreground hover:bg-cta/90"
            >
              {t("lesson.video.joinChannel", "📣 Kanalga qoʻshilish")}
            </a>
          )}
        </div>
      );
    }
    if (videoData?.locked) {
      return (
        <div className="aspect-video w-full bg-black flex items-center justify-center p-6 text-center text-white/80 text-sm">
          {t("lesson.video.locked", "Bu dars sizning tarifingizda mavjud emas.")}
        </div>
      );
    }
    if (!videoData) {
      return (
        <div className="aspect-video w-full bg-black flex items-center justify-center text-white/60 text-sm">
          {t("lesson.loading")}
        </div>
      );
    }
    if (videoData.provider === "bunny" && videoData.bunny?.lib && videoData.bunny?.guid) {
      return (
        <BunnyVideoPlayer
          ref={(h) => { (videoRef as any).current = h?.video || null; }}
          libraryId={videoData.bunny.lib}
          videoGuid={videoData.bunny.guid}
          watermarkEmail={user?.email || "student"}
          resumeSeconds={progress?.last_position_seconds || 0}
          onTimeUpdate={onBunnyTime}
          onEnded={onBunnyEnded}
        />
      );
    }
    if (videoData.kind === "iframe" && videoData.url) {
      return (
        <iframe
          className="w-full aspect-video"
          src={videoData.url}
          title={lesson.title}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
        />
      );
    }
    if ((videoData.kind === "hls" || videoData.kind === "mp4") && videoData.url) {
      return (
        <ProtectedVideo src={videoData.url} videoRef={videoRef} watermarkText={user?.email || "student"} settings={protectionSettings} />
      );
    }
    return (
      <div className="aspect-video w-full bg-black flex items-center justify-center p-6 text-center text-white/80 text-sm">
        {t("lesson.video.unavailable")}
      </div>
    );
  };

  // Caption ("N-modul · module title · N/total-dars") — derived entirely from the already-loaded
  // module tree, no fabricated data.
  const currentModule = modules.find((m) => m.id === lesson.module_id);
  const moduleRank = currentModule ? modules.findIndex((m) => m.id === currentModule.id) + 1 : 0;
  const lessonRankInModule = currentModule
    ? currentModule.lessons.findIndex((l: any) => l.id === lessonId) + 1
    : 0;
  const lessonsInModule = currentModule ? currentModule.lessons.length : 0;
  const isCompleted = lessonId ? completed.has(lessonId) : false;
  const durationMinutes = lesson.duration_seconds ? Math.max(1, Math.round(lesson.duration_seconds / 60)) : null;

  return (
    <PageShell>
      {showCelebrate && (
        <CelebrationOverlay
          emoji="🎉"
          title={t("lesson.completeCelebrateTitle")}
          body={t("lesson.completeCelebrateBody")}
          xp={LESSON_XP}
          locale={i18n.language}
          onDismiss={() => setShowCelebrate(false)}
          closeLabel={t("common.continue")}
        />
      )}
      <div className="max-w-2xl mx-auto space-y-4">
        <div className="flex items-center gap-2">
          <LessonBackButton onClick={goBack} label={t("common.back")} />
          {moduleRank > 0 && lessonRankInModule > 0 && (
            // Normal caption weight — NOT font-display (contains digits; see the title's comment
            // below). min-w-0 + truncate: a long module title must ellipsize on one line rather
            // than push past the viewport edge (Fix 2 — no horizontal overflow on phone screens).
            <div className="min-w-0 flex-1 truncate px-0.5 text-[12px] font-extrabold uppercase tracking-wide text-muted-foreground">
              {t("lesson.caption", {
                moduleN: formatXp(moduleRank, i18n.language),
                moduleTitle: currentModule?.title ?? "",
                lessonN: formatXp(lessonRankInModule, i18n.language),
                total: formatXp(lessonsInModule, i18n.language),
              })}
            </div>
          )}
        </div>

        {!isTextLesson && (
          <Card className="overflow-hidden bg-black p-0 shadow-elevated">
            {renderPlayer()}
          </Card>
        )}

        <div className="space-y-3">
          {/* NOT font-display: 121/127 real lesson titles start with digits ("7.2-Modul: …");
              Unbounded's ss01 stylistic set (global cv11,ss01 font-feature-settings) renders
              digits as circled numerals. Same rule the ui-kit numeral components follow. */}
          <h1 className="text-[21px] font-extrabold tracking-tight text-foreground break-words">
            {lesson.title}
          </h1>

          <div className="flex flex-wrap items-center gap-2">
            {durationMinutes != null && (
              <span className="text-[13px] font-semibold text-muted-foreground">
                {t("lesson.durationMinutes", { minutes: formatXp(durationMinutes, i18n.language) })}
              </span>
            )}
            <RewardChip>{t("lesson.xpChip", { xp: formatXp(LESSON_XP, i18n.language) })}</RewardChip>
          </div>

          {lesson.description && (
            <p className="text-sm leading-relaxed text-foreground/90 whitespace-pre-wrap break-words">
              {lesson.description}
            </p>
          )}

          {/* Three explicit action buttons (replaces the old watch/practice/submit checklist).
              "Videoni ko'rib bo'ldim" is the ONLY completion affordance for iframe/embed lessons
              (no time-update tracking is wired for that provider kind; see renderPlayer above) —
              it must stay wired to the real markComplete/writeComplete + XP path. Coral discipline:
              exactly one `variant="primary"` (bg-cta) button on screen at a time — the watch button
              while incomplete, promoted to "Keyingi Darslik" once the lesson is done. Homework has
              no button here anymore; it lives only in the Vazifa tab (bottom nav). */}
          <div className="grid gap-2 pt-1">
            <Button
              variant={isCompleted ? "ghost" : "primary"}
              block
              disabled={isCompleted}
              onClick={isCompleted ? undefined : markComplete}
              className={isCompleted ? "text-muted-foreground" : undefined}
            >
              {isCompleted ? (
                t(isTextLesson ? "lesson.readAlready" : "lesson.watchedAlready")
              ) : (
                <>
                  <Check className="size-4" strokeWidth={3} />
                  {t(isTextLesson ? "lesson.readDone" : "lesson.watchedDone")}
                </>
              )}
            </Button>

            <Button
              variant={isCompleted ? "primary" : "secondary"}
              block
              disabled={!next}
              onClick={next ? goNext : undefined}
            >
              {/* min-w-0 on the text span lets it truncate instead of forcing the button (and the
                  page) wider than the viewport. */}
              <span className="min-w-0 truncate">{t("lesson.nextLesson")}</span>
              <ChevronRight className="size-4 flex-none" />
            </Button>

            {/* THIS lesson's course, never "whichever course was last active" (owner 2026-12-01). */}
            <Button variant="ghost" block onClick={() => navigate(courseId ? `/lessons?course=${courseId}` : "/lessons")}>
              <BookOpen className="size-4" />
              {t("lesson.courseModules")}
            </Button>
          </div>
        </div>

        <Card className="flex flex-col p-0" style={{ minHeight: 320 }}>
          <div className="flex items-center gap-2 border-b px-4 py-3">
            <Sparkles className="h-4 w-4 text-muted-foreground" />
            <span className="text-sm font-bold text-foreground">{t("lesson.ai.title")}</span>
          </div>
          <div className="flex-1 max-h-[400px] overflow-y-auto p-3 space-y-3 scrollbar-thin">
            {chatHistory.length === 0 && (
              <div className="text-xs text-muted-foreground p-2">
                {t("lesson.ai.empty")}
              </div>
            )}
            {chatHistory.map((m, i) => (
              <div key={i} className={`text-sm rounded-lg px-3 py-2 ${m.role === "user" ? "bg-foreground text-background ml-6" : "bg-tint text-foreground mr-6"}`}>
                <div className="prose-tight whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{m.content || (chatLoading && i === chatHistory.length - 1 ? "…" : "")}</div>
              </div>
            ))}
          </div>
          <div className="p-3 border-t space-y-2">
            <div className="flex flex-wrap gap-1">
              {[
                { key: "explain", label: t("lesson.ai.chips.explain") },
                { key: "practice", label: t("lesson.ai.chips.practice") },
                { key: "summarize", label: t("lesson.ai.chips.summarize") },
                { key: "stuck", label: t("lesson.ai.chips.stuck") },
              ].map((q) => (
                <button key={q.key} onClick={() => sendChat(q.label)} disabled={chatLoading} className="text-[11px] px-2 py-1 rounded-full border border-border hover:bg-tint disabled:opacity-50">{q.label}</button>
              ))}
            </div>
            <form onSubmit={(e) => { e.preventDefault(); sendChat(chatInput); }} className="flex gap-2">
              <Input value={chatInput} onChange={(e) => setChatInput(e.target.value)} placeholder={t("lesson.ai.placeholder")} disabled={chatLoading} className="min-h-[44px]" />
              <Button type="submit" variant="secondary" disabled={chatLoading || !chatInput.trim()} className="w-11 shrink-0 px-0"><Send className="h-4 w-4" /></Button>
            </form>
          </div>
        </Card>
      </div>
    </PageShell>
  );
}
