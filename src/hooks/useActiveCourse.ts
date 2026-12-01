// useActiveCourse — the student's course switcher state (see src/lib/activeCourse.ts for the rules).
//
// One shared read per user (student_course_groups + the course title; RLS "scg own or admin select" lets a student read
// only their own rows), cached for the session so the TopNav and the page under it never fetch twice. The pick lives in
// localStorage per user and is broadcast with a window event, so every mounted consumer re-renders together.
//
// NEVER THROWS: no session, a read error or one course all resolve to { courses: [] or one, activeCourseId: null }, which
// means "no switcher, old behaviour" everywhere.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import {
  ACTIVE_COURSE_EVENT,
  activeCourseStorageKey,
  resolveActiveCourse,
  type StudentCourse,
  type StudentCourseRow,
  studentCoursesFromRows,
} from "@/lib/activeCourse";

export interface UseActiveCourse {
  /** The student's readable courses, main first. Fewer than two = no switcher. */
  courses: StudentCourse[];
  /** null = no course is picked (one course, or still loading): pages keep their old choice. */
  activeCourseId: string | null;
  setActiveCourseId: (id: string) => void;
  /** The student's main course (their group's course) when it is readable, else null. */
  mainCourseId: string | null;
  loading: boolean;
}

const cache = new Map<string, Promise<StudentCourse[]>>();
/** The pick for this tab when localStorage is unavailable (private mode), so every consumer still agrees. */
const memory = new Map<string, string>();

function loadCourses(uid: string): Promise<StudentCourse[]> {
  let p = cache.get(uid);
  if (!p) {
    p = (async () => {
      // student_course_groups is newer than the generated Supabase types — cast the name (frontend-typecheck-verify).
      const { data, error } = await (supabase.from as any)("student_course_groups")
        .select("course_id, is_main, courses(id, title)")
        .eq("user_id", uid);
      if (error) throw error;
      return studentCoursesFromRows((data || []) as StudentCourseRow[]);
    })().catch((e) => {
      console.error("[useActiveCourse] load failed", e);
      cache.delete(uid); // a later mount retries
      return [] as StudentCourse[];
    });
    cache.set(uid, p);
  }
  return p;
}

function readSaved(uid: string): string | null {
  try {
    return localStorage.getItem(activeCourseStorageKey(uid)) ?? memory.get(uid) ?? null;
  } catch {
    return memory.get(uid) ?? null;
  }
}

export function useActiveCourse(): UseActiveCourse {
  const { user } = useAuth();
  const uid = user?.id ?? null;
  const [courses, setCourses] = useState<StudentCourse[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!uid) {
      setCourses([]);
      setSaved(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setSaved(readSaved(uid));
    setLoading(true);
    loadCourses(uid).then((cs) => {
      if (cancelled) return;
      setCourses(cs);
      setLoading(false);
    });
    const onChange = () => setSaved(readSaved(uid));
    const onStorage = (e: StorageEvent) => {
      if (e.key === activeCourseStorageKey(uid)) onChange();
    };
    window.addEventListener(ACTIVE_COURSE_EVENT, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      cancelled = true;
      window.removeEventListener(ACTIVE_COURSE_EVENT, onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, [uid]);

  const setActiveCourseId = useCallback(
    (id: string) => {
      if (!uid) return;
      memory.set(uid, id);
      try {
        localStorage.setItem(activeCourseStorageKey(uid), id);
      } catch {
        /* private mode / quota: the pick just won't persist */
      }
      setSaved(id);
      window.dispatchEvent(new Event(ACTIVE_COURSE_EVENT));
    },
    [uid],
  );

  return {
    courses,
    activeCourseId: resolveActiveCourse(courses, saved),
    setActiveCourseId,
    mainCourseId: courses.find((c) => c.isMain)?.id ?? null,
    loading,
  };
}
