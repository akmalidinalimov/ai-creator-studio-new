// The student/teacher mode switch for a "dual" user — a student who also teaches another course
// (teacher + student roles, not admin; see isDualRole in src/lib/roles.ts). Everyone else sees nothing.
// The button names the mode you switch TO ("🎓 O'quvchi rejimiga o'tish" while in teacher mode).
// The mode is per device (localStorage, via AuthContext.setMode) and only changes what the UI shows —
// server-side access stays role-based.
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { ArrowLeftRight } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useMiniApp } from "@/lib/telegram/MiniAppContext";
import type { AppMode } from "@/lib/roles";
import { modeHome } from "@/lib/appMode";

const MODE_EMOJI: Record<AppMode, string> = { student: "🎓", teacher: "👨‍🏫" };

/** Shared by the top-bar pill, the avatar-menu item and the teacher Mini App header. */
export function useModeSwitch() {
  const { isDual, mode, setMode } = useAuth();
  const { isMiniApp } = useMiniApp();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const next: AppMode = mode === "student" ? "teacher" : "student";
  const label = t(next === "student" ? "nav.modeToStudent" : "nav.modeToTeacher");
  const switchMode = () => {
    // Both updates land in one render (React 18 batching; BrowserRouter runs without v7_startTransition),
    // so the route guards see the new mode together with the new path — never the old page under the new
    // mode (RequireAuth staffOnly would otherwise switch a dual user on a teacher page straight back).
    setMode(next);
    navigate(modeHome(next, isMiniApp));
  };
  return { isDual, mode, next, emoji: MODE_EMOJI[next], label, switchMode };
}

/**
 * The pill. `compact` (the top bar): on phones only the emoji + ⇄ icon (the bar must not overflow at
 * 360px next to the course switcher); the full label from `sm` up. Without it the label always shows.
 */
export function ModeSwitch({ compact = false, className = "" }: { compact?: boolean; className?: string }) {
  const { isDual, emoji, label, switchMode } = useModeSwitch();
  if (!isDual) return null;
  return (
    <button
      type="button"
      onClick={switchMode}
      aria-label={label}
      title={label}
      className={`inline-flex h-8 flex-none items-center gap-1.5 rounded-full border border-border bg-card px-2.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${className}`}
    >
      {compact && <ArrowLeftRight className="h-3.5 w-3.5 flex-none text-muted-foreground sm:hidden" aria-hidden />}
      <span aria-hidden>{emoji}</span>
      <span className={compact ? "hidden sm:inline" : "inline"}>{label}</span>
    </button>
  );
}
