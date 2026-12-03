// submit-homework's closed-course gate (_shared/course-closed.ts; owner decision 2026-12-03). The Mini App and the
// website both submit through this function, so this is the one web-side entry point.
//
// Runs right after the assignment id is validated: before the files are checked, before the assignable-set RPC, and
// long before anything is posted into the group topic or written. A task of a closed course answers 409
// { error: "course_closed", course_title } (the app shows the one sentence) and writes ONE admin_actions row
// 'homework_refused_course_closed' (path submit_homework). It deliberately writes NO 'miniapp_homework_submit_failed'
// row: hw_dm_health_stats().miniapp_submit_failed_24h counts those, and a refused closed course is not a failure.
import { json } from "../_shared/edge.ts";
import { closedCourseFor, recordCourseClosedRefusal } from "../_shared/course-closed.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

/** The refusal Response when the task's course is closed, else null (go on). Fails open on a read error. */
export async function courseClosedGate(
  admin: Db, userId: string, assignmentId: string, mode: "upload" | "json",
): Promise<Response | null> {
  const closed = await closedCourseFor(admin, { assignmentId });
  if (!closed) return null;
  await recordCourseClosedRefusal(admin, "submit_homework", userId, closed, { assignment_id: assignmentId, mode },
    { source: "submit-homework" });
  return json({ error: "course_closed", course_title: closed.title }, 409);
}
