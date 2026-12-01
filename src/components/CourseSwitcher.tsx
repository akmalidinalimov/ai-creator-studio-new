// The student's course switcher in the top bar (website + Mini App): "📚 AI CREATORS CHALLENGE 7.0 ▾".
// Rendered only for a student with two or more readable courses; everyone else sees nothing new.
// The pick is shared by every page through useActiveCourse (see src/lib/activeCourse.ts).
import { useTranslation } from "react-i18next";
import { Check, ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useActiveCourse } from "@/hooks/useActiveCourse";

export function CourseSwitcher() {
  const { t } = useTranslation();
  const { courses, activeCourseId, setActiveCourseId } = useActiveCourse();
  if (courses.length < 2 || !activeCourseId) return null;
  const active = courses.find((c) => c.id === activeCourseId) ?? courses[0];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${t("nav.courseSwitcher")}: ${active.title}`}
          className="inline-flex h-8 min-w-0 max-w-[150px] sm:max-w-[260px] items-center gap-1.5 rounded-full border border-border bg-card px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span aria-hidden>📚</span>
          <span className="truncate">{active.title}</span>
          <ChevronDown className="h-3.5 w-3.5 flex-none text-muted-foreground" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="text-xs font-semibold text-muted-foreground">{t("nav.courseSwitcherTitle")}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {courses.map((c) => (
          <DropdownMenuItem key={c.id} onSelect={() => setActiveCourseId(c.id)} className="flex items-center gap-2">
            <Check className={`h-4 w-4 flex-none ${c.id === active.id ? "opacity-100" : "opacity-0"}`} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{c.title}</span>
            {c.isMain && (
              <span className="flex-none rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                {t("nav.courseSwitcherMain")}
              </span>
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
