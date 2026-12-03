// CLOSED COURSES: the one check behind every homework entry point (owner decision 2026-12-03).
//
// A course that is not published is CLOSED for homework. On 2026-12-03 that is «AI CREATORS 5.0» (no homework since
// 2026-10-15) and «AI CREATORS CHALLENGE 6.0» (finished; its teachers were taken off its groups the same day, so a new
// 6.0 submission would reach nobody). In the 30 days before, homework came only from 6.0 (unpublished, 173) and 7.0
// (published, 106), so "unpublished = closed" changes nothing for a running course.
//
// Every path that can create or reopen a submission asks closedCourseFor() first and refuses a closed course with ONE
// friendly sentence (courseClosedText): the topic post (direct, picker, explicit intent, unknown poster), the picker's
// taps and its expiry sweep, the /vazifalar buttons (hw:mod, hw:start, hw:resub_ask, hw:resub_yes) and submit-homework
// (the Mini App and the website). Nothing is created and nobody is DMed. Every refusal is DB-visible: one admin_actions
// row 'homework_refused_course_closed' with the course and the path (recordCourseClosedRefusal). A counter, never an
// alarm: a student of a finished course posting there is expected member behaviour (CLAUDE.md "forgiving sandbox").
//
// What stays open: grading. The submissions already in a closed course (2 ungraded in 6.0, 5 in 5.0 on 2026-12-03) are
// left as they are, and teachers / admins can still grade, comment or re-tag them.
import { logHealth, logHealthOnce } from "./edge.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

/** admin_actions.action of every refusal. */
export const COURSE_CLOSED_ACTION = "homework_refused_course_closed";
/** notifications_log.notification_type of the in-thread sentence (rate limit: one per student per 15 minutes). */
export const COURSE_CLOSED_HINT = "hw_course_closed_hint";
export const COURSE_CLOSED_HINT_MS = 15 * 60_000;

/** Where a closed-course homework was refused (admin_actions details.path). */
export type CourseClosedPath =
  | "topic_post"      // a media post in the student's own (or secondary) group's homework topic
  | "topic_intent"    // the same post, carried by an explicit /vazifalar intent
  | "topic_autoreg"   // a post by a member with no account: nobody is registered for a closed course
  | "picker"          // a tap on a picker that was opened before the course closed
  | "picker_sweep"    // the expiry sweep of such a picker
  | "hw:mod" | "hw:start" | "hw:resub_ask" | "hw:resub_yes" // the /vazifalar and grade-card buttons
  | "submit_homework"; // supabase/functions/submit-homework: the Mini App and the website

export interface ClosedCourse {
  courseId: string;
  title: string;
}

/** The rule itself, pure: a course row is closed for homework when it is explicitly not published. */
export function isCourseClosed(course: { published?: boolean | null } | null | undefined): boolean {
  return !!course && course.published === false;
}

/**
 * The closed course a task / module / course belongs to, else null (open, or unknown). Pass the most specific ref the
 * caller already holds: courseId (1 read), moduleId (2), assignmentId (3). A read error or a missing row is null:
 * fail OPEN, exactly today's behaviour, because a database hiccup must never refuse homework of a running course.
 */
