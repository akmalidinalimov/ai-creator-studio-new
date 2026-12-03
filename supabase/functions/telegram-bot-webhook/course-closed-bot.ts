// The bot's side of the closed-course rule (_shared/course-closed.ts; owner decision 2026-12-03). index.ts calls
// these at every homework entry point; the decision, the sentence and the refusal row are the shared module's.
//
//   refuseClosedTask      a DM button (hw:mod, hw:start, hw:resub_ask, hw:resub_yes): the sentence in the chat it was
//                         tapped in, one refusal row per tap. Runs BEFORE start_homework_resubmission, so a closed
//                         course's grade is never reopened.
//   refuseClosedTopicPost a media post in a homework topic of a closed course (direct, picker mode, an explicit intent,
//                         a member with no account): nothing is held, filed or registered; the sentence in the thread,
//                         at most once per student per 15 minutes; one refusal row per post (an album is one post).
//   consumeClosedPending  a picker held before the course closed: consumed (state 'expired', the file stays in the
//                         Telegram thread), its picker turned into the sentence, one refusal row.
import {
  claimCourseClosedHint, type ClosedCourse, closedCourseFor, COURSE_CLOSED_HINT_MS, courseClosedText,
  type CourseClosedPath, recordCourseClosedRefusal,
} from "../_shared/course-closed.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export interface ClosedBotDeps {
  db: Db;
  /** Plain-text sendMessage (no parse_mode). `extra` carries message_thread_id / reply_to_message_id. */
  send: (chatId: number, text: string, extra?: Record<string, unknown>) => Promise<unknown>;
  now?: () => number;
}

const SOURCE = "telegram-bot-webhook";

/** A DM button of a closed course's task: refuse it. true = refused, stop. `record` false under admin impersonation. */
export async function refuseClosedTask(
  deps: ClosedBotDeps,
  a: {
    chatId: number | null; userId: string; lang: string | null | undefined; path: CourseClosedPath;
    ref: { moduleId?: string | null; assignmentId?: string | null }; record?: boolean;
  },
): Promise<boolean> {
  const closed = await closedCourseFor(deps.db, a.ref);
  if (!closed) return false;
  if (a.record !== false) {
    await recordCourseClosedRefusal(deps.db, a.path, a.userId, closed, {
      module_id: a.ref.moduleId ?? null, assignment_id: a.ref.assignmentId ?? null,
    }, { source: SOURCE });
  }
  if (a.chatId) {
    try { await deps.send(a.chatId, courseClosedText(a.lang, closed.title)); } catch (_e) { /* the row is the record */ }
  }
  console.log("hw:course-closed-refused", JSON.stringify({ path: a.path, user_id: a.userId, course_id: closed.courseId }));
  return true;
}

// Members with no account (topic_autoreg) have no notifications_log row to rate-limit on: an isolate-local 15 minutes,
// like the anonymous-poster hint. Bounded.
const noAccountHintAt = new Map<number, number>();

/**
 * A media post in a homework topic whose course is closed. `ref` is the topic's course (the group the chat guard
 * matched), or the task of an explicit intent. Resolves the closed course when it refused (the caller stops), null
 * when the course is open.
 */
export async function refuseClosedTopicPost(
  deps: ClosedBotDeps,
  a: {
    ref: { courseId?: string | null; moduleId?: string | null; assignmentId?: string | null }; path: CourseClosedPath;
    who: { userId: string | null; tgId: number | null; lang: string | null | undefined };
    at: { chatId: number; threadId: number; messageId: number; mediaGroupId?: string | null };
    extra?: Record<string, unknown>;
  },
): Promise<ClosedCourse | null> {
  const closed = await closedCourseFor(deps.db, a.ref);
  if (!closed) return null;
  const { chatId, threadId, messageId, mediaGroupId } = a.at;
  await recordCourseClosedRefusal(deps.db, a.path, a.who.userId, closed, {
    chat_id: chatId, thread_id: threadId, message_id: messageId, telegram_id: a.who.tgId, ...(a.extra ?? {}),
  }, { source: SOURCE, dedupeKey: `${chatId}:${mediaGroupId ? `g${mediaGroupId}` : messageId}` });

  const now = (deps.now ?? Date.now)();
  let say = false;
  if (a.who.userId) {
    say = await claimCourseClosedHint(deps.db, a.who.userId, now);
  } else if (a.who.tgId) {
    const last = noAccountHintAt.get(a.who.tgId) ?? 0;
    say = now - last > COURSE_CLOSED_HINT_MS;
    if (say) {
      if (noAccountHintAt.size > 2000) noAccountHintAt.clear();
      noAccountHintAt.set(a.who.tgId, now);
    }
  }
  if (say) {
    try {
      await deps.send(chatId, courseClosedText(a.who.lang, closed.title), {
        message_thread_id: threadId, reply_to_message_id: messageId, allow_sending_without_reply: true,
      });
    } catch (_e) { /* the row is the record */ }
  }
  console.log("hw:group:course-closed-refused", JSON.stringify({
    path: a.path, user_id: a.who.userId, course_id: closed.courseId, chatId, threadId, messageId, said: say,
  }));
  return closed;
}

/**
 * A held picker post (hw_pending_posts) whose course is closed: consume it and say so. `showNote(html)` puts the
 * sentence on the post (the bot edits the picker, else replies). Resolves the closed course when refused (the caller
 * stops), null when the course is open. A post another tap / sweep consumed first is refused without a second row.
 */
export async function consumeClosedPending(
  deps: ClosedBotDeps,
  pending: { id: string; course_id: string | null; user_id: string | null; telegram_chat_id: unknown; first_message_id: unknown },
  path: CourseClosedPath,
  lang: string | null | undefined,
  showNote: (html: string) => Promise<void>,
): Promise<ClosedCourse | null> {
  const closed = await closedCourseFor(deps.db, { courseId: pending.course_id });
  if (!closed) return null;
  const { data: gone } = await deps.db.from("hw_pending_posts").update({ state: "expired" })
    .eq("id", pending.id).eq("state", "pending").select("id");
  if (!gone || !gone.length) return closed; // already consumed elsewhere: refuse, nothing more to record
  try { await showNote(courseClosedText(lang, closed.title, { html: true })); } catch (_e) { /* the row is the record */ }
  await recordCourseClosedRefusal(deps.db, path, pending.user_id ?? null, closed, {
    pending_id: pending.id, chat_id: Number(pending.telegram_chat_id) || null, message_id: Number(pending.first_message_id) || null,
  }, { source: SOURCE, dedupeKey: `pending:${pending.id}` });
  console.log("pk:course-closed-consumed", JSON.stringify({ pending_id: pending.id, path, course_id: closed.courseId }));
  return closed;
}