export async function closedCourseFor(
  db: Db,
  ref: { courseId?: string | null; moduleId?: string | null; assignmentId?: string | null },
): Promise<ClosedCourse | null> {
  try {
    let courseId = ref.courseId ?? null;
    let moduleId = ref.moduleId ?? null;
    if (!courseId && !moduleId && ref.assignmentId) {
      const { data, error } = await db.from("homework_assignments").select("module_id").eq("id", ref.assignmentId).maybeSingle();
      if (error) { console.error("course-closed: assignment read failed", error.message ?? error); return null; }
      moduleId = data?.module_id ?? null;
    }
    if (!courseId && moduleId) {
      const { data, error } = await db.from("modules").select("course_id").eq("id", moduleId).maybeSingle();
      if (error) { console.error("course-closed: module read failed", error.message ?? error); return null; }
      courseId = data?.course_id ?? null;
    }
    if (!courseId) return null;
    const { data: c, error } = await db.from("courses").select("id, title, published").eq("id", courseId).maybeSingle();
    if (error) { console.error("course-closed: course read failed", error.message ?? error); return null; }
    if (!isCourseClosed(c)) return null;
    return { courseId: String(c.id ?? courseId), title: String(c.title ?? "").trim() || "—" };
  } catch (e) {
    console.error("course-closed: lookup threw", String(e));
    return null;
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The bot's normLocale: a Telegram language_code ("ru-RU", "EN") or a stored locale → uz | ru | en (uz default). */
export function normLang(code: string | null | undefined): "uz" | "ru" | "en" {
  const l = String(code ?? "").toLowerCase().slice(0, 2);
  return l === "ru" ? "ru" : l === "en" ? "en" : "uz";
}

/**
 * The one sentence, in the student's language (uz default). Plain text unless `html` (for a parse_mode HTML send: the
 * title is escaped). Plain ASCII apostrophes only.
 */
export function courseClosedText(lang: string | null | undefined, title: string, opts: { html?: boolean } = {}): string {
  const t = opts.html ? esc(title) : title;
  switch (normLang(lang)) {
    case "ru":
      return `Курс «${t}» завершён — домашние задания по этому курсу больше не принимаются.`;
    case "en":
      return `The «${t}» course has ended — homework for this course is no longer accepted.`;
    default:
      return `«${t}» kursi yakunlangan — bu kurs uchun uyga vazifalar endi qabul qilinmaydi.`;
  }
}

/**
 * The DB-visible row of one refusal: admin_actions 'homework_refused_course_closed', details { path, course_id,
 * course_title, user_id, ...extra }, target = the course. With a `dedupeKey` it is written once per key per Tashkent
 * day (a 10-photo album is ONE refused post, not ten rows); without one, every call writes a row (a button tap).
 * Never throws. Resolves true when it wrote a row.
 */
export async function recordCourseClosedRefusal(
  db: Db,
  path: CourseClosedPath,
  userId: string | null,
  course: ClosedCourse,
  extra: Record<string, unknown> = {},
  opts: { dedupeKey?: string; source?: string } = {},
): Promise<boolean> {
  const details = { path, course_id: course.courseId, course_title: course.title, user_id: userId, ...extra };
  const hopts = {
    source: opts.source ?? "edge", actorUserId: userId, targetUserId: userId,
    targetResourceType: "course", targetResourceId: course.courseId,
  };
  return opts.dedupeKey
    ? await logHealthOnce(db, COURSE_CLOSED_ACTION, `${path}:${opts.dedupeKey}`, details, hopts)
    : await logHealth(db, COURSE_CLOSED_ACTION, details, hopts);
}

/** The 15-minute bucket of a claim: the unique key notifications_log_course_closed_hint_bucket is (user, bucket). */
export function courseClosedHintBucket(nowMs: number): string {
  return String(Math.floor(nowMs / COURSE_CLOSED_HINT_MS));
}

/**
 * The in-thread sentence is rate-limited per student, like the wrong-topic hint: true = say it now, false = said
 * recently, someone else claimed it, or the database failed (stay quiet; the refusal row is written either way).
 *
 * ATOMIC. A homework album arrives as N concurrent updates, so a read-then-insert would let every one of them say it.
 * The claim IS the insert: notifications_log has a partial unique index on (user_id, payload->>'bucket') for this
 * notification type (migration 20261203070143), so exactly one concurrent insert per 15-minute bucket succeeds and the
 * others get 23505. The cheap read before it keeps the sliding 15 minutes across a bucket boundary for sequential posts.
 */
export async function claimCourseClosedHint(db: Db, userId: string, nowMs: number = Date.now()): Promise<boolean> {
  try {
    const since = new Date(nowMs - COURSE_CLOSED_HINT_MS).toISOString();
    const { data, error } = await db.from("notifications_log")
      .select("id").eq("user_id", userId).eq("notification_type", COURSE_CLOSED_HINT)
      .gte("sent_at", since).limit(1);
    if (error) { console.error("course-closed: hint read failed", error.message ?? error); return false; }
    if (Array.isArray(data) && data.length > 0) return false;
    const { error: insErr } = await db.from("notifications_log").insert({
      user_id: userId, notification_type: COURSE_CLOSED_HINT, sent_at: new Date(nowMs).toISOString(),
      payload: { bucket: courseClosedHintBucket(nowMs) },
    });
    if (insErr) {
      // 23505 = another update of the same album (or a racing post) claimed this bucket first: it says it, we don't.
      if ((insErr as { code?: string }).code !== "23505") console.error("course-closed: hint claim failed", insErr.message ?? insErr);
      return false;
    }
    return true;
  } catch (e) {
    console.error("course-closed: hint threw", String(e));
    return false;
  }
}
