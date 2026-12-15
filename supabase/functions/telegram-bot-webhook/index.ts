// Telegram bot webhook. Receives Updates from api.telegram.org via setWebhook.
// Verifies X-Telegram-Bot-Api-Secret-Token, then dispatches commands.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { chooseGuessLeaf, computeLeaves, displayStepNumber, pickIsHonorable, pickNextLeaf } from "./homework-routing.ts";
import { effectiveLeafGrades, summarizeHomework } from "./homework-stats.ts";
import { fanOutBroadcast } from "./broadcast-fanout.ts";
import { isContentError, isRecipientError, isTerminal, tgResult } from "../_shared/telegram-classify.ts";
import { sendTelegram, sendTelegramResult } from "../_shared/telegram-send.ts";
import { logHealth, logHealthOnce } from "../_shared/edge.ts";
import { taughtScope } from "./teacher-scope.ts";
import { botVoiceKey, recordGradeCardSkipped, recordGradeVoiceSkipped } from "../_shared/grade-card-signals.ts";
import {
  type AutoRegisterSource, isRealReply, isRegisteredHomeworkTopic, mergeCappedMedia, recordAutoRegisterFailed,
  recordCaptureFailed, recordCaptureSkipped, recordGuestWaitingForSales, recordPendingAppendDrop, SUBMISSION_MEDIA_CAP,
} from "./capture-signals.ts";
import {
  courseToken, findOwnHomeworkTopic, homeworkTopicGroupIds, type OtherCoursePath, otherCourseTask,
  type OwnHomeworkTopic, pickSubmissionModule, recordOtherCourseRefused,
} from "./capture-guard.ts";
import { redactJson, redactSecrets } from "../_shared/redact.ts";
import {
  checksAllGreen, ghAddLabel, ghClosePr, ghFetchChecks, ghFetchPr, ghMergePr,
  OPS_REPO, parseOpsCallback, verifyOpsPr,
} from "./ops-approve.ts";
import { likeEscape } from "../_shared/username.ts";
import { resolveGroupPoster } from "../_shared/group-poster-identity.ts";
import { hwLabel } from "../_shared/hw-label.ts";
import { continuePath, coursePath, lessonPath, sendStudentWatchMessage, studentWatchButton } from "./miniapp-buttons.ts";
import { editTeacherCard, sendHwTeacherDm, sendTeacherCard, teacherCardKeyboard, teacherStartGreeting } from "./teacher-ux.ts";
import { loadAssignmentLabels, loadHwLabel } from "../_shared/hw-label-load.ts";
import {
  breakdownScopeLine, gradingHeader, hwTeacherBody, moduleCourseMark, thenWho, withLabelLine, withWho,
} from "./hw-labels.ts";
import { loadGroupRanking, loadWeeklyStar } from "../_shared/group-rank.ts";
import { boardLines, cardRankBit, statsRankLines } from "./rank-views.ts";
// UX quick wins #2/#7/#8/#9/#13/#14 (2026-09-30): each lives in its own module; index.ts only calls them.
import { botCall, flagSig, liveFresh, resetChatCommands, syncMenuLive } from "./menu-button.ts";
import { runMenuSweepTick, scheduleMenuSweepTick } from "./menu-sweep.ts";
// 🎓/👨‍🏫 student mode / teacher mode for a teacher-and-student user (owner request 2026-12-01)
import {
  dualChatMode, forgetDualUser, isDual, isDualChat, isSelfGrade, loadDualState, MODE_COPY, modeButtonToCommand, modeForCommand,
  personaFor, rememberDualChat, selfGradeText, withModeSwitchRow, writeBotMode, type BotMode,
} from "./role-mode.ts";
import { handleNotToday } from "./reminder-snooze.ts";
import { typedIntent, looksLikeProblem, isEscapeWord } from "./typed-intents.ts";
import { clip, deepWellFormed } from "../_shared/text-safe.ts";
import { captureIgReply, IG_CALLBACK, igCopy, startIgFlow } from "./ig-handle.ts";
import { cancelSupport, captureSupport, markSolved, parseSupportCallback, startAdminReply, startSupport, SUPPORT_CANCEL } from "./support.ts";
import { handleSupportAgentCallback } from "./support-agent.ts";
import { handleInboxCallback, sendInboxSummary } from "./support-inbox-bot.ts";
import { parseInboxCallback } from "../_shared/support-inbox.ts";
import { parseTqCallback, TQ_BUTTON } from "../_shared/teacher-questions.ts";
import { captureTqAnswer, handleTqCallback, sendTqSummary, TQ_ANSWER_STATE } from "./teacher-questions-bot.ts";
import { handleQaCallback, parseQaCallback } from "./question-assist-bot.ts";
import { langChooserKeyboard, parseProfAction, profileRows, profileWebCells, showProfileView } from "./profile-tabs.ts";
import { sendStudentWelcome } from "./student-welcome.ts";
import { renderCourseWelcome } from "./course-welcome.ts";
import {
  type DueRow, handleJoinWithoutProfile, type Membership, onboardDecision, type OnboardOutcome, type ProbeOutcome,
  recordStartRefused, runStartJoinReconcile, type TgUser,
} from "./start-join.ts";
import {
  bonusLocked, bonusRows, type BonusItem, kanalEntries, kanalMissing, kanalRows, LINKS_COPY, parseBonusCourses,
} from "./links-menu.ts";
import {
  autoAddTopicCandidate, type CourseMeta, courseScopeIds, groupForTaskCourse, loadAutoAddCourseIds,
  loadSecondaryCourseGroups, loadStudentCourseGroups, pickCaptureGroup, type StudentCourseGroups, taskScopeIds,
} from "./multi-course.ts";
import {
  assignmentsNeedingCourse, buildTeacherScope, inTeacherScope, type ScopeSecondaryRow, scopeSubmissions, submissionGroupOf,
  type TeacherScope,
} from "./teacher-course-scope.ts";
import {
  bellCallback, hourPickerKeyboard, parseBellTarget, parseReminderHour, parseTimezone, saveBotSetting, tzPickerKeyboard,
} from "./bot-settings.ts";
import {
  messageIdOf, notANumberText, parseStrictScore, replacedSessionNotice, replyElsewhereText, replyMidOf, replyPointsElsewhere,
} from "./grading-guard.ts";
import { cancelVoiceRequests, onBridgeVoice, onVoicePick, remainingLine, type VoiceBridgeDeps } from "./voice-bridge.ts";
import { normalizeVoiceState, restoreVoiceRequest, type VoiceRequest } from "../_shared/voice-requests.ts";
import { createDailyTasks } from "./daily-tasks.ts";
import { DAILY_COPY } from "../_shared/daily-task-render.ts";
import { ENROLLMENT_LIMIT_SELECT, effectiveModuleLimitOf } from "../_shared/module-limit.ts";
import { createWeekApproval } from "./week-approval.ts";
import {
  type Locale as TaskLocale, parseTaskCardCb, refusalText, renderTaskCard, TASK_BODY_STATE,
  TASK_BODY_TTL_MS, taskCardTexts,
} from "./task-cards.ts";
import { consumeClosedPending, type ClosedBotDeps, refuseClosedTask, refuseClosedTopicPost } from "./course-closed-bot.ts";
import { closedCourseFor, courseClosedText } from "../_shared/course-closed.ts";
import { isStaffProfile, linkedOne } from "./staff-link.ts";
import {
  classifyChatMember, gateFor, type GatedConfig, type GatedDeps, missingUpdates, onJoinRequest, onSelfJoin, parseConfig,
  recheck, type TgResult, withRequiredUpdates,
} from "./gated-channel.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-telegram-bot-api-secret-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type Locale = "uz" | "ru" | "en";

function normLocale(code?: string | null): Locale {
  const l = (code || "").toLowerCase().slice(0, 2);
  if (l === "ru") return "ru";
  if (l === "en") return "en";
  return "uz";
}

// Default fallbacks if the platform_settings row is missing or a locale field is empty.
const DEFAULT_ENROLL_FORM_URL = "https://forms.gle/o8Dcx1tA8ZBeGk6t9";
const DEFAULT_ENROLL_MESSAGE: Record<Locale, string> = {
  uz: "Sizning ma'lumotingiz platformaga kiritilmagan ko'rinadi. Pastdagi tugmani bosib, ma'lumotingiz qoldiring va sizga 24 soat ichida platformaga dostup beriladi",
  ru: "Похоже, вашей информации нет на платформе. Нажмите кнопку ниже, оставьте свои данные — доступ будет открыт в течение 24 часов",
  en: "Your information doesn't appear to be on the platform. Tap the button below, leave your details, and you'll get access within 24 hours",
};
const DEFAULT_ENROLL_BUTTON: Record<Locale, string> = {
  uz: "📝 Formani to'ldirish",
  ru: "📝 Заполнить форму",
  en: "📝 Fill out the form",
};

async function getEnrollmentSettings(admin: any, locale: Locale): Promise<{ message: string; buttonLabel: string; formUrl: string }> {
  try {
    const { data } = await admin
      .from("platform_settings")
      .select("value")
      .eq("key", "telegram_enrollment")
      .maybeSingle();
    const v = (data?.value || {}) as any;
    const formUrl = (typeof v.form_url === "string" && v.form_url.trim()) || DEFAULT_ENROLL_FORM_URL;
    const message = (v.message?.[locale] && String(v.message[locale]).trim()) || DEFAULT_ENROLL_MESSAGE[locale];
    const buttonLabel = (v.button_label?.[locale] && String(v.button_label[locale]).trim()) || DEFAULT_ENROLL_BUTTON[locale];
    return { message, buttonLabel, formUrl };
  } catch (_e) {
    return {
      message: DEFAULT_ENROLL_MESSAGE[locale],
      buttonLabel: DEFAULT_ENROLL_BUTTON[locale],
      formUrl: DEFAULT_ENROLL_FORM_URL,
    };
  }
}

// Homework capture config (platform_settings key 'homework_capture'):
//   {"mode":"auto"}  (DEFAULT) — auto-synthesize a submission from any qualifying media post in the
//     homework topic. Frictionless; catches direct posts. Today's behavior.
//   {"mode":"require_intent","course_ids":[...]} — ENFORCE the bot flow for students in the listed
//     courses (empty/omitted list = ALL courses): only posts made AFTER /vazifalar → 📤 Topshirish
//     count; un-initiated posts get a one-time hint and are NOT captured (no submission, no teacher
//     ping). Kills question/chat false-positives. Scoped so e.g. only 5.0 is affected, not finished 4.0.
//   {"mode":"picker","course_ids":[...]} — ASK, THEN GUESS: a media post is held in hw_pending_posts
//     and the bot replies in-thread with module→task inline buttons (owner-locked). On pick the
//     submission is created for the chosen task; if the student ignores it (~10 min) the smart
//     auto-tag fallback files it anyway — work is never lost. Explicit /vazifalar intents bypass
//     the picker entirely (the student already chose).
//   "auto_register": true — an UNKNOWN Telegram member posting valid homework media in a
//     registered homework topic is auto-registered as a PROVISIONAL student (name/username/id
//     taken from their Telegram profile — no form to fill) and their work is accepted normally.
//     Existing platform students matched by username just gain their telegram_id — their
//     account type is NEVER touched.
//   "auto_register_paid_course_ids": [<course>] — the module LADDER (owner's rule, 2026-10-01). For a
//     course in this list, an auto-registered member is NOT trial-locked: their account is a normal one
//     and what they may watch is decided by their group's tier (course_tiers.module_limit — limit 1 =
//     the first module only, raised a step at a time in Admin → Kurslar → Tariflar). Outside the list,
//     and whenever the group's tier does not actually BOUND access, the account stays 'provisional'
//     (no video at all) exactly as before — so this can never hand out a whole course by accident.
// Missing/malformed row ⇒ auto, so deploying this code changes nothing until the flag is flipped.
async function getHomeworkCaptureConfig(admin: any): Promise<{ mode: "auto" | "require_intent" | "picker"; courseIds: string[]; autoRegister: boolean; paidCourseIds: string[] }> {
  try {
    const { data } = await admin.from("platform_settings").select("value").eq("key", "homework_capture").maybeSingle();
    const v = (data?.value as any) || {};
    const mode = v.mode === "require_intent" ? "require_intent" : (v.mode === "picker" ? "picker" : "auto");
    const courseIds = Array.isArray(v.course_ids) ? v.course_ids.filter((x: any) => typeof x === "string") : [];
    const paidCourseIds = Array.isArray(v.auto_register_paid_course_ids)
      ? v.auto_register_paid_course_ids.filter((x: any) => typeof x === "string")
      : [];
    return { mode, courseIds, autoRegister: v.auto_register === true, paidCourseIds };
  } catch (_e) {
    return { mode: "auto", courseIds: [], autoRegister: false, paidCourseIds: [] };
  }
}

/**
 * The module ladder: how many modules an auto-registered member of `grp` may watch, or null when they
 * must stay trial-locked ('provisional', no video). Both conditions must hold, and either one failing
 * falls back to the old, safe behaviour:
 *   1. the group's course is listed in homework_capture.auto_register_paid_course_ids, and
 *   2. the group carries a tier whose module_limit actually BOUNDS access (a positive number).
 * A tier with module_limit NULL means "every module", so it is deliberately NOT accepted here: an
 * unbounded group can never turn a Telegram group member into a full-access student.
 */
async function autoRegisterLadderLimit(
  admin: any,
  grp: { id: string; course_id: string },
  paidCourseIds: string[],
): Promise<number | null> {
  try {
    if (!grp.course_id || !paidCourseIds.includes(grp.course_id)) return null;
    const { data: g } = await admin.from("groups").select("tier_id").eq("id", grp.id).maybeSingle();
    const tierId = (g as any)?.tier_id;
    if (!tierId) return null;
    const { data: ti } = await admin.from("course_tiers").select("module_limit").eq("id", tierId).maybeSingle();
    const lim = (ti as any)?.module_limit;
    return typeof lim === "number" && lim > 0 ? lim : null;
  } catch (_e) {
    return null; // never widen access on a read failure
  }
}

const T = {
  uz: {
    expired: "Kirish havolasining muddati tugagan. Saytga qaytib qaytadan urinib ko'ring.",
    notRegistered:
      "Sizning Telegram hisobingiz hali ro'yxatdan o'tmagan. Ro'yxatdan o'tish uchun quyidagi formani to'ldiring.",
    fillForm: "📝 Formani to'ldirish",
    myidResponse: (id: number) =>
      `Sizning Telegram ID: <code>${id}</code>\n\nUshbu raqamni adminga yuboring.`,
    notEnrolled: (u: string) =>
      `Sizning <b>@${u}</b> akkauntingiz hali ro'yxatdan o'tmagan. Yordam uchun adminga murojaat qiling.`,
    contactAdmin: "💬 Admin bilan bog'lanish",
    noUsername:
      "Telegram'da @username o'rnatishingiz kerak. Settings → Username. Keyin qaytadan urinib ko'ring.",
    howTo: "❓ Qanday qilish kerak?",
    success: "✅ Siz muvaffaqiyatli saytga kirdingiz. Endi saytga qaytib yoki shu telegram orqali darsliklarni ko'rishingiz mumkin.",
    backToSite: "Saytga qaytish →",
    welcome: (n: string) =>
      `Xush kelibsiz, ${n}! Kursimizga qo'shilganingiz uchun rahmat. Quyidagi tugmalar orqali boshlashingiz mumkin:`,
    btnFirstLesson: "📚 Darsni Ko'rish",
    btnCourse: "📋 Kurs sahifasi",
    btnHelp: "💬 Yordam",
    streakReply: (s: number, w: number, p: number) =>
      `🏆 G'alabangiz: <b>${s}</b> kun ketma-ket\n⏱ Bu hafta: <b>${w}</b> daqiqa\n📈 Kurs: <b>${p}%</b>`,
    nextLesson: "Keyingi dars sizni kutmoqda 👇",
    coursePage: "Kurs sahifasi 👇",
    certNotYet: "Sertifikatni kursni tugatgach yuboraman.",
    certReady: "Sertifikat tayyor! Yuklab oling 👇",
    helpReply: "Savollaringiz bo'lsa, biz bilan bog'laning:",
    chooseLang: "Tilni tanlang:",
    langSet: "Til o'zgartirildi ✅",
    noProfile: "Akkauntingiz topilmadi. Avval saytda ro'yxatdan o'tishingiz kerak.",
    nmNotMember: "Bu bot faqat AI Creators talabalari uchun.",
    // appended to the DM refusal only (the group-button toast keeps nmNotMember alone): plain text, no link, no keyboard
    nmNotMemberHint: "Agar guruhga endi qo'shilgan bo'lsangiz, bir necha daqiqadan keyin /start ni qayta bosing.",
    // lead-in of the welcome a member gets when the BOT finds them (join / reconciler) after an earlier refusal
    nmJoinedLeadIn: "✅ Guruhga qo'shilganingizni ko'rdik — endi botdan foydalanishingiz mumkin.",
    nmWaitForSales: "Siz guruhdasiz ✅\n\nHisobingiz hali ochilmagan. Administrator sizni ro'yxatga qo'shgandan keyin bot avtomatik ishga tushadi va darslaringiz ochiladi.\n\nIltimos, kutib turing — hech narsa qilish shart emas.",
    nmWelcome: (name: string) => `👋 <b>${name}</b>, xush kelibsiz! Akkountingiz yaratildi (sinov hisobi) — vazifalaringiz qabul qilinadi, ball va statistika yuritiladi. Darsliklar to'liq to'lovdan so'ng ochiladi. Quyidagi menyudan foydalaning 👇`,
    // The ladder welcome (onboarding "starter kit"): sent to a Challenge member whose modules are open
    // by tier, so it must NOT repeat nmWelcome's "lessons unlock after full payment" — that is false for
    // them. Every button and number here is real: see the module ladder (migration 20261001075500). Since
    // 2026-10-08 (owner) only lessons + homework ADD to the rating (platform_settings.rating_mode, migration
    // 20261008084500; points earned before stay): the extra tasks, Instagram, questions/answers, chat and group
    // media pay nothing, so they are not mentioned here.
    // `course` = the course title, HTML-escaped by the caller (was hard-coded "AI CREATORS CHALLENGE 6.0" until
    // 2026-11-29, so every 7.0 and CLAUDE STUDIO newcomer was welcomed to 6.0).
    nmWelcomeChallenge: (name: string, open: number, course: string) =>
      `🎉 <b>${name}</b>, <b>${course}</b>ga xush kelibsiz!\n\n` +
      `Hisobingiz ochildi. Quyida 4 ta muhim narsa — bir daqiqada o'qib chiqing.\n\n` +
      `<b>1) Darslar 📚</b>\n` +
      `Hozir ${open === 1 ? "<b>1-modul</b>" : `<b>1–${open}-modullar</b>`} ochiq — «📚 Davom etish» tugmasini bosing. Keyingi modullar har hafta navbati bilan ochiladi.\n\n` +
      `<b>2) Ismingizni to'g'rilang ✏️</b>\n` +
      `/profil → «✏️ Ismni o'zgartirish». Reyting va sertifikatda aynan shu ism chiqadi.\n\n` +
      `<b>3) Ball jadvali ⭐️</b>\n` +
      `Reytingga ball faqat darslar va uyga vazifalardan qo'shiladi:\n` +
      `• Dars tugatish — <b>+20</b>\n` +
      `• Uyga vazifa topshirish — <b>+15</b> (guruhdagi «UYGA VAZIFA» mavzusiga yuboring)\n` +
      `• Vazifaga 9–10 baho — <b>+25</b>\n` +
      `Eng muhimi — darslarni ko'ring va uyga vazifani sifatli bajaring 💪\n\n` +
      `<b>4) Reytingni ko'rish 📊</b>\n` +
      `/profil → «📊 Statistika» — o'z ballaringiz, «👥 Guruh reytingi» — guruhingizdagi o'rningiz.\n\n` +
      `Savol bo'lsa — «❓ Yordam». Omad! 🚀`,
    noNextLesson: "Yangi dars yo'q. Keyinroq qayta urinib ko'ring.",
    noCourse: "Kurs topilmadi.",
    kbDavom: "📚 Davom etish",
    kbStreak: "📊 Statistikam",
    kbCert: "📋 Kurs Modullari",
    kbHomework: "📝 Mening vazifalarim",
    kbLang: "🌐 Til",
    kbHelp: "❓ Yordam",
    kbBonus: "🎁 Bonus darslar",
    kbCourseTg: "📣 Kurs Telegrami",
    kbHint: "👇 Quyidagi tugmalardan foydalaning",
    kbStreakOld: "📊 Statistikam",
    kbCertOld: "🎓 Sertifikat",
    statsTitle: "📊 <b>Statistikam</b>",
    statsLevel: (level: number, xp: number, toNext: string) => `⭐ Daraja: <b>${level}</b> · ⚡${xp} XP${toNext ? `\n${toNext}` : ""}`,
    statsPoints: (xp: number) => `⚡ Reyting ballari: <b>${xp}</b>`,
    statsLessons: (d: number, tot: number, watch: string) => `📚 Darslar: <b>${d}/${tot}</b>${watch ? ` · ${watch} jami` : ""}\n${bar(d, tot)}`,
    statsStreak: (cur: number, best: number, barStr: string, next: number | null, atMilestone: boolean) => `🔥 <b>${cur} kunlik streak</b>${atMilestone ? " 🎉 yangi bosqich!" : ""} · rekord: ${best}\n${barStr}${next ? ` → ${next} kun` : " 🏆 eng yuqori!"}`,
    statsStreakNone: "🔥 Streak: hali boshlanmadi",
    statsStreakBroken: (best: number) => `🔥 Streak uzildi — rekordingiz: <b>${best}</b> kun. Bugun yangi streak boshlang! 💪`,
    statsFreezes: (n: number) => `❄️ Streak himoyasi: <b>${n}</b> ta muzlatish (bir kun o'tkazsangiz, streak saqlanadi)`,
    statsDailyGoal: (d: number, tar: number, ok: boolean) => `🎯 Bugungi maqsad: <b>${d}/${tar}</b>${ok ? " ✅" : ""}\n${bar(d, tar)}`,
    statsHomework: (sub: number, totalLeaves: number, scored: number) => `📝 Uy vazifalari: <b>${sub}/${totalLeaves}</b>${scored ? ` (${scored} ta baholangan)` : ""}\n${bar(sub, totalLeaves)}`,
    statsHomeworkPoints: (earned: number, maxTotal: number) => `📈 Vazifa ballari: <b>${earned}/${maxTotal}</b>`,
    statsHomeworkNone: "📝 Uy vazifalari: hali topshirilmadi",
    statsGroupTitle: "🏆 <b>Guruh reytingi</b>",
    statsGroupRow: (rankLabel: string, name: string, score: number) => `${rankLabel} ${name} — ⚡${score}`,
    statsGroupRowMe: (rankLabel: string, score: number) => `<b>${rankLabel} 👉 Siz — ⚡${score}</b>`,
    statsGroupSummary: (rank: number, total: number, gap: string) => `📊 Guruhdagi o'rningiz: <b>${rank}/${total}</b>${gap}`,
    statsStar: (name: string) => `⭐ Hafta yulduzi: <b>${name}</b>`,
    statsStarMe: "⭐ <b>Bu hafta siz guruh yulduzisiz!</b> 🎉",
    statsGroupGap: (nextRank: number, gap: number) => ` · ${nextRank}-o'ringa ${gap} XP qoldi`,
    statsBadges: (e: number, tot: number) => `🏅 Nishonlar: <b>${e}/${tot}</b>`,
    statsBadgesShowcase: (icons: string, earned: number, total: number) => `🏅 Nishonlar: <b>${earned}/${total}</b>${icons ? `\n${icons}` : ""}`,
    statsNextBadge: (name: string, desc: string) => `🔒 Keyingi nishon: <b>${name}</b>${desc ? ` — ${desc}` : ""}`,
    statsBadgesAllDone: "🏅 Barcha nishonlar yig'ildi! 🎉",
    statsCta: (met: boolean) => met ? `✨ Zo'r! Bugun maqsadga yetdingiz — streakni saqlab qoldingiz! 🔥` : `👉 Bugun 1 ta dars ko'ring — streakni saqlang va keyingi darajaga yaqinlashing!`,
    btnSiteOpen: "📖 Saytda batafsil",
    hwTitle: "📝 <b>Mening vazifalarim</b>",
    hwEmpty: "Hozircha vazifalar yo'q.",
    hwStatusNotStarted: "📝 boshlanmadi",
    hwStatusSubmitted: "📤 topshirilgan, baholashni kuting",
    hwStatusScored: (s: number, m: number) => `✅ baholandi: ${s}/${m}`,
    btnHwSite: "📝 Saytda topshirish",
    settingsTitle: "⚙️ Bildirishnoma sozlamalari",
    settingsBell: (on: boolean) => `🔔 Kunlik eslatma: ${on ? "YOQILGAN" : "O'CHIRILGAN"}`,
    settingsTime: (t: string) => `⏰ Eslatma vaqti: ${t}`,
    settingsTz: (tz: string) => `🌍 Vaqt zonasi: ${tz}`,
    settingsDisableAll: "❌ Barcha bildirishnomalarni o'chirish",
    settingsPickHour: "Eslatma soatini tanlang (08:00–22:00):",
    settingsPickTz: "Vaqt zonasini tanlang:",
    settingsBellOn: "✅ Eslatmalar yoqildi",
    settingsBellOff: "🔕 Eslatmalar o'chirildi",
    settingsTimeSet: (t: string) => `⏰ Eslatma vaqti: ${t}`,
    settingsTzSet: (tz: string) => `🌍 Vaqt zonasi: ${tz}`,
    settingsAllOff: "🔕 Barcha bildirishnomalar o'chirildi",
    settingsHourOutOfRange: "Eslatmalar faqat 08:00–22:00 oralig'ida yuboriladi — shu oraliqdan soat tanlang",
    settingsNotOffered: "Bu variant endi mavjud emas — ro'yxatdan qayta tanlang",
    settingsSaveFailed: "❌ Saqlanmadi — birozdan keyin qayta urinib ko'ring",
    back: "← Orqaga",
    // Admin panel
    adminKbAnalytics: "📊 Statistika",
    adminKbBroadcast: "📣 Ommaviy xabar",
    adminKbClaude: "🤖 Claude Code",
    ccPrompt: "✍️ Claude Code bajaradigan vazifani yozing (bitta xabar).\nBekor qilish: /cancel",
    ccQueuedOnline: "⚙️ Qabul qilindi — Claude Code ishlayapti. Natija shu yerga keladi.",
    ccQueuedOffline: (n: number) => `⚠️ Noutbuk hozir o'chiq. Vazifa navbatga qo'yildi (navbatda ${n} ta) — noutbuk yoqilganda bajariladi.`,
    ccCancelled: "Bekor qilindi 👍",
    ccDenied: "⛔ Bu funksiya faqat platforma egasi uchun.",
    astGroupsHint: "👇 Guruh bo'yicha batafsil:",
    astBack: "← Umumiy",
    astRefresh: "🔄 Yangilash",
    adminHw7d: "7 kunda topshirilgan vazifalar",
    adminHwPending: "Baholanmagan vazifalar",
    adminKbInactive3: "😴 3 kun faolsiz",
    adminKbInactive7: "💤 7 kun faolsiz",
    adminKbNever: "🚫 Hech qachon kirmagan",
    adminKbNew: "🆕 Yangi talabalar",
    adminKbTickets: "🆘 Murojaatlar",
    adminKbStudentMode: "👤 Talaba rejimi",
    adminAnalyticsTitle: "📊 <b>Platforma analitikasi</b>",
    adminLine: (label: string, val: string | number) => `${label}: <b>${val}</b>`,
    adminTotalStudents: "Jami talabalar",
    adminLoggedOnce: "Kamida bir marta kirgan",
    adminNeverLogged: "Hech qachon kirmagan",
    adminActive7d: "7 kunda faol",
    adminInactive3d: "3+ kun faolsiz",
    adminInactive7d: "7+ kun faolsiz",
    adminNew7d: "Oxirgi 7 kunda qo'shilgan",
    adminCompletions7d: "7 kunda tugatilgan darslar",
    adminCsvCaption: (kind: string, n: number) => `📎 ${kind}: ${n} ta talaba`,
    adminCsvEmpty: (kind: string) => `✅ ${kind}: hech kim yo'q`,
    adminInactive3Title: "3+ kun faolsiz talabalar",
    adminInactive7Title: "7+ kun faolsiz talabalar",
    adminNeverTitle: "Hech qachon kirmagan talabalar",
    adminNewTitle: "Oxirgi 7 kunda qo'shilgan talabalar",
    adminStudentModeOn: "Talaba rejimi yoqildi. Admin paneli uchun /admin yozing.",
    adminBackToAdmin: "Admin paneli",
    // Teacher panel
    tKbStats: "📊 Guruh statistikasi",
    tKbStudents: "👥 Mening talabalarim",
    tKbInactive: "😴 Faolsizlar",
    tKbTop: "🏆 TOP talabalar",
    tKbBroadcast: "📣 Guruhga xabar",
    tKbSettings: "⚙️ Sozlamalar",
    tKbSwitchGroup: "🔄 Guruhni almashtirish",
    tKbHomework: "📚 Vazifalar",
    tKbGrade: "📝 Baholash",
    tKbGraded: "👥 Talabalar",
    rosterTitle: "👥 <b>Talabalar</b>\nTalabani tanlang:",
    rosterEmpty: "Guruhda talaba topilmadi.",
    rosterStudentRow: (name: string, n: number) => `${name} · ${n}`,
    studentModulesTitle: (name: string) => `👤 <b>${csvEscapeHtml(name)}</b>\n\nModul bo'yicha topshiriqlar:`,
    studentModulesEmpty: "Bu talaba hali hech narsa topshirmagan.",
    moduleRowBtn: (mn: number, count: number, scores: string) => `📦 ${mn}-modul — ${count} topshirildi · ${scores}`,
    backToRoster: "↩️ Talabalar ro'yxati",
    scorePending: "⏳",
    thmTitle: "📝 <b>Modullar bo'yicha vazifalar</b>\nModulni tanlang:",
    thmEmpty: "Sizga hali kurs va guruh biriktirilmagan.",
    thmOtherCourse: "ℹ️ Bu modul tanlangan guruh kursiga tegishli emas. /modulvazifalar ni qayta oching.",
    thmModuleRow: (pos: number, title: string, sub: number, total: number) =>
      clip(`📦 ${pos}-modul · ${title} — ✅ ${sub}/${total}`, 60),
    thmSubmittedTitle: (pos: number, title: string) =>
      `✅ <b>${pos}-modul — ${csvEscapeHtml(title)}</b>\nTopshirganlar:`,
    thmMissingTitle: (pos: number, title: string) =>
      `❌ <b>${pos}-modul — ${csvEscapeHtml(title)}</b>\nTopshirmaganlar:`,
    thmNoneSubmitted: "Hech kim topshirmagan.",
    thmNoneMissing: "🎉 Hammasi topshirgan.",
    thmBackToList: "↩️ Modullar ro'yxati",
    thmStudentLine: (handle: string, name: string) =>
      `• ${handle ? `@${handle}` : ""}${handle && name ? ` (${name})` : name}`.trim(),
    tKbHealth: "🩺 Guruh holati",
    tHealthOpenSite: "🌐 Saytda batafsil",
    tHealthEmpty: "Sizga hali guruh biriktirilmagan.",
    tHealthLine: (gn: string, logged: number, active: number, never: number, total: number, pct: number) =>
      `📊 <b>${csvEscapeHtml(gn)}</b>\n✅ Kirgan: <b>${logged}/${active}</b> (${pct}%)\n🚫 Hech qachon kirmagan: <b>${never}</b>\n👥 Faol talabalar: <b>${active}</b>\n📦 Jami (arxiv bilan): <b>${total}</b>`,
    teacherPanel: "👩‍🏫 O'qituvchi paneli",
    teacherNoGroups: "Sizga hali guruh biriktirilmagan. Admin bilan bog'laning.",
    teacherBroadcastPrompt: "Guruhingizga yubormoqchi bo'lgan xabarni yozing (300 belgigacha). Bekor qilish uchun /cancel.",
    // Real delivery count (Telegram's `ok`), not "attempted" — see handleTeacherSession.
    teacherBroadcastSent: (gn: string, sent: number, failed: number, total: number) =>
      `${failed ? "⚠️" : "✅"} <b>${csvEscapeHtml(gn)}</b> — xabar natijasi\n` +
      `Yuborildi: <b>${sent}</b> / yetib bormadi: <b>${failed}</b> (jami ${total})` +
      (failed ? `\n\n<i>Odatda sabab: talaba botda Start bosmagan yoki botni bloklagan. Ularga guruhda yozib qo'ying.</i>` : ""),
    teacherBroadcastEmpty: "Guruhingizda talaba yo'q.",
    teacherBroadcastTooLong: "Xabar 300 belgidan oshmasligi kerak.",
    teacherBroadcastRate: "Soatiga 1 ta xabar yuborish mumkin. Iltimos keyinroq urinib ko'ring.",
    teacherCancelled: "Bekor qilindi.",
    teacherFromTeacher: (n: string) => `📣 <b>O'qituvchidan xabar — ${n}</b>\n\n`,
    gradePending: "📝 <b>Baholash kutmoqda</b>",
    gradeNoneP: "Hozircha baholash uchun vazifa yo'q.",
    gradeListItem: (i: number, name: string, title: string, when: string) => `${i}. <b>${name}</b>\n   ${title} · ${when}`,
    gradeOpenBtn: "Ochish",
    tPickGroup: "📚 Qaysi guruh uchun?",
    tActiveGroup: (n: string) => `📌 Faol guruh: <b>${csvEscapeHtml(n)}</b>\n<i>Boshqa guruhga o'tish: /guruh</i>`,
    tGroupSwitched: (n: string) => `✅ Faol guruh: <b>${csvEscapeHtml(n)}</b>`,
    gradedRecent: "📑 <b>So'nggi baholar</b>",
    gradedNone: "Hali baholangan vazifa yo'q.",
    gradedItem: (i: number, name: string, title: string, sc: number, mx: number) => `${i}. <b>${name}</b> — ${title} · <b>${sc}/${mx}</b>`,
    gradeAskScore: (max: number) => `Baho kiriting (0–${max}):`,
    gradeAskComment: "Izoh yozing yoki 🎤 ovozli xabar yuboring (yoki /skip):",
    gradeVoiceNote: "🎧 O'qituvchidan ovozli izoh:",
    // Mini App → bot voice-feedback bridge (Telegram's webview blocks the mic, so the teacher records here).
    gvExpired: "⌛ Ovozli izoh so'rovi muddati tugagan, shuning uchun bu ovoz saqlanmadi. Mini ilovada «Telegramda ovoz yozish» tugmasini qayta bosing va ovozni qayta yuboring.",
    gvNeedVoice: "🎤 Ovozli xabar yuboring (yoki /cancel).",
    gvSaved: (student: string, delivered: boolean) => delivered
      ? `✅ Ovozli izoh saqlandi va yuborildi: <b>${student}</b>`
      : `✅ Ovozli izoh saqlandi: <b>${student}</b>\nTelegramda yetkazib bo'lmadi — talaba uni ilovada tinglaydi.`,
    gradeBadScore: (max: number) => `Bal 0–${max} oralig'ida bo'lishi kerak.`,
    gradeSaved: (sc: number, mx: number) => `✅ Saqlandi: ${sc}/${mx}. Talaba xabardor qilindi.`,
    gradeStudentDM: (title: string, sc: number, mx: number, fb: string, xp?: number) =>
      `🎉 Vazifangiz baholandi!\n\n📝 <b>${title}</b>\nBaho: <b>${sc}/${mx}</b>${xp ? `\n⚡ +${xp} XP` : ""}${fb ? `\nIzoh: ${fb}` : ""}`,
    gradeCancelled: "Bekor qilindi.",
    gradeNotFound: "Vazifa topilmadi.",
    gradePickStudent: "📝 <b>Talabani tanlang:</b>",
    gradePickGroup: "📝 <b>Qaysi guruhni baholaysiz?</b>",
    gradeAllGroupsBtn: (n: number) => `🌐 Hammasi (${n})`,
    gradePendingPickers: (n: number) => `⏳ ${n} ta talaba vazifa tanlamoqda — birozdan so'ng avtomatik qo'shiladi.`,
    retagBtn: "✏️ Vazifani o'zgartirish",
    retagPickModule: "✏️ Qaysi modulga o'tkazamiz?",
    retagPickTask: (m: string) => `✏️ ${m} — qaysi vazifa?`,
    retagDone: (lbl: string) => `✅ O'tkazildi: <b>${lbl}</b>. Endi baho qo'yishingiz mumkin.`,
    retagGraded: "Baholangan ishni o'zgartirib bo'lmaydi",
    retagTargetGraded: "U vazifada allaqachon baholangan ish bor",
    retagSame: "Bu o'sha vazifaning o'zi",
    retagNoTasks: "Bu modulda faol vazifa yo'q.",
    retagStudentNote: (lbl: string) => `✏️ O'qituvchi topshirig'ingizni <b>${lbl}</b> vazifasiga o'tkazdi. Ball va tarix saqlanadi.`,
    pkAsk: "📋 Bu qaysi vazifa? Quyidan tanlang.\n<i>Tanlamasangiz ham qabul qilinadi — 10 daqiqadan so'ng avtomatik belgilanadi.</i>",
    pkRemind: "☝️ Rasm/videongiz qabul qilindi. Iltimos, bu qaysi vazifa ekanini tanlang 👇",
    pkAskTask: (m: string) => `📋 ${m} — qaysi vazifa?`,
    pkBack: "⬅️ Modullar",
    pkDone: (lbl: string) => `✅ ${lbl} qabul qilindi`,
    pkNotYours: "Bu boshqa talabaning topshirig'i 🙂",
    pkExpired: "Muddati o'tgan — vazifa avtomatik belgilangan.",
    pkGradedAlready: "Bu vazifa allaqachon baholangan. Boshqasini tanlang.",
    pkTierLocked: "Bu modul sizning tarifingizda yopiq.",
    pkWrongTopic: (url: string) => `⚠️ Bu boshqa guruh topigi. Vazifangizni o'z guruhingiz topigiga yuboring: ${url}`,
    pkResubAsk: (lbl: string, sc: number, mx: number) => `⚠️ ${lbl} allaqachon baholangan: <b>${sc}/${mx}</b>.\nQayta topshirsangiz, eski baho bekor qilinadi va o'qituvchi qaytadan baholaydi.`,
    pkResubYes: "🔄 Ha, qayta topshirish",
    pkDoneMsg: (lbl: string) => `✅ <b>${lbl}</b> qabul qilindi — o'qituvchi tekshiradi.`,
    pkPrevGrade: (sc: number, mx: number) => `📊 Oldingi baho: <b>${sc}/${mx}</b>`,
    pkExistingAsk: (lbl: string, n: number, gradeLine: string) => `📎 <b>${lbl}</b> — bu vazifaga allaqachon topshirilgan (${n} ta fayl).${gradeLine}\nNima qilamiz?`,
    pkAddFiles: "➕ Fayl qo'shish (avvalgisiga)",
    pkAppended: (lbl: string, n: number) => `✅ <b>${lbl}</b> — fayl qo'shildi (jami ${n} ta).`,
    pkCapDropped: (n: number) => `⚠️ ${n} ta fayl qo'shilmadi: bitta vazifaga jami ${SUBMISSION_MEDIA_CAP} tagacha fayl qabul qilinadi.`,
    pkAutoResubAsk: (lbl: string, sc: number, mx: number) => `⏳ Vazifa tanlanmadi. <b>${lbl}</b> allaqachon baholangan: <b>${sc}/${mx}</b>.
Bu uning yangi varianti bo'lsa — «🔄 Ha, qayta topshirish» ni bosing (eski baho bekor qilinadi). Boshqa vazifa bo'lsa — «📋 Boshqa vazifa» ni bosing.
<i>15 daqiqada tanlanmasa, bu post hech qaysi vazifaga qo'shilmaydi.</i>`,
    pkPickOther: "📋 Boshqa vazifa",
    pkAutoNotFiledGraded: (lbl: string) => `ℹ️ Bu post hech qaysi vazifaga qo'shilmadi: <b>${lbl}</b> allaqachon baholangan. Qayta topshirish uchun postni qayta yuboring va vazifani tanlang.`,
    pkAutoNotFiledLocked: "ℹ️ Bu post hech qaysi vazifaga qo'shilmadi: bu modul hali siz uchun ochilmagan. Ochiq moduldagi vazifa bo'lsa, postni qayta yuboring va vazifani tanlang.",
    pkWelcome: (name: string) => `👋 <b>${name}</b>, siz AI Creators platformasiga qo'shildingiz (sinov hisobi). Vazifalaringiz qabul qilinadi, ball va statistika yuritiladi. Darsliklar to'liq to'lovdan so'ng ochiladi — administrator bilan bog'laning.`,
    pkWelcomeBtn: "🤖 Botga ulanish",
    gradeStudentRow: (name: string, n: number) => `${csvEscapeHtml(name)} — ${n === 0 ? "✓ hammasi" : `${n} vazifa baholanmagan`}`,
    gradeStudentBreakdown: (name: string) => `📝 <b>${csvEscapeHtml(name)}</b>`,
    gradeOpenTopicBtn: (n: number) => `📌 Modul ${n} topikga o'tish`,
    gradeOpenSubmissionBtn: (tn: number) => `📌 V${tn} postiga o'tish`,
    gradeOpenSubmissionPostBtn: "📌 Topshirilgan postga o'tish",
    gradeBackList: "↩️ Talabalar ro'yxatiga",
    gradeBackHome: "🏠 Bosh menyu",
    gradeNextPage: "⏭ Keyingi 10",
    gradePrevPage: "⏮ Oldingi 10",
    gradeAskScoreInline: (max: number) => `Baho qo'ying (0–${max}):`,
    gradeAskCommentReq: "Izoh yozing (majburiy):",
    gradeAskCommentOpt: "Izoh yozing yoki /skip:",
    gradeNoTopic: "Bu modul uchun topik sozlanmagan.",
    gradeSavedFull: (name: string, mn: number, tn: number, sc: number, mx: number, comment: string, avg: string) =>
      `✅ Saqlandi: <b>${csvEscapeHtml(name)}</b> · M${mn}·V${tn} = <b>${sc}/${mx}</b> (${Math.round((sc / mx) * 100)}%)\nIzoh: "${csvEscapeHtml(comment || "—")}"\nModul o'rtachasi: <b>${avg}/10</b>\nTalaba xabar oladi: ✓`,
    gradedFooterUngraded: (n: number) => `\n\nHali baholanmagan: <b>${n}</b> ta vazifa`,
    studentDmGraded: (mn: number, tn: number, sc: number, mx: number, comment: string, avg: string) =>
      `✅ Sizning vazifangiz baholandi:\n\nModul ${mn} · Vazifa ${tn}: <b>${sc}/${mx}</b> (${Math.round((sc / mx) * 100)}%)\nIzoh: "${csvEscapeHtml(comment || "—")}"\nModul o'rtachasi: <b>${avg}/10</b>`,
    btnSiteDetail: "📖 Saytda batafsil",
    btnTopicGo: (n: number) => `📌 Modul ${n} topikga`,
    hwModuleHeader: (n: number, title: string, taskCount: number) => `📚 <b>Modul ${n} — ${csvEscapeHtml(title)}</b> (${taskCount} ta)`,
    hwTaskScored: (tn: number, sc: number, mx: number, fb: string) => `   ✅ V${tn}: ${sc}/${mx}${fb ? `\n      💬 ${csvEscapeHtml(fb)}` : ""}`,
    hwTaskResub: (tn: number, sc: number, mx: number) => `   🔄 V${tn}: ${sc}/${mx} — qayta topshirilgan, yangi baho kutilmoqda`,
    hwTaskUnscored: (tn: number) => `   ⏳ V${tn}: hali baholanmagan`,
    hwTaskSubmitted: (tn: number) => `   📤 V${tn}: topshirilgan, baholashni kuting`,
    hwTaskNotStarted: (tn: number) => `   📝 V${tn}: boshlanmadi`,
    hwSubmitHint: (mn: number, tn: number) => `   👇 Topshirish uchun pastdagi "📤 Topshirish — M${mn}·V${tn}" tugmasini bosing.`,
    hwModuleAllDone: "   ✅ Bu modul vazifalari topshirilgan.",
    hwTopicMissing: "   ⚠️ Topik sozlanmagan — ustozingizga murojaat qiling.",
    hwSubmitBtn: (mn: number, tn: number) => `📤 Topshirish — M${mn}·V${tn}`,
    hwIntentReady: (mn: number, tn: number) =>
      `📤 <b>Modul ${mn} · Vazifa ${tn}</b>\n\nQuyidagi tugmani bosib topikga o'ting va rasm, video yoki fayl (PDF) yuboring. Bot avtomatik qabul qiladi (10 daqiqa ichida).`,
    hwIntentNoTopic: "Bu modul uchun topik sozlanmagan. Iltimos, ustozingizga murojaat qiling.",
    hwIntentNoGroup: "Sizga guruh biriktirilmagan. Ustozingiz bilan bog'laning.",
    hwOtherCourseTask: "ℹ️ Bu vazifa oldingi kursingizga tegishli. Hozirgi kursingiz vazifalari uchun /vazifalar ni bosing.",
    // multi-course (PR 3a): only students in 2+ courses ever see these
    hwCourseHeader: (title: string) => `🎓 <b>${csvEscapeHtml(title)}</b>`,
    davomPickCourse: "Qaysi kursdan davom etamiz? 👇",
    hwIntentBtnGoTopic: "📌 Topikga o'tish",
    hwIntentAlreadyScored: "Bu vazifa allaqachon baholangan ✅",
    hwRequireIntentHint: "📤 Vazifani topshirish uchun avval botda /vazifalar bo'limiga kiring va kerakli vazifa uchun \"📤 Topshirish\" tugmasini bosing — so'ngra rasm/video/hujjatingizni shu topikka yuboring. Aks holda ish avtomatik qabul qilinmaydi.",
    hwResubAsk: (sc: number, mx: number, fb: string) =>
      `📊 Sizning oldingi natijangiz: <b>${sc}/${mx}</b>${fb ? `\nIzoh: "${csvEscapeHtml(fb)}"` : ""}\n\nQayta topshirmoqchimisiz?`,
    hwResubYes: "✅ Ha, qayta topshiraman",
    hwResubNo: "❌ Yo'q",
    hwResubCancelled: "OK 👍 Oldingi natija saqlanadi.",
    hwResubError: "❌ Qayta topshirishni boshlab bo'lmadi. Keyinroq urinib ko'ring.",
    hwReceived: (mn: number, tn: number, preview?: string, expect?: string, xp?: number) =>
      `✅ <b>Vazifangiz qabul qilindi</b> · Modul ${mn} · V${tn}` +
      (xp ? `\n⚡ +${xp} XP` : "") +
      (preview ? `\n📄 ${preview}` : "") +
      `\n⏳ Ustozlar odatda ${expect || "1–2 kun"} ichida baholaydi — natija shu yerga keladi.`,
    hwTeacherNotify: (name: string, mn: number, tn: number, title: string) =>
      `🆕 <b>Yangi topshiriq</b>\n👤 ${csvEscapeHtml(name)}\n📚 Modul ${mn} · V${tn} — ${csvEscapeHtml(title)}`,
    hwTeacherBtnFile: "📂 Faylni ko'rish",
    hwTeacherBtnGrade: "🎯 Hozir baholash",
    namePrompt: (cur: string) => `👤 Reytingda ismingiz shunday ko'rinadi: <b>${cur}</b>\nTo'g'ri ko'rinishi uchun tasdiqlang:`,
    nameBtnOk: "✅ Ismim to'g'ri",
    nameBtnEdit: "✏️ Ismni kiritish",
    nameBtnLater: "⏭ Keyinroq",
    nameAskInput: "Ism va familiyangizni yozing (masalan: Aziz Karimov):",
    nameInvalid: "Iltimos, faqat harflardan iborat ism kiriting (masalan: Aziz Karimov)",
    namePreview: (f: string, l: string) => `Ism: <b>${f}</b>${l ? ` · Familiya: <b>${l}</b>` : ""} — to'g'rimi?`,
    nameBtnYes: "✅ Ha, saqlash",
    nameBtnRetry: "✏️ Qayta kiritish",
    nameSaved: (d: string) => `✅ Saqlandi! Endi reytingda shunday ko'rinasiz: <b>${d}</b> ⭐`,
    nameSaveError: "Saqlashda xato — qayta urinib ko'ring",
    nameConfirmedOk: "✅ Rahmat! Ismingiz tasdiqlandi.",
    nameLater: "OK, keyinroq so'rayman 👍",
  },
  ru: {
    expired: "Срок действия ссылки истёк. Вернитесь на сайт и попробуйте ещё раз.",
    notRegistered:
      "Ваш Telegram аккаунт ещё не зарегистрирован. Заполните форму ниже для регистрации.",
    fillForm: "📝 Заполнить форму",
    myidResponse: (id: number) =>
      `Ваш Telegram ID: <code>${id}</code>\n\nОтправьте этот номер администратору.`,
    notEnrolled: (u: string) =>
      `Аккаунт <b>@${u}</b> ещё не зарегистрирован. Свяжитесь с администратором.`,
    contactAdmin: "💬 Связаться с админом",
    noUsername:
      "Установите @username в Telegram: Settings → Username. Затем попробуйте снова.",
    howTo: "❓ Как это сделать?",
    success: "✅ Вы успешно вошли в систему. Можете вернуться на сайт или продолжить обучение прямо здесь, в Telegram.",
    backToSite: "Вернуться на сайт →",
    welcome: (n: string) =>
      `Добро пожаловать, ${n}! Спасибо, что присоединились к курсу. Кнопки ниже помогут начать:`,
    btnFirstLesson: "📚 Посмотреть урок",
    btnCourse: "📋 Страница курса",
    btnHelp: "💬 Помощь",
    streakReply: (s: number, w: number, p: number) =>
      `🏆 Ваша победа: <b>${s}</b> дней подряд\n⏱ За неделю: <b>${w}</b> мин.\n📈 Курс: <b>${p}%</b>`,
    nextLesson: "Следующий урок ждёт 👇",
    coursePage: "Страница курса 👇",
    certNotYet: "Сертификат отправлю после завершения курса.",
    certReady: "Сертификат готов! Скачайте ниже 👇",
    helpReply: "Если есть вопросы — напишите нам:",
    chooseLang: "Выберите язык:",
    langSet: "Язык изменён ✅",
    noProfile: "Аккаунт не найден. Сначала зарегистрируйтесь на сайте.",
    nmNotMember: "Этот бот только для студентов AI Creators.",
    nmNotMemberHint: "Если вы только что вступили в группу, нажмите /start ещё раз через несколько минут.",
    nmJoinedLeadIn: "✅ Видим, что вы вступили в группу — теперь можно пользоваться ботом.",
    nmWaitForSales: "Вы в группе ✅\n\nАккаунт пока не открыт. Как только администратор добавит вас в список, бот включится автоматически и уроки откроются.\n\nПожалуйста, подождите — ничего делать не нужно.",
    nmWelcome: (name: string) => `👋 <b>${name}</b>, добро пожаловать! Ваш аккаунт создан (пробный) — задания принимаются, баллы и статистика ведутся. Уроки откроются после полной оплаты. Пользуйтесь меню ниже 👇`,
    nmWelcomeChallenge: (name: string, open: number, course: string) =>
      `🎉 <b>${name}</b>, добро пожаловать в <b>${course}</b>!\n\n` +
      `Аккаунт открыт. Ниже 4 главные вещи — прочитайте за минуту.\n\n` +
      `<b>1) Уроки 📚</b>\n` +
      `Сейчас открыт ${open === 1 ? "<b>1-й модуль</b>" : `<b>1–${open}-й модули</b>`} — нажмите «📚 Продолжить». Следующие модули открываются каждую неделю по очереди.\n\n` +
      `<b>2) Исправьте своё имя ✏️</b>\n` +
      `/profil → «✏️ Изменить имя». Именно это имя попадёт в рейтинг и сертификат.\n\n` +
      `<b>3) Как начисляются баллы ⭐️</b>\n` +
      `Баллы в рейтинг добавляются только за уроки и домашние задания:\n` +
      `• Завершить урок — <b>+20</b>\n` +
      `• Сдать домашнее задание — <b>+15</b> (в тему «UYGA VAZIFA» вашей группы)\n` +
      `• Оценка 9–10 за задание — <b>+25</b>\n` +
      `Главное — смотрите уроки и делайте домашние задания качественно 💪\n\n` +
      `<b>4) Рейтинг 📊</b>\n` +
      `/profil → «📊 Статистика» — ваши баллы, «👥 Рейтинг группы» — ваше место в группе.\n\n` +
      `Вопросы — «❓ Помощь». Удачи! 🚀`,
    noNextLesson: "Новых уроков нет. Попробуйте позже.",
    noCourse: "Курс не найден.",
    kbDavom: "📚 Продолжить",
    kbStreak: "📊 Моя статистика",
    kbHomework: "📝 Мои задания",
    kbCert: "📋 Модули курса",
    kbLang: "🌐 Язык",
    kbHelp: "❓ Помощь",
    kbBonus: "🎁 Бонусные уроки",
    kbCourseTg: "📣 Telegram курса",
    kbHint: "👇 Используйте кнопки ниже",
    kbStreakOld: "📊 Моя статистика",
    kbCertOld: "🎓 Сертификат",
    statsTitle: "📊 <b>Моя статистика</b>",
    statsLevel: (level: number, xp: number, toNext: string) => `⭐ Уровень: <b>${level}</b> · ⚡${xp} XP${toNext ? `\n${toNext}` : ""}`,
    statsPoints: (xp: number) => `⚡ Баллы рейтинга: <b>${xp}</b>`,
    statsLessons: (d: number, tot: number, watch: string) => `📚 Уроки: <b>${d}/${tot}</b>${watch ? ` · ${watch} всего` : ""}\n${bar(d, tot)}`,
    statsStreak: (cur: number, best: number, barStr: string, next: number | null, atMilestone: boolean) => `🔥 <b>${cur} дн. подряд</b>${atMilestone ? " 🎉 новый рубеж!" : ""} · рекорд: ${best}\n${barStr}${next ? ` → ${next} дн.` : " 🏆 максимум!"}`,
    statsStreakNone: "🔥 Стрик: ещё не начат",
    statsStreakBroken: (best: number) => `🔥 Стрик прерван — ваш рекорд: <b>${best}</b> дн. Начните новый сегодня! 💪`,
    statsFreezes: (n: number) => `❄️ Защита стрика: <b>${n}</b> заморозки (пропущенный день не обнулит стрик)`,
    statsDailyGoal: (d: number, tar: number, ok: boolean) => `🎯 Цель на сегодня: <b>${d}/${tar}</b>${ok ? " ✅" : ""}\n${bar(d, tar)}`,
    statsHomework: (sub: number, totalLeaves: number, scored: number) => `📝 Домашка: <b>${sub}/${totalLeaves}</b>${scored ? ` (${scored} оценено)` : ""}\n${bar(sub, totalLeaves)}`,
    statsHomeworkPoints: (earned: number, maxTotal: number) => `📈 Баллы за задания: <b>${earned}/${maxTotal}</b>`,
    statsHomeworkNone: "📝 Домашка: ещё не сдавали",
    statsGroupTitle: "🏆 <b>Рейтинг группы</b>",
    statsGroupRow: (rankLabel: string, name: string, score: number) => `${rankLabel} ${name} — ⚡${score}`,
    statsGroupRowMe: (rankLabel: string, score: number) => `<b>${rankLabel} 👉 Вы — ⚡${score}</b>`,
    statsGroupSummary: (rank: number, total: number, gap: string) => `📊 Ваше место в группе: <b>${rank}/${total}</b>${gap}`,
    statsStar: (name: string) => `⭐ Звезда недели: <b>${name}</b>`,
    statsStarMe: "⭐ <b>На этой неделе вы — звезда группы!</b> 🎉",
    statsGroupGap: (nextRank: number, gap: number) => ` · до ${nextRank}-го места ${gap} XP`,
    statsBadges: (e: number, tot: number) => `🏅 Значки: <b>${e}/${tot}</b>`,
    statsBadgesShowcase: (icons: string, earned: number, total: number) => `🏅 Значки: <b>${earned}/${total}</b>${icons ? `\n${icons}` : ""}`,
    statsNextBadge: (name: string, desc: string) => `🔒 Следующий значок: <b>${name}</b>${desc ? ` — ${desc}` : ""}`,
    statsBadgesAllDone: "🏅 Все значки собраны! 🎉",
    statsCta: (met: boolean) => met ? `✨ Отлично! Цель на сегодня выполнена — стрик сохранён! 🔥` : `👉 Посмотрите 1 урок сегодня — сохраните стрик и приблизьтесь к новому уровню!`,
    btnSiteOpen: "📖 Подробнее на сайте",
    hwTitle: "📝 <b>Мои задания</b>",
    hwEmpty: "Пока заданий нет.",
    hwStatusNotStarted: "📝 не начато",
    hwStatusSubmitted: "📤 сдано, ждёт оценки",
    hwStatusScored: (s: number, m: number) => `✅ оценено: ${s}/${m}`,
    btnHwSite: "📝 Сдать на сайте",
    settingsTitle: "⚙️ Настройки уведомлений",
    settingsBell: (on: boolean) => `🔔 Ежедневное напоминание: ${on ? "ВКЛ" : "ВЫКЛ"}`,
    settingsTime: (t: string) => `⏰ Время напоминания: ${t}`,
    settingsTz: (tz: string) => `🌍 Часовой пояс: ${tz}`,
    settingsDisableAll: "❌ Отключить все уведомления",
    settingsPickHour: "Выберите час напоминания (08:00–22:00):",
    settingsPickTz: "Выберите часовой пояс:",
    settingsBellOn: "✅ Напоминания включены",
    settingsBellOff: "🔕 Напоминания отключены",
    settingsTimeSet: (t: string) => `⏰ Время напоминания: ${t}`,
    settingsTzSet: (tz: string) => `🌍 Часовой пояс: ${tz}`,
    settingsAllOff: "🔕 Все уведомления отключены",
    settingsHourOutOfRange: "Напоминания приходят только с 08:00 до 22:00 — выберите час в этом диапазоне",
    settingsNotOffered: "Этот вариант больше недоступен — выберите из списка",
    settingsSaveFailed: "❌ Не сохранено — попробуйте ещё раз чуть позже",
    back: "← Назад",
    adminKbAnalytics: "📊 Статистика",
    adminKbBroadcast: "📣 Массовое сообщение",
    adminKbClaude: "🤖 Claude Code",
    ccPrompt: "✍️ Напишите задачу для Claude Code (одним сообщением).\nОтмена: /cancel",
    ccQueuedOnline: "⚙️ Принято — Claude Code работает. Результат придёт сюда.",
    ccQueuedOffline: (n: number) => `⚠️ Ноутбук сейчас выключен. Задача в очереди (в очереди ${n}) — выполнится, когда ноутбук включат.`,
    ccCancelled: "Отменено 👍",
    ccDenied: "⛔ Функция только для владельца платформы.",
    astGroupsHint: "👇 Подробно по группам:",
    astBack: "← Общая",
    astRefresh: "🔄 Обновить",
    adminHw7d: "Сдано заданий за 7 дней",
    adminHwPending: "Непроверенные задания",
    adminKbInactive3: "😴 Неактивны 3 дн",
    adminKbInactive7: "💤 Неактивны 7 дн",
    adminKbNever: "🚫 Ни разу не входили",
    adminKbNew: "🆕 Новые студенты",
    adminKbTickets: "🆘 Обращения",
    adminKbStudentMode: "👤 Режим студента",
    adminAnalyticsTitle: "📊 <b>Аналитика платформы</b>",
    adminLine: (label: string, val: string | number) => `${label}: <b>${val}</b>`,
    adminTotalStudents: "Всего студентов",
    adminLoggedOnce: "Входили хотя бы раз",
    adminNeverLogged: "Ни разу не входили",
    adminActive7d: "Активны за 7 дн",
    adminInactive3d: "Неактивны 3+ дн",
    adminInactive7d: "Неактивны 7+ дн",
    adminNew7d: "Новых за 7 дн",
    adminCompletions7d: "Уроков завершено за 7 дн",
    adminCsvCaption: (kind: string, n: number) => `📎 ${kind}: ${n} студентов`,
    adminCsvEmpty: (kind: string) => `✅ ${kind}: никого нет`,
    adminInactive3Title: "Неактивны 3+ дней",
    adminInactive7Title: "Неактивны 7+ дней",
    adminNeverTitle: "Ни разу не входили",
    adminNewTitle: "Добавлены за последние 7 дн",
    adminStudentModeOn: "Режим студента включён. Для админ-панели — /admin.",
    adminBackToAdmin: "Админ-панель",
    tKbStats: "📊 Статистика группы",
    tKbStudents: "👥 Мои студенты",
    tKbInactive: "😴 Неактивные",
    tKbTop: "🏆 ТОП студенты",
    tKbBroadcast: "📣 Сообщение группе",
    tKbSettings: "⚙️ Настройки",
    tKbSwitchGroup: "🔄 Сменить группу",
    tKbHomework: "📚 Задания",
    tKbGrade: "📝 Оценить",
    tKbGraded: "👥 Студенты",
    rosterTitle: "👥 <b>Студенты</b>\nВыберите студента:",
    rosterEmpty: "В группе нет студентов.",
    rosterStudentRow: (name: string, n: number) => `${name} · ${n}`,
    studentModulesTitle: (name: string) => `👤 <b>${csvEscapeHtml(name)}</b>\n\nСдачи по модулям:`,
    studentModulesEmpty: "Студент пока ничего не сдавал.",
    moduleRowBtn: (mn: number, count: number, scores: string) => `📦 Модуль ${mn} — сдано ${count} · ${scores}`,
    backToRoster: "↩️ К списку студентов",
    scorePending: "⏳",
    thmTitle: "📝 <b>Задания по модулям</b>\nВыберите модуль:",
    thmEmpty: "К вам пока не прикреплён курс или группа.",
    thmOtherCourse: "ℹ️ Этот модуль не относится к курсу выбранной группы. Откройте /modulvazifalar заново.",
    thmModuleRow: (pos: number, title: string, sub: number, total: number) =>
      clip(`📦 Модуль ${pos} · ${title} — ✅ ${sub}/${total}`, 60),
    thmSubmittedTitle: (pos: number, title: string) =>
      `✅ <b>Модуль ${pos} — ${csvEscapeHtml(title)}</b>\nСдали:`,
    thmMissingTitle: (pos: number, title: string) =>
      `❌ <b>Модуль ${pos} — ${csvEscapeHtml(title)}</b>\nНе сдали:`,
    thmNoneSubmitted: "Никто не сдал.",
    thmNoneMissing: "🎉 Все сдали.",
    thmBackToList: "↩️ К списку модулей",
    thmStudentLine: (handle: string, name: string) =>
      `• ${handle ? `@${handle}` : ""}${handle && name ? ` (${name})` : name}`.trim(),
    tKbHealth: "🩺 Состояние группы",
    tHealthOpenSite: "🌐 Подробнее на сайте",
    tHealthEmpty: "К вам пока не прикреплена группа.",
    tHealthLine: (gn: string, logged: number, active: number, never: number, total: number, pct: number) =>
      `📊 <b>${csvEscapeHtml(gn)}</b>\n✅ Вошли: <b>${logged}/${active}</b> (${pct}%)\n🚫 Ни разу не входили: <b>${never}</b>\n👥 Активных: <b>${active}</b>\n📦 Всего (с архивом): <b>${total}</b>`,
    teacherPanel: "👩‍🏫 Панель преподавателя",
    teacherNoGroups: "К вам пока не прикреплена группа. Свяжитесь с админом.",
    teacherBroadcastPrompt: "Напишите сообщение для вашей группы (до 300 символов). /cancel — отменить.",
    teacherBroadcastSent: (gn: string, sent: number, failed: number, total: number) =>
      `${failed ? "⚠️" : "✅"} <b>${csvEscapeHtml(gn)}</b> — итог рассылки\n` +
      `Доставлено: <b>${sent}</b> / не доставлено: <b>${failed}</b> (всего ${total})` +
      (failed ? `\n\n<i>Обычно причина: студент не нажал Start в боте или заблокировал бота. Напишите им в группе.</i>` : ""),
    teacherBroadcastEmpty: "В вашей группе нет студентов.",
    teacherBroadcastTooLong: "Сообщение не должно превышать 300 символов.",
    teacherBroadcastRate: "Можно отправлять 1 сообщение в час. Попробуйте позже.",
    teacherCancelled: "Отменено.",
    teacherFromTeacher: (n: string) => `📣 <b>Сообщение от преподавателя — ${n}</b>\n\n`,
    gradePending: "📝 <b>Ждут оценки</b>",
    gradeNoneP: "Сейчас нечего оценивать.",
    gradeListItem: (i: number, name: string, title: string, when: string) => `${i}. <b>${name}</b>\n   ${title} · ${when}`,
    gradeOpenBtn: "Открыть",
    tPickGroup: "📚 Для какой группы?",
    tActiveGroup: (n: string) => `📌 Активная группа: <b>${csvEscapeHtml(n)}</b>\n<i>Сменить: /guruh</i>`,
    tGroupSwitched: (n: string) => `✅ Активная группа: <b>${csvEscapeHtml(n)}</b>`,
    gradedRecent: "📑 <b>Последние оценки</b>",
    gradedNone: "Пока нет оценённых работ.",
    gradedItem: (i: number, name: string, title: string, sc: number, mx: number) => `${i}. <b>${name}</b> — ${title} · <b>${sc}/${mx}</b>`,
    gradeAskScore: (max: number) => `Введите балл (0–${max}):`,
    gradeAskComment: "Напишите комментарий или 🎤 отправьте голосовое (или /skip):",
    gradeVoiceNote: "🎧 Голосовой комментарий преподавателя:",
    gvExpired: "⌛ Запрос на голосовой комментарий истёк, поэтому это голосовое не сохранено. Нажмите «Telegramda ovoz yozish» в мини-приложении ещё раз и отправьте его снова.",
    gvNeedVoice: "🎤 Отправьте голосовое сообщение (или /cancel).",
    gvSaved: (student: string, delivered: boolean) => delivered
      ? `✅ Голосовой комментарий сохранён и отправлен: <b>${student}</b>`
      : `✅ Голосовой комментарий сохранён: <b>${student}</b>\nВ Telegram доставить не удалось — студент прослушает его в приложении.`,
    gradeBadScore: (max: number) => `Балл должен быть от 0 до ${max}.`,
    gradeSaved: (sc: number, mx: number) => `✅ Сохранено: ${sc}/${mx}. Студенту отправлено уведомление.`,
    gradeStudentDM: (title: string, sc: number, mx: number, fb: string, xp?: number) =>
      `🎉 Ваша работа оценена!\n\n📝 <b>${title}</b>\nОценка: <b>${sc}/${mx}</b>${xp ? `\n⚡ +${xp} XP` : ""}${fb ? `\nКомментарий: ${fb}` : ""}`,
    gradeCancelled: "Отменено.",
    gradeNotFound: "Работа не найдена.",
    gradePickStudent: "📝 <b>Выберите студента:</b>",
    gradePickGroup: "📝 <b>Какую группу оцениваем?</b>",
    gradeAllGroupsBtn: (n: number) => `🌐 Все группы (${n})`,
    gradePendingPickers: (n: number) => `⏳ ${n} студент(ов) выбирают задание — скоро добавятся автоматически.`,
    retagBtn: "✏️ Изменить задание",
    retagPickModule: "✏️ В какой модуль перенести?",
    retagPickTask: (m: string) => `✏️ ${m} — какое задание?`,
    retagDone: (lbl: string) => `✅ Перенесено: <b>${lbl}</b>. Теперь можно ставить оценку.`,
    retagGraded: "Оценённую работу нельзя переносить",
    retagTargetGraded: "По тому заданию уже есть оценённая работа",
    retagSame: "Это то же самое задание",
    retagNoTasks: "В этом модуле нет активных заданий.",
    retagStudentNote: (lbl: string) => `✏️ Учитель перенёс вашу работу на задание <b>${lbl}</b>. Баллы и история сохраняются.`,
    pkAsk: "📋 Какое это задание? Выберите ниже.\n<i>Если не выберете — всё равно примем: через 10 минут отметим автоматически.</i>",
    pkRemind: "☝️ Ваше фото/видео получено. Пожалуйста, выберите, какое это задание 👇",
    pkAskTask: (m: string) => `📋 ${m} — какое задание?`,
    pkBack: "⬅️ Модули",
    pkDone: (lbl: string) => `✅ ${lbl} принято`,
    pkNotYours: "Это работа другого студента 🙂",
    pkExpired: "Время вышло — задание отмечено автоматически.",
    pkGradedAlready: "Это задание уже оценено. Выберите другое.",
    pkTierLocked: "Этот модуль закрыт в вашем тарифе.",
    pkWrongTopic: (url: string) => `⚠️ Это топик другой группы. Отправьте работу в топик своей группы: ${url}`,
    pkResubAsk: (lbl: string, sc: number, mx: number) => `⚠️ ${lbl} уже оценено: <b>${sc}/${mx}</b>.\nПри повторной сдаче старая оценка сбросится, и учитель оценит заново.`,
    pkResubYes: "🔄 Да, пересдать",
    pkDoneMsg: (lbl: string) => `✅ <b>${lbl}</b> принято — учитель проверит.`,
    pkPrevGrade: (sc: number, mx: number) => `📊 Прежняя оценка: <b>${sc}/${mx}</b>`,
    pkExistingAsk: (lbl: string, n: number, gradeLine: string) => `📎 <b>${lbl}</b> — по этому заданию уже сдано (${n} файл(ов)).${gradeLine}\nЧто делаем?`,
    pkAddFiles: "➕ Добавить файл (к прежней сдаче)",
    pkAppended: (lbl: string, n: number) => `✅ <b>${lbl}</b> — файл добавлен (всего ${n}).`,
    pkCapDropped: (n: number) => `⚠️ Не добавлено файлов: ${n} — к одному заданию принимается не больше ${SUBMISSION_MEDIA_CAP} файлов.`,
    pkAutoResubAsk: (lbl: string, sc: number, mx: number) => `⏳ Задание не выбрано. <b>${lbl}</b> уже оценено: <b>${sc}/${mx}</b>.
Если это новая версия — нажмите «🔄 Да, пересдать» (старая оценка сбросится). Если это другое задание — нажмите «📋 Другое задание».
<i>Если ничего не выбрать за 15 минут, пост не будет прикреплён ни к одному заданию.</i>`,
    pkPickOther: "📋 Другое задание",
    pkAutoNotFiledGraded: (lbl: string) => `ℹ️ Этот пост не прикреплён ни к одному заданию: <b>${lbl}</b> уже оценено. Чтобы пересдать, отправьте пост заново и выберите задание.`,
    pkAutoNotFiledLocked: "ℹ️ Этот пост не прикреплён ни к одному заданию: этот модуль для вас ещё не открыт. Если это задание открытого модуля — отправьте пост заново и выберите задание.",
    pkWelcome: (name: string) => `👋 <b>${name}</b>, вы добавлены на платформу AI Creators (пробный аккаунт). Ваши работы принимаются, баллы и статистика ведутся. Уроки откроются после полной оплаты — свяжитесь с администратором.`,
    pkWelcomeBtn: "🤖 Подключить бота",
    gradeStudentRow: (name: string, n: number) => `${csvEscapeHtml(name)} — ${n === 0 ? "✓ всё" : `${n} не оценено`}`,
    gradeStudentBreakdown: (name: string) => `📝 <b>${csvEscapeHtml(name)}</b>`,
    gradeOpenTopicBtn: (n: number) => `📌 Перейти в топик модуля ${n}`,
    gradeOpenSubmissionBtn: (tn: number) => `📌 Перейти к посту З${tn}`,
    gradeOpenSubmissionPostBtn: "📌 Перейти к сданному посту",
    gradeBackList: "↩️ К списку студентов",
    gradeBackHome: "🏠 Главное меню",
    gradeNextPage: "⏭ Следующие 10",
    gradePrevPage: "⏮ Предыдущие 10",
    gradeNoTopic: "Топик для этого модуля не настроен.",
    btnSiteDetail: "📖 Подробнее на сайте",
    btnTopicGo: (n: number) => `📌 Топик модуля ${n}`,
    hwModuleHeader: (n: number, title: string, taskCount: number) => `📚 <b>Модуль ${n} — ${csvEscapeHtml(title)}</b> (${taskCount})`,
    hwTaskScored: (tn: number, sc: number, mx: number, fb: string) => `   ✅ З${tn}: ${sc}/${mx}${fb ? `\n      💬 ${csvEscapeHtml(fb)}` : ""}`,
    hwTaskResub: (tn: number, sc: number, mx: number) => `   🔄 З${tn}: ${sc}/${mx} — отправлено заново, ждёт новой оценки`,
    hwTaskUnscored: (tn: number) => `   ⏳ З${tn}: ещё не оценено`,
    hwTaskSubmitted: (tn: number) => `   📤 З${tn}: сдано, ждёт оценки`,
    hwTaskNotStarted: (tn: number) => `   📝 З${tn}: не начато`,
    hwSubmitHint: (mn: number, tn: number) => `   👇 Нажмите кнопку ниже "📤 Сдать — М${mn}·З${tn}".`,
    hwModuleAllDone: "   ✅ Задания этого модуля сданы.",
    hwTopicMissing: "   ⚠️ Топик не настроен — обратитесь к преподавателю.",
    hwSubmitBtn: (mn: number, tn: number) => `📤 Сдать — М${mn}·З${tn}`,
    hwIntentReady: (mn: number, tn: number) =>
      `📤 <b>Модуль ${mn} · Задание ${tn}</b>\n\nНажмите кнопку ниже, перейдите в топик и отправьте фото, видео или файл (PDF). Бот примет автоматически (в течение 10 минут).`,
    hwIntentNoTopic: "Топик для этого модуля не настроен. Свяжитесь с преподавателем.",
    hwIntentNoGroup: "Вам не назначена группа. Свяжитесь с преподавателем.",
    hwOtherCourseTask: "ℹ️ Это задание из вашего предыдущего курса. Задания текущего курса — в /vazifalar.",
    hwCourseHeader: (title: string) => `🎓 <b>${csvEscapeHtml(title)}</b>`,
    davomPickCourse: "С какого курса продолжим? 👇",
    hwIntentBtnGoTopic: "📌 Перейти в топик",
    hwIntentAlreadyScored: "Это задание уже оценено ✅",
    hwRequireIntentHint: "📤 Чтобы сдать работу, сначала откройте в боте /vazifalar и нажмите \"📤 Сдать\" для нужного задания — затем отправьте фото/видео/документ в этот топик. Иначе работа не будет принята автоматически.",
    hwResubAsk: (sc: number, mx: number, fb: string) =>
      `📊 Ваш предыдущий результат: <b>${sc}/${mx}</b>${fb ? `\nКомментарий: "${csvEscapeHtml(fb)}"` : ""}\n\nХотите отправить заново?`,
    hwResubYes: "✅ Да, отправить заново",
    hwResubNo: "❌ Нет",
    hwResubCancelled: "OK 👍 Прежний результат сохранится.",
    hwResubError: "❌ Не удалось начать пересдачу. Попробуйте позже.",
    hwReceived: (mn: number, tn: number, preview?: string, expect?: string, xp?: number) =>
      `✅ <b>Задание принято</b> · Модуль ${mn} · З${tn}` +
      (xp ? `\n⚡ +${xp} XP` : "") +
      (preview ? `\n📄 ${preview}` : "") +
      `\n⏳ Преподаватели обычно проверяют за ${expect || "1–2 дня"} — результат придёт сюда.`,
    hwTeacherNotify: (name: string, mn: number, tn: number, title: string) =>
      `🆕 <b>Новая сдача</b>\n👤 ${csvEscapeHtml(name)}\n📚 Модуль ${mn} · З${tn} — ${csvEscapeHtml(title)}`,
    hwTeacherBtnFile: "📂 Открыть файл",
    hwTeacherBtnGrade: "🎯 Оценить сейчас",
    namePrompt: (cur: string) => `👤 В рейтинге ваше имя выглядит так: <b>${cur}</b>\nПодтвердите, чтобы оно отображалось правильно:`,
    nameBtnOk: "✅ Имя верное",
    nameBtnEdit: "✏️ Ввести имя",
    nameBtnLater: "⏭ Позже",
    nameAskInput: "Напишите имя и фамилию (например: Азиз Каримов):",
    nameInvalid: "Пожалуйста, введите имя только из букв (например: Азиз Каримов)",
    namePreview: (f: string, l: string) => `Имя: <b>${f}</b>${l ? ` · Фамилия: <b>${l}</b>` : ""} — верно?`,
    nameBtnYes: "✅ Да, сохранить",
    nameBtnRetry: "✏️ Ввести заново",
    nameSaved: (d: string) => `✅ Сохранено! Теперь в рейтинге вы выглядите так: <b>${d}</b> ⭐`,
    nameSaveError: "Ошибка сохранения — попробуйте ещё раз",
    nameConfirmedOk: "✅ Спасибо! Ваше имя подтверждено.",
    nameLater: "Хорошо, спрошу позже 👍",
  },
  en: {
    expired: "Login link expired. Return to the site and try again.",
    notRegistered:
      "Your Telegram account isn't registered yet. Fill out the form below to register.",
    fillForm: "📝 Fill out the form",
    myidResponse: (id: number) =>
      `Your Telegram ID: <code>${id}</code>\n\nSend this number to the admin.`,
    notEnrolled: (u: string) =>
      `Your account <b>@${u}</b> is not enrolled yet. Please contact the admin.`,
    contactAdmin: "💬 Contact admin",
    noUsername:
      "Please set a @username in Telegram: Settings → Username. Then try again.",
    howTo: "❓ How to do this?",
    success: "✅ You're logged in. You can return to the site or continue learning right here in Telegram.",
    backToSite: "Back to site →",
    welcome: (n: string) =>
      `Welcome, ${n}! Thanks for joining the course. Use the buttons below to get started:`,
    btnFirstLesson: "📚 Watch lesson",
    btnCourse: "📋 Course page",
    btnHelp: "💬 Help",
    streakReply: (s: number, w: number, p: number) =>
      `🏆 Your streak: <b>${s}</b> days in a row\n⏱ This week: <b>${w}</b> min\n📈 Course: <b>${p}%</b>`,
    nextLesson: "Your next lesson awaits 👇",
    coursePage: "Course page 👇",
    certNotYet: "I'll send your certificate once you finish the course.",
    certReady: "Certificate is ready! Download below 👇",
    helpReply: "Have questions? Reach out to us:",
    chooseLang: "Choose language:",
    langSet: "Language updated ✅",
    noProfile: "Account not found. Please sign up on the site first.",
    nmNotMember: "This bot is for AI Creators students only.",
    nmNotMemberHint: "If you just joined the group, press /start again in a few minutes.",
    nmJoinedLeadIn: "✅ We can see you joined the group, so you can use the bot now.",
    nmWaitForSales: "You're in the group ✅\n\nYour account isn't open yet. Once an administrator adds you to the list, the bot starts automatically and your lessons open.\n\nPlease wait — there is nothing you need to do.",
    nmWelcome: (name: string) => `👋 <b>${name}</b>, welcome! Your account has been created (trial) — homework is accepted, points and stats are tracked. Lessons unlock after full payment. Use the menu below 👇`,
    nmWelcomeChallenge: (name: string, open: number, course: string) =>
      `🎉 <b>${name}</b>, welcome to <b>${course}</b>!\n\n` +
      `Your account is open. Four things to know — one minute to read.\n\n` +
      `<b>1) Lessons 📚</b>\n` +
      `${open === 1 ? "<b>Module 1</b> is" : `<b>Modules 1–${open}</b> are`} open now — tap «📚 Continue». The next modules open one per week.\n\n` +
      `<b>2) Fix your name ✏️</b>\n` +
      `/profil → «✏️ Edit name». This is the name that appears in the rating and on your certificate.\n\n` +
      `<b>3) How points work ⭐️</b>\n` +
      `Only lessons and homework add points to the rating:\n` +
      `• Finish a lesson — <b>+20</b>\n` +
      `• Submit homework — <b>+15</b> (into your group's «UYGA VAZIFA» topic)\n` +
      `• A score of 9–10 — <b>+25</b>\n` +
      `What matters most: watch the lessons and do your homework well 💪\n\n` +
      `<b>4) Your rating 📊</b>\n` +
      `/profil → «📊 Statistics» — your points, «👥 Group rating» — your place in the group.\n\n` +
      `Questions — «❓ Help». Good luck! 🚀`,
    noNextLesson: "No new lesson. Check back later.",
    noCourse: "Course not found.",
    kbDavom: "📚 Continue",
    kbStreak: "📊 My stats",
    kbHomework: "📝 My homework",
    kbCert: "📋 Course modules",
    kbLang: "🌐 Language",
    kbHelp: "❓ Help",
    kbBonus: "🎁 Bonus lessons",
    kbCourseTg: "📣 Course Telegram",
    kbHint: "👇 Use the buttons below",
    kbStreakOld: "📊 My stats",
    kbCertOld: "🎓 Certificate",
    statsTitle: "📊 <b>My stats</b>",
    statsLevel: (level: number, xp: number, toNext: string) => `⭐ Level: <b>${level}</b> · ⚡${xp} XP${toNext ? `\n${toNext}` : ""}`,
    statsPoints: (xp: number) => `⚡ Rating points: <b>${xp}</b>`,
    statsLessons: (d: number, tot: number, watch: string) => `📚 Lessons: <b>${d}/${tot}</b>${watch ? ` · ${watch} total` : ""}\n${bar(d, tot)}`,
    statsStreak: (cur: number, best: number, barStr: string, next: number | null, atMilestone: boolean) => `🔥 <b>${cur}-day streak</b>${atMilestone ? " 🎉 milestone!" : ""} · best: ${best}\n${barStr}${next ? ` → ${next} days` : " 🏆 maxed!"}`,
    statsStreakNone: "🔥 Streak: not started yet",
    statsStreakBroken: (best: number) => `🔥 Streak broken — your record: <b>${best}</b> days. Start a new one today! 💪`,
    statsFreezes: (n: number) => `❄️ Streak protection: <b>${n}</b> freezes (a missed day won't reset your streak)`,
    statsDailyGoal: (d: number, tar: number, ok: boolean) => `🎯 Today's goal: <b>${d}/${tar}</b>${ok ? " ✅" : ""}\n${bar(d, tar)}`,
    statsHomework: (sub: number, totalLeaves: number, scored: number) => `📝 Homework: <b>${sub}/${totalLeaves}</b>${scored ? ` (${scored} graded)` : ""}\n${bar(sub, totalLeaves)}`,
    statsHomeworkPoints: (earned: number, maxTotal: number) => `📈 Homework points: <b>${earned}/${maxTotal}</b>`,
    statsHomeworkNone: "📝 Homework: nothing submitted yet",
    statsGroupTitle: "🏆 <b>Group rating</b>",
    statsGroupRow: (rankLabel: string, name: string, score: number) => `${rankLabel} ${name} — ⚡${score}`,
    statsGroupRowMe: (rankLabel: string, score: number) => `<b>${rankLabel} 👉 You — ⚡${score}</b>`,
    statsGroupSummary: (rank: number, total: number, gap: string) => `📊 Your group rank: <b>${rank}/${total}</b>${gap}`,
    statsStar: (name: string) => `⭐ Star of the week: <b>${name}</b>`,
    statsStarMe: "⭐ <b>You're this week's group star!</b> 🎉",
    statsGroupGap: (nextRank: number, gap: number) => ` · ${gap} XP to #${nextRank}`,
    statsBadges: (e: number, tot: number) => `🏅 Badges: <b>${e}/${tot}</b>`,
    statsBadgesShowcase: (icons: string, earned: number, total: number) => `🏅 Badges: <b>${earned}/${total}</b>${icons ? `\n${icons}` : ""}`,
    statsNextBadge: (name: string, desc: string) => `🔒 Next badge: <b>${name}</b>${desc ? ` — ${desc}` : ""}`,
    statsBadgesAllDone: "🏅 All badges collected! 🎉",
    statsCta: (met: boolean) => met ? `✨ Great! You hit today's goal — streak kept! 🔥` : `👉 Watch 1 lesson today — keep your streak and get closer to the next level!`,
    btnSiteOpen: "📖 More on site",
    hwTitle: "📝 <b>My homework</b>",
    hwEmpty: "No homework yet.",
    hwStatusNotStarted: "📝 not started",
    hwStatusSubmitted: "📤 submitted, awaiting score",
    hwStatusScored: (s: number, m: number) => `✅ scored: ${s}/${m}`,
    btnHwSite: "📝 Submit on site",
    settingsTitle: "⚙️ Notification settings",
    settingsBell: (on: boolean) => `🔔 Daily reminder: ${on ? "ON" : "OFF"}`,
    settingsTime: (t: string) => `⏰ Reminder time: ${t}`,
    settingsTz: (tz: string) => `🌍 Timezone: ${tz}`,
    settingsDisableAll: "❌ Disable all notifications",
    settingsPickHour: "Pick the reminder hour (08:00–22:00):",
    settingsPickTz: "Pick a timezone:",
    settingsBellOn: "✅ Reminders enabled",
    settingsBellOff: "🔕 Reminders disabled",
    settingsTimeSet: (t: string) => `⏰ Reminder time: ${t}`,
    settingsTzSet: (tz: string) => `🌍 Timezone: ${tz}`,
    settingsAllOff: "🔕 All notifications disabled",
    settingsHourOutOfRange: "Reminders are sent only between 08:00 and 22:00 — pick an hour in that range",
    settingsNotOffered: "That option is no longer available — pick one from the list",
    settingsSaveFailed: "❌ Not saved — please try again in a moment",
    back: "← Back",
    adminKbAnalytics: "📊 Statistics",
    adminKbBroadcast: "📣 Broadcast",
    adminKbClaude: "🤖 Claude Code",
    ccPrompt: "✍️ Type the task for Claude Code (one message).\nCancel: /cancel",
    ccQueuedOnline: "⚙️ Queued — Claude Code is working. The result will arrive here.",
    ccQueuedOffline: (n: number) => `⚠️ Laptop is off right now. Task queued (${n} in queue) — it'll run when the laptop is back on.`,
    ccCancelled: "Cancelled 👍",
    ccDenied: "⛔ This feature is owner-only.",
    astGroupsHint: "👇 Per-group detail:",
    astBack: "← Overall",
    astRefresh: "🔄 Refresh",
    adminHw7d: "Homework submitted in 7 days",
    adminHwPending: "Ungraded homework",
    adminKbInactive3: "😴 Inactive 3d",
    adminKbInactive7: "💤 Inactive 7d",
    adminKbNever: "🚫 Never logged in",
    adminKbNew: "🆕 New students",
    adminKbTickets: "🆘 Tickets",
    adminKbStudentMode: "👤 Student mode",
    adminAnalyticsTitle: "📊 <b>Platform analytics</b>",
    adminLine: (label: string, val: string | number) => `${label}: <b>${val}</b>`,
    adminTotalStudents: "Total students",
    adminLoggedOnce: "Logged in at least once",
    adminNeverLogged: "Never logged in",
    adminActive7d: "Active in 7d",
    adminInactive3d: "Inactive 3+ days",
    adminInactive7d: "Inactive 7+ days",
    adminNew7d: "Joined in last 7d",
    adminCompletions7d: "Lessons completed (7d)",
    adminCsvCaption: (kind: string, n: number) => `📎 ${kind}: ${n} students`,
    adminCsvEmpty: (kind: string) => `✅ ${kind}: no one`,
    adminInactive3Title: "Inactive 3+ days",
    adminInactive7Title: "Inactive 7+ days",
    adminNeverTitle: "Never logged in",
    adminNewTitle: "Joined in last 7 days",
    adminStudentModeOn: "Student mode on. Type /admin for admin panel.",
    adminBackToAdmin: "Admin panel",
    tKbStats: "📊 Group stats",
    tKbStudents: "👥 My students",
    tKbInactive: "😴 Inactive",
    tKbTop: "🏆 Top students",
    tKbBroadcast: "📣 Broadcast",
    tKbSettings: "⚙️ Settings",
    tKbSwitchGroup: "🔄 Switch group",
    tKbHomework: "📚 Homework",
    tKbGrade: "📝 Grade",
    tKbGraded: "👥 Students",
    rosterTitle: "👥 <b>Students</b>\nPick a student:",
    rosterEmpty: "No students in this group.",
    rosterStudentRow: (name: string, n: number) => `${name} · ${n}`,
    studentModulesTitle: (name: string) => `👤 <b>${csvEscapeHtml(name)}</b>\n\nSubmissions by module:`,
    studentModulesEmpty: "This student hasn't submitted anything yet.",
    moduleRowBtn: (mn: number, count: number, scores: string) => `📦 Module ${mn} — ${count} submitted · ${scores}`,
    backToRoster: "↩️ Back to students",
    scorePending: "⏳",
    thmTitle: "📝 <b>Homework by module</b>\nPick a module:",
    thmEmpty: "No course or group is assigned to you yet.",
    thmOtherCourse: "ℹ️ This module is not part of the selected group's course. Open /modulvazifalar again.",
    thmModuleRow: (pos: number, title: string, sub: number, total: number) =>
      clip(`📦 Module ${pos} · ${title} — ✅ ${sub}/${total}`, 60),
    thmSubmittedTitle: (pos: number, title: string) =>
      `✅ <b>Module ${pos} — ${csvEscapeHtml(title)}</b>\nSubmitted:`,
    thmMissingTitle: (pos: number, title: string) =>
      `❌ <b>Module ${pos} — ${csvEscapeHtml(title)}</b>\nDid not submit:`,
    thmNoneSubmitted: "Nobody submitted yet.",
    thmNoneMissing: "🎉 Everyone submitted.",
    thmBackToList: "↩️ Back to modules",
    thmStudentLine: (handle: string, name: string) =>
      `• ${handle ? `@${handle}` : ""}${handle && name ? ` (${name})` : name}`.trim(),
    tKbHealth: "🩺 Group health",
    tHealthOpenSite: "🌐 Open dashboard",
    tHealthEmpty: "No group is assigned to you yet.",
    tHealthLine: (gn: string, logged: number, active: number, never: number, total: number, pct: number) =>
      `📊 <b>${csvEscapeHtml(gn)}</b>\n✅ Logged in: <b>${logged}/${active}</b> (${pct}%)\n🚫 Never logged in: <b>${never}</b>\n👥 Active: <b>${active}</b>\n📦 Total (incl. archived): <b>${total}</b>`,
    teacherPanel: "👩‍🏫 Teacher panel",
    teacherNoGroups: "No group assigned to you yet. Please contact the admin.",
    teacherBroadcastPrompt: "Type the message to send to your group (up to 300 chars). /cancel to abort.",
    teacherBroadcastSent: (gn: string, sent: number, failed: number, total: number) =>
      `${failed ? "⚠️" : "✅"} <b>${csvEscapeHtml(gn)}</b> — broadcast result\n` +
      `Delivered: <b>${sent}</b> / not delivered: <b>${failed}</b> (total ${total})` +
      (failed ? `\n\n<i>Usually the student never pressed Start in the bot or blocked it. Reach them in the group chat.</i>` : ""),
    teacherBroadcastEmpty: "Your group has no students.",
    teacherBroadcastTooLong: "Message must be 300 chars or less.",
    teacherBroadcastRate: "Only 1 broadcast per hour allowed. Try again later.",
    teacherCancelled: "Cancelled.",
    teacherFromTeacher: (n: string) => `📣 <b>Message from teacher — ${n}</b>\n\n`,
    gradePending: "📝 <b>Awaiting grading</b>",
    gradeNoneP: "Nothing to grade right now.",
    gradeListItem: (i: number, name: string, title: string, when: string) => `${i}. <b>${name}</b>\n   ${title} · ${when}`,
    gradeOpenBtn: "Open",
    tPickGroup: "📚 For which group?",
    tActiveGroup: (n: string) => `📌 Active group: <b>${csvEscapeHtml(n)}</b>\n<i>Switch: /guruh</i>`,
    tGroupSwitched: (n: string) => `✅ Active group: <b>${csvEscapeHtml(n)}</b>`,
    gradedRecent: "📑 <b>Recent grades</b>",
    gradedNone: "No graded work yet.",
    gradedItem: (i: number, name: string, title: string, sc: number, mx: number) => `${i}. <b>${name}</b> — ${title} · <b>${sc}/${mx}</b>`,
    gradeAskScore: (max: number) => `Enter score (0–${max}):`,
    gradeAskComment: "Write a comment or 🎤 send a voice message (or /skip):",
    gradeVoiceNote: "🎧 Voice feedback from your teacher:",
    gvExpired: "⌛ That voice feedback request expired, so this voice note wasn't saved. Tap «Telegramda ovoz yozish» in the Mini App again, then resend it.",
    gvNeedVoice: "🎤 Please send a voice message (or /cancel).",
    gvSaved: (student: string, delivered: boolean) => delivered
      ? `✅ Voice feedback saved and sent to <b>${student}</b>`
      : `✅ Voice feedback saved for <b>${student}</b>\nCouldn't deliver it on Telegram — the student will hear it in the app.`,
    gradeBadScore: (max: number) => `Score must be between 0 and ${max}.`,
    gradeSaved: (sc: number, mx: number) => `✅ Saved: ${sc}/${mx}. Student notified.`,
    gradeStudentDM: (title: string, sc: number, mx: number, fb: string, xp?: number) =>
      `🎉 Your homework was graded!\n\n📝 <b>${title}</b>\nScore: <b>${sc}/${mx}</b>${xp ? `\n⚡ +${xp} XP` : ""}${fb ? `\nFeedback: ${fb}` : ""}`,
    gradeCancelled: "Cancelled.",
    gradeNotFound: "Submission not found.",
    gradePickStudent: "📝 <b>Pick a student:</b>",
    gradePickGroup: "📝 <b>Which group are you grading?</b>",
    gradeAllGroupsBtn: (n: number) => `🌐 All groups (${n})`,
    gradePendingPickers: (n: number) => `⏳ ${n} student(s) are choosing a task — they'll be filed automatically shortly.`,
    retagBtn: "✏️ Change task",
    retagPickModule: "✏️ Move to which module?",
    retagPickTask: (m: string) => `✏️ ${m} — which task?`,
    retagDone: (lbl: string) => `✅ Moved to <b>${lbl}</b>. You can grade it now.`,
    retagGraded: "A graded submission can't be moved",
    retagTargetGraded: "That task already has a graded submission",
    retagSame: "That's the same task",
    retagNoTasks: "No active tasks in that module.",
    retagStudentNote: (lbl: string) => `✏️ Your teacher moved your submission to <b>${lbl}</b>. Points and history are kept.`,
    pkAsk: "📋 Which task is this? Pick below.\n<i>No pick needed — it's accepted either way and auto-tagged in 10 minutes.</i>",
    pkRemind: "☝️ Your photo/video was received. Please choose which task it is 👇",
    pkAskTask: (m: string) => `📋 ${m} — which task?`,
    pkBack: "⬅️ Modules",
    pkDone: (lbl: string) => `✅ ${lbl} accepted`,
    pkNotYours: "That's another student's submission 🙂",
    pkExpired: "Expired — the task was tagged automatically.",
    pkGradedAlready: "That task is already graded. Pick another.",
    pkTierLocked: "That module is locked on your plan.",
    pkWrongTopic: (url: string) => `⚠️ This is another group's topic. Post your homework in your own group's topic: ${url}`,
    pkResubAsk: (lbl: string, sc: number, mx: number) => `⚠️ ${lbl} is already graded: <b>${sc}/${mx}</b>.\nResubmitting resets the old score and your teacher will regrade it.`,
    pkResubYes: "🔄 Yes, resubmit",
    pkDoneMsg: (lbl: string) => `✅ <b>${lbl}</b> accepted — your teacher will review it.`,
    pkPrevGrade: (sc: number, mx: number) => `📊 Previous grade: <b>${sc}/${mx}</b>`,
    pkExistingAsk: (lbl: string, n: number, gradeLine: string) => `📎 <b>${lbl}</b> — you already submitted this task (${n} file(s)).${gradeLine}\nWhat shall we do?`,
    pkAddFiles: "➕ Add file (to the existing one)",
    pkAppended: (lbl: string, n: number) => `✅ <b>${lbl}</b> — file added (${n} total).`,
    pkCapDropped: (n: number) => `⚠️ ${n} file(s) not added: one task accepts at most ${SUBMISSION_MEDIA_CAP} files.`,
    pkAutoResubAsk: (lbl: string, sc: number, mx: number) => `⏳ No task was picked. <b>${lbl}</b> is already graded: <b>${sc}/${mx}</b>.
If this is a new version, tap «🔄 Yes, resubmit» (the old score is reset). If it's a different task, tap «📋 Another task».
<i>If nothing is picked within 15 minutes, this post won't be attached to any task.</i>`,
    pkPickOther: "📋 Another task",
    pkAutoNotFiledGraded: (lbl: string) => `ℹ️ This post wasn't attached to any task: <b>${lbl}</b> is already graded. To resubmit, post it again and choose the task.`,
    pkAutoNotFiledLocked: "ℹ️ This post wasn't attached to any task: that module isn't open for you yet. If it belongs to an open module, post it again and choose the task.",
    pkWelcome: (name: string) => `👋 <b>${name}</b>, you've been added to the AI Creators platform (trial account). Your homework is accepted and your points/statistics are tracked. Lessons unlock after full payment — contact the administrator.`,
    pkWelcomeBtn: "🤖 Connect the bot",
    gradeStudentRow: (name: string, n: number) => `${csvEscapeHtml(name)} — ${n === 0 ? "✓ all done" : `${n} ungraded`}`,
    gradeStudentBreakdown: (name: string) => `📝 <b>${csvEscapeHtml(name)}</b>`,
    gradeOpenTopicBtn: (n: number) => `📌 Open module ${n} topic`,
    gradeOpenSubmissionBtn: (tn: number) => `📌 Open T${tn} post`,
    gradeOpenSubmissionPostBtn: "📌 Open submitted post",
    gradeBackList: "↩️ Back to students",
    gradeBackHome: "🏠 Main menu",
    gradeNextPage: "⏭ Next 10",
    gradePrevPage: "⏮ Previous 10",
    gradeNoTopic: "Topic not configured for this module.",
    btnSiteDetail: "📖 Open on site",
    btnTopicGo: (n: number) => `📌 Module ${n} topic`,
    hwModuleHeader: (n: number, title: string, taskCount: number) => `📚 <b>Module ${n} — ${csvEscapeHtml(title)}</b> (${taskCount})`,
    hwTaskScored: (tn: number, sc: number, mx: number, fb: string) => `   ✅ T${tn}: ${sc}/${mx}${fb ? `\n      💬 ${csvEscapeHtml(fb)}` : ""}`,
    hwTaskResub: (tn: number, sc: number, mx: number) => `   🔄 T${tn}: ${sc}/${mx} — resubmitted, awaiting new score`,
    hwTaskUnscored: (tn: number) => `   ⏳ T${tn}: not graded yet`,
    hwTaskSubmitted: (tn: number) => `   📤 T${tn}: submitted, awaiting score`,
    hwTaskNotStarted: (tn: number) => `   📝 T${tn}: not started`,
    hwSubmitHint: (mn: number, tn: number) => `   👇 Tap "📤 Submit — M${mn}·T${tn}" below.`,
    hwModuleAllDone: "   ✅ All tasks for this module submitted.",
    hwTopicMissing: "   ⚠️ Topic not configured — contact your teacher.",
    hwSubmitBtn: (mn: number, tn: number) => `📤 Submit — M${mn}·T${tn}`,
    hwIntentReady: (mn: number, tn: number) =>
      `📤 <b>Module ${mn} · Task ${tn}</b>\n\nTap the button below to open the topic and post your photo, video or file (PDF). The bot will accept it automatically (within 10 minutes).`,
    hwIntentNoTopic: "Topic not configured for this module. Please contact your teacher.",
    hwIntentNoGroup: "You are not assigned to a group. Please contact your teacher.",
    hwOtherCourseTask: "ℹ️ This task belongs to your previous course. Tap /vazifalar for your current course's tasks.",
    hwCourseHeader: (title: string) => `🎓 <b>${csvEscapeHtml(title)}</b>`,
    davomPickCourse: "Which course shall we continue? 👇",
    hwIntentBtnGoTopic: "📌 Open topic",
    hwIntentAlreadyScored: "This task has already been graded ✅",
    hwRequireIntentHint: "📤 To submit, first open /vazifalar in the bot and tap \"📤 Submit\" for the task — then post your photo/video/document in this topic. Otherwise it won't be captured automatically.",
    hwResubAsk: (sc: number, mx: number, fb: string) =>
      `📊 Your previous result: <b>${sc}/${mx}</b>${fb ? `\nFeedback: "${csvEscapeHtml(fb)}"` : ""}\n\nDo you want to resubmit?`,
    hwResubYes: "✅ Yes, resubmit",
    hwResubNo: "❌ No",
    hwResubCancelled: "OK 👍 Your previous score is kept.",
    hwResubError: "❌ Could not start resubmission. Please try again later.",
    hwReceived: (mn: number, tn: number, preview?: string, expect?: string, xp?: number) =>
      `✅ <b>Submission received</b> · Module ${mn} · T${tn}` +
      (xp ? `\n⚡ +${xp} XP` : "") +
      (preview ? `\n📄 ${preview}` : "") +
      `\n⏳ Teachers usually grade within ${expect || "1–2 days"} — the result will arrive here.`,
    hwTeacherNotify: (name: string, mn: number, tn: number, title: string) =>
      `🆕 <b>New submission</b>\n👤 ${csvEscapeHtml(name)}\n📚 Module ${mn} · T${tn} — ${csvEscapeHtml(title)}`,
    hwTeacherBtnFile: "📂 Open file",
    hwTeacherBtnGrade: "🎯 Grade now",
    namePrompt: (cur: string) => `👤 Your name appears in the rating as: <b>${cur}</b>\nConfirm so it displays correctly:`,
    nameBtnOk: "✅ My name is correct",
    nameBtnEdit: "✏️ Enter my name",
    nameBtnLater: "⏭ Later",
    nameAskInput: "Type your first and last name (e.g.: Aziz Karimov):",
    nameInvalid: "Please enter a name with letters only (e.g.: Aziz Karimov)",
    namePreview: (f: string, l: string) => `First name: <b>${f}</b>${l ? ` · Last name: <b>${l}</b>` : ""} — correct?`,
    nameBtnYes: "✅ Yes, save",
    nameBtnRetry: "✏️ Re-enter",
    nameSaved: (d: string) => `✅ Saved! You now appear in the rating as: <b>${d}</b> ⭐`,
    nameSaveError: "Save failed — please try again",
    nameConfirmedOk: "✅ Thank you! Your name is confirmed.",
    nameLater: "OK, I'll ask later 👍",
  },
};

const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") || "";
const WEBHOOK_SECRET = Deno.env.get("BOT_WEBHOOK_SECRET") || "";
const SITE_URL = (Deno.env.get("SITE_URL") || "").replace(/\/$/, "");
const SUPPORT_HANDLE = Deno.env.get("TELEGRAM_SUPPORT_HANDLE") || ""; // e.g. "aicreators_support"

// ===== Gated channels (gated-channel.ts, 2026-12-04: CLAUDE MONTAJ admits only DARSLIKLAR members) =====
let __gatedCfg: { at: number; cfg: GatedConfig } | null = null;
async function loadGatedConfig(admin: any): Promise<GatedConfig> {
  if (__gatedCfg && Date.now() - __gatedCfg.at < 60_000) return __gatedCfg.cfg;
  const { data, error } = await admin.from("platform_settings").select("value").eq("key", "gated_channels").maybeSingle();
  if (error) throw new Error(`gated_channels read failed: ${error.message}`);
  const cfg = parseConfig(data?.value);
  __gatedCfg = { at: Date.now(), cfg };
  return cfg;
}
async function tgJson(method: string, body: Record<string, unknown>): Promise<TgResult> {
  const r = await tgApi(method, body);
  const j: any = await r.json().catch(() => null);
  return { ok: j?.ok === true, result: j?.result, description: j?.description ?? (j ? undefined : `http_${r.status}`) };
}
function gatedDeps(admin: any): GatedDeps {
  return {
    tg: tgJson,
    record: async (r) => {
      const { error } = await admin.rpc("gated_channel_record", {
        p_chat_id: r.chat_id, p_telegram_id: r.telegram_id, p_username: r.username, p_kind: r.kind, p_state: r.state,
        p_allowed_via: r.allowed_via ?? null, p_error: r.error ?? null,
      });
      if (error) {
        await logHealthOnce(admin, "gated_channel_failed", `record:${r.chat_id}:${r.telegram_id}`,
          { step: "record", chat_id: r.chat_id, telegram_id: r.telegram_id, state: r.state, error: String(error.message).slice(0, 200) },
          { source: "telegram-bot-webhook" });
      }
    },
    health: async (action, details, dedupe) => {
      if (dedupe) await logHealthOnce(admin, action, dedupe, details, { source: "telegram-bot-webhook" });
      else await logHealth(admin, action, details, { source: "telegram-bot-webhook" });
    },
  };
}

/**
 * The 15-min tick (cron gated-channel-reconcile): (1) chat_join_request + chat_member must be in the webhook's
 * allowed_updates — re-registered with the SAME url, secret and every update type already delivered; (2) each gated
 * channel gets its request-to-join link once (sent to admins); (3) pending requests / unverified joins re-checked.
 */
async function runGatedChannelReconcile(admin: any): Promise<Record<string, unknown>> {
  const report: Record<string, unknown> = { webhook: "ok" };
  const info = await tgJson("getWebhookInfo", {});
  const wi: any = info.result || {};
  const missing = info.ok ? missingUpdates(wi.allowed_updates) : [];
  if (!info.ok) {
    report.webhook = "unknown";
  } else if (missing.length) {
    if (!WEBHOOK_SECRET || !String(wi.url || "").includes("/telegram-bot-webhook")) {
      report.webhook = "not_fixed";
      await logHealthOnce(admin, "gated_channel_failed", "webhook:precondition",
        { step: "webhook", missing, reason: !WEBHOOK_SECRET ? "no secret in env" : "unexpected webhook url" }, { source: "telegram-bot-webhook" });
    } else {
      const body: Record<string, unknown> = {
        url: wi.url, secret_token: WEBHOOK_SECRET, allowed_updates: withRequiredUpdates(wi.allowed_updates),
        drop_pending_updates: false,
      };
      if (wi.max_connections) body.max_connections = wi.max_connections;
      // never ip_address: re-sending the pinned IP could lock the bot onto a stale address after a DNS move
      const set = await tgJson("setWebhook", body);
      report.webhook = set.ok ? `added:${missing.join(",")}` : "set_failed";
      if (set.ok) await logHealth(admin, "gated_channel_webhook_updated", { added: missing }, { source: "telegram-bot-webhook" });
      else await logHealthOnce(admin, "gated_channel_failed", "webhook:set", { step: "webhook", error: String(set.description || "").slice(0, 200) },
        { source: "telegram-bot-webhook" });
    }
  }
  __gatedCfg = null; // fresh config for the tick
  const cfg = await loadGatedConfig(admin);
  if (!cfg.enabled) return { ...report, enabled: false };
  const deps = gatedDeps(admin);
  const counts: Record<string, number> = {};
  for (const gate of cfg.channels) {
    if (!gate.invite_link) {
      const link = await tgJson("createChatInviteLink", { chat_id: gate.chat_id, name: "AI Creators — so'rov", creates_join_request: true });
      const url = (link.result as any)?.invite_link;
      if (link.ok && url) {
        const { data: saved } = await admin.rpc("gated_channel_set_invite_link", { p_chat_id: gate.chat_id, p_link: url });
        if (saved) {
          const { data: admins } = await admin.from("user_roles").select("profiles!inner(telegram_id)").in("role", ["admin", "superadmin"]);
          const ids = [...new Set(((admins || []) as any[]).map((a) => a.profiles?.telegram_id).filter(Boolean))].slice(0, 5);
          for (const id of ids) {
            await sendTelegram(BOT_TOKEN, "sendMessage", {
              chat_id: id, disable_web_page_preview: true,
              text: `🔐 ${gate.title}: qo'shilish so'rovi havolasi tayyor.\n\n${url}\n\nShu havolani tarqating. Bot DARSLIKLAR kanallari a'zolarini o'zi tasdiqlaydi, qolganlar so'rovda kutib turadi.`,
            }, { admin, purpose: "gated_channel_invite_link", recipientId: id });
          }
          report.invite_link = "created";
        }
      } else {
        await logHealthOnce(admin, "gated_channel_failed", `invite:${gate.chat_id}`,
          { step: "invite_link", chat_id: gate.chat_id, error: String(link.description || "").slice(0, 200) }, { source: "telegram-bot-webhook" });
      }
    }
    const { data: due, error } = await admin.from("gated_channel_joins")
      .select("telegram_id, username, kind, state, attempts")
      .eq("chat_id", gate.chat_id).in("state", ["pending", "unverified"])
      .gt("created_at", new Date(Date.now() - 30 * 86400_000).toISOString())
      .order("last_checked_at", { ascending: true, nullsFirst: true }).limit(25);
    if (error) throw new Error(`gated_channel_joins read failed: ${error.message}`);
    for (const row of (due || []) as any[]) {
      const st = await recheck(deps, gate, { telegram_id: Number(row.telegram_id), username: row.username, kind: row.kind });
      if (st) counts[st] = (counts[st] || 0) + 1;
      // bounded "unknown": a direct joiner Telegram keeps failing to answer for is INSIDE the channel unverified —
      // never removed on a guess, but after ~2 h (8 ticks) an admin is told who to check by hand ('alert' signal)
      if (st === "unverified" && row.kind === "direct" && Number(row.attempts) >= 8) {
        await logHealthOnce(admin, "gated_channel_failed", `unverified:${gate.chat_id}:${row.telegram_id}`,
          { step: "unverified_stuck", chat_id: gate.chat_id, channel: gate.title, telegram_id: Number(row.telegram_id),
            username: row.username, attempts: Number(row.attempts) }, { source: "telegram-bot-webhook" });
      }
    }
  }
  return { ...report, checked: counts };
}

async function tgApi(method: string, body: unknown): Promise<Response> {
  // The bot-core raw sender, called from dozens of heterogeneous per-call-site sends (incl.
  // member-forgiveness friendly messages where a recipient miss is EXPECTED, and answerCallbackQuery/
  // editMessageText); a blanket sendTelegram swap here would over-record routine member fumbling. The
  // outcome-critical sends (grade card #119, grade media #120) already record their own delivery
  // outcome; per-call-site adoption of the rest is a deferred follow-up.
  try {
    // eslint-disable-next-line no-restricted-syntax
    return await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(deepWellFormed(body)),
    });
  } catch (e) {
    // TOKEN CONTAINMENT: Deno's transport errors ("error sending request for url (...)") embed the FULL
    // request URL, which carries the bot token. Callers bubble these up into logError / console.error,
    // which is exactly how 11 rows of platform_error_log ended up holding the live token in plaintext.
    // Rethrow the same failure with the secret stripped; the method name is the diagnostic that matters.
    throw new Error(`telegram_transport_error (${method}): ${redactSecrets(e)}`);
  }
}

// A private message from a registered user means the bot may DM them: stamp profiles.telegram_write_access_at once
// (2026-10-05). It used to be stamped only by the Mini App sign-in (tg-miniapp-auth/write-access.ts), so 18 Challenge
// students who had pressed Start were treated as unreachable by every flag-based audience (reminders, broadcasts).
// Only for the profile whose telegram_id IS the sender (never a username-matched one); once per isolate per profile;
// a failed write is DB-visible.
const __writeAccessStamped = new Set<string>();
async function stampBotWriteAccess(admin: any, profile: any, fromId: number) {
  const id = String(profile?.id ?? "");
  if (!id || __writeAccessStamped.has(id)) return;
  if (Number(profile?.telegram_id) !== Number(fromId)) return;
  __writeAccessStamped.add(id);
  if (__writeAccessStamped.size > 5000) __writeAccessStamped.clear();
  try {
    const { error } = await admin.from("profiles")
      .update({ telegram_write_access_at: new Date().toISOString() })
      .eq("id", id).is("telegram_write_access_at", null);
    if (error) {
      __writeAccessStamped.delete(id);
      await logHealth(admin, "bot_write_access_stamp_failed", { profile_id: id, code: error.code ?? null },
        { source: "telegram-bot-webhook", targetUserId: id });
    }
  } catch (_e) { __writeAccessStamped.delete(id); }
}

// 🆘 support.ts deps: every Bot API call through sendTelegramResult (non-delivery is DB-visible); a reply-keyboard
// button or a typed intent is never taken as a description / an answer.
function supportDeps(admin: any) {
  return {
    call: async (method: string, payload: Record<string, unknown>) => {
      const { outcome, result } = await sendTelegramResult(BOT_TOKEN, method, payload, { admin, purpose: `support_${method}` });
      return { ok: outcome.ok, result, error: outcome.error };
    },
    // ONLY an exact reply-keyboard label ends a pending free-text flow (2026-10-11): typedIntent here swallowed every
    // «❓ Yordam» description containing vazifa / dars / ball / kurs — 11 of 11 since 10-06, silently.
    isMenuButton: (text: string) => !!buttonTextToCommand(text) || isEscapeWord(text),
  };
}

// Closed courses (course-closed-bot.ts, 2026-12-03): every sentence through sendTelegram, so a non-delivery is DB-visible.
function closedDeps(admin: any): ClosedBotDeps {
  return {
    db: admin,
    send: (chatId: number, text: string, extra?: Record<string, unknown>) =>
      sendTelegram(BOT_TOKEN, "sendMessage", { chat_id: chatId, text, disable_web_page_preview: true, ...(extra ?? {}) },
        { admin, purpose: "hw_course_closed", recipientId: chatId }),
  };
}

// 📸 ig-handle.ts deps: send as HTML; a reply-keyboard button or a typed intent is never taken as a username.
function igDeps() {
  return {
    send: (chatId: number, html: string) => sendMessage(chatId, html),
    // ONLY an exact reply-keyboard label ends a pending free-text flow (2026-10-11): typedIntent here swallowed every
    // «❓ Yordam» description containing vazifa / dars / ball / kurs — 11 of 11 since 10-06, silently.
    isMenuButton: (text: string) => !!buttonTextToCommand(text) || isEscapeWord(text),
  };
}

async function sendMessage(chatId: number, text: string, reply_markup?: unknown) {
  return tgApi("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...(reply_markup ? { reply_markup } : {}),
  });
}

// Telegram caps single sendMessage at 4096 chars. Split on line/word boundaries
// so long teacher feedback (>4096) is delivered in full instead of failing or
// being truncated. The reply_markup is attached only to the LAST chunk so the
// inline buttons stay with the final message the user sees.
async function sendLongMessage(chatId: number, text: string, reply_markup?: unknown) {
  const MAX = 3900; // leave headroom for HTML entities + parse_mode safety
  if (text.length <= MAX) return sendMessage(chatId, text, reply_markup);
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > MAX) {
    let cut = remaining.lastIndexOf("\n", MAX);
    if (cut < MAX * 0.5) cut = remaining.lastIndexOf(" ", MAX);
    if (cut < MAX * 0.5) cut = MAX;
    chunks.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut).replace(/^[\n ]+/, "");
  }
  if (remaining.length) chunks.push(remaining);
  let last: any;
  for (let i = 0; i < chunks.length; i++) {
    const isLast = i === chunks.length - 1;
    last = await sendMessage(chatId, chunks[i], isLast ? reply_markup : undefined);
  }
  return last;
}

// ===== Profile cards (student + teacher) — spec v1.1 Phase 1 =====
// Localized strings kept separate from T so the giant T literal stays untouched.
const PROF_T = {
  uz: {
    kbProfil: "👤 Profil",
    profGroup: "Guruh", profTeacher: "Ustoz",
    profStreak: "Streak", profRecord: "rekord", profModules: "Modullar", profLessons: "Darslar",
    profHomework: "Vazifalar", profAvg: "o'rt.", profRank: "Guruhda",
    profNextLevel: (need: number, lvl: number) => `${lvl}-darajagacha ${need} XP qoldi`,
    btnProfStats: "📊 Statistika", btnProfBadges: "🏆 Yutuqlarim",
    btnProfGroup: "👥 Guruh reytingi", btnProfOpen: "👤 Profilni ochish",
    btnEditName: "✏️ Ismni o'zgartirish", btnProfSettings: "⚙️ Sozlamalar",
    profOpenHint: "Statistika, yutuqlar, guruh reytingi va vazifalaringiz — barchasi profilingizda 👇",
    profGroupTitle: (g: string) => `👥 <b>${g} reytingi</b>`,
    profYou: "Siz", profToFirst: (xp: number) => `Birinchi o'ringa ${xp} XP qoldi ↑`,
    profNoGroup: "Siz hali guruhga qo'shilmagansiz.",
    profNoPointsYet: "Guruhda hali hech kimda ball yo'q — birinchi bo'ling! 🚀",
    profMeNoPoints: "Sizda hali ball yo'q — birinchi ballingiz bilan reytingda o'rin olasiz.",
    profRankUnavailable: "Reytingni hozir yuklab bo'lmadi — birozdan keyin qayta urinib ko'ring.",
    badgesTitle: "🏆 <b>Yutuqlarim</b>", badgesNone: "Hali nishonlar yo'q — birinchi darsni tugatib boshlang! 🚀",
    badgesLocked: (n: number) => `🔒 Yana ${n} ta nishon sizni kutmoqda`,
    tProfTitle: "🧑‍🏫 <b>Ustoz profili</b>",
    tGroups: "Guruhlar", tStudents: "Talabalar", tGraded: "Baholangan", tAvg: "o'rt. baho",
    tMembers: "A'zolar", tActive: "Faol (7 kun)", tCompletion: "Tugallanish", tPending: "Kutilmoqda",
    tTop: "TOP talabalar", tNoStudents: "Guruhda talabalar yo'q", tNoGroups: "Sizga hali guruh biriktirilmagan.",
    tSwitchHint: "Boshqa guruhga o'tish uchun tugmani bosing 👇",
    tLevelNames: ["Yangi ustoz", "Ustoz", "Katta ustoz", "Tajribali ustoz", "Top ustoz"],
    tBoardTitle: "🏆 Ustozlar reytingi (hafta)", tTeam: "Jamoa",
    tWeekLine: (g: number, ot: number | null, ar: number | null) =>
      `📈 Bu hafta: <b>${g}</b> baholandi${ot != null ? ` · ${ot}% vaqtida` : ""}${ar != null ? ` · ${ar}% javob` : ""}`,
  },
  ru: {
    kbProfil: "👤 Профиль",
    profGroup: "Группа", profTeacher: "Устоз",
    profStreak: "Стрик", profRecord: "рекорд", profModules: "Модули", profLessons: "Уроки",
    profHomework: "Задания", profAvg: "ср.", profRank: "В группе",
    profNextLevel: (need: number, lvl: number) => `До уровня ${lvl}: ${need} XP`,
    btnProfStats: "📊 Статистика", btnProfBadges: "🏆 Достижения",
    btnProfGroup: "👥 Рейтинг группы", btnProfOpen: "👤 Открыть профиль",
    btnEditName: "✏️ Изменить имя", btnProfSettings: "⚙️ Настройки",
    profOpenHint: "Статистика, достижения, рейтинг группы и задания — всё в вашем профиле 👇",
    profGroupTitle: (g: string) => `👥 <b>Рейтинг ${g}</b>`,
    profYou: "Вы", profToFirst: (xp: number) => `До 1-го места ${xp} XP ↑`,
    profNoGroup: "Вы ещё не добавлены в группу.",
    profNoPointsYet: "В группе пока ни у кого нет баллов — будьте первым! 🚀",
    profMeNoPoints: "У вас пока нет баллов — с первым баллом вы займёте место в рейтинге.",
    profRankUnavailable: "Не удалось загрузить рейтинг — попробуйте ещё раз чуть позже.",
    badgesTitle: "🏆 <b>Достижения</b>", badgesNone: "Пока нет значков — завершите первый урок! 🚀",
    badgesLocked: (n: number) => `🔒 Ещё ${n} значков ждут вас`,
    tProfTitle: "🧑‍🏫 <b>Профиль устоза</b>",
    tGroups: "Группы", tStudents: "Студенты", tGraded: "Проверено", tAvg: "ср. балл",
    tMembers: "Участники", tActive: "Активны (7 дн.)", tCompletion: "Завершение", tPending: "Ожидают",
    tTop: "ТОП студенты", tNoStudents: "В группе нет студентов", tNoGroups: "Вам ещё не назначены группы.",
    tSwitchHint: "Нажмите кнопку, чтобы переключить группу 👇",
    tLevelNames: ["Молодой педагог", "Педагог", "Старший педагог", "Опытный педагог", "Топ-педагог"],
    tBoardTitle: "🏆 Рейтинг устозов (неделя)", tTeam: "Команда",
    tWeekLine: (g: number, ot: number | null, ar: number | null) =>
      `📈 За неделю: <b>${g}</b> проверено${ot != null ? ` · ${ot}% вовремя` : ""}${ar != null ? ` · ${ar}% ответ` : ""}`,
  },
  en: {
    kbProfil: "👤 Profile",
    profGroup: "Group", profTeacher: "Teacher",
    profStreak: "Streak", profRecord: "best", profModules: "Modules", profLessons: "Lessons",
    profHomework: "Homework", profAvg: "avg", profRank: "In group",
    profNextLevel: (need: number, lvl: number) => `${need} XP to level ${lvl}`,
    btnProfStats: "📊 Statistics", btnProfBadges: "🏆 Achievements",
    btnProfGroup: "👥 Group rating", btnProfOpen: "👤 Open my profile",
    btnEditName: "✏️ Edit my name", btnProfSettings: "⚙️ Settings",
    profOpenHint: "Statistics, achievements, group rating and homework — all in your profile 👇",
    profGroupTitle: (g: string) => `👥 <b>${g} rating</b>`,
    profYou: "You", profToFirst: (xp: number) => `${xp} XP to reach #1 ↑`,
    profNoGroup: "You haven't been added to a group yet.",
    profNoPointsYet: "Nobody in the group has points yet — be the first! 🚀",
    profMeNoPoints: "You have no points yet — your first point puts you on the board.",
    profRankUnavailable: "Couldn't load the rating right now — please try again in a moment.",
    badgesTitle: "🏆 <b>Achievements</b>", badgesNone: "No badges yet — finish your first lesson! 🚀",
    badgesLocked: (n: number) => `🔒 ${n} more badges are waiting for you`,
    tProfTitle: "🧑‍🏫 <b>Teacher profile</b>",
    tGroups: "Groups", tStudents: "Students", tGraded: "Graded", tAvg: "avg score",
    tMembers: "Members", tActive: "Active (7d)", tCompletion: "Completion", tPending: "Pending",
    tTop: "TOP students", tNoStudents: "No students in this group", tNoGroups: "No groups assigned to you yet.",
    tSwitchHint: "Tap a button to switch groups 👇",
    tLevelNames: ["Rising teacher", "Teacher", "Senior teacher", "Expert teacher", "Top teacher"],
    tBoardTitle: "🏆 Teacher rating (week)", tTeam: "Team",
    tWeekLine: (g: number, ot: number | null, ar: number | null) =>
      `📈 This week: <b>${g}</b> graded${ot != null ? ` · ${ot}% on time` : ""}${ar != null ? ` · ${ar}% answered` : ""}`,
  },
} as const;

function escHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** For a CONTENT-ONLY course (Challenge 6.0 since 2026-10-08: lessons + homework, platform_settings.rating_mode) the
 *  rating's own points from rating_points() — the same source as the web home + Profil screens. Null for every other
 *  course, which keeps lifetime XP exactly as before. Never throws; a failed read is DB-visible and falls back. */
async function contentRatingPoints(admin: any, userId: string): Promise<number | null> {
  try {
    const { data, error } = await admin.rpc("rating_points", { _uid: userId });
    if (error) throw new Error(String(error.message || error.code || "error"));
    const row: any = Array.isArray(data) ? data[0] : data;
    return row?.content_only === true && typeof row.points === "number" ? row.points : null;
  } catch (e) {
    await logHealthOnce(admin, "rating_points_failed", `bot:${userId}`, { error: String((e as Error)?.message || e).slice(0, 300) },
      { targetUserId: userId, source: "telegram-bot-webhook" });
    return null;
  }
}

/** Student profile card TEXT: compact greeting with level, XP, streak and group rank. Its keyboard is
 *  profileViewRows(…, "card"); the tabs edit this same message in place (profile-tabs.ts). */
async function buildProfileCard(admin: any, userId: string, locale: Locale): Promise<{ text: string }> {
  const p = PROF_T[locale];
  const [{ data: prof }, statsRes, { ranking }, contentPts] = await Promise.all([
    admin.from("profiles").select("name, last_name").eq("id", userId).maybeSingle(),
    admin.rpc("profile_stats", { uid: userId }),
    loadGroupRanking(admin, userId, "telegram-bot-webhook"),
    contentRatingPoints(admin, userId),
  ]);
  const s: any = Array.isArray(statsRes.data) ? statsRes.data[0] : statsRes.data;
  const name = escHtml(`${prof?.name || ""}`.trim() || "Talaba");

  // A content-only course (Challenge 6.0) shows the rating's own points and no level (the level counts lifetime XP,
  // a different scale); every other course keeps "L{level} ⚡{lifetime} XP" as before.
  const bits: string[] = [contentPts != null ? `⚡${contentPts} XP` : `L${s?.level ?? 1} ⚡${s?.total_xp ?? 0} XP`];
  if ((s?.current_streak ?? 0) > 0) bits.push(`${s.current_streak}🔥`);
  // The rank comes from the same GroupRanking as 📊 Statistika and 👥 Guruh reytingi (group_leaderboard), and
  // only for a student with ≥ 1 point: at 0 points the order is streak-then-uuid, i.e. meaningless.
  const rankBit = cardRankBit(ranking);
  if (rankBit) bits.push(rankBit);

  const text = `👤 <b>${name}</b> · ${bits.join(" · ")}\n\n${p.profOpenHint}`;
  return { text };
}

/** The keyboard of a Profil view (profile-tabs.ts): tabs that edit in place, ↗ Mini App buttons, ✏️ name, 🌐 Til.
 *  ✏️ reuses the confirm-your-name flow (name:edit → awaiting_name → preview → name:yes). */
async function profileViewRows(admin: any, chatId: number, userId: string, locale: Locale, view: "card" | "stats" | "badges" | "group") {
  const p = PROF_T[locale];
  const web = await profileWebCells(admin, {
    chatId, locale, openLabel: p.btnProfOpen, webhookOn: __studentMiniAppEnabled?.on === true,
    magicLink: (lp) => createMagicLink(admin, userId, "login", lp),
  });
  return profileRows(view, {
    card: p.kbProfil, stats: p.btnProfStats, badges: p.btnProfBadges, group: p.btnProfGroup,
    settings: p.btnProfSettings, editName: p.btnEditName, lang: T[locale].kbLang,
  }, web);
}

/** Badges list for the bot (earned + locked teaser). */
async function buildBadgesMessage(admin: any, userId: string, locale: Locale): Promise<string> {
  const p = PROF_T[locale];
  const lang = locale === "ru" ? "name_ru" : locale === "en" ? "name_en" : "name_uz";
  const [{ data: all }, { data: mine }] = await Promise.all([
    admin.from("badges").select(`id, icon, position, ${lang}`).order("position"),
    admin.from("user_badges").select("badge_id").eq("user_id", userId),
  ]);
  const earned = new Set(((mine || []) as any[]).map((r) => r.badge_id));
  const rows = (all || []) as any[];
  const got = rows.filter((b) => earned.has(b.id));
  const lines = [p.badgesTitle, ""];
  if (!got.length) {
    lines.push(p.badgesNone);
  } else {
    for (const b of got) lines.push(`${b.icon || "🏅"} ${escHtml(b[lang] || "")}`);
  }
  const lockedCount = rows.length - got.length;
  if (lockedCount > 0) lines.push("", p.badgesLocked(lockedCount));
  return lines.join("\n");
}

/** 👥 Guruh reytingi: the group's points leaderboard (same GroupRanking as the card and 📊 Statistika). */
async function buildGroupBoardMessage(admin: any, userId: string, locale: Locale): Promise<string> {
  const p = PROF_T[locale];
  const { data: prof } = await admin.from("profiles").select("group_id").eq("id", userId).maybeSingle();
  if (!prof?.group_id) return p.profNoGroup;
  const [{ data: g }, { ranking, failed }] = await Promise.all([
    admin.from("groups").select("name").eq("id", prof.group_id).maybeSingle(),
    loadGroupRanking(admin, userId, "telegram-bot-webhook"),
  ]);
  const title = p.profGroupTitle(escHtml(g?.name || ""));
  // A failed read is "try again", never "you are not in a group" (it used to fall through to profNoGroup).
  if (failed) return [title, "", p.profRankUnavailable].join("\n");
  if (!ranking.rows.length) return p.profNoGroup;
  return [title, "", ...boardLines(ranking, {
    you: p.profYou, toFirst: p.profToFirst, noPointsYet: p.profNoPointsYet, meNoPoints: p.profMeNoPoints,
  })].join("\n");
}

/** Teacher profile card with per-group stats, one-tap group switching and the teacher-ux.ts action buttons.
 *  `view.chatId`: the private chat it goes to (its Mini App buttons are built for it); `view.readOnly`: an admin
 *  impersonating — no TOP / Faolsizlar (their tg:pick callback stores the active group, a write). */
async function buildTeacherProfileCard(
  admin: any, teacherId: string, locale: Locale, groupId?: string | null,
  view: { chatId?: number | null; readOnly?: boolean } = {},
): Promise<{ text: string; keyboard: any }> {
  const p = PROF_T[locale];
  const [{ data: prof }, statsRes, groupsRes, xpRes, weekRes, lbRes] = await Promise.all([
    admin.from("profiles").select("name, last_name, bio, active_teacher_group_id").eq("id", teacherId).maybeSingle(),
    admin.rpc("teacher_profile_stats", { uid: teacherId }),
    admin.rpc("teacher_groups", { uid: teacherId }),
    admin.rpc("teacher_xp", { uid: teacherId }),
    admin.rpc("teacher_weekly_self", { uid: teacherId, p_days: 7 }),
    admin.rpc("teacher_leaderboard", { uid: teacherId, _limit: 30 }),
  ]);
  const s: any = Array.isArray(statsRes.data) ? statsRes.data[0] : statsRes.data;
  const groups = ((groupsRes.data || []) as any[]);
  const xp: any = Array.isArray(xpRes.data) ? xpRes.data[0] : xpRes.data;
  const week: any = Array.isArray(weekRes.data) ? weekRes.data[0] : weekRes.data;
  const board = ((lbRes.data || []) as any[]);
  const name = escHtml(`${prof?.name || ""} ${prof?.last_name || ""}`.trim() || "Ustoz");

  const lines: string[] = [];
  lines.push(p.tProfTitle);
  lines.push(`👤 <b>${name}</b>`);
  // Level + XP badge (recognition/mastery), reusing the generic XP curve; ladder tops at "Top ustoz".
  const LVL_EMOJI = ["🌱", "📗", "🎓", "🏅", "🏆"];
  const tLvl = xp?.level ?? 1;
  const tLvlName = p.tLevelNames[Math.min(tLvl, p.tLevelNames.length) - 1] || `L${tLvl}`;
  const tLvlEmoji = LVL_EMOJI[Math.min(tLvl, LVL_EMOJI.length) - 1] || "🎓";
  lines.push(`${tLvlEmoji} <b>${tLvlName}</b> · ⚡${xp?.total_xp ?? 0} XP`);
  if (prof?.bio) lines.push(`<i>${escHtml(String(prof.bio))}</i>`);
  lines.push("");
  lines.push(`👥 ${p.tGroups}: <b>${s?.groups_count ?? 0}</b> · ${p.tStudents}: <b>${s?.students_total ?? 0}</b>`);
  lines.push(`✅ ${p.tGraded}: <b>${s?.graded_total ?? 0}</b>${s?.avg_score_given ? ` (${p.tAvg} ${s.avg_score_given}/10)` : ""}`);
  // Your week — throughput + responsiveness, framed as impact (only when there's something to show).
  if (week && (Number(week.graded) > 0 || Number(week.questions) > 0)) {
    lines.push(p.tWeekLine(
      Number(week.graded) || 0,
      week.on_time_pct == null ? null : Number(week.on_time_pct),
      week.answer_rate == null ? null : Number(week.answer_rate),
    ));
  }

  if (!groups.length) {
    lines.push("", p.tNoGroups);
    return { text: lines.join("\n"), keyboard: undefined };
  }

  const sel = groups.find((g) => g.group_id === (groupId || prof?.active_teacher_group_id)) || groups[0];
  lines.push("");
  lines.push(`📍 <b>${escHtml(sel.group_name)}</b>${sel.course_name ? ` · ${escHtml(sel.course_name)}` : ""}`);
  lines.push(`${p.tMembers}: <b>${sel.total_students}</b> · ${p.tActive}: <b>${sel.active_7d}</b>`);
  lines.push(`${p.tCompletion}: <b>${sel.avg_completion_pct}%</b> · ${p.tPending}: <b>${sel.pending_homework}</b>`);

  const { data: topData } = await admin.rpc("teacher_group_top", { uid: teacherId, _group_id: sel.group_id, _limit: 5 });
  const top = ((topData || []) as any[]);
  lines.push("", `🏆 ${p.tTop}:`);
  if (!top.length) {
    lines.push(p.tNoStudents);
  } else {
    const medal = (r: number) => (r === 1 ? "🥇" : r === 2 ? "🥈" : r === 3 ? "🥉" : ` ${r}.`);
    for (const st of top) {
      lines.push(`${medal(st.rank)} ${escHtml(`${st.first_name} ${st.last_initial ? st.last_initial + "." : ""}`.trim())} — ⚡${st.total_xp}${st.current_streak > 0 ? ` · ${st.current_streak}🔥` : ""}`);
    }
  }

  // Weekly teacher leaderboard (friendly competition): top 3 + you + team total, with movement.
  if (board.length && board.some((b) => (b.week_xp || 0) > 0)) {
    const teamXp = board.reduce((sum, b) => sum + (b.week_xp || 0), 0);
    const bmedal = (r: number) => (r === 1 ? "🥇" : r === 2 ? "🥈" : r === 3 ? "🥉" : ` ${r}.`);
    const move = (b: any) => (b.prev_rank && b.rank < b.prev_rank ? " ↑" : b.prev_rank && b.rank > b.prev_rank ? " ↓" : "");
    lines.push("", p.tBoardTitle);
    for (const b of board.filter((x) => x.rank <= 3 || x.is_me)) {
      const nm = b.is_me ? `<b>${p.profYou}</b>` : escHtml(`${b.first_name} ${b.last_initial ? b.last_initial + "." : ""}`.trim());
      lines.push(`${bmedal(b.rank)} ${nm} — ⚡${b.week_xp}${move(b)}`);
    }
    lines.push(`👥 ${p.tTeam}: <b>${teamXp}</b> XP`);
  }

  // One-tap group switching: a button per OTHER group re-renders this card in place. Above them (teacher-ux.ts):
  // 🏆 TOP · 😴 Faolsizlar · ⚙️ Sozlamalar for the group on this card, and 📊 / 📣 into the teacher Mini App.
  const others = groups.filter((g) => g.group_id !== sel.group_id);
  const keyboard = await teacherCardKeyboard(admin, {
    chatId: view.chatId, locale, groupId: sel.group_id,
    canPick: !view.readOnly && (await getRolePersona(admin, teacherId)) === "teacher",
    switchRows: others.map((g) => [{ text: `👥 ${g.group_name}`, callback_data: `tprof:g:${g.group_id}` }]),
  });
  if (others.length) lines.push("", p.tSwitchHint);
  return { text: lines.join("\n"), keyboard };
}

// ===== One-off migration broadcast (invoked via x-internal-secret, action=migration_broadcast) =====
const BCAST_T = {
  uz: {
    body: [
      "📢 <b>Muhim yangilik!</b>",
      "",
      "Platformamiz yangi manzilga ko'chdi: <b>aicreator.academy</b>",
      "",
      "Barcha darslaringiz, statistikangiz, vazifalaringiz va yutuqlaringiz <b>to'liq saqlangan</b> — hech narsa yo'qolmagan! ✅",
      "",
      "⚠️ Eski havolalar endi ishlamaydi. Quyidagi tugma orqali kiring va yangi 👤 Profil bo'limini ham ko'ring 👇",
      "",
      "<i>Agar pastdagi tugmalar yangilanmasa, /start ni bosing.</i>",
    ].join("\n"),
    cta: "Kirish va yangi profilingiz 👇",
    btnSite: "🌐 Saytga kirish", btnProfile: "👤 Profilim",
  },
  ru: {
    body: [
      "📢 <b>Важная новость!</b>",
      "",
      "Платформа переехала на новый адрес: <b>aicreator.academy</b>",
      "",
      "Все ваши уроки, статистика, задания и достижения <b>полностью сохранены</b> — ничего не потеряно! ✅",
      "",
      "⚠️ Старые ссылки больше не работают. Войдите по кнопке ниже и загляните в новый раздел 👤 Профиль 👇",
      "",
      "<i>Если кнопки внизу не обновились — нажмите /start.</i>",
    ].join("\n"),
    cta: "Вход и ваш новый профиль 👇",
    btnSite: "🌐 Открыть сайт", btnProfile: "👤 Мой профиль",
  },
  en: {
    body: [
      "📢 <b>Important update!</b>",
      "",
      "Our platform has moved to a new address: <b>aicreator.academy</b>",
      "",
      "All your lessons, statistics, homework and achievements are <b>fully preserved</b> — nothing is lost! ✅",
      "",
      "⚠️ Old links no longer work. Sign in with the button below and check out the new 👤 Profile 👇",
      "",
      "<i>If the buttons below didn't update, tap /start.</i>",
    ].join("\n"),
    cta: "Sign in & your new profile 👇",
    btnSite: "🌐 Open the site", btnProfile: "👤 My profile",
  },
} as const;

async function runMigrationBroadcast(admin: any, mode: "test" | "all") {
  // Register slash commands once (discoverability of /profil in the "/" menu).
  try {
    await tgApi("setMyCommands", {
      commands: [
        { command: "start", description: "Boshlash / Menyu" },
        { command: "profil", description: "👤 Profil va statistika" },
        { command: "davom", description: "📚 Darsni davom ettirish" },
        { command: "vazifalar", description: "📝 Uy vazifalarim" },
        { command: "til", description: "🌐 Til / Язык / Language" },
        { command: "yordam", description: "❓ Yordam" },
      ],
    });
  } catch (e) { console.error("setMyCommands failed", e); }

  // Targets: active, telegram-linked. Test mode → admins/superadmins only.
  const { data: profs } = await admin
    .from("profiles")
    .select("id, telegram_id, preferred_locale, status, archived_at")
    .not("telegram_id", "is", null)
    .eq("status", "active")
    .is("archived_at", null);
  let targets = (profs || []) as any[];
  if (mode === "test") {
    const { data: adminRoles } = await admin
      .from("user_roles").select("user_id").in("role", ["admin", "superadmin"]);
    const adminIds = new Set(((adminRoles || []) as any[]).map((r) => r.user_id));
    targets = targets.filter((p) => adminIds.has(p.id));
  }

  // Resumable: skip anyone already marked sent (dedup via notifications_log),
  // and process at most BATCH per invocation so the gateway's 150s idle
  // timeout can't kill a long run mid-flight. Caller re-invokes until remaining=0.
  const { data: sentRows } = await admin
    .from("notifications_log").select("user_id").eq("notification_type", "migration_broadcast");
  const already = new Set(((sentRows || []) as any[]).map((r) => r.user_id));
  const pending = targets.filter((p) => !already.has(p.id));
  const BATCH = 100;
  const batch = pending.slice(0, BATCH);

  // This path is reached via the internal ops branch, which bypasses the top-level priming — prime
  // the Mini App kill-switch here so the persistent teacher keyboards sent below reflect it too.
  try { await loadTeacherMiniAppEnabled(admin); } catch (_e) { /* best-effort */ }
  try { await loadStudentMiniAppEnabled(admin); } catch (_e) { /* best-effort */ }

  let ok = 0, fail = 0;
  const failures: string[] = [];
  for (const p of batch) {
    try {
      const locale: Locale = normLocale(p.preferred_locale);
      const b = BCAST_T[locale];
      const persona = await getPersona(admin, p.id);
      // Msg 1: announcement carrying the NEW persistent keyboard (passive refresh).
      const r1 = await sendMessage(Number(p.telegram_id), b.body, replyKeyboardFor(Number(p.telegram_id), locale, persona));
      const j1 = await r1.json().catch(() => ({}));
      if (!j1?.ok) throw new Error(j1?.description || `sendMessage failed`);
      // Msg 2: personal login button + profile shortcut.
      const url = await createMagicLink(admin, p.id, "login", "/dashboard");
      await sendMessage(Number(p.telegram_id), b.cta, {
        inline_keyboard: [[{ text: b.btnSite, url }], [{ text: b.btnProfile, callback_data: "prof:card" }]],
      });
      await admin.from("notifications_log").insert({
        user_id: p.id, notification_type: "migration_broadcast",
        payload: { mode }, sent_at: new Date().toISOString(),
      });
      ok++;
    } catch (e) {
      fail++;
      if (failures.length < 8) failures.push(`${p.telegram_id}: ${e instanceof Error ? e.message : e}`);
    }
    await new Promise((r) => setTimeout(r, 40)); // ~25 msg-pairs/sec, under Telegram's cap
  }

  const report = {
    mode, targets: targets.length, batch: batch.length, ok, fail,
    remaining: Math.max(pending.length - batch.length, 0), failures, at: new Date().toISOString(),
  };
  try {
    await admin.from("app_settings").upsert(
      { key: `migration_broadcast_${mode}`, value: report }, { onConflict: "key" });
  } catch (_e) { /* best-effort */ }
  console.log("migration_broadcast", JSON.stringify(report));
  return report;
}

function getMainKeyboard(locale: Locale) {
  const t = T[locale];
  // 👤 Profil replaced 📊 Statistikam — all stats now live inside the profile
  // web app. The old kbStreak button (cached keyboards) still routes to /galaba.
  // Student Mini App entry (kill-switch platform_settings.student_miniapp, default OFF): when enabled
  // an extra top row opens the Mini App (grades/points/lessons) via a signed-initData web_app button;
  // when disabled the keyboard is BYTE-IDENTICAL to before (no extra row). web_app reply buttons work
  // only in private chats — exactly where this keyboard is sent to a resolved student.
  const rows: any[] = [];
  if (__studentMiniAppEnabled?.on) {
    rows.push([{ text: MINIAPP_STUDENT_LABEL[locale], web_app: { url: `${MINIAPP_BASE}/dashboard` } }]);
  }
  rows.push(
    [{ text: t.kbDavom }],
    // 👤 Profil is back (owner, 2026-10-08: no Instagram tasks any more). The 📸 Instagram qo‘shish button of
    // 2026-10-04 still maps to /instagram in buttonTextToCommand, so a student's cached keyboard keeps working.
    [{ text: PROF_T[locale].kbProfil }, { text: t.kbHomework }],
    [{ text: t.kbCert }, { text: t.kbLang }],
    // 🎁 bonus-course channels + 📣 the course's channel and the student's group (links-menu.ts, 2026-11-27).
    [{ text: t.kbBonus }, { text: t.kbCourseTg }],
    [{ text: t.kbHelp }],
  );
  return {
    keyboard: rows,
    resize_keyboard: true,
    is_persistent: true,
  };
}

function getAdminKeyboard(locale: Locale) {
  const t = T[locale] as any;
  // Slimmed 2026-07-12 per owner: statistics-first. Grading/Homeworks/inactive/never-active
  // buttons removed — their slash commands (/baholash, /inactive3, /nevr, …) still work, and
  // per-group detail lives behind inline buttons under 📊 Statistika.
  return {
    keyboard: [
      // 🆘 the support inbox (2026-10-08): new + older open tickets, opened from here
      [{ text: t.adminKbAnalytics }, { text: t.adminKbTickets }],
      // Mini App: opens the broadcast composer inside Telegram (auth via signed initData, admin-only).
      [{ text: t.adminKbBroadcast, web_app: { url: "https://www.aicreator.academy/tg/broadcast" } }],
      [{ text: t.adminKbClaude }],
      [{ text: t.adminKbNew }],
      [{ text: t.adminKbStudentMode }, { text: t.kbLang }],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

// ── Teacher Mini App entry wiring (Phase 1, Task 7) ───────────────────────────────────────────
// Web-app buttons must point at the BotFather-registered https domain — NOT the getSiteUrl
// clean-domain override (which may not be registered for Mini Apps). Mirror the admin /tg/broadcast
// web_app button (which hardcodes this same canonical domain).
const MINIAPP_BASE = SITE_URL || "https://www.aicreator.academy";

// Kill-switch: platform_settings.teacher_miniapp = {"enabled": bool} (Task-1 migration seeds true).
// An ABSENT row defaults to ENABLED (matches the seed); a PRESENT row enables ONLY on literal true,
// so any false/malformed value disables the Mini App entry (📝 Baholash + ☰ fall back to the plain
// bot command). Cached ~60s; primed once per request so every teacher-keyboard render reflects state.
let __teacherMiniAppEnabled: { on: boolean; at: number } | null = null;
async function loadTeacherMiniAppEnabled(admin: any): Promise<boolean> {
  if (__teacherMiniAppEnabled && Date.now() - __teacherMiniAppEnabled.at < 60_000) return __teacherMiniAppEnabled.on;
  let on = true; // absent row → enabled (seed is {"enabled": true})
  try {
    const { data } = await admin.from("platform_settings").select("value").eq("key", "teacher_miniapp").maybeSingle();
    if (data) on = (data.value as any)?.enabled === true; // present row: only literal true enables
  } catch (e) {
    // Health signal: a persistent read failure keeps the enabled default (fail-open) — log so a
    // systemic platform_settings/DB problem is visible instead of silently masked.
    console.error("teacher-miniapp: kill-switch read failed", e);
  }
  __teacherMiniAppEnabled = { on, at: Date.now() };
  return on;
}

// ☰ menu button (both personas) → menu-button.ts: the same labels/URLs as before (📝 Ustoz → /tg/teacher for
// teacher/admin, 🚀 Ilovani ochish → /dashboard for students; Telegram's default menu when that role's flag is
// off), now also re-synced on inline-button taps, with every non-ok outcome DB-visible, and swept for every
// current member by menu-sweep.ts. Throttled per chat (1h per state); never throws.
function menuSyncOpts(persona: Persona, locale: Locale) {
  const s = __studentMiniAppEnabled?.on === true;
  const t = __teacherMiniAppEnabled?.on === true;
  return { role: persona, locale, on: persona === "student" ? s : t, base: MINIAPP_BASE, sig: flagSig(s, t, MINIAPP_BASE) };
}

// ── Student Mini App entry wiring ─────────────────────────────────────────────────────────────
// Kill-switch: platform_settings.student_miniapp = {"enabled": bool}, seeded FALSE (default OFF).
// UNLIKE the teacher flag, an ABSENT row defaults to DISABLED and ONLY a literal true enables — so a
// missing/malformed value can never open the student entry (fail-closed). Cached 60s; primed per request.
const MINIAPP_STUDENT_LABEL: Record<Locale, string> = {
  uz: "🚀 Ilovani ochish",
  ru: "🚀 Открыть приложение",
  en: "🚀 Open the app",
};
let __studentMiniAppEnabled: { on: boolean; at: number } | null = null;
async function loadStudentMiniAppEnabled(admin: any): Promise<boolean> {
  if (__studentMiniAppEnabled && Date.now() - __studentMiniAppEnabled.at < 60_000) return __studentMiniAppEnabled.on;
  let on = false; // default OFF: absent/malformed row → disabled (seed is {"enabled": false})
  try {
    const { data } = await admin.from("platform_settings").select("value").eq("key", "student_miniapp").maybeSingle();
    if (data) on = (data.value as any)?.enabled === true; // only literal true enables
  } catch (e) {
    // Fail CLOSED (default off already) — log so a systemic platform_settings/DB read problem is visible.
    console.error("student-miniapp: kill-switch read failed", e);
  }
  __studentMiniAppEnabled = { on, at: Date.now() };
  return on;
}

function getTeacherKeyboard(locale: Locale, pendingCount?: number) {
  const t = T[locale] as any;
  // "Data-Six" layout — ranked by 2 months of real taps (Baholash 848 ≫
  // Statistika 148 > Vazifalar 73 > Talabalarim 38 > Xabar 15). Occasional
  // items (TOP, Faolsizlar, Sozlamalar, Til, group switching) live in 👤 Profil.
  const grade = pendingCount && pendingCount > 0 ? `${t.tKbGrade} (${pendingCount})` : t.tKbGrade;
  // Mini App entry (kill-switch above): enabled → 📝 Baholash opens the mobile grading Mini App;
  // disabled → plain text button (maps to /baholash, the existing bot grading flow — unchanged).
  const gradeBtn = __teacherMiniAppEnabled?.on
    ? { text: grade, web_app: { url: `${MINIAPP_BASE}/tg/teacher/grade` } }
    : { text: grade };
  return {
    keyboard: [
      // ❓ Savollar (2026-10-10): the «KURATORGA SAVOLLAR» inbox — new vs waiting questions (teacher-questions-bot.ts)
      [gradeBtn, { text: TQ_BUTTON[locale] }],
      [{ text: t.tKbStats }, { text: t.tKbHomework }],
      [{ text: t.tKbStudents }, { text: t.tKbBroadcast }],
      [{ text: PROF_T[locale].kbProfil }],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
}

type Persona = "student" | "admin" | "teacher";

function keyboardFor(locale: Locale, persona: Persona) {
  if (persona === "admin") return getAdminKeyboard(locale);
  if (persona === "teacher") return getTeacherKeyboard(locale);
  return getMainKeyboard(locale);
}

// A teacher-and-student user's private chat (role-mode.ts) gets one more row: 🎓 O'quvchi rejimi under the teacher
// keyboard, 👨‍🏫 Ustoz rejimi under the student one. Everyone else's keyboard is byte-identical to before.
function withModeRow<K extends { keyboard: any[][] }>(chatId: number, kb: K, persona: Persona, locale: Locale): K {
  return persona !== "admin" && isDualChat(chatId) ? withModeSwitchRow(kb, persona, locale) : kb;
}

// The persistent reply keyboard for a chat. In a teacher-and-student user's chat it is ALWAYS their current mode's
// keyboard (+ the switch row), whichever persona the caller passed — e.g. a teacher flow they reach through an inline
// button in student mode (a grading /cancel) must not hand them teacher buttons that student routing then ignores.
function replyKeyboardFor(chatId: number, locale: Locale, persona: Persona) {
  const mode = persona === "admin" ? null : dualChatMode(chatId);
  return mode ? withModeSwitchRow(keyboardFor(locale, mode), mode, locale) : keyboardFor(locale, persona);
}

// Send a message that always carries the persistent reply keyboard.
async function sendWithKeyboard(chatId: number, text: string, locale: Locale, isAdmin = false, persona?: Persona) {
  const p: Persona = persona || (isAdmin ? "admin" : "student");
  return sendMessage(chatId, text, replyKeyboardFor(chatId, locale, p));
}

// Send a Telegram document (e.g., CSV) via multipart upload.
async function sendDocument(chatId: number, filename: string, content: string, caption?: string) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  if (caption) {
    form.append("caption", caption);
    form.append("parse_mode", "HTML");
  }
  form.append("document", new Blob([content], { type: "text/csv;charset=utf-8" }), filename);
  // Multipart FormData sendDocument (CSV export); sendTelegram() is JSON-body only, so this can't route
  // through the primitive until it grows a multipart variant. Low-volume admin export.
  try {
    // eslint-disable-next-line no-restricted-syntax
    return await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`, {
      method: "POST",
      body: form,
    });
  } catch (e) {
    // Same token containment as tgApi — this is the only other raw Telegram fetch in the file. Today the
    // throw happens to land in the top-level handler, which redacts; that is luck, not design, and one
    // intermediate catch that logs `e` would reopen the leak. Contain it at the source instead.
    throw new Error(`telegram_transport_error (sendDocument): ${redactSecrets(e)}`);
  }
}

// Re-send a Telegram voice note by its file_id (grade voice feedback). file_id-based → the audio
// stays on Telegram's servers, no download/upload, robust re-delivery.
//
// Returns the CLASSIFIED outcome, not a bare boolean. It used to return `!!j?.ok` and throw Telegram's
// reason away, so every grade_voice_delivery_failed row said only "failed": a student who blocked the bot
// (expected, ~70% reach) looked exactly like a broken voice path, and no detector could count one without
// the other. Callers now record error + recipient_error, the same contract as grade_card_dm_failed, so
// grade_delivery_watchdog_fast / hw_dm_health_stats can alarm on the non-recipient class only.
// Never throws; a transport failure (tgApi already stripped the token) is recorded as "transport_error".
type VoiceSendOutcome = { ok: boolean; error: string | null; recipient: boolean; terminal: boolean; content: boolean };
async function sendVoice(chatId: number, fileId: string, caption?: string): Promise<VoiceSendOutcome> {
  let status = 0;
  let j: any = null;
  try {
    const resp = await tgApi("sendVoice", {
      chat_id: chatId, voice: fileId,
      ...(caption ? { caption, parse_mode: "HTML" } : {}),
    });
    status = resp.status;
    j = await resp.json().catch(() => null);
  } catch (_e) {
    j = { ok: false, description: "transport_error" };
  }
  const { ok, error } = tgResult(j, status);
  return { ok, error, recipient: isRecipientError(error), terminal: isTerminal(error), content: isContentError(error) };
}

// DB-visible error capture — a caught exception / genuine failure lands in platform_error_log so
// the detectors + ops agent can see and classify it. NEVER called for expected member behaviour
// (wrong button, stale tap) — those are handled gracefully and are not errors. Logging must never
// throw or block the request.
async function logError(
  admin: any, source: string, message: unknown,
  ctx: { action?: string; user_id?: string | null; telegram_id?: number | null; context?: Record<string, unknown> } = {},
): Promise<void> {
  try {
    await admin.from("platform_error_log").insert({
      source,
      action: ctx.action ?? null,
      // Defence in depth behind tgApi's containment: a future call site that hands us a raw
      // token-bearing string still cannot persist it (the trigger from 20260912010000 is layer three).
      message: redactSecrets(message).slice(0, 1000),
      user_id: ctx.user_id ?? null,
      telegram_id: ctx.telegram_id ?? null,
      context: redactJson(ctx.context ?? {}),
    });
  } catch (_e) { /* error logging must never throw */ }
}

async function isAdminUser(admin: any, userId: string): Promise<boolean> {
  const { data } = await admin
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .eq("role", "admin")
    .maybeSingle();
  return !!data;
}

/** Every role of a user (user_roles). A read error = no roles = student, as the old per-role reads did. */
async function getUserRoles(admin: any, userId: string): Promise<string[]> {
  const { data } = await admin.from("user_roles").select("role").eq("user_id", userId);
  return ((data || []) as any[]).map((r) => String(r.role));
}

/**
 * The persona the bot SHOWS (keyboard, command routing, ☰ menu, "/" list): admin > teacher > student, except a
 * teacher-and-student user (role-mode.ts) who chose student mode (profiles.bot_mode = 'student'). THE one place the
 * mode is applied — every UI path (handleCommand, the private-message path, the ☰ sync, setlang) calls this; the
 * sweep (menu-sweep.ts) uses the same personaFor(). Also remembers a dual user's private chat for withModeRow.
 */
async function getPersona(admin: any, userId: string): Promise<Persona> {
  return (await resolveRoles(admin, userId)).ui;
}

/**
 * Roles + both personas, and the dual-chat memory brought up to date on EVERY lookup (UI or role): a demoted user is
 * forgotten at once, and a dual user's mode is re-read (so a cold isolate or a stale entry never picks the keyboard).
 * The bot_mode read runs only for dual users.
 */
async function resolveRoles(admin: any, userId: string): Promise<{ roles: string[]; ui: Persona; role: Persona }> {
  const roles = await getUserRoles(admin, userId);
  const role = personaFor(roles, null);
  if (!isDual(roles)) {
    forgetDualUser(userId);
    return { roles, ui: role, role };
  }
  const st = await loadDualState(admin, userId);
  const ui = personaFor(roles, st.mode);
  rememberDualChat(userId, st.chatId, ui === "student" ? "student" : "teacher");
  return { roles, ui, role };
}

/**
 * The persona by ROLE only (admin > teacher > student), whatever the mode. For permission gates: an inline teacher
 * button already in a dual user's chat (🎯 Baholash on a submission DM, a curator question, a grading session they
 * opened) keeps working in student mode — the mode is a UI choice and must never turn a sent button dead.
 */
async function getRolePersona(admin: any, userId: string): Promise<Persona> {
  return (await resolveRoles(admin, userId)).role;
}

/**
 * A grader opened / retagged / scored their OWN submission (a teacher-and-student user, role-mode.ts): refuse, and
 * leave one DB-visible row per submission a day ('self_grade_refused') — refusals are expected to be rare.
 */
async function refuseSelfGrade(admin: any, chatId: number, graderId: string, submissionId: string, locale: Locale, stage: string) {
  await logHealthOnce(admin, "self_grade_refused", `${submissionId}:${stage}`, { stage, submission_id: submissionId }, {
    source: "telegram-bot-webhook", actorUserId: graderId, targetUserId: graderId,
    targetResourceType: "homework_submission", targetResourceId: submissionId,
  });
  await sendMessage(chatId, selfGradeText(locale));
}

/**
 * /oquvchi · /ustoz · the 🎓 / 👨‍🏫 keyboard buttons (role-mode.ts). Dual users only; a stale button on anyone else's
 * keyboard just gets their own keyboard back. The write is verified (0 rows = not switched) and a failure is
 * DB-visible ('bot_mode_switch_failed'). On success: the other mode's keyboard + a short confirmation, then the ☰
 * menu button and the "/" list for the new persona (student mode drops the per-chat teacher list).
 */
async function handleModeSwitch(admin: any, chatId: number, profileId: string, locale: Locale, target: BotMode) {
  const copy = MODE_COPY[locale] ?? MODE_COPY.uz;
  const roles = await getUserRoles(admin, profileId);
  if (!isDual(roles)) {
    forgetDualUser(profileId);
    const own = personaFor(roles, null);
    await sendWithKeyboard(chatId, copy.notDual, locale, own === "admin", own);
    return;
  }
  const w = await writeBotMode(admin, profileId, target);
  if (!w.ok) {
    await logHealth(admin, "bot_mode_switch_failed", { to: target, reason: w.reason }, {
      source: "telegram-bot-webhook", actorUserId: profileId, targetUserId: profileId,
    });
    const now = await getPersona(admin, profileId);
    await sendWithKeyboard(chatId, copy.failed, locale, false, now);
    return;
  }
  // A half-typed group broadcast must not survive into student mode (its next text would go to the whole group).
  if (target === "student") {
    try { await admin.from("bot_sessions").delete().eq("user_id", profileId).eq("state", "teacher_broadcast"); } catch (_e) { /* best-effort */ }
  }
  rememberDualChat(profileId, chatId, target);
  await sendWithKeyboard(chatId, copy.done[target], locale, false, target);
  try {
    await syncMenuLive(admin, chatId, menuSyncOpts(target, locale));
    if (target === "student") await resetChatCommands(admin, botCall, chatId, "live");
  } catch (_e) { /* best-effort: recorded inside menu-button.ts; the sweep re-applies it */ }
}

// Claude Code is owner-gated: an admin AND on the explicit allowlist of telegram_ids in
// platform_settings.claude_agent.owner_tg_ids. FAIL-CLOSED — an empty/absent allowlist means NOBODY
// (this queues code that runs with real permissions on the owner's laptop, so it must never fall open
// to every admin account). The migration seeds the owner's own telegram_id.
async function claudeOwnerAllowed(admin: any, userProfileId: string, tgId: number): Promise<boolean> {
  if (!(await isAdminUser(admin, userProfileId))) return false;
  const { data: cfg } = await admin.from("platform_settings").select("value").eq("key", "claude_agent").maybeSingle();
  const allow = (((cfg?.value as any)?.owner_tg_ids) as unknown[]) || [];
  return allow.map(Number).includes(Number(tgId));
}

// After sending an inline-keyboard message, follow up with a tiny hint that
// re-applies the persistent reply keyboard (since you can't combine both).
async function sendKeyboardHint(_chatId: number, _locale: Locale, _isAdmin = false, _persona?: Persona) {
  // No-op: the persistent reply keyboard stays visible from prior sends,
  // so we don't need to send a redundant "use the buttons below" hint.
  return null;
}

// Map ANY localized keyboard label to a canonical command, regardless of user's
// current locale (a student might tap a button rendered in their old locale).
function buttonTextToCommand(text: string): string | null {
  const trimmed = text.trim();
  // 🎓 O'quvchi rejimi / 👨‍🏫 Ustoz rejimi (role-mode.ts) → /oquvchi · /ustoz, in any language
  const modeCmd = modeButtonToCommand(trimmed);
  if (modeCmd) return modeCmd;
  for (const loc of ["uz", "ru", "en"] as Locale[]) {
    const t = T[loc] as any;
    if (trimmed === t.kbDavom) return "/davom";
    if (trimmed === PROF_T[loc].kbProfil) return "/profil";
    if (trimmed === igCopy(loc).kbButton) return "/instagram";
    if (trimmed === t.kbStreak) return "/galaba";
    if (t.kbStreakOld && trimmed === t.kbStreakOld) return "/galaba";
    if (t.kbHomework && trimmed === t.kbHomework) return "/vazifalar";
    if (trimmed === t.kbCert) return "/dars";
    if (t.kbCertOld && trimmed === t.kbCertOld) return "/sertifikat";
    if (trimmed === t.kbLang) return "/til";
    if (trimmed === t.kbHelp) return "/yordam";
    if (t.kbBonus && trimmed === t.kbBonus) return "/bonus";
    if (t.kbCourseTg && trimmed === t.kbCourseTg) return "/kanal";
    // Admin keyboard buttons
    if (trimmed === t.adminKbAnalytics) return "/analitika";
    if (trimmed === t.adminKbClaude) return "/claude";
    // Legacy cached label (pre-2026-07-12 keyboards still show "Analitika")
    if (trimmed === "📊 Analitika" || trimmed === "📊 Аналитика" || trimmed === "📊 Analytics") return "/analitika";
    if (trimmed === t.adminKbInactive3) return "/inactive3";
    if (trimmed === t.adminKbInactive7) return "/inactive7";
    if (trimmed === t.adminKbNever) return "/nevr";
    if (trimmed === t.adminKbNew) return "/yangilar";
    if (t.adminKbTickets && trimmed === t.adminKbTickets) return "/murojaatlar";
    if (trimmed === t.adminKbStudentMode) return "/talaba";
    // Teacher keyboard buttons
    // Data-Six: Baholash may carry a live "(N)" suffix; legacy 📝 Vazifalar
    // labels from cached keyboards still route.
    if (t.tKbGrade && trimmed.startsWith(t.tKbGrade)) return "/baholash";
    if (trimmed === "📝 Vazifalar" || trimmed === "📝 Задания" || trimmed === "📝 Homework") return "/modulvazifalar";
    if (t.tKbStats && trimmed === t.tKbStats) return "/tstats";
    if (t.tKbStudents && trimmed === t.tKbStudents) return "/tstudents";
    if (t.tKbInactive && trimmed === t.tKbInactive) return "/tinactive";
    if (t.tKbTop && trimmed === t.tKbTop) return "/ttop";
    if (t.tKbBroadcast && trimmed === t.tKbBroadcast) return "/tbroadcast";
    if (t.tKbSettings && trimmed === t.tKbSettings) return "/sozlamalar";
    if (t.tKbSwitchGroup && trimmed === t.tKbSwitchGroup) return "/guruh";
    if (trimmed === TQ_BUTTON[loc]) return "/savollar";
    if (t.tKbGrade && trimmed === t.tKbGrade) return "/baholash";
    if (t.tKbHealth && trimmed === t.tKbHealth) return "/thealth";
    // "📝 Vazifalar" opens module-grouped homework view.
    if (t.tKbHomework && trimmed === t.tKbHomework) return "/modulvazifalar";
    // Back-compat: old "👥 Talabalar" label still routes to the student roster.
    if (t.tKbGraded && trimmed === t.tKbGraded) return "/baholar";
  }
  return null;
}

async function answerCallback(id: string, text?: string) {
  return tgApi("answerCallbackQuery", { callback_query_id: id, text: text || "" });
}

function randomToken(len = 32): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").slice(0, len);
}

// Runtime-overridable site domain for the bot's webapp links: platform_settings.site_url =
// {"url":"https://..."} takes precedence over the SITE_URL env, so we can reroute the webapp to a
// clean domain (e.g. while aicreator.academy's VirusTotal reputation flag is disputed and blocked on
// students' networks) with a single DB flip — no secret change, instantly revertible. Cached ~60s.
let __siteUrlCache: { url: string; at: number } | null = null;
async function getSiteUrl(admin: any): Promise<string> {
  if (__siteUrlCache && Date.now() - __siteUrlCache.at < 60_000) return __siteUrlCache.url;
  let url = SITE_URL;
  try {
    const { data } = await admin.from("platform_settings").select("value").eq("key", "site_url").maybeSingle();
    const override = (data?.value as any)?.url;
    if (typeof override === "string" && /^https?:\/\//.test(override)) url = override.replace(/\/$/, "");
  } catch (_e) { /* fall back to the SITE_URL env value */ }
  __siteUrlCache = { url, at: Date.now() };
  return url;
}

async function createMagicLink(
  admin: any,
  user_id: string,
  purpose: string,
  target_path?: string,
): Promise<string> {
  const base = await getSiteUrl(admin); // runtime-overridable site domain (clean-domain reroute)
  // Reuse non-expired, unused link for same (user, purpose, target_path) — links live 7 days.
  try {
    let q = admin.from("telegram_magic_links")
      .select("token, expires_at, target_path")
      .eq("user_id", user_id).eq("purpose", purpose)
      .is("used_at", null)
      .order("created_at", { ascending: false }).limit(1);
    const { data: existing } = await q;
    const row = existing?.[0];
    if (row && new Date(row.expires_at).getTime() > Date.now() + 60_000 && (row.target_path || null) === (target_path || null)) {
      return `${base}/auth/magic?t=${row.token}`;
    }
  } catch (_e) { /* fall through to insert */ }
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString();
  const { error } = await admin
    .from("telegram_magic_links")
    .insert({ token, user_id, purpose, target_path, expires_at: expiresAt });
  if (error) throw error;
  return `${base}/auth/magic?t=${token}`;
}

// ===== In-memory response cache for hot bot replies (per Edge Function instance) =====
type CacheEntry = { text: string; expiresAt: number };
const REPLY_CACHE = new Map<string, CacheEntry>();
const REPLY_CACHE_TTL_MS = 30_000;
function cacheGet(key: string): string | null {
  const e = REPLY_CACHE.get(key);
  if (!e) return null;
  if (e.expiresAt < Date.now()) { REPLY_CACHE.delete(key); return null; }
  return e.text;
}
function cacheSet(key: string, text: string) {
  REPLY_CACHE.set(key, { text, expiresAt: Date.now() + REPLY_CACHE_TTL_MS });
}
function cacheInvalidateUser(userId: string) {
  for (const k of REPLY_CACHE.keys()) if (k.includes(`:${userId}:`)) REPLY_CACHE.delete(k);
}

// Provisional (trial) accounts: homework/points/stats yes, lessons no. Shown when they try /dars//davom.
const TRIAL_LOCKED: Record<string, string> = {
  uz: "🔒 Darsliklar sinov (trial) hisobida ochiq emas. To'liq to'lovdan so'ng ochiladi — uy vazifalaringiz va ballaringiz saqlanib qoladi. To'lov uchun administrator bilan bog'laning.",
  ru: "🔒 Уроки недоступны на пробном аккаунте. Откроются после полной оплаты — ваши домашние задания и баллы сохранятся. По оплате свяжитесь с администратором.",
  en: "🔒 Lessons aren't available on a trial account. They unlock after full payment — your homework and points are kept. Contact the admin to pay.",
};

async function findProfileByTelegramId(admin: any, tgId: number) {
  const { data } = await admin
    .from("profiles")
    .select("id, name, last_name, telegram_username, telegram_id, telegram_onboarded_at, preferred_locale, group_id, status, account_type")
    .eq("telegram_id", tgId)
    .maybeSingle();
  return data;
}

async function findProfileByUsername(admin: any, username: string) {
  // Step 2 fallback: only match profiles WITHOUT a telegram_id yet (case-insensitive, strip leading @).
  const cleaned = (username || "").replace(/^@+/, "").toLowerCase();
  if (!cleaned) return null;
  const { data } = await admin
    .from("profiles")
    .select("id, name, last_name, telegram_username, telegram_id, telegram_onboarded_at, preferred_locale, group_id, status, account_type")
    .is("telegram_id", null)
    .ilike("telegram_username", likeEscape(cleaned))
    .order("updated_at", { ascending: false })
    .limit(2);
  if (!data || data.length === 0) return null;
  if (data.length > 1) {
    console.warn("[telegram-auth] multiple username-only profiles matched", { username: cleaned, count: data.length });
  }
  return data[0];
}

// v3.14.27: in-memory throttle for unregistered users (1 reply / 60s per telegram_id).
const UNREGISTERED_REPLY_TTL_MS = 60_000;
const unregisteredLastReplyAt = new Map<number, number>();

// MEMBERSHIP GATE (owner directive 2026-07-13): the Telegram GROUP is the trust boundary.
// Unknown users who ARE members of an active-course group chat get onboarded (provisional,
// same engine + kill-switch flag as in-topic auto-register); everyone else gets ONE plain
// sentence — no keyboards, no buttons, no links, no account. Membership answers are cached
// in bot_conversation_state (state 'nm_cache') so spam can't turn into getChatMember
// sweeps; replies are additionally throttled to 1/min in-memory.
// POSITIVE answers cache long (30 min) — membership is stable. NEGATIVE answers cache SHORT
// (3 min): a student who JOINS the group and opens the bot within the window would otherwise be
// probed "not a member yet" and then locked out for the FULL TTL even after joining (a real
// member-forgiveness violation — the @MEN_UZ05 incident, 2026-08-26). 3 min re-checks quickly
// without opening a getChatMember probe storm (the 1/min reply throttle still bounds the rate).
const NM_CACHE_TTL_MIN = 30;
const NM_CACHE_NEG_TTL_MIN = 3;

type MembershipResult = {
  member: boolean;
  staff: boolean;
  // true when EVERY chat probe errored (Telegram 429 storm / outage) — the answer is unknown,
  // callers must NOT cache it and must fail toward the least destructive behavior.
  indeterminate: boolean;
  group: { id: string; course_id: string } | null;
};

// Sweep the distinct Telegram chats behind all published-course groups and ask each whether
// tgId is a member. Chat ids come from groups.homework_topic_url / telegram_group_url AND
// group_module_topics.telegram_topic_url (telegram_group_url is usually an invite link with
// no chat id — per-module topic URLs are where /c/<id>/ reliably lives). 'administrator'/'creator'
// means staff — member:true but never auto-registered as a student (U4 rule).
// 2026-10-11: no longer stops at the FIRST chat the user is in (DB row order): 9 of 205 first-time
// registrations landed in a chat the student had merely joined (often 2-GURUH, where many joined first)
// instead of the one they write in → homework refused as «boshqa guruh», the wrong curator. Every chat is
// probed; with several, the one the user POSTED in most recently wins (webhook_inbox), else the newest
// group; the choice is DB-visible (membership_multi_chat).
async function resolveMembershipGroup(admin: any, tgId: number): Promise<MembershipResult> {
  const [groupsRes, gmtRes, channelsRes] = await Promise.all([
    admin.from("groups")
      .select("id, course_id, homework_topic_url, telegram_group_url, homework_topic_id, created_at, courses:course_id(published)")
      .not("course_id", "is", null),
    admin.from("group_module_topics").select("group_id, telegram_topic_url"),
    // a course's lessons channel (20261030145000): its members register into the course's holding group
    admin.from("courses").select("id, telegram_channel_chat_id, channel_group_id")
      .eq("published", true).not("telegram_channel_chat_id", "is", null).not("channel_group_id", "is", null),
  ]);
  const published = new Map<string, any>();
  for (const g of (groupsRes.data || []) as any[]) {
    if ((g as any).courses?.published) published.set(g.id, g);
  }
  const chats = new Map<string, Map<string, any>>();
  const addChat = (url: string | null | undefined, g: any) => {
    const m = /\/c\/(\d+)\//.exec(String(url || ""));
    if (!m) return;
    const chatId = `-100${m[1]}`;
    if (!chats.has(chatId)) chats.set(chatId, new Map());
    chats.get(chatId)!.set(g.id, g);
  };
  for (const g of published.values()) {
    addChat(g.homework_topic_url, g);
    addChat(g.telegram_group_url, g);
  }
  for (const r of (gmtRes.data || []) as any[]) {
    const g = published.get(r.group_id);
    if (g) addChat(r.telegram_topic_url, g);
  }
  // Channels: a member found ONLY there joins the holding group; a member of a real group too always gets the group.
  const channelChats = new Set<string>();
  for (const c of (channelsRes.data || []) as any[]) {
    const g = published.get(c.channel_group_id);
    const chatId = String(c.telegram_channel_chat_id);
    if (!g || !/^-100\d+$/.test(chatId)) continue;
    if (!chats.has(chatId)) chats.set(chatId, new Map());
    chats.get(chatId)!.set(g.id, g);
    channelChats.add(chatId);
  }

  let errors = 0;
  let checked = 0;
  const hits: Array<{ chatId: string; staff: boolean; group: any }> = [];
  // Every chat is probed (not first-hit), in small parallel batches so latency stays flat and 429s stay rare.
  const probe = async (chatId: string, groupMap: Map<string, any>) => {
    checked++;
    try {
      const resp = await tgApi("getChatMember", { chat_id: Number(chatId), user_id: tgId });
      const cm: any = await resp.json().catch(() => null);
      if (!cm || cm.ok !== true) {
        // 429 / bot kicked / chat gone — distinguish from a clean "not a member".
        errors++;
        console.warn("[membership-gate] getChatMember failed", { chatId, code: cm?.error_code, desc: cm?.description });
        return;
      }
      const st = cm.result?.status;
      const isMember = st === "member" || st === "administrator" || st === "creator" ||
        (st === "restricted" && cm.result?.is_member === true);
      if (!isMember) return;
      const staff = st === "administrator" || st === "creator";
      const groups = Array.from(groupMap.values());
      groups.sort((a: any, b: any) =>
        (b.homework_topic_id != null ? 1 : 0) - (a.homework_topic_id != null ? 1 : 0) ||
        String(b.created_at).localeCompare(String(a.created_at)));
      hits.push({ chatId, staff, group: groups[0] ?? null });
    } catch (e) {
      errors++;
      console.warn("[membership-gate] getChatMember threw", { chatId, err: String(e) });
    }
  };
  const entries = Array.from(chats.entries());
  for (let i = 0; i < entries.length; i += 5) {
    await Promise.all(entries.slice(i, i + 5).map(([chatId, groupMap]) => probe(chatId, groupMap)));
  }
  if (hits.length) {
    // staff anywhere = staff (never auto-registered as a student — U4); recorded when it overrides a member hit
    const staffHit = hits.find((h) => h.staff);
    if (staffHit) {
      if (hits.length > 1) {
        try {
          await admin.from("admin_actions").insert({
            actor_user_id: null, action: "membership_multi_chat",
            details: { telegram_id: tgId, chats: hits.map((h) => h.chatId), picked: staffHit.chatId, by: "staff", probes: checked },
          });
        } catch (_e) { /* best-effort */ }
      }
      return { member: true, staff: true, indeterminate: false,
        group: staffHit.group ? { id: staffHit.group.id, course_id: staffHit.group.course_id } : null };
    }
    // a real group beats a course channel (the channel only places a member nobody else claims — holding group)
    const groupHits = hits.filter((h) => !channelChats.has(h.chatId));
    const pool = groupHits.length ? groupHits : hits;
    let pick = pool[0];
    if (pool.length > 1) {
      // the chat they actually write in wins; else the newest group
      let postedIn: string | null = null;
      try {
        const { data: last } = await admin.from("webhook_inbox").select("chat_id")
          .eq("from_user_id", tgId).in("chat_id", pool.map((h) => Number(h.chatId)))
          .order("received_at", { ascending: false }).limit(1);
        postedIn = Array.isArray(last) && last[0] ? String(last[0].chat_id) : null;
      } catch (_e) { /* fall back to the newest group */ }
      const byPost = postedIn ? pool.find((h) => h.chatId === postedIn) : undefined;
      pick = byPost ?? [...pool].sort((a, b) => String(b.group?.created_at ?? "").localeCompare(String(a.group?.created_at ?? "")))[0];
      try {
        await admin.from("admin_actions").insert({
          actor_user_id: null, action: "membership_multi_chat",
          details: { telegram_id: tgId, chats: hits.map((h) => h.chatId), picked: pick.chatId, by: byPost ? "last_post" : "newest_group", probes: checked },
        });
      } catch (_e) { /* best-effort */ }
    }
    return { member: true, staff: false, indeterminate: false,
      group: pick.group ? { id: pick.group.id, course_id: pick.group.course_id } : null };
  }
  const indeterminate = checked > 0 && errors === checked;
  if (indeterminate) {
    // DB-visible signal (doctrine): a probe storm must be discoverable before complaints.
    try {
      await admin.from("admin_actions").insert({
        actor_user_id: null, action: "membership_gate_indeterminate",
        details: { telegram_id: tgId, chats_checked: checked, errors },
      });
    } catch (_e) { /* best-effort */ }
  }
  return { member: false, staff: false, indeterminate, group: null };
}

type NmCache = { member: boolean; staff: boolean; group_id: string | null; course_id: string | null };

async function getNmCache(admin: any, tgId: number): Promise<NmCache | null> {
  const { data } = await admin.from("bot_conversation_state")
    .select("state, context, expires_at").eq("telegram_id", tgId).maybeSingle();
  if (!data || data.state !== "nm_cache") return null;
  if (!data.expires_at || new Date(data.expires_at).getTime() < Date.now()) return null;
  const c = (data.context || {}) as any;
  return { member: !!c.member, staff: !!c.staff, group_id: c.group_id ?? null, course_id: c.course_id ?? null };
}

async function setNmCache(admin: any, tgId: number, m: MembershipResult) {
  try {
    // NEVER clobber an active conversation flow (awaiting_name / confirm_name / grading):
    // only write over nothing, an expired row, or a previous nm_cache row.
    const { data: existing } = await admin.from("bot_conversation_state")
      .select("state, expires_at").eq("telegram_id", tgId).maybeSingle();
    if (existing && existing.state !== "nm_cache" &&
        existing.expires_at && new Date(existing.expires_at).getTime() > Date.now()) {
      return;
    }
    // Positive membership caches long (stable); negative caches short so a just-joined member
    // isn't locked out for the full TTL after joining (see the NM_CACHE_*_TTL_MIN note above).
    const ttlMin = m.member ? NM_CACHE_TTL_MIN : NM_CACHE_NEG_TTL_MIN;
    await admin.from("bot_conversation_state").upsert({
      telegram_id: tgId, state: "nm_cache",
      context: { member: m.member, staff: m.staff, group_id: m.group?.id ?? null, course_id: m.group?.course_id ?? null },
      updated_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + ttlMin * 60_000).toISOString(),
    });
  } catch (_e) { /* cache best-effort */ }
}

// Cached membership check shared by every username-linking / unknown-user path.
// Returns null when the answer is indeterminate (probe storm) — callers decide the safe fallback.
async function membershipCheckCached(admin: any, tgId: number): Promise<MembershipResult | null> {
  const cached = await getNmCache(admin, tgId);
  if (cached) {
    return {
      member: cached.member, staff: cached.staff, indeterminate: false,
      group: cached.group_id && cached.course_id ? { id: cached.group_id, course_id: cached.course_id } : null,
    };
  }
  const m = await resolveMembershipGroup(admin, tgId);
  if (m.indeterminate) return null;
  await setNmCache(admin, tgId, m);
  return m;
}

// GATE for first-time username-based account linking (bot commands AND website login):
// usernames are not owned — anyone can rename to a pre-created profile's username and claim
// the account. STAFF profiles are never linked by @ (staff-link.ts; they used to skip this gate
// entirely — 2026-12-03 audit, F1); students pass the cached member gate. Refusals are DB-visible.
async function usernameLinkAllowed(admin: any, profile: any, tgId: number): Promise<boolean> {
  let roles: string[];
  try {
    const { data, error } = await admin.from("user_roles").select("role").eq("user_id", profile.id);
    if (error) throw error;
    roles = (data || []).map((r: any) => String(r.role));
  } catch (e) {
    // unreadable roles: never a free pass, and never silent
    await logHealthOnce(admin, "membership_gate_indeterminate", `roles:${profile.id}:${tgId}`,
      { part: "username_link_roles", profile_id: profile.id, telegram_id: tgId, error: String((e as any)?.message || e).slice(0, 200) },
      { source: "telegram-bot-webhook", targetUserId: profile.id });
    return false;
  }
  if (isStaffProfile(roles)) {
    console.warn("[username-link] staff profile REFUSED (staff link only by Telegram id)", { profile_id: profile.id, telegram_id: tgId });
    await logHealthOnce(admin, "staff_username_link_refused", `${profile.id}:${tgId}`,
      { telegram_id: tgId, username: profile.telegram_username || null, roles: roles.join(",") },
      { source: "telegram-bot-webhook", targetUserId: profile.id });
    return false;
  }
  const m = await membershipCheckCached(admin, tgId);
  if (m === null) {
    // Unknown (API storm): refuse WITHOUT caching — the next message retries cleanly.
    console.warn("[telegram-auth] username-link deferred: membership indeterminate", { profile_id: profile.id, telegram_id: tgId });
    return false;
  }
  if (!m.member) {
    console.warn("[telegram-auth] username-link REFUSED: claimer not a group member", {
      profile_id: profile.id, telegram_id: tgId,
    });
    try {
      await admin.from("admin_actions").insert({
        actor_user_id: null, action: "username_link_refused", target_user_id: profile.id,
        target_resource_type: "profile", target_resource_id: profile.id,
        details: { telegram_id: tgId, telegram_username: profile.telegram_username || null },
      });
    } catch (_e) { /* audit best-effort */ }
    return false;
  }
  return true;
}

// Member without an account → a provisional (or ladder) account through the shared engine, then the same welcome a
// /start member gets. ONE implementation for every path that finds such a member (start-join.ts): the DM /start reply
// (sendUnregisteredReply), a chat_member JOIN of someone the bot refused earlier, and the 15-min start-join reconciler.
// Honors the in-topic auto-register kill-switch flag; staff never become students (U4).
// `leadIn` (join / reconciler) tells someone who did not just write to the bot why it is writing to them.
// Returns "onboarded" (welcome sent), "staff", or "guest" — a member the bot gave no account to (flag off, no group,
// engine refused). Nothing is sent for staff or guests here: the callers send the guest sentence (sendGuestWaiting).
async function onboardMemberWithoutAccount(
  admin: any,
  chatId: number,
  from: { id: number; username?: string; first_name?: string; last_name?: string; language_code?: string },
  membership: MembershipResult,
  locale: Locale,
  source: AutoRegisterSource,
  leadIn?: string,
): Promise<OnboardOutcome> {
  const t = T[locale] as any;
  const cfg = await getHomeworkCaptureConfig(admin);
  const decision = onboardDecision(membership, cfg.autoRegister);
  if (decision === "staff") return { status: "staff", delivered: false };
  if (decision !== "register" || !membership.group) return { status: "guest", delivered: false };
  const reg = await registerProvisionalViaEngine(admin, from as any, membership.group, source);
  if (!reg) return { status: "guest", delivered: false };   // the engine's refusal is already recorded
  const prof = await findProfileByTelegramId(admin, from.id);
  if (!prof) {
    // Engine matched a profile it did not link (see autoRegisterProvisionalPoster): the member falls through to the
    // guest reply. Graceful for them, but it must not be silent for us.
    await recordAutoRegisterFailed(admin, "profile_not_linked", from as any, membership.group, source, {
      engine_status: reg.status ?? null, matched_user_id: reg.userId ?? null,
    });
    return { status: "guest", delivered: false };
  }
  await admin.from("bot_conversation_state").delete().eq("telegram_id", from.id).eq("state", "nm_cache");
  const name = clip(from.first_name || from.username || "do'st", 40);
  // Engine may MATCH an existing account instead of creating one — never tell a paid
  // student their account "was created (trial)" (review finding). A LADDER account (its
  // modules are open by tier) gets the onboarding starter kit instead, because nmWelcome's
  // "lessons unlock after full payment" is simply untrue for them.
  // A ladder account gets ITS course's welcome: the admin's text (courses.bot_welcome, course-welcome.ts) when
  // set, else the built-in one with the course's own title.
  let text: string = t.kbHint;
  if (reg.created && reg.moduleLimit) {
    let course: { title?: string | null; bot_welcome?: string | null } | null = null;
    try {
      const { data } = await admin.from("courses").select("title, bot_welcome").eq("id", membership.group.course_id).maybeSingle();
      course = data ?? null;
    } catch (_e) { /* the built-in text below */ }
    text = renderCourseWelcome(course?.bot_welcome, name, reg.moduleLimit)
      ?? t.nmWelcomeChallenge(csvEscapeHtml(name), reg.moduleLimit, csvEscapeHtml(course?.title || "AI CREATORS"));
  } else if (reg.created) {
    text = t.nmWelcome(csvEscapeHtml(name));
  }
  if (leadIn) text = `${leadIn}\n\n${text}`;
  // through the shared sender: a welcome that did not arrive is DB-visible (telegram_send_failed, purpose onboard_<source>)
  const outcome = await sendTelegram(BOT_TOKEN, "sendMessage", {
    chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true,
    reply_markup: replyKeyboardFor(chatId, locale, "student"),
  }, { admin, purpose: `onboard_${source}`, recipientId: from.id });
  return { status: "onboarded", delivered: outcome.ok, userId: prof.id ?? reg.userId ?? null };
}

// Member, but the bot did not give them an account (the flag is off, they are staff, or the engine
// refused). The owner's rule (2026-10-01): ONLY sales grants access — through the /intake form or the
// admin panel — so a member waiting for that is a GUEST. They get one plain sentence and nothing else:
// no keyboard, no buttons, and no self-serve enrollment link that would bypass sales.
// The wait is DB-visible so sales can see who to add: admin_actions 'onboarding_guest_waiting',
// one row per member per Tashkent day, carrying their username, first name and group.
async function sendGuestWaiting(
  admin: any,
  chatId: number,
  from: { id: number; username?: string; first_name?: string },
  membership: MembershipResult,
  locale: Locale,
): Promise<boolean> {
  await recordGuestWaitingForSales(admin, from as any, membership.group, { staff: membership.staff });
  const outcome = await sendTelegram(BOT_TOKEN, "sendMessage", {
    chat_id: chatId, text: (T[locale] as any).nmWaitForSales, parse_mode: "HTML", disable_web_page_preview: true,
  }, { admin, purpose: "onboarding_guest_waiting", recipientId: from.id });
  return outcome.ok;
}

async function sendUnregisteredReply(
  admin: any,
  chatId: number,
  from: { id: number; username?: string; first_name?: string; last_name?: string; language_code?: string } | null | undefined,
  localeOverride?: Locale,
) {
  const tgId = from?.id ?? chatId;
  console.log("[bot:unregistered]", { telegram_id: tgId, username: from?.username || null, first_name: from?.first_name || null });
  const now = Date.now();
  const last = unregisteredLastReplyAt.get(tgId) || 0;
  if (now - last < UNREGISTERED_REPLY_TTL_MS) return;
  unregisteredLastReplyAt.set(tgId, now);
  const locale: Locale = localeOverride || normLocale(from?.language_code);
  const t = T[locale] as any;

  const membership = from?.id ? await membershipCheckCached(admin, from.id) : { member: false, staff: false, indeterminate: false, group: null };

  if (membership === null) {
    // Probe storm — answer unknown. Fail toward the old, harmless behavior (enrollment funnel),
    // cache nothing so the next message re-checks cleanly.
    const enroll = await getEnrollmentSettings(admin, locale);
    await sendMessage(chatId, enroll.message, {
      inline_keyboard: [[{ text: enroll.buttonLabel, url: enroll.formUrl }]],
    });
    return;
  }

  if (!membership.member) {
    // NOT a member of any active-course group: plain text, NO keyboard/button/link (the security gate). The hint tells
    // someone who is about to join to come back. The refusal is DB-visible (one row per person per day): the
    // start-join reconciler and its watchdog find a refused person who joins later (start-join.ts).
    if (chatId === tgId) await recordStartRefused(admin, tgId);   // a private chat only: the bot may DM them later
    await sendMessage(chatId, `${t.nmNotMember} ${t.nmNotMemberHint}`);
    return;
  }

  if (from?.id) {
    const res = await onboardMemberWithoutAccount(admin, chatId, from, membership, locale, "dm_start_member");
    if (res.status === "onboarded") return;
    await sendGuestWaiting(admin, chatId, from, membership, locale);
    return;
  }

  // Membership could not be established at all → the human enrollment funnel (form button), unchanged.
  const enroll = await getEnrollmentSettings(admin, locale);
  await sendMessage(chatId, enroll.message, {
    inline_keyboard: [[{ text: enroll.buttonLabel, url: enroll.formUrl }]],
  });
}

// Start-join, instant leg (start-join.ts handleJoinWithoutProfile): a chat_member JOIN. Only for someone WITHOUT a
// profile (checked first — a registered user is never probed); staff statuses are skipped; only someone who pressed
// Start before (so the bot may DM them) is probed and onboarded. Never throws: the join handler's other work must not
// depend on it.
async function onStartJoin(admin: any, user: any, status: string) {
  try {
    const tg = Number(user?.id);
    if (!Number.isSafeInteger(tg) || tg <= 0 || user?.is_bot) return;
    const res = await handleJoinWithoutProfile(startJoinCoreDeps(admin), user as TgUser, status);
    if (res !== "has_profile" && res !== "never_started" && res !== "staff_join") {
      console.log("start-join:join", JSON.stringify({ tg, res }));
    }
  } catch (e) {
    await logHealth(admin, "start_join_failed", { leg: "join", error: redactSecrets(e).slice(0, 200) },
      { source: "telegram-bot-webhook" });
  }
}

// The I/O both start-join legs share. probe = resolveMembershipGroup, uncached (a join or a re-probe must see the
// current answer); onboard = the shared engine above with the lead-in; a member the bot gives no account to gets the
// guest sentence, staff get nothing (recorded only).
function startJoinCoreDeps(admin: any) {
  const onboard = async (user: TgUser, m: Membership): Promise<OnboardOutcome> => {
    const locale = normLocale(user.language_code);
    const membership = m as MembershipResult;
    const res = await onboardMemberWithoutAccount(admin, user.id, user, membership, locale,
      "start_join", (T[locale] as any).nmJoinedLeadIn);
    if (res.status === "guest") {
      return { status: "guest", delivered: await sendGuestWaiting(admin, user.id, user, membership, locale) };
    }
    return res;
  };
  return {
    hasProfile: async (tg: number) => !!(await findProfileByTelegramId(admin, tg)),
    clearNegativeCache: async (tg: number) => {
      await admin.from("bot_conversation_state").delete()
        .eq("telegram_id", tg).eq("state", "nm_cache").eq("context->>member", "false");
    },
    // ONLY a private update from them proves they pressed Start (every update is persisted to webhook_inbox). An nm_cache
    // row does not: the username-link gate writes one for group posters who never opened the bot.
    hasStartedBot: async (tg: number) => {
      const { data: inbox } = await admin.from("webhook_inbox").select("id")
        .eq("from_user_id", tg).eq("chat_type", "private").limit(1);
      return Array.isArray(inbox) && inbox.length > 0;
    },
    probe: (tg: number) => resolveMembershipGroup(admin, tg) as Promise<Membership>,
    onboard,
    record: async (tg: number, outcome: ProbeOutcome, detail: Record<string, unknown>) => {
      await recordStartJoinProbe(admin, tg, null, outcome, detail);
    },
  };
}

// One row per person in bot_start_join_probes (atomic SQL: attempts, outcome, join/member/onboarded times). A failed
// write is DB-visible — the watchdog reads this table.
async function recordStartJoinProbe(
  admin: any, tg: number, sigAt: string | null, outcome: ProbeOutcome, detail: Record<string, unknown>,
) {
  try {
    const { error } = await admin.rpc("bot_start_join_record", {
      _telegram_id: tg, _sig_at: sigAt, _outcome: outcome, _via: String(detail.via ?? "join"), _detail: detail,
    });
    if (error) {
      await logHealth(admin, "start_join_failed", { leg: "record", telegram_id: tg, error: String(error.message ?? error).slice(0, 200) },
        { source: "telegram-bot-webhook" });
    }
  } catch (e) {
    await logHealth(admin, "start_join_failed", { leg: "record", telegram_id: tg, error: redactSecrets(e).slice(0, 200) },
      { source: "telegram-bot-webhook" });
  }
}

// Start-join, reconciler leg (start-join.ts runStartJoinReconcile): cron 'bot-start-join-reconcile' every 15 min,
// independent of join updates. Kill-switch: platform_settings.start_join_reconcile {"enabled": false}; "batch" and
// "max_attempts" are tunable there too. Every run writes the 'start_join_reconcile' heartbeat the watchdog checks.
async function runStartJoinReconcileTick(admin: any): Promise<Record<string, unknown>> {
  let cfg: Record<string, unknown> = {};
  try {
    const { data } = await admin.from("platform_settings").select("value").eq("key", "start_join_reconcile").maybeSingle();
    cfg = (data?.value ?? {}) as Record<string, unknown>;
  } catch (_e) { /* defaults */ }
  if (cfg.enabled === false) {
    await logHealth(admin, "start_join_reconcile", { status: "disabled" }, { source: "telegram-bot-webhook" });
    return { status: "disabled" };
  }
  const core = startJoinCoreDeps(admin);
  return await runStartJoinReconcile({
    due: async (limit, maxAttempts) => {
      const { data, error } = await admin.rpc("bot_start_join_due", { _limit: limit, _max_attempts: maxAttempts });
      if (error) throw new Error(`bot_start_join_due: ${String(error.message ?? error).slice(0, 200)}`);
      return (data ?? []) as DueRow[];
    },
    hasProfile: core.hasProfile,
    probe: core.probe,
    onboard: core.onboard,
    record: (tg, sigAt, outcome, detail) => recordStartJoinProbe(admin, tg, sigAt, outcome, detail),
    heartbeat: async (summary) => { await logHealth(admin, "start_join_reconcile", summary, { source: "telegram-bot-webhook" }); },
    now: () => Date.now(),
  }, {
    batch: Number(cfg.batch) || undefined,
    maxAttempts: Number(cfg.max_attempts) || undefined,
  });
}


async function getDefaultCourseId(admin: any): Promise<string | null> {
  const { data } = await admin
    .from("courses")
    .select("id, is_default_for_signup, created_at")
    .eq("published", true)
    .order("is_default_for_signup", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return data?.id ?? null;
}

// Resolve which course(s) "belong" to a student for stats purposes:
//   1. profile.group_id -> groups.course_id (preferred), then each SECONDARY course (student_course_groups,
//      multi-course PR 3a; multi-course.ts courseScopeIds) — main course first
//   2. enrollments table
//   3. fallback to platform default course
// `sc` is the student's course groups when the scope came from them (1), else null; `multi` = more than one
// group course (only then do /davom and /vazifalar switch to their per-course layout).
async function getStudentCourseScope(
  admin: any, userId: string,
): Promise<{ ids: string[]; sc: StudentCourseGroups | null; multi: boolean }> {
  try {
    // The bot runs service-role (bypasses RLS), so deactivation must be enforced
    // here: only PUBLISHED courses are ever in scope. A student in a deactivated
    // course's group keeps their enrollment (not kicked) but sees no lessons.
    const sc = await loadStudentCourseGroups(admin, userId);
    const groupIds = courseScopeIds(sc);
    if (groupIds.length) return { ids: groupIds, sc, multi: groupIds.length > 1 };
    // no published group course (main deactivated, no secondary) → fall through to any other published enrollment
    const { data: enr } = await admin
      .from("enrollments").select("course_id, courses!inner(published)").eq("user_id", userId).eq("courses.published", true);
    const ids = (enr || []).map((r: any) => r.course_id).filter(Boolean);
    if (ids.length) return { ids: Array.from(new Set(ids)) as string[], sc: null, multi: false };
  } catch (_e) { /* fall through */ }
  const def = await getDefaultCourseId(admin);
  return { ids: def ? [def] : [], sc: null, multi: false };
}

async function getCourseIdsForUser(admin: any, userId: string): Promise<string[]> {
  return (await getStudentCourseScope(admin, userId)).ids;
}

// The single "current" course a student is studying (Architecture A: one course at a time).
// = their group's course, else first enrollment, else platform default. Use this instead of
// getDefaultCourseId() for all student-facing course content so a student enrolled in a
// duplicated course (e.g. "AI CREATORS 5.0") sees THEIR course, not the platform default.
async function getPrimaryCourseIdForUser(admin: any, userId: string): Promise<string | null> {
  const ids = await getCourseIdsForUser(admin, userId);
  return ids[0] ?? null;
}

async function resolveProfileForTelegramUser(
  admin: any,
  tgId: number,
  tgUsernameRaw: string | null | undefined,
  source: "bot" | "web" = "bot",
) {
  const tgUsername = (tgUsernameRaw || "").replace(/^@+/, "").toLowerCase();
  let profile = await findProfileByTelegramId(admin, tgId);
  let matchedBy: "telegram_id" | "telegram_username" = "telegram_id";
  if (!profile && tgUsername) {
    profile = await findProfileByUsername(admin, tgUsername);
    if (profile) matchedBy = "telegram_username";
  }
  if (!profile) return null;
  // v3.14.27: archived profiles are treated as unregistered for the bot.
  if (profile.status && profile.status !== "active") return null;
  if (!profile.telegram_id) {
    // MEMBERSHIP GATE on first-time username linking: a pre-created profile matched only by
    // telegram_username is claimable by ANYONE who renames their Telegram username to match
    // (usernames are not owned — squatting = account takeover). Shared gate: staff bypass +
    // cached membership + audited refusal (same gate protects handleStartLogin).
    if (matchedBy === "telegram_username") {
      if (!(await usernameLinkAllowed(admin, profile, tgId))) return null;
    }
    const { data: linkRows, error: linkErr } = await admin
      .from("profiles")
      .update({ telegram_id: tgId, updated_at: new Date().toISOString() })
      .eq("id", profile.id)
      .is("telegram_id", null)
      .select("id");
    // 0 rows: another Telegram account linked this profile first — this one gets no profile (and no session)
    if (!linkedOne(linkRows, linkErr)) return null;
    profile.telegram_id = tgId;
    console.log("[telegram-auth] backfilled telegram_id", { profile_id: profile.id, telegram_id: tgId, matched_by: matchedBy, source });
    try {
      await admin.from("audit_log").insert({
        actor_user_id: profile.id,
        target_user_id: profile.id,
        action: "profile_telegram_id_backfilled",
        new_value: { profile_id: profile.id, telegram_id: tgId, telegram_username: tgUsername, source },
      });
    } catch (_e) { /* ignore */ }
  }
  if (tgUsername && (profile.telegram_username || "").toLowerCase() !== tgUsername) {
    const { error: unameErr } = await admin.from("profiles").update({ telegram_username: tgUsername }).eq("id", profile.id);
    if (!unameErr) {
      profile.telegram_username = tgUsername;
    } else {
      // 2026-10-06 (@lawyer_rahimov): another profile already owns this username — almost always a second account
      // made for the same person by the sales intake (it finds people by username only). This failed SILENTLY and
      // the duplicate stayed invisible; now it is DB-visible and identity_split_watchdog() reports the pair.
      await logHealth(admin, "telegram_username_conflict", {
        profile_id: profile.id, telegram_id: tgId, username: tgUsername, code: unameErr.code ?? null, source,
      }, { source: "telegram-bot-webhook", targetUserId: profile.id });
    }
  }
  return profile;
}

async function getFirstLesson(admin: any, courseId: string) {
  const { data: modules } = await admin
    .from("modules")
    .select("id, position")
    .eq("course_id", courseId)
    .order("position", { ascending: true })
    .limit(1);
  if (!modules?.[0]) return null;
  const { data: lessons } = await admin
    .from("lessons")
    .select("id, position")
    .eq("module_id", modules[0].id)
    .eq("published", true)
    .order("position", { ascending: true })
    .limit(1);
  return lessons?.[0]?.id ?? null;
}

// --- Tier access helpers (Phase 2) -------------------------------------------
// A student's module_limit for a course: NULL = unlimited (every AI CREATORS 4.0
// student, plus any VIP/Full tier) → callers skip ALL filtering, so behavior is
// byte-identical for the 489. A number N = only the first N modules (by position)
// are accessible — raised by the modules the student earned by finishing the one before
// (enrollments.unlocked_through, 20261202175500; the same rule as SQL effective_module_limit).
async function moduleLimitFor(admin: any, userId: string, courseId: string): Promise<number | null> {
  if (!userId || !courseId) return null;
  const { data } = await admin
    .from("enrollments")
    .select(ENROLLMENT_LIMIT_SELECT)
    .eq("user_id", userId).eq("course_id", courseId)
    .maybeSingle();
  return effectiveModuleLimitOf(data);
}

// Module IDs the student CANNOT access, across all their tiered enrollments.
// Empty for any student whose every enrollment is NULL-tier (the 489) → no filtering.
async function getBlockedModuleIds(admin: any, userId: string): Promise<Set<string>> {
  const blocked = new Set<string>();
  const { data: enrs } = await admin
    .from("enrollments")
    .select(`course_id, ${ENROLLMENT_LIMIT_SELECT}`)
    .eq("user_id", userId);
  for (const e of (enrs || []) as any[]) {
    const lim = effectiveModuleLimitOf(e);
    if (typeof lim !== "number") continue; // unlimited → nothing blocked
    const { data: mods } = await admin
      .from("modules")
      .select("id, always_open")
      .eq("course_id", e.course_id)
      .order("position", { ascending: true })
      .order("created_at", { ascending: true });
    // beyond the cap — unless always-open (modules.always_open, e.g. a bonus; same rule as has_module_access)
    (mods || []).slice(lim).forEach((m: any) => { if (m.always_open !== true) blocked.add(m.id); });
  }
  return blocked;
}

// True if this single module is beyond the student's tier (always false for NULL-tier).
async function isModuleBlocked(admin: any, userId: string, moduleId: string): Promise<boolean> {
  if (!moduleId) return false;
  const { data: m } = await admin.from("modules").select("course_id").eq("id", moduleId).maybeSingle();
  const courseId = (m as any)?.course_id;
  if (!courseId) return false;
  const limit = await moduleLimitFor(admin, userId, courseId);
  if (limit == null) return false; // unlimited → not blocked
  const { data: mods } = await admin
    .from("modules").select("id, always_open").eq("course_id", courseId)
    .order("position", { ascending: true }).order("created_at", { ascending: true });
  const accessible = new Set((mods || []).filter((x: any, i: number) => i < limit || x.always_open === true).map((x: any) => x.id));
  return !accessible.has(moduleId);
}

const tierLockedMsg = (locale: Locale): string =>
  locale === "ru" ? "Этот модуль недоступен в вашем тарифе."
  : locale === "en" ? "This module is not included in your plan."
  : "Bu modul sizning tarifingizda mavjud emas.";

async function getNextIncompleteLesson(admin: any, userId: string, courseId: string) {
  // All published lessons in the course in order
  const { data: modulesRaw } = await admin
    .from("modules")
    .select("id, position, always_open")
    .eq("course_id", courseId)
    .order("position", { ascending: true });
  if (!modulesRaw?.length) return null;
  // Tier clamp (Phase 2): never recommend a lesson in a module past the student's cap (an always-open one is in).
  const limit = await moduleLimitFor(admin, userId, courseId);
  const modules = (limit == null) ? modulesRaw : modulesRaw.filter((m: any, i: number) => i < limit || m.always_open === true);
  if (!modules.length) return null;
  const moduleIds = modules.map((m: any) => m.id);
  const { data: lessons } = await admin
    .from("lessons")
    .select("id, module_id, position")
    .in("module_id", moduleIds)
    .eq("published", true);
  if (!lessons?.length) return null;
  const positionMap = new Map(modules.map((m: any, i: number) => [m.id, i]));
  lessons.sort((a: any, b: any) => {
    const pa = (positionMap.get(a.module_id) ?? 0) * 10000 + a.position;
    const pb = (positionMap.get(b.module_id) ?? 0) * 10000 + b.position;
    return pa - pb;
  });
  const { data: progress } = await admin
    .from("lesson_progress")
    .select("lesson_id, completed_at")
    .eq("user_id", userId);
  const completed = new Set((progress || []).filter((p: any) => p.completed_at).map((p: any) => p.lesson_id));
  const next = lessons.find((l: any) => !completed.has(l.id));
  return next ?? lessons[0];
}

async function computeStats(admin: any, userId: string) {
  const { data: streak } = await admin
    .from("streaks")
    .select("current_streak")
    .eq("user_id", userId)
    .maybeSingle();
  const sevenAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const { data: dws } = await admin
    .from("daily_watch_summary")
    .select("total_seconds, watch_date")
    .eq("user_id", userId)
    .gte("watch_date", sevenAgo);
  const weekSec = (dws || []).reduce((s: number, r: any) => s + Number(r.total_seconds || 0), 0);
  const courseId = await getPrimaryCourseIdForUser(admin, userId);
  let pct = 0;
  if (courseId) {
    // Tier cap: only the modules the student can actually reach count toward %,
    // otherwise a tier-capped (Premium/VIP) student can never hit 100% and the
    // certificate stays unreachable. Modules ranked by position, first `limit`.
    const { data: modules } = await admin.from("modules").select("id, always_open")
      .eq("course_id", courseId)
      .order("position", { ascending: true })
      .order("created_at", { ascending: true });
    let modList = (modules || []) as any[];
    const _limit = await moduleLimitFor(admin, userId, courseId);
    if (typeof _limit === "number") modList = modList.filter((m: any, i: number) => i < _limit || m.always_open === true);
    const mids = modList.map((m: any) => m.id);
    let total = 0;
    let done = 0;
    if (mids.length) {
      // Published lesson ids for THIS course; progress is then scoped to them so the % is
      // for the student's own course (not blended across any other course they've touched).
      const { data: lessonRows } = await admin
        .from("lessons")
        .select("id")
        .in("module_id", mids)
        .eq("published", true);
      const lids = new Set((lessonRows || []).map((l: any) => l.id));
      total = lids.size;
      const { data: progress } = await admin
        .from("lesson_progress")
        .select("lesson_id, completed_at")
        .eq("user_id", userId);
      done = (progress || []).filter((p: any) => p.completed_at && lids.has(p.lesson_id)).length;
    }
    pct = total ? Math.round((done / total) * 100) : 0;
  }
  return {
    streak: streak?.current_streak || 0,
    weekMin: Math.round(weekSec / 60),
    pct,
  };
}

function fmtWatchDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds || 0));
  if (s < 60) return "";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

// Renders a 10-char progress bar like ██████░░░░ from a done/total fraction.
function bar(done: number, total: number, width = 10): string {
  const frac = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  const filled = Math.round(frac * width);
  return "█".repeat(filled) + "░".repeat(width - filled);
}

// Normalize a typed name: fold stylized unicode, keep letters/apostrophe/hyphen,
// Title Case, split into first + rest. Returns null if not a plausible name.
function normalizeNameInput(raw: string): { first: string; last: string } | null {
  const cleaned = (raw || "").normalize("NFKC")
    .replace(/[^\p{L}\p{M}'’\- ]/gu, " ")
    .replace(/\s+/g, " ").trim();
  if (cleaned.length < 2 || cleaned.length > 80) return null;
  const words = cleaned.split(" ").slice(0, 4);
  const tc = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  const first = tc(words[0]);
  if (first.replace(/[^\p{L}]/gu, "").length < 2) return null;
  const last = words.slice(1).map(tc).join(" ");
  return { first, last };
}



// Streak milestones. Shows progress toward the next badge-worthy milestone and
// celebrates when the user is exactly on one (loss-aversion + accomplishment).
const STREAK_MILES = [3, 7, 14, 30, 60, 100];
function streakInfo(c: number) {
  const cur = Math.max(0, c || 0);
  const next = STREAK_MILES.find((m) => m > cur) ?? null;
  const prev = [...STREAK_MILES].reverse().find((m) => m <= cur) ?? 0;
  const atMilestone = STREAK_MILES.includes(cur) && cur > 0;
  return { cur, next, prev, atMilestone };
}

async function buildStatsMessage(admin: any, userId: string, locale: Locale): Promise<string> {
  const t = T[locale] as any;
  const lines: string[] = [t.statsTitle, ""];
  try {
    const [courseIds, blockedModules] = await Promise.all([
      getCourseIdsForUser(admin, userId),
      getBlockedModuleIds(admin, userId),
    ]);

    // Lessons total + completed, scoped to the student's course[s] AND their plan: modules beyond the tier's
    // module_limit are left out (same cap as profile_stats, the web Profile and 📝 Mening vazifalarim), so a
    // Premium 5.0 student sees N/45, not N/65. The homework block below reuses the same module list.
    let lessonIds: string[] = [];
    let moduleIds: string[] = [];
    if (courseIds.length) {
      const { data: ms } = await admin.from("modules").select("id").in("course_id", courseIds);
      moduleIds = (ms || []).map((m: any) => m.id).filter((id: string) => !blockedModules.has(id));
      if (moduleIds.length) {
        const { data: ls } = await admin
          .from("lessons").select("id").in("module_id", moduleIds).eq("published", true);
        lessonIds = (ls || []).map((l: any) => l.id);
      }
    }
    const totalLessons = lessonIds.length;

    // Level/XP from profile_stats (the card's own numbers) and the rank from the ONE GroupRanking shared with the
    // card and 👥 Guruh reytingi. The old 30-day activity index (leaderboard_cache: "Daraja 64/100" and a second
    // "Guruh reytingi") is gone from this screen: it disagreed with every other rank and ignored challenge points.
    const [
      progressRes, streakRes, todayRes, hwAssignsRes, hwSubsRes,
      statsRes, rankRes, userBadgesRes, badgesAllRes, prefRes, watchRes,
    ] = await Promise.all([
      lessonIds.length
        ? admin.from("lesson_progress").select("lesson_id, completed_at").eq("user_id", userId).in("lesson_id", lessonIds).not("completed_at", "is", null)
        : Promise.resolve({ data: [] as any[] }),
      admin.from("streaks").select("current_streak, longest_streak, freezes_remaining").eq("user_id", userId).maybeSingle(),
      admin.from("lesson_progress").select("completed_at").eq("user_id", userId).gte("completed_at", new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tashkent" }).format(new Date()) + "T00:00:00+05:00").not("completed_at", "is", null),
      moduleIds.length
        ? admin.from("homework_assignments").select("id, max_score, parent_id, is_active").eq("is_active", true).in("module_id", moduleIds)
        : Promise.resolve({ data: [] as any[] }),
      admin.from("homework_submissions").select("assignment_id, score, score_feedback, scored_at, previous_attempts").eq("user_id", userId),
      admin.rpc("profile_stats", { uid: userId }),
      loadGroupRanking(admin, userId, "telegram-bot-webhook"),
      admin.from("user_badges").select("badge_id").eq("user_id", userId),
      admin.from("badges").select("id, icon, name_uz, name_ru, name_en, description_uz, description_ru, description_en, position").order("position", { ascending: true }),
      admin.from("profiles").select("weekly_goal_lessons, group_id").eq("id", userId).maybeSingle(),
      admin.from("daily_watch_summary").select("total_seconds").eq("user_id", userId),
    ]);

    const ps: any = Array.isArray(statsRes.data) ? statsRes.data[0] : statsRes.data;
    if (ps && typeof ps.level === "number") {
      // A content-only course (Challenge 6.0: lessons + homework) shows the rating's own points instead of the
      // lifetime level line; every other course is unchanged.
      const contentPts = await contentRatingPoints(admin, userId);
      if (contentPts != null) {
        lines.push(t.statsPoints(contentPts));
      } else {
        const need = Math.max(0, Number(ps.xp_next_level || 0) - Number(ps.total_xp || 0));
        const toNext = need > 0 ? PROF_T[locale].profNextLevel(need, ps.level + 1) : "";
        lines.push(t.statsLevel(ps.level, Number(ps.total_xp || 0), toNext));
      }
      lines.push("");
    }

    const completedLessons = (progressRes.data || []).length;
    const totalWatchSeconds = (watchRes.data || []).reduce((acc: number, r: any) => acc + Number(r.total_seconds || 0), 0);
    lines.push(t.statsLessons(completedLessons, totalLessons, fmtWatchDuration(totalWatchSeconds)));
    lines.push("");

    const sk = streakRes.data;
    if (sk && sk.current_streak && sk.current_streak > 0) {
      const si = streakInfo(sk.current_streak);
      const barStr = si.next ? bar(si.cur - si.prev, si.next - si.prev) : bar(1, 1);
      lines.push(t.statsStreak(si.cur, sk.longest_streak || 0, barStr, si.next, si.atMilestone));
      if (typeof sk.freezes_remaining === "number") lines.push(t.statsFreezes(sk.freezes_remaining));
    } else if (sk && (sk.longest_streak || 0) > 0) {
      // Streak broken but the student has a record — celebrate it and nudge a restart
      lines.push(t.statsStreakBroken(sk.longest_streak || 0));
      if (typeof sk.freezes_remaining === "number") lines.push(t.statsFreezes(sk.freezes_remaining));
    } else {
      lines.push(t.statsStreakNone);
    }
    lines.push("");

    const todayDone = (todayRes.data || []).length;
    const weeklyGoal = prefRes.data?.weekly_goal_lessons || 5;
    const dailyTarget = Math.max(1, Math.round(weeklyGoal / 7));
    lines.push(t.statsDailyGoal(todayDone, dailyTarget, todayDone >= dailyTarget));
    lines.push("");

    // Homework: leaves only, with effective grade (current score ?? latest previous_attempts.score).
    const allAssigns = (hwAssignsRes.data || []) as any[];
    const parentIdsWithChildren = new Set(allAssigns.filter((a) => a.parent_id).map((a) => a.parent_id));
    const leaves = allAssigns
      .filter((a) => a.is_active !== false && (a.parent_id || !parentIdsWithChildren.has(a.id)))
      .map((a) => ({ id: a.id, max_score: Number(a.max_score) || 0 }));
    const summary = summarizeHomework(effectiveLeafGrades(leaves, (hwSubsRes.data || []) as any[]));
    if (summary.totalLeaves === 0 || (summary.submittedCount === 0 && summary.scoredCount === 0)) {
      lines.push(t.statsHomeworkNone);
    } else {
      lines.push(t.statsHomework(summary.submittedCount, summary.totalLeaves, summary.scoredCount));
      if (summary.maxTotal > 0) {
        lines.push(t.statsHomeworkPoints(summary.earned, summary.maxTotal));
      }
    }
    lines.push("");

    // Group block: the SAME rank as the card's 🏆 and 👥 Guruh reytingi (rank-views.ts; rank-views.test.ts pins it).
    const pt = PROF_T[locale];
    const groupId: string | null = prefRes.data?.group_id ?? null;
    const { ranking, failed: rankFailed } = rankRes;
    if (!groupId) {
      lines.push(t.statsGroupTitle, pt.profNoGroup);
    } else if (rankFailed) {
      lines.push(t.statsGroupTitle, pt.profRankUnavailable);
    } else {
      const star = ranking.topPoints > 0 ? await loadWeeklyStar(admin, groupId, userId, "telegram-bot-webhook") : null;
      lines.push(...statsRankLines(ranking, {
        title: t.statsGroupTitle, row: t.statsGroupRow, rowMe: t.statsGroupRowMe, summary: t.statsGroupSummary,
        gap: t.statsGroupGap, star: t.statsStar, starMe: t.statsStarMe,
        noPointsYet: pt.profNoPointsYet, meNoPoints: pt.profMeNoPoints,
      }, star));
    }
    lines.push("");

    const allBadges = (badgesAllRes.data || []) as any[];
    const earnedIds = new Set(((userBadgesRes.data || []) as any[]).map((r) => r.badge_id));
    const earnedBadges = allBadges.filter((b) => earnedIds.has(b.id));
    const lockedBadges = allBadges.filter((b) => !earnedIds.has(b.id));
    const earnedIcons = earnedBadges.map((b) => b.icon || "🏅").join(" ");
    lines.push(t.statsBadgesShowcase(earnedIcons, earnedBadges.length, allBadges.length));
    if (lockedBadges.length > 0) {
      const nb = lockedBadges[0];
      const nm = csvEscapeHtml(nb["name_" + locale] || nb.name_uz || "");
      const ds = csvEscapeHtml(nb["description_" + locale] || nb.description_uz || "");
      lines.push(t.statsNextBadge(nm, ds));
    } else {
      lines.push(t.statsBadgesAllDone);
    }
    lines.push("");
    lines.push(t.statsCta(todayDone >= dailyTarget));
  } catch (e) {
    console.error("buildStatsMessage error", e);
  }
  return lines.join("\n");
}

async function buildHomeworkMessage(
  admin: any,
  userId: string,
  locale: Locale,
): Promise<{ text: string; keyboard: { inline_keyboard: any[][] } | null }> {
  const t = T[locale] as any;
  const lines: string[] = [t.hwTitle, ""];
  const buttons: any[][] = [];
  try {
    // Resolve the student's course scope FIRST (group's course, else enrollments).
    // Without this, the query returned every course's homework, so students in a
    // 2-course catalog saw each module's homework twice (one per course).
    // Multi-course (PR 3a): a student in 2+ group courses sees every course's homework, grouped per course, and each
    // module's topic / button comes from the group OF THAT COURSE (multi-course.ts groupForTaskCourse). With one
    // course every module maps to profiles.group_id, exactly as before.
    const [profRes, scope] = await Promise.all([
      admin.from("profiles").select("group_id").eq("id", userId).maybeSingle(),
      getStudentCourseScope(admin, userId),
    ]);
    const courseIds = scope.ids;
    const mainGroupId: string | null = (profRes as any).data?.group_id || null;
    const multi = scope.multi && !!scope.sc;
    // (also when the only published course is a secondary one: its modules still use ITS group's topics)
    const groupForCourse = (cid: string | null | undefined): string | null =>
      scope.sc && scope.sc.secondary.length ? groupForTaskCourse(cid, scope.sc) : mainGroupId;
    let assignsQuery = admin.from("homework_assignments")
      .select("id, title, max_score, task_number, sap_number, parent_id, module_id, is_active, modules!inner(id, title, position, course_id)")
      .eq("is_active", true)
      .order("task_number", { ascending: true })
      .order("sap_number", { ascending: true, nullsFirst: true });
    if (courseIds.length) assignsQuery = assignsQuery.in("modules.course_id", courseIds);
    const assignsRes = await assignsQuery;
    const allList = ((assignsRes as any).data || []) as any[];
    if (!allList.length) { lines.push(t.hwEmpty); return { text: lines.join("\n"), keyboard: null }; }
    // Compute leaves: a parent without children OR every SAP
    const parentIdsWithSap = new Set(allList.filter((a) => a.parent_id).map((a) => a.parent_id));
    // Tier filter (Phase 2): hide assignments in modules beyond the student's tier.
    // Empty set for every NULL-tier (4.0) student → unchanged.
    const blockedModules = await getBlockedModuleIds(admin, userId);
    const list = allList
      .filter((a) => a.parent_id || !parentIdsWithSap.has(a.id))
      .filter((a) => !blockedModules.has(a.module_id));
    list.sort((a, b) => (a.modules?.position ?? 0) - (b.modules?.position ?? 0)
      || (a.task_number ?? 1) - (b.task_number ?? 1)
      || ((a.sap_number ?? 0) - (b.sap_number ?? 0)));

    const aIds = list.map((a) => a.id);
    const moduleIds = Array.from(new Set(list.map((a) => a.module_id)));
    // module → the group whose topic it is submitted in (one course: every module → profiles.group_id)
    const groupOfModule = new Map<string, string | null>();
    for (const a of list) if (!groupOfModule.has(a.module_id)) groupOfModule.set(a.module_id, groupForCourse(a.modules?.course_id));
    const topicGroupIds = Array.from(new Set(Array.from(groupOfModule.values()).filter((g): g is string => !!g)));
    const [{ data: subs }, { data: topics }, { data: groupRows }, { data: courseRows }] = await Promise.all([
      admin.from("homework_submissions").select("assignment_id, score, score_feedback, score_is_stale, previous_attempts").eq("user_id", userId).in("assignment_id", aIds),
      topicGroupIds.length
        ? admin.from("group_module_topics").select("group_id, module_id, telegram_topic_url").in("group_id", topicGroupIds).in("module_id", moduleIds)
        : Promise.resolve({ data: [] }),
      topicGroupIds.length
        ? admin.from("groups").select("id, homework_topic_url").in("id", topicGroupIds)
        : Promise.resolve({ data: [] }),
      multi
        ? admin.from("courses").select("id, title").in("id", courseIds)
        : Promise.resolve({ data: [] }),
    ]);
    const subMap = new Map((subs || []).map((s: any) => [s.assignment_id, s]));
    const sharedTopicByGroup = new Map<string, string>();
    for (const g of (groupRows || []) as any[]) if (g?.homework_topic_url) sharedTopicByGroup.set(g.id, g.homework_topic_url);
    const topicMap = new Map<string, string>();
    for (const tp of (topics || []) as any[]) {
      if (tp.telegram_topic_url && groupOfModule.get(tp.module_id) === tp.group_id) topicMap.set(tp.module_id, tp.telegram_topic_url);
    }
    for (const mid of moduleIds) {
      const g = groupOfModule.get(mid);
      const shared = g ? sharedTopicByGroup.get(g) : undefined;
      if (shared && !topicMap.has(mid)) topicMap.set(mid, shared);
    }


    // Group by module
    const byModule = new Map<string, any[]>();
    for (const a of list) {
      const arr = byModule.get(a.module_id) || [];
      arr.push(a);
      byModule.set(a.module_id, arr);
    }

    // 2+ courses: course by course (main first, the scope's order), modules by position inside each.
    const courseRank = (cid: string | null | undefined) => {
      const i = courseIds.indexOf(String(cid ?? ""));
      return i < 0 ? courseIds.length : i;
    };
    const modulesOrdered = Array.from(byModule.entries())
      .map(([mid, arr]) => ({
        mid, arr, position: arr[0]?.modules?.position ?? 0, title: arr[0]?.modules?.title || "—",
        courseId: (arr[0]?.modules?.course_id ?? null) as string | null,
      }))
      .sort((a, b) => (multi ? courseRank(a.courseId) - courseRank(b.courseId) : 0) || a.position - b.position);
    const courseTitle = new Map<string, string>(((courseRows || []) as any[]).map((c) => [c.id, String(c.title || "")]));
    let headerCourse: string | null | undefined;

    for (const m of modulesOrdered) {
      const groupId = groupOfModule.get(m.mid) ?? null;
      if (multi && m.courseId !== headerCourse) {
        headerCourse = m.courseId;
        lines.push(t.hwCourseHeader(courseTitle.get(String(m.courseId)) || "—"), "");
      }
      lines.push(t.hwModuleHeader(m.position + 1, m.title, m.arr.length));
      for (const a of m.arr) {
        const s: any = subMap.get(a.id);
        const tnLabel: any = displayStepNumber(a); // SAP sub-step → sap_number ("Vazifa 1/2/3")
        const prevScore = (() => {
          const arr = Array.isArray(s?.previous_attempts) ? s.previous_attempts : [];
          for (let i = arr.length - 1; i >= 0; i--) {
            const v = Number(arr[i]?.score);
            if (Number.isFinite(v)) return v;
          }
          return null;
        })();
        if (s && s.score != null) {
          lines.push(t.hwTaskScored(tnLabel, s.score, a.max_score || 10, s.score_feedback || ""));
        } else if (s && prevScore != null) {
          lines.push(t.hwTaskResub(tnLabel, prevScore, a.max_score || 10));
        } else if (s) {
          lines.push(t.hwTaskSubmitted(tnLabel));
        } else {
          lines.push(t.hwTaskNotStarted(tnLabel));
        }
      }
      const topic = topicMap.get(m.mid);
      const ungraded = m.arr.filter((a: any) => !(subMap.get(a.id) && (subMap.get(a.id) as any).score != null));
      if (groupId && !topic) {
        lines.push(t.hwTopicMissing);
      } else if (ungraded.length === 0) {
        lines.push(t.hwModuleAllDone);
      } else if (topic) {
        const u0 = ungraded[0];
        const u0Tn: any = displayStepNumber(u0);
        lines.push(t.hwSubmitHint(m.position + 1, u0Tn));
      }
      lines.push("");

      // One button per module (expands to per-leaf buttons via hw:mod callback).
      // Always shown when group+topic exist, so students can resubmit graded work.
      if (groupId && topic) {
        const allGraded = ungraded.length === 0;
        // 2+ courses: the same module number exists in each course, so the button names its course.
        const coursePrefix = multi ? `${clip(courseTitle.get(String(m.courseId)) || "—", 24)} · ` : "";
        const label = allGraded
          ? `📝 ${coursePrefix}${m.position + 1}-MODUL VAZIFASI · qayta topshirish`
          : `📝 ${coursePrefix}${m.position + 1}-MODUL VAZIFASI`;
        buttons.push([{ text: label, callback_data: `hw:mod:${m.mid}` }]);
      }
    }
  } catch (e) {
    console.error("buildHomeworkMessage error", e);
    lines.push(t.hwEmpty);
  }
  return { text: lines.join("\n"), keyboard: buttons.length ? { inline_keyboard: buttons } : null };
}

async function handleStartLogin(admin: any, msg: any, token: string, locale: Locale) {
  const t = T[locale];
  const chatId = msg.chat.id;
  const tgId = msg.from.id as number;
  const tgUsername = (msg.from.username || "").toLowerCase();
  const firstName = msg.from.first_name || "";

  const { data: tokenRow } = await admin
    .from("telegram_login_tokens")
    .select("token, status, expires_at")
    .eq("token", token)
    .maybeSingle();
  if (!tokenRow || tokenRow.status !== "pending" || new Date(tokenRow.expires_at).getTime() < Date.now()) {
    await sendMessage(chatId, t.expired);
    return;
  }

  // v2.1.1: hybrid match — by Telegram numeric user_id OR by @username (case-insensitive).
  // After first match by username, we permanently bind telegram_id so future logins are id-matched.
  let matchedBy: "telegram_id" | "telegram_username" = "telegram_id";
  let profile = await findProfileByTelegramId(admin, tgId);
  if (!profile && tgUsername) {
    profile = await findProfileByUsername(admin, tgUsername);
    if (profile) matchedBy = "telegram_username";
  }

  if (!profile) {
    const enroll = await getEnrollmentSettings(admin, locale);
    await sendMessage(chatId, enroll.message, {
      inline_keyboard: [[{ text: enroll.buttonLabel, url: enroll.formUrl }]],
    });
    return;
  }

  // Permanently bind telegram_id on first successful match (was NULL before).
  if (!profile.telegram_id) {
    // MEMBERSHIP GATE (same class as resolveProfileForTelegramUser): the website-login path
    // mints a full Supabase session for whoever binds first — username squatting here is a
    // straight account+session takeover. Same shared gate, same staff bypass, same audit.
    if (matchedBy === "telegram_username" && !(await usernameLinkAllowed(admin, profile, tgId))) {
      const enroll = await getEnrollmentSettings(admin, locale);
      await sendMessage(chatId, enroll.message, {
        inline_keyboard: [[{ text: enroll.buttonLabel, url: enroll.formUrl }]],
      });
      return;
    }
    const { data: linkRows, error: linkErr } = await admin.from("profiles")
      .update({ telegram_id: tgId, updated_at: new Date().toISOString() }).eq("id", profile.id).is("telegram_id", null).select("id");
    if (!linkedOne(linkRows, linkErr)) {
      // another Telegram account linked this profile first: no magic link for the loser of the race
      await sendMessage(chatId, t.notRegistered);
      return;
    }
    profile.telegram_id = tgId;
    console.log("[telegram-auth] backfilled telegram_id", { profile_id: profile.id, telegram_id: tgId, matched_by: matchedBy, source: "bot" });
    try {
      await admin.from("audit_log").insert({
        actor_user_id: profile.id,
        target_user_id: profile.id,
        action: "profile_telegram_id_backfilled",
        new_value: { profile_id: profile.id, telegram_id: tgId, telegram_username: tgUsername, source: "bot" },
      });
    } catch (_e) { /* audit_log may not exist or insert blocked — ignore */ }
  } else if (matchedBy === "telegram_username") {
    console.log("[telegram-auth] matched_by username (no backfill needed)", { profile_id: profile.id, telegram_id: tgId });
  }

  // Refresh @username metadata for admin display only (does NOT affect login).
  if (tgUsername && (profile.telegram_username || "").toLowerCase() !== tgUsername) {
    await admin.from("profiles").update({ telegram_username: tgUsername }).eq("id", profile.id);
  }

  // Mark token authenticated
  await admin
    .from("telegram_login_tokens")
    .update({ status: "authenticated", user_id: profile.id, authenticated_at: new Date().toISOString() })
    .eq("token", token);

  // Confirmation message with magic-link button
  const loginUrl = await createMagicLink(admin, profile.id, "login", "/dashboard");
  await sendMessage(chatId, t.success, {
    inline_keyboard: [[{ text: t.backToSite, url: loginUrl }]],
  });

  // Welcome onboarding (first time only)
  if (!profile.telegram_onboarded_at) {
    const courseId = await getPrimaryCourseIdForUser(admin, profile.id);
    const buttons: any[][] = [];
    if (courseId) {
      const firstLessonId = await getFirstLesson(admin, courseId);
      if (firstLessonId) {
        buttons.push([await studentWatchButton(admin, { chatId, text: t.btnFirstLesson, miniPath: lessonPath(courseId, firstLessonId), legacyPath: `/lesson/${courseId}/${firstLessonId}`, src: "bot_welcome", webhookOn: __studentMiniAppEnabled?.on === true, magicLink: (p) => createMagicLink(admin, profile.id, "deeplink_lesson", p) })]);
      }
      buttons.push([await studentWatchButton(admin, { chatId, text: t.btnCourse, miniPath: coursePath(courseId), legacyPath: `/course/${courseId}`, src: "bot_welcome", webhookOn: __studentMiniAppEnabled?.on === true, magicLink: (p) => createMagicLink(admin, profile.id, "deeplink_course", p) })]);
    }
    if (SUPPORT_HANDLE) {
      buttons.push([{ text: t.btnHelp, url: `https://t.me/${SUPPORT_HANDLE}` }]);
    }
    await sendStudentWatchMessage(admin, chatId, t.welcome(firstName), buttons);
    await admin.from("profiles").update({ telegram_onboarded_at: new Date().toISOString() }).eq("id", profile.id);
  }

  // Always introduce/refresh the persistent reply keyboard after login.
  const personaAfterLogin = await getPersona(admin, profile.id);
  await sendKeyboardHint(chatId, locale, personaAfterLogin === "admin", personaAfterLogin);
}

// =================== ADMIN ANALYTICS HELPERS ===================

type StudentRow = {
  id: string;
  name: string | null;
  last_name: string | null;
  email: string | null;
  telegram_username: string | null;
  telegram_id: number | null;
  created_at: string;
  last_sign_in_at: string | null;
  last_lesson_at: string | null;
  last_auth_event_at: string | null;
};

// Build the master list of students with their latest activity timestamps.
// "activity" = auth_events.created_at OR lesson_progress.updated_at (per spec).
async function loadStudentActivity(admin: any): Promise<StudentRow[]> {
  // 1) All students via admin_list_users RPC (gives last_sign_in_at + is_admin)
  const { data: users, error: usersErr } = await admin.rpc("admin_list_users_internal");
  if (usersErr) {
    console.error("admin_list_users_internal failed", usersErr);
    return [];
  }
  const students = (users || []).filter((u: any) => !u.is_admin);
  if (!students.length) return [];

  const ids = students.map((u: any) => u.id);

  // 2) Batched: fetch per-user max(updated_at) from lesson_progress.
  const lessonMap = new Map<string, string>();
  // Chunk to avoid URL/IN limits
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data: lp } = await admin
      .from("lesson_progress")
      .select("user_id, updated_at")
      .in("user_id", chunk)
      .order("updated_at", { ascending: false });
    for (const r of lp || []) {
      if (!lessonMap.has(r.user_id)) lessonMap.set(r.user_id, r.updated_at);
    }
  }

  // 3) Batched: fetch per-user max(created_at) from auth_events.
  const authMap = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data: ae } = await admin
      .from("auth_events")
      .select("user_id, created_at")
      .in("user_id", chunk)
      .order("created_at", { ascending: false });
    for (const r of ae || []) {
      if (!authMap.has(r.user_id)) authMap.set(r.user_id, r.created_at);
    }
  }

  // 4) Need full names — admin_list_users only returns single 'name' field.
  // Pull last_name from profiles in the same chunked manner.
  const lastNameMap = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data: profs } = await admin
      .from("profiles")
      .select("id, last_name")
      .in("id", chunk);
    for (const r of profs || []) {
      lastNameMap.set(r.id, r.last_name ?? null);
    }
  }

  return students.map((u: any) => ({
    id: u.id,
    name: u.name ?? null,
    last_name: lastNameMap.get(u.id) ?? null,
    email: u.email ?? null,
    telegram_username: u.telegram_username ?? null,
    telegram_id: u.telegram_id ?? null,
    created_at: u.created_at,
    last_sign_in_at: u.last_sign_in_at ?? null,
    last_lesson_at: lessonMap.get(u.id) ?? null,
    last_auth_event_at: authMap.get(u.id) ?? null,
  }));
}

// Last activity = max(last_auth_event_at, last_lesson_at).
function lastActivityOf(s: StudentRow): Date | null {
  const candidates = [s.last_auth_event_at, s.last_lesson_at]
    .filter(Boolean)
    .map((d) => new Date(d as string).getTime());
  if (!candidates.length) return null;
  return new Date(Math.max(...candidates));
}

function daysSince(d: Date | null, now = Date.now()): number | null {
  if (!d) return null;
  return Math.floor((now - d.getTime()) / 86400_000);
}

function csvEscape(v: any): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function buildStudentsCsv(rows: StudentRow[]): string {
  const header = [
    "id",
    "name",
    "last_name",
    "email",
    "telegram_username",
    "telegram_id",
    "enrolled_at",
    "last_sign_in_at",
    "last_activity_at",
    "days_since_activity",
    "days_since_enrollment",
  ];
  const now = Date.now();
  const lines = [header.join(",")];
  for (const s of rows) {
    const last = lastActivityOf(s);
    lines.push(
      [
        s.id,
        s.name,
        s.last_name,
        s.email,
        s.telegram_username,
        s.telegram_id,
        s.created_at,
        s.last_sign_in_at,
        last ? last.toISOString() : "",
        daysSince(last, now) ?? "",
        daysSince(new Date(s.created_at), now) ?? "",
      ]
        .map(csvEscape)
        .join(","),
    );
  }
  return lines.join("\n");
}

function fullName(s: StudentRow): string {
  return [s.name, s.last_name].filter(Boolean).join(" ") || "—";
}

// Render a short Telegram-friendly preview (top N) for a list.
function renderListPreview(rows: StudentRow[], maxRows = 10): string {
  if (!rows.length) return "";
  const lines: string[] = [];
  const top = rows.slice(0, maxRows);
  for (const s of top) {
    const handle = s.telegram_username ? `@${s.telegram_username}` : "—";
    const last = lastActivityOf(s);
    const ds = daysSince(last);
    const dsTxt = ds === null ? "∞" : `${ds}d`;
    lines.push(`• <b>${csvEscapeHtml(fullName(s))}</b> ${csvEscapeHtml(handle)} (${dsTxt})`);
  }
  if (rows.length > maxRows) {
    lines.push(`… +${rows.length - maxRows}`);
  }
  return lines.join("\n");
}

function csvEscapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// ---- Admin statistics (📊 Statistika button + ast: callbacks) ----

// Overall platform stats + an inline keyboard of groups for per-group drill-down.
// Groups and counts are queried live on every render, so new groups/students
// appear automatically — nothing is cached in the keyboard.
async function buildAdminOverallStats(admin: any, locale: Locale): Promise<{ text: string; keyboard: any }> {
  const t = T[locale] as any;
  const rows = await loadStudentActivity(admin);
  const now = Date.now();
  const total = rows.length;
  const loggedOnce = rows.filter((s) => !!s.last_sign_in_at).length;
  const neverLogged = total - loggedOnce;
  const sevenDayMs = 7 * 86400_000;
  const active7d = rows.filter((s) => {
    const la = lastActivityOf(s);
    return la && now - la.getTime() <= sevenDayMs;
  }).length;
  const new7d = rows.filter((s) => now - new Date(s.created_at).getTime() <= sevenDayMs).length;

  const sevenAgoIso = new Date(now - sevenDayMs).toISOString();
  const [compRes, hw7dRes, hwPendRes] = await Promise.all([
    admin.from("lesson_progress").select("user_id", { count: "exact", head: true }).gte("completed_at", sevenAgoIso),
    admin.from("homework_submissions").select("id", { count: "exact", head: true }).gte("submitted_at", sevenAgoIso),
    // Same pending rule as the teacher grading queue: ungraded OR stale after resubmission.
    admin.from("homework_submissions").select("id", { count: "exact", head: true }).or("score.is.null,score_is_stale.is.true"),
  ]);

  const lines = [
    t.adminAnalyticsTitle,
    "",
    t.adminLine(t.adminTotalStudents, total),
    t.adminLine(t.adminLoggedOnce, loggedOnce),
    t.adminLine(t.adminNeverLogged, neverLogged),
    t.adminLine(t.adminActive7d, active7d),
    t.adminLine(t.adminNew7d, new7d),
    t.adminLine(t.adminCompletions7d, compRes?.count ?? 0),
    t.adminLine(t.adminHw7d, hw7dRes?.count ?? 0),
    t.adminLine(t.adminHwPending, hwPendRes?.count ?? 0),
    "",
    t.astGroupsHint,
  ];

  const { data: groups } = await admin.from("groups").select("id, name").order("name");
  const { data: memb } = await admin.from("profiles").select("group_id").not("group_id", "is", null);
  const counts = new Map<string, number>();
  for (const m of (memb || []) as any[]) counts.set(m.group_id, (counts.get(m.group_id) || 0) + 1);
  const btns = ((groups || []) as any[]).map((g) => ({
    text: clip(`${g.name} (${counts.get(g.id) || 0})`, 30),
    callback_data: `ast:g:${g.id}`,
  }));
  const kbRows: any[] = [];
  for (let i = 0; i < btns.length; i += 2) kbRows.push(btns.slice(i, i + 2));
  kbRows.push([{ text: t.astRefresh, callback_data: "ast:all" }]);

  return { text: lines.join("\n"), keyboard: { inline_keyboard: kbRows } };
}

// Per-group stats — same engine as the teacher's /tstats (teacher_group_statistics RPC
// admits admins), so admin and teacher numbers can never disagree.
async function buildAdminGroupStats(admin: any, locale: Locale, groupId: string, callerId: string): Promise<{ text: string; keyboard: any }> {
  const t = T[locale] as any;
  const { data, error } = await admin.rpc("teacher_group_statistics", { p_group_id: groupId, p_caller_profile_id: callerId });
  if (error) throw error;
  const s: any = data || {};
  const m = s.messages || {};
  const a = s.active_students || {};
  const total = s.total_students ?? 0;
  const groupName = csvEscapeHtml(s.group_name || "—");
  const avg = s.avg_module_score;
  const avgLine = (avg === null || avg === undefined)
    ? "📊 O'rtacha modul bahosi: hali baholanmagan"
    : `📊 O'rtacha modul bahosi: ${avg}/10`;
  const sevenAgoIso = new Date(Date.now() - 7 * 86400_000).toISOString();
  const { count: new7d } = await admin.from("profiles").select("id", { count: "exact", head: true })
    .eq("group_id", groupId).gte("created_at", sevenAgoIso);
  const text = [
    `📊 <b>${groupName}</b> · Statistika`,
    ``,
    `📨 <b>Xabarlar</b>`,
    `   Bugun:    ${m.today ?? 0}`,
    `   7 kun:   ${m.last_7d ?? 0}`,
    `   30 kun:  ${m.last_30d ?? 0}`,
    ``,
    `👥 <b>Eng aktiv talabalar</b>`,
    `   Bugun:   ${a.today ?? 0} / ${total}`,
    `   7 kun:   ${a.last_7d ?? 0} / ${total}`,
    `   30 kun: ${a.last_30d ?? 0} / ${total}`,
    ``,
    `🆕 ${t.adminNew7d}: <b>${new7d ?? 0}</b>`,
    `📝 ${t.adminHwPending}: <b>${s.pending_homework_count ?? 0}</b>`,
    avgLine,
  ].join("\n");
  const keyboard = {
    inline_keyboard: [[
      { text: t.astBack, callback_data: "ast:all" },
      { text: t.astRefresh, callback_data: `ast:g:${groupId}` },
    ]],
  };
  return { text, keyboard };
}

async function handleAdminCommand(
  admin: any,
  chatId: number,
  adminProfileId: string,
  locale: Locale,
  cmd: string,
): Promise<boolean> {
  const t = T[locale] as any;

  if (cmd === "/admin") {
    await sendWithKeyboard(chatId, t.adminBackToAdmin, locale, true);
    return true;
  }

  // 🆘 the support inbox: new + older open tickets (support-inbox-bot.ts)
  if (cmd === "/murojaatlar" || cmd === "/tickets") {
    await sendInboxSummary(admin, chatId, supportDeps(admin));
    return true;
  }

  // ❓ the curator-question inbox, every group with a questions topic (teacher-questions-bot.ts)
  if (cmd === "/savollar" || cmd === "/questions") {
    await sendTqSummary(admin, chatId, { id: adminProfileId, isAdmin: true }, supportDeps(admin));
    return true;
  }

  // 🤖 Claude Code: owner types a task → it's queued for the laptop poller. OWNER-ONLY (this runs
  // Claude Code with real permissions on the owner's laptop), so gate to superadmin even though
  // handleAdminCommand is already admin-gated. Sets a conversation state; the next message is the task.
  if (cmd === "/claude") {
    if (!(await claudeOwnerAllowed(admin, adminProfileId, chatId))) { await sendWithKeyboard(chatId, t.ccDenied, locale, true); return true; }
    await admin.from("bot_conversation_state").upsert({
      telegram_id: chatId, // admin panel is a private DM → chat.id === the owner's telegram_id
      state: "awaiting_claude_task",
      context: {},
      updated_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    });
    await sendMessage(chatId, t.ccPrompt);
    return true;
  }

  if (cmd === "/talaba") {
    await sendWithKeyboard(chatId, t.adminStudentModeOn, locale, false);
    return true;
  }

  if (cmd === "/analitika") {
    // Inline group buttons ride on the message itself; the persistent admin
    // reply keyboard stays visible from prior sends.
    const { text, keyboard } = await buildAdminOverallStats(admin, locale);
    await sendMessage(chatId, text, keyboard);
    return true;
  }

  // Drill-down list commands → preview + CSV upload
  const listKind: Record<string, { title: string; filter: (s: StudentRow, now: number) => boolean; filename: string }> = {
    "/inactive3": {
      title: t.adminInactive3Title,
      filename: "inactive_3d.csv",
      filter: (s, now) => {
        if (!s.last_sign_in_at) return false;
        const la = lastActivityOf(s);
        return !la || now - la.getTime() > 3 * 86400_000;
      },
    },
    "/inactive7": {
      title: t.adminInactive7Title,
      filename: "inactive_7d.csv",
      filter: (s, now) => {
        if (!s.last_sign_in_at) return false;
        const la = lastActivityOf(s);
        return !la || now - la.getTime() > 7 * 86400_000;
      },
    },
    "/nevr": {
      title: t.adminNeverTitle,
      filename: "never_logged_in.csv",
      filter: (s) => !s.last_sign_in_at,
    },
    "/yangilar": {
      title: t.adminNewTitle,
      filename: "new_students_7d.csv",
      filter: (s, now) => now - new Date(s.created_at).getTime() <= 7 * 86400_000,
    },
  };

  if (listKind[cmd]) {
    const cfg = listKind[cmd];
    const all = await loadStudentActivity(admin);
    const now = Date.now();
    const filtered = all.filter((s) => cfg.filter(s, now));
    // Sort: most-stale-first for inactive lists; most-recent enrollment first for /yangilar
    if (cmd === "/yangilar") {
      filtered.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    } else {
      filtered.sort((a, b) => {
        const da = lastActivityOf(a)?.getTime() ?? 0;
        const db = lastActivityOf(b)?.getTime() ?? 0;
        return da - db;
      });
    }

    if (!filtered.length) {
      await sendWithKeyboard(chatId, t.adminCsvEmpty(cfg.title), locale, true);
      return true;
    }

    const preview = renderListPreview(filtered, 10);
    const header = `<b>${csvEscapeHtml(cfg.title)}</b> — ${filtered.length}`;
    await sendMessage(chatId, `${header}\n\n${preview}`);
    const csv = buildStudentsCsv(filtered);
    await sendDocument(chatId, cfg.filename, csv, t.adminCsvCaption(cfg.title, filtered.length));
    await sendKeyboardHint(chatId, locale, true);
    return true;
  }

  // Grading commands work for admins too
  const g = await handleGradingCommand(admin, chatId, /*graderId*/ adminProfileId, locale, cmd, true);
  if (g) return true;

  return false;
}

async function teacherGroups(admin: any, teacherId: string): Promise<{ id: string; name: string }[]> {
  // Feature 2 Stage B: junction-aware. A group's teachers = groups.teacher_id (primary) ∪
  // group_teachers.teacher_id (co-teachers). This is the single read-side primitive that
  // gradingScopeIds / teacherStudentIds / resolveActiveGroup all funnel through, so a co-teacher's
  // grading scope, student visibility, and group picker all become junction-aware from this one edit.
  // Read both tables directly (rather than the teacher_group_ids() RPC) so this stays uniform with
  // notifyTeachersOfSubmission's direct read and carries no dependency on the RPC's setof-uuid wire
  // shape. Primary ∪ junction is kept explicit (not junction-only) so it is correct even before the
  // backfill/primary-sync trigger has mirrored a primary into group_teachers.
  const [{ data: prim }, { data: gt }] = await Promise.all([
    admin.from("groups").select("id").eq("teacher_id", teacherId),
    admin.from("group_teachers").select("group_id").eq("teacher_id", teacherId),
  ]);
  const ids = Array.from(new Set([
    ...((prim || []) as any[]).map((g: any) => g.id),
    ...((gt || []) as any[]).map((r: any) => r.group_id),
  ]));
  if (!ids.length) return [];
  const { data } = await admin.from("groups").select("id, name").in("id", ids);
  return (data || []) as any[];
}

// The students of a teacher's groups (or of the one group): main members, then — multi-course PR 3b — the students
// whose SECONDARY course group (student_course_groups) is one of them. Rosters, /tstudents and the broadcast.
async function teacherStudentIds(admin: any, teacherId: string, groupId?: string | null): Promise<string[]> {
  const gids = groupId ? [groupId] : (await teacherGroups(admin, teacherId)).map((g) => g.id);
  if (!gids.length) return [];
  const [{ data }, sec] = await Promise.all([
    admin.from("profiles").select("id, group_id").in("group_id", gids),
    secondaryCourseRows(admin, "group_id", gids),
  ]);
  return buildTeacherScope(gids, (data || []) as any[], sec).studentIds;
}

// ── multi-course PR 3b: the teacher side (teacher-course-scope.ts) ──
// A homework belongs to the student's group in the TASK's course, else their main group (SQL
// homework_group_for_submission). A student with no secondary course (99%) is placed in their main group with no
// extra read, so every list below is unchanged for them.

/** Non-main student_course_groups rows by group or by student. A failed read = none (the pre-multi-course scope), recorded. */
async function secondaryCourseRows(admin: any, col: "group_id" | "user_id", ids: string[]): Promise<ScopeSecondaryRow[]> {
  if (!ids.length) return [];
  const { data, error } = await admin.from("student_course_groups").select("user_id, course_id, group_id")
    .eq("is_main", false).in(col, ids);
  if (error) {
    await logHealthOnce(admin, "teacher_scope_course_groups_unreadable", `by_${col}`, { error: String(error.message || error).slice(0, 300) },
      { source: "telegram-bot-webhook" });
    return [];
  }
  return (data || []) as ScopeSecondaryRow[];
}

/**
 * A grader's scope, placed per SUBMISSION. null = admin (no filter). groupId = only that group. The main members'
 * own secondary rows are read too, so their second-course work leaves this teacher's lists.
 */
async function loadGradingScope(admin: any, graderId: string, isAdmin: boolean, groupId?: string | null): Promise<TeacherScope | null> {
  if (isAdmin) return null;
  const gids = groupId ? [groupId] : (await teacherGroups(admin, graderId)).map((g) => g.id);
  if (!gids.length) return buildTeacherScope([], [], []);
  const [{ data: mains }, secIn] = await Promise.all([
    admin.from("profiles").select("id, group_id").in("group_id", gids),
    secondaryCourseRows(admin, "group_id", gids),
  ]);
  const mainRows = (mains || []) as any[];
  const secOfMain = await secondaryCourseRows(admin, "user_id", mainRows.map((r) => r.id));
  return buildTeacherScope(gids, mainRows, [...secIn, ...secOfMain]);
}

/** assignment id → its course (modules.course_id). A failed read = empty (each submission falls back to the main group). */
async function assignmentCourseMap(admin: any, aIds: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  if (!aIds.length) return out;
  const { data, error } = await admin.from("homework_assignments").select("id, modules(course_id)").in("id", aIds);
  if (error) {
    // graceful (each submission falls back to the main group), never silent
    await logHealthOnce(admin, "teacher_scope_task_course_unreadable", "assignments", { error: String(error.message || error).slice(0, 300) },
      { source: "telegram-bot-webhook" });
  }
  for (const a of (data || []) as any[]) {
    const m = Array.isArray(a?.modules) ? a.modules[0] : a?.modules;
    out.set(a.id, m?.course_id ?? null);
  }
  return out;
}

/** The submissions of this scope, each with its group (admin: all, groupId null). Reads task courses only when needed. */
async function scopeSubs<T extends { user_id: string; assignment_id: string }>(
  admin: any, scope: TeacherScope | null, subs: T[],
): Promise<{ sub: T; groupId: string | null }[]> {
  if (!scope) return subs.map((sub) => ({ sub, groupId: null }));
  const need = assignmentsNeedingCourse(scope, subs);
  return scopeSubmissions(scope, subs, await assignmentCourseMap(admin, need));
}

/**
 * The group a submission belongs to (SQL homework_group_for_submission). If the RPC fails: a student with NO secondary
 * course gets their main group (the pre-multi-course answer, identical for 99%); a student WITH one — or when that
 * cannot be read — gets null, so every authorisation check that uses this FAILS CLOSED (review). Recorded either way.
 */
async function submissionGroupId(admin: any, submissionId: string, studentId: string, knownMainGroupId?: string | null): Promise<string | null> {
  let rpcError: string | null = null;
  try {
    const { data, error } = await admin.rpc("homework_group_for_submission", { _sid: submissionId });
    if (!error && typeof data === "string" && data) return data;
    if (error) rpcError = String(error.message || error).slice(0, 200);
  } catch (e) {
    rpcError = String(e).slice(0, 200);
  }
  if (rpcError) {
    await logHealthOnce(admin, "homework_group_rpc_failed", "teacher-bot", { error: rpcError, submission_id: submissionId },
      { source: "telegram-bot-webhook" });
    const { data: sec, error: secErr } = await admin.from("student_course_groups").select("course_id")
      .eq("user_id", studentId).eq("is_main", false).limit(1);
    if (secErr || (sec && sec.length)) return null; // a two-course student (or unknown): deny rather than guess
  }
  if (knownMainGroupId !== undefined) return knownMainGroupId;
  const { data: p } = await admin.from("profiles").select("group_id").eq("id", studentId).maybeSingle();
  return p?.group_id ?? null;
}

/** C2 for one submission: does this grader teach the SUBMISSION's group (groups.teacher_id or group_teachers)? */
async function graderTeachesSubmission(admin: any, graderId: string, submissionId: string, studentId: string): Promise<boolean> {
  const [gid, groups] = await Promise.all([submissionGroupId(admin, submissionId, studentId), teacherGroups(admin, graderId)]);
  return !!gid && groups.some((g) => g.id === gid);
}

// Resolve which group the teacher is currently acting on.
// Returns: { mode: "none" } if zero groups, { mode: "ok", group } if 1 owned or active set,
// { mode: "pick", groups } when 2+ and no valid active group.
async function resolveActiveGroup(admin: any, teacherId: string): Promise<
  | { mode: "none" }
  | { mode: "ok"; group: { id: string; name: string }; groups: { id: string; name: string }[] }
  | { mode: "pick"; groups: { id: string; name: string }[] }
> {
  const groups = await teacherGroups(admin, teacherId);
  groups.sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)));
  if (!groups.length) return { mode: "none" };
  if (groups.length === 1) {
    const only = groups[0];
    await admin.from("profiles").update({ active_teacher_group_id: only.id }).eq("id", teacherId);
    return { mode: "ok", group: only, groups };
  }
  const { data: prof } = await admin.from("profiles").select("active_teacher_group_id").eq("id", teacherId).maybeSingle();
  const activeId = prof?.active_teacher_group_id;
  const found = activeId ? groups.find((g) => g.id === activeId) : null;
  if (found) return { mode: "ok", group: found, groups };
  return { mode: "pick", groups };
}

async function showGroupPicker(chatId: number, locale: Locale, action: string, groups: { id: string; name: string }[]) {
  const t = T[locale] as any;
  const buttons = groups.map((g) => [{ text: g.name, callback_data: `tg:pick:${action}:${g.id}` }]);
  await sendMessage(chatId, t.tPickGroup, { inline_keyboard: buttons });
}

// Map a teacher command to an "action" key used in tg:pick callback.
const TEACHER_ACTION_CMD: Record<string, string> = {
  tstats: "/tstats",
  thealth: "/thealth",
  thomework: "/thomework",
  tstudents: "/tstudents",
  tinactive: "/tinactive",
  tbroadcast: "/tbroadcast",
  baholash: "/baholash",
  baholar: "/baholar",
  ttop: "/ttop",
};

async function handleTeacherCommand(admin: any, chatId: number, teacherId: string, locale: Locale, cmd: string, explicitGroupId?: string): Promise<boolean> {
  const t = T[locale] as any;

  if (cmd === "/cancel") {
    await admin.from("bot_sessions").delete().eq("user_id", teacherId);
    await sendWithKeyboard(chatId, t.teacherCancelled, locale, false, "teacher");
    return true;
  }

  // ❓ «KURATORGA SAVOLLAR»: new vs waiting questions of the teacher's groups (teacher-questions-bot.ts)
  if (cmd === "/savollar" || cmd === "/questions") {
    await sendTqSummary(admin, chatId, { id: teacherId, isAdmin: false }, supportDeps(admin));
    return true;
  }

  // Show / re-show group picker on demand
  if (cmd === "/guruh" || cmd === "/group") {
    const r = await resolveActiveGroup(admin, teacherId);
    if (r.mode === "none") { await sendWithKeyboard(chatId, t.teacherNoGroups, locale, false, "teacher"); return true; }
    const allGroups = r.mode === "ok" ? r.groups : r.groups;
    if (allGroups.length === 1) { await sendWithKeyboard(chatId, t.tActiveGroup(allGroups[0].name), locale, false, "teacher"); return true; }
    await showGroupPicker(chatId, locale, "switch", allGroups);
    return true;
  }

  // Group-scoped commands
  const scopedCmds = new Set(["/tstats", "/thealth", "/thomework", "/tstudents", "/tinactive", "/tbroadcast", "/baholash", "/baholar", "/ttop", "/modulvazifalar", "/modhomework"]);
  let activeGroup: { id: string; name: string } | null = null;
  if (scopedCmds.has(cmd)) {
    if (explicitGroupId) {
      const groups = await teacherGroups(admin, teacherId);
      const g = groups.find((x) => x.id === explicitGroupId);
      if (!g) { await sendWithKeyboard(chatId, t.teacherNoGroups, locale, false, "teacher"); return true; }
      await admin.from("profiles").update({ active_teacher_group_id: g.id }).eq("id", teacherId);
      activeGroup = g;
    } else {
      const r = await resolveActiveGroup(admin, teacherId);
      if (r.mode === "none") { await sendWithKeyboard(chatId, t.teacherNoGroups, locale, false, "teacher"); return true; }
      if (r.mode === "pick") {
        const action = cmd.replace(/^\//, "");
        await showGroupPicker(chatId, locale, action, r.groups);
        return true;
      }
      activeGroup = r.group;
    }
  }

  if (cmd === "/tstats") {
    const g = activeGroup!;
    try {
      const { data, error } = await admin.rpc("teacher_group_statistics", { p_group_id: g.id, p_caller_profile_id: teacherId });
      if (error) throw error;
      const s: any = data || {};
      const m = s.messages || {};
      const a = s.active_students || {};
      const total = s.total_students ?? 0;
      const groupName = csvEscapeHtml(s.group_name || g.name);
      const avg = s.avg_module_score;
      const avgLine = (avg === null || avg === undefined)
        ? "📊 O'rtacha modul bahosi: hali baholanmagan"
        : `📊 O'rtacha modul bahosi: ${avg}/10`;
      const text = [
        `📊 <b>${groupName}</b> · Statistika`,
        ``,
        `📨 <b>Xabarlar</b>`,
        `   Bugun:    ${m.today ?? 0}`,
        `   7 kun:   ${m.last_7d ?? 0}`,
        `   30 kun:  ${m.last_30d ?? 0}`,
        ``,
        `👥 <b>Eng aktiv talabalar</b>`,
        `   Bugun:   ${a.today ?? 0} / ${total}`,
        `   7 kun:   ${a.last_7d ?? 0} / ${total}`,
        `   30 kun: ${a.last_30d ?? 0} / ${total}`,
        ``,
        `📝 Baholanmagan vazifalar: ${s.pending_homework_count ?? 0} ta`,
        avgLine,
      ].join("\n");
      const groupsAll = await teacherGroups(admin, teacherId);
      const rows: any[] = [[
        { text: t.tKbGrade, callback_data: `tg:pick:baholash:${g.id}` },
        { text: t.tKbStudents, callback_data: `tg:pick:tstudents:${g.id}` },
      ]];
      if (groupsAll.length >= 2) {
        rows.push([{ text: "🔄 Guruhni o'zgartirish", callback_data: `tg:switch` }]);
      }
      await sendMessage(chatId, text, { inline_keyboard: rows });
    } catch (e: any) {
      console.error("[bot:/tstats] failed", e?.message || e);
      await sendWithKeyboard(chatId, `⚠️ Statistikani yuklashda xato: ${e?.message || e}`, locale, false, "teacher");
    }
    return true;
  }

  if (cmd === "/thealth") {
    const g = activeGroup!;
    try {
      let logged = 0;
      let total = 0;
      // admin_group_login_stats was DROPPED (migration 20260506142751, renamed to
      // admin_group_engagement_stats) — the dead call silently returned null → /thealth showed 0/0.
      // p_window_days picks the 3-arg overload unambiguously (both overloads share p_caller_profile_id,
      // so p_caller_profile_id alone is ambiguous); the DM reads only total_active + logged_in_count
      // (window-independent) so the value is display-irrelevant. p_caller_profile_id stays explicit —
      // the webhook runs service-role, so auth.uid() is null and the default would not resolve.
      const { data: stats, error: rpcErr } = await admin.rpc("admin_group_engagement_stats", { p_window_days: 7, p_caller_profile_id: teacherId });
      if (rpcErr) throw rpcErr;
      const row = ((stats || []) as any[]).find((r) => r.group_id === g.id);
      if (row) {
        total = Number(row.total_active) || 0;
        logged = Number(row.logged_in_count) || 0;
      } else {
        const { count } = await admin.from("profiles").select("id", { count: "exact", head: true }).eq("group_id", g.id);
        total = count || 0;
      }
      const never = Math.max(0, total - logged);
      const pct = total > 0 ? Math.round((logged / total) * 100) : 0;
      const link = await createMagicLink(admin, teacherId, "teacher_dashboard", "/teacher/dashboard");
      await sendMessage(chatId, t.tHealthLine(g.name, logged, total, never, total, pct), {
        inline_keyboard: [[{ text: t.tHealthOpenSite, url: link }]],
      });
    } catch (e: any) {
      console.error("[bot:/thealth] failed", e?.message || e);
      await sendWithKeyboard(chatId, `⚠️ Holatni yuklashda xato: ${e?.message || e}`, locale, false, "teacher");
    }
    return true;
  }

  if (cmd === "/thomework") {
    const g = activeGroup!;
    try {
      const { data: rows, error: rpcErr } = await admin.rpc("admin_group_module_submissions", { p_caller_profile_id: teacherId });
      if (rpcErr) throw rpcErr;
      const mods = ((rows || []) as any[])
        .filter((r) => r.group_id === g.id)
        .sort((a, b) => (a.module_position ?? 0) - (b.module_position ?? 0));
      const total = mods[0]?.total_students ?? 0;
      const lines: string[] = [`📚 <b>Vazifa topshirilishi — ${csvEscapeHtml(g.name)}</b> (${total} talaba)`, ""];
      const buttons: any[] = [];
      if (!mods.length) {
        lines.push("—");
      } else {
        for (const m of mods) {
          const pct = m.total_students > 0 ? Math.round((m.submitted_count / m.total_students) * 100) : 0;
          const pctStr = m.total_students > 0 ? `${pct}%` : "—";
          const tag = `M${(m.module_position ?? 0) + 1}`;
          const title = clip(m.module_title || "", 30);
          lines.push(`<code>${tag}</code> ${csvEscapeHtml(title)} — <b>${m.submitted_count}/${m.total_students}</b> (${pctStr})`);
          // Module POSITION, not uuid: groupId+moduleId uuids = 81 bytes > Telegram's 64-byte
          // callback cap → the whole /thomework message was rejected (audit BUG-3). ~48 bytes now.
          buttons.push([
            { text: `${tag} ✅ Topshirgan`, callback_data: `thw:sub:${g.id}:${m.module_position ?? 0}` },
            { text: `${tag} ❌ Topshirmagan`, callback_data: `thw:not:${g.id}:${m.module_position ?? 0}` },
          ]);
        }
      }
      await sendMessage(chatId, lines.join("\n"), { inline_keyboard: buttons });
    } catch (e: any) {
      console.error("[bot:/thomework] failed", e?.message || e);
      await sendWithKeyboard(chatId, `⚠️ Vazifalarni yuklashda xato: ${e?.message || e}`, locale, false, "teacher");
    }
    return true;
  }

  if (cmd === "/tstudents" || cmd === "/tinactive") {
    const g = activeGroup!;
    const ids = await teacherStudentIds(admin, teacherId, g.id);
    if (!ids.length) {
      await sendWithKeyboard(chatId, `${t.tActiveGroup(g.name)}\n\n—`, locale, false, "teacher");
      return true;
    }
    const { data: profs } = await admin.from("profiles").select("id, name, last_name, telegram_username, telegram_id, created_at").in("id", ids);
    const { data: lp } = await admin.from("lesson_progress").select("user_id, updated_at").in("user_id", ids).order("updated_at", { ascending: false }).limit(5000);
    const lastMap = new Map<string, number>();
    for (const r of lp || []) {
      if (!lastMap.has(r.user_id)) lastMap.set(r.user_id, new Date(r.updated_at).getTime());
    }
    const now = Date.now();
    let rows = (profs || []).map((p: any) => {
      const rawHandle = (p.telegram_username || "").toString().trim();
      const handle = rawHandle ? (rawHandle.startsWith("@") ? rawHandle : `@${rawHandle}`) : (p.telegram_id ? `(id:${p.telegram_id})` : "—");
      const name = [p.name, p.last_name].filter(Boolean).join(" ").trim() || handle.replace(/^@/, "") || "—";
      return {
        name,
        handle,
        days: lastMap.has(p.id) ? Math.floor((now - lastMap.get(p.id)!) / 86400_000) : null,
      };
    });
    if (cmd === "/tinactive") rows = rows.filter((r) => r.days === null || r.days >= 3);
    rows.sort((a: any, b: any) => (b.days ?? 9999) - (a.days ?? 9999));
    const headerLabel = cmd === "/tinactive" ? t.tKbInactive : t.tKbStudents;
    const header = `<b>${headerLabel}</b> · ${csvEscapeHtml(g.name)} — ${rows.length}`;
    if (!rows.length) {
      await sendWithKeyboard(chatId, `${header}\n\n—`, locale, false, "teacher");
      return true;
    }
    const lines = rows.map((r) => `• <b>${csvEscapeHtml(r.name)}</b> ${csvEscapeHtml(r.handle)} (${r.days === null ? "∞" : r.days + "d"})`);
    const MAX = 3500;
    const chunks: string[] = [];
    let cur = header + "\n\n";
    for (const line of lines) {
      if ((cur.length + line.length + 1) > MAX) {
        chunks.push(cur.trimEnd());
        cur = header + "\n\n";
      }
      cur += line + "\n";
    }
    if (cur.trim().length) chunks.push(cur.trimEnd());
    for (let i = 0; i < chunks.length; i++) {
      const isLast = i === chunks.length - 1;
      if (isLast) await sendWithKeyboard(chatId, chunks[i], locale, false, "teacher");
      else await sendMessage(chatId, chunks[i]);
    }
    return true;
  }

  if (cmd === "/ttop") {
    const g = activeGroup!;
    try {
      const { data: profs } = await admin.from("profiles").select("id, name, last_name").eq("group_id", g.id);
      const profIds = ((profs || []) as any[]).map((p) => p.id);
      const profMap = new Map<string, any>(((profs || []) as any[]).map((p) => [p.id, p]));
      if (!profIds.length) {
        await sendWithKeyboard(chatId, `🏆 Top talabalar — ${csvEscapeHtml(g.name)}\n\nHali hech kim baholanmagan.`, locale, false, "teacher");
        return true;
      }
      const { data: subs } = await admin
        .from("homework_submissions")
        .select("user_id, score, assignment_id")
        .in("user_id", profIds)
        .not("score", "is", null);
      const subRows = (subs || []) as any[];
      if (!subRows.length) {
        await sendWithKeyboard(chatId, `🏆 Top talabalar — ${csvEscapeHtml(g.name)}\n\nHali hech kim baholanmagan.`, locale, false, "teacher");
        return true;
      }
      const aIds = Array.from(new Set(subRows.map((r) => r.assignment_id)));
      const { data: asgs } = await admin.from("homework_assignments").select("id, max_score").in("id", aIds);
      const maxMap = new Map<string, number>(((asgs || []) as any[]).map((a) => [a.id, Number(a.max_score) || 10]));
      const totals = new Map<string, { score: number; max: number }>();
      for (const s of subRows) {
        const cur = totals.get(s.user_id) || { score: 0, max: 0 };
        cur.score += Number(s.score) || 0;
        cur.max += maxMap.get(s.assignment_id) || 10;
        totals.set(s.user_id, cur);
      }
      const ranked = Array.from(totals.entries())
        .map(([uid, v]) => ({ uid, ...v, p: profMap.get(uid) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 10);
      const lines = ranked.map((r, i) => {
        const nm = [r.p?.name, r.p?.last_name].filter(Boolean).join(" ").trim() || "—";
        const pct = r.max > 0 ? Math.round((r.score / r.max) * 100) : 0;
        return `${i + 1}. <b>${csvEscapeHtml(nm)}</b> — ${r.score}/${r.max} (${pct}%)`;
      });
      await sendWithKeyboard(chatId, `🏆 Top talabalar — ${csvEscapeHtml(g.name)}\n\n${lines.join("\n")}\n\n<i>Faqat baholangan vazifalar hisoblanadi.</i>`, locale, false, "teacher");
    } catch (e: any) {
      console.error("[bot:/ttop] failed", e?.message || e);
      await sendWithKeyboard(chatId, `⚠️ Top talabalarni yuklashda xato: ${e?.message || e}`, locale, false, "teacher");
    }
    return true;
  }

  if (cmd === "/tbroadcast") {
    const g = activeGroup!;
    // Rate-limit: 1 per hour
    const since = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await admin.from("bot_broadcast_rate").select("id", { count: "exact", head: true }).eq("actor_user_id", teacherId).eq("scope", "teacher").gte("created_at", since);
    if ((count || 0) >= 1) {
      await sendWithKeyboard(chatId, t.teacherBroadcastRate, locale, false, "teacher");
      return true;
    }
    await admin.from("bot_sessions").upsert({ user_id: teacherId, state: "teacher_broadcast", data: { group_id: g.id }, updated_at: new Date().toISOString() });
    await sendWithKeyboard(chatId, `${t.tActiveGroup(g.name)}\n\n${t.teacherBroadcastPrompt}`, locale, false, "teacher");
    return true;
  }

  // Grading commands shared with admin (scoped to active group for teachers)
  const g2 = await handleGradingCommand(admin, chatId, teacherId, locale, cmd, false, activeGroup?.id);
  if (g2) return true;

  return false;
}

// =================== GRADING (teacher + admin) ===================

// Grading scope (teacher = their groups' submissions, admin = all): loadGradingScope + scopeSubs above. The old
// gradingScopeIds ("students whose profiles.group_id is mine") is gone — multi-course PR 3b places each SUBMISSION.

async function loadGradingSubmissions(admin: any, graderId: string, isAdmin: boolean, opts: { scored: boolean; limit?: number; groupId?: string | null }) {
  const scope = await loadGradingScope(admin, graderId, isAdmin, opts.groupId);
  const ids = scope ? scope.studentIds : null;
  if (ids && ids.length === 0) return [];
  let q = admin.from("homework_submissions").select("id, assignment_id, user_id, submitted_at, score, score_feedback, scored_at, is_late");
  if (ids) q = q.in("user_id", ids);
  // Pending = ungraded OR re-opened (score_is_stale); scored excludes stale, so
  // resubmissions resurface for grading instead of hiding in "graded".
  q = opts.scored
    ? q.not("score", "is", null).not("score_is_stale", "is", true).order("scored_at", { ascending: false })
    : q.or("score.is.null,score_is_stale.is.true").order("submitted_at", { ascending: true });
  // the limit is applied AFTER the per-submission scope when it can drop rows (a scope with secondary members),
  // so a teacher never gets a short list because older rows belonged to another course's teacher
  const filterable = !!scope && scope.secondary.size > 0;
  if (opts.limit && !filterable) q = q.limit(opts.limit);
  const { data: subs } = await q;
  let list = (await scopeSubs(admin, scope, (subs || []) as any[])).map((x) => x.sub);
  if (opts.limit && filterable) list = list.slice(0, opts.limit);
  if (!list.length) return [];
  const aIds = Array.from(new Set(list.map((s) => s.assignment_id)));
  const uIds = Array.from(new Set(list.map((s) => s.user_id)));
  const [{ data: assigns }, { data: profs }] = await Promise.all([
    admin.from("homework_assignments").select("id, title, max_score, task_number").in("id", aIds),
    admin.from("profiles").select("id, name, last_name, telegram_id, preferred_locale").in("id", uIds),
  ]);
  const aMap = new Map((assigns || []).map((a: any) => [a.id, a]));
  const pMap = new Map((profs || []).map((p: any) => [p.id, p]));
  return list.map((s) => ({ ...s, assignment: aMap.get(s.assignment_id) || {}, profile: pMap.get(s.user_id) || {} }));
}

async function handleGradingCommand(
  admin: any, chatId: number, graderId: string, locale: Locale, cmd: string, isAdmin: boolean, groupId?: string | null,
): Promise<boolean> {
  const t = T[locale] as any;

  if (cmd === "/baholash" || cmd === "/grade") {
    // GRADING NEVER HIDES WORK (2026-07-11): active-group scoping buried 10 fresh 5.0 submissions
    // while teacher DMs kept announcing them. Multi-group teachers now get an explicit GROUP
    // CHOOSER with per-group pending counts on the buttons (nothing can hide behind a count) +
    // an all-groups view; single-group teachers go straight to their list. Owner-requested UX
    // for teachers spanning courses. Stats/roster/broadcast keep the active-group concept.
    if (!isAdmin) {
      const tGroups = await teacherGroups(admin, graderId);
      if (tGroups.length > 1) {
        // Per-group pending = each submission counted in ITS group (multi-course PR 3b: the task course's group,
        // else the main group) — the same placement the list behind each button uses.
        const scope = (await loadGradingScope(admin, graderId, false))!;
        const uids = scope.studentIds;
        let pend: { sub: any; groupId: string | null }[] = [];
        if (uids.length) {
          const { data: subs } = await admin.from("homework_submissions")
            .select("user_id, assignment_id").or("score.is.null,score_is_stale.is.true").in("user_id", uids);
          pend = await scopeSubs(admin, scope, (subs || []) as any[]);
        }
        const byGroup = new Map<string, number>();
        for (const s of pend) {
          const gid = s.groupId;
          if (gid) byGroup.set(gid, (byGroup.get(gid) || 0) + 1);
        }
        const btns: any[][] = tGroups.map((g: any) => [{
          text: clip(`${g.name} (${byGroup.get(g.id) || 0})`, 60),
          callback_data: `gs:grp:${g.id}`,
        }]);
        btns.push([{ text: t.gradeAllGroupsBtn(pend.length), callback_data: "gs:grp:all" }]);
        await sendMessage(chatId, t.gradePickGroup, { inline_keyboard: btns });
        return true;
      }
    }
    await renderStudentPicker(admin, chatId, graderId, locale, isAdmin, 0, null);
    return true;
  }

  if (cmd === "/baholar" || cmd === "/grades" || cmd === "/talabalar" || cmd === "/students") {
    await renderTeacherRoster(admin, chatId, graderId, locale, isAdmin, 0, groupId);
    return true;
  }

  if (cmd === "/modulvazifalar" || cmd === "/modhomework") {
    await renderTeacherModulePicker(admin, chatId, graderId, locale, isAdmin, 0, groupId);
    return true;
  }

  return false;
}

// =================== STUDENT-FIRST PICKER ===================

const PICKER_PAGE_SIZE = 10;

async function renderStudentPicker(admin: any, chatId: number, graderId: string, locale: Locale, isAdmin: boolean, page: number, groupId?: string | null) {
  const t = T[locale] as any;
  const scope = await loadGradingScope(admin, graderId, isAdmin, groupId);
  const ids = scope ? scope.studentIds : null;
  // Pending = ungraded OR re-opened (stale) — same rule as loadGradingSubmissions, so
  // resubmissions awaiting regrade are counted here too.
  let q = admin.from("homework_submissions").select("user_id, assignment_id").or("score.is.null,score_is_stale.is.true");
  if (ids) {
    if (ids.length === 0) {
      await sendWithKeyboard(chatId, `${t.gradePending}\n\n${t.gradeNoneP}`, locale, isAdmin, isAdmin ? "admin" : "teacher");
      return;
    }
    q = q.in("user_id", ids);
  }
  const { data: subs } = await q;
  // multi-course PR 3b: each submission in ITS group (the task course's group, else the main group)
  const placed = await scopeSubs(admin, scope, (subs || []) as any[]);
  const counts = new Map<string, number>();
  const userGroups = new Map<string, Set<string>>();
  for (const { sub: s, groupId: gid } of placed) {
    counts.set(s.user_id, (counts.get(s.user_id) || 0) + 1);
    if (gid) {
      if (!userGroups.has(s.user_id)) userGroups.set(s.user_id, new Set());
      userGroups.get(s.user_id)!.add(gid);
    }
  }
  // Pending-window visibility: a just-posted homework lives in hw_pending_posts for up to ~10 min
  // (picker open) before becoming a submission. Show that state so "just submitted" work is never
  // mistaken for missing (owner-reported confusion).
  let pendingPickers = 0;
  try {
    if (scope && scope.secondary.size > 0) {
      // a student with a secondary course: their pending post counts for the group of ITS course (multi-course PR 3b)
      const { data: pp } = await admin.from("hw_pending_posts").select("user_id, course_id").eq("state", "pending").in("user_id", ids!);
      pendingPickers = ((pp || []) as any[]).filter((r) => inTeacherScope(scope, r.user_id, r.course_id)).length;
    } else {
      let pq2 = admin.from("hw_pending_posts").select("id", { count: "exact", head: true }).eq("state", "pending");
      if (ids) pq2 = pq2.in("user_id", ids);
      const { count: pc } = await pq2;
      pendingPickers = pc || 0;
    }
  } catch (_e) { /* cosmetic */ }
  const pendingLine = pendingPickers > 0 ? `\n\n${t.gradePendingPickers(pendingPickers)}` : "";
  if (counts.size === 0) {
    await sendWithKeyboard(chatId, `${t.gradePending}\n\n${t.gradeNoneP}${pendingLine}`, locale, isAdmin, isAdmin ? "admin" : "teacher");
    return;
  }
  const userIds = Array.from(counts.keys());
  const { data: profs } = await admin.from("profiles").select("id, name, last_name, group_id").in("id", userIds);
  // Multi-group teachers see every group's pending work in one list — tag each student with
  // their group so e.g. "PRE 5.0" vs "6-GURUH" is obvious at a glance. The group of their PENDING WORK (multi-course
  // PR 3b; for a single-course student that is profiles.group_id).
  const grpIds = Array.from(new Set(Array.from(userGroups.values()).flatMap((s) => Array.from(s))));
  const grpNames = new Map<string, string>();
  if (!isAdmin && grpIds.length > 1) {
    const { data: grps } = await admin.from("groups").select("id, name").in("id", grpIds);
    for (const g of (grps || []) as any[]) grpNames.set(g.id, g.name);
  }
  const rows = ((profs || []) as any[]).map((p: any) => {
    const tag = Array.from(userGroups.get(p.id) ?? []).map((gid) => grpNames.get(gid)).filter(Boolean).join(" / ");
    return {
      id: p.id,
      name: ([p.name, p.last_name].filter(Boolean).join(" ") || "—") + (tag ? ` · ${tag}` : ""),
      n: counts.get(p.id) || 0,
    };
  }).sort((a: any, b: any) => b.n - a.n);

  const totalPages = Math.max(1, Math.ceil(rows.length / PICKER_PAGE_SIZE));
  const pageIdx = Math.min(Math.max(0, page), totalPages - 1);
  const slice = rows.slice(pageIdx * PICKER_PAGE_SIZE, (pageIdx + 1) * PICKER_PAGE_SIZE);

  const buttons: any[][] = slice.map((r) => [{
    text: clip(`${r.name} (${r.n})`, 60),
    callback_data: `gs:pick:${r.id}`,
  }]);
  // Pagination carries the chosen scope so page 2 shows the same group as page 1
  // (previously it silently fell back to the active group — a different list).
  const scopeTok = groupId || "all";
  const nav: any[] = [];
  if (pageIdx > 0) nav.push({ text: t.gradePrevPage, callback_data: `gs:list:${pageIdx - 1}:${scopeTok}` });
  if (pageIdx < totalPages - 1) nav.push({ text: t.gradeNextPage, callback_data: `gs:list:${pageIdx + 1}:${scopeTok}` });
  if (nav.length) buttons.push(nav);

  await sendMessage(chatId, `${t.gradePickStudent}${pendingLine}`, { inline_keyboard: buttons });
  await sendKeyboardHint(chatId, locale, isAdmin, isAdmin ? "admin" : "teacher");
}

/**
 * One student's submissions, each with its group (the task course's group, else the main group) — admin views, which
 * have no teacher scope and must drop nothing. A student with no secondary course: all in mainGroupId, no extra read
 * beyond the one secondary-row check.
 */
async function placeStudentSubs<T extends { assignment_id: string }>(
  admin: any, studentId: string, mainGroupId: string | null, subs: T[],
): Promise<{ sub: T; groupId: string | null }[]> {
  const sec = await secondaryCourseRows(admin, "user_id", [studentId]);
  if (!sec.length) return subs.map((sub) => ({ sub, groupId: mainGroupId }));
  const own = buildTeacherScope([mainGroupId ?? "", ...sec.map((r) => r.group_id)], [{ id: studentId, group_id: mainGroupId }], sec);
  const courses = await assignmentCourseMap(admin, Array.from(new Set(subs.map((s) => s.assignment_id))));
  return subs.map((sub) => ({ sub, groupId: submissionGroupOf(own, studentId, courses.get(sub.assignment_id) ?? null) }));
}

async function renderStudentBreakdown(admin: any, chatId: number, graderId: string, studentId: string, locale: Locale, isAdmin: boolean) {
  const t = T[locale] as any;
  const scope = await loadGradingScope(admin, graderId, isAdmin);
  if (scope && !scope.studentIds.includes(studentId)) {
    await sendMessage(chatId, t.gradeNotFound);
    return;
  }
  const [{ data: prof }, { data: subs }] = await Promise.all([
    admin.from("profiles").select("name, last_name, group_id").eq("id", studentId).maybeSingle(),
    // Pending = ungraded OR re-opened (stale) — the SAME rule as the student picker that counted
    // them. The old score-null-only filter made resubmissions-awaiting-regrade count as "(1)" in
    // the list but show "vazifa yo'q" on tap (owner-reported; Gulmira waited since 07-09).
    admin.from("homework_submissions").select("id, assignment_id, submitted_at, telegram_message_url, score, score_is_stale")
      .eq("user_id", studentId).or("score.is.null,score_is_stale.is.true").order("submitted_at", { ascending: true }),
  ]);
  // multi-course PR 3b: a teacher sees only the work of THEIR groups (a secondary course's work belongs to that
  // course's teacher); each item carries its group, which picks the topic links and the header below.
  const placed = scope
    ? await scopeSubs(admin, scope, ((subs || []) as any[]).map((s) => ({ ...s, user_id: studentId })))
    : await placeStudentSubs(admin, studentId, prof?.group_id ?? null, (subs || []) as any[]);
  const list = placed.map((x) => x.sub);
  const name = [prof?.name, prof?.last_name].filter(Boolean).join(" ") || "—";
  if (!list.length) {
    await sendMessage(chatId, `${t.gradeStudentBreakdown(name)}\n\n${t.gradeNoneP}`, {
      inline_keyboard: [[{ text: t.gradeBackList, callback_data: "gs:list:0:all" }]],
    });
    return;
  }
  const aIds = Array.from(new Set(list.map((s) => s.assignment_id)));
  const { data: assigns } = await admin.from("homework_assignments").select("id, title, max_score, task_number, sap_number, parent_id, module_id, modules(position, title)").in("id", aIds);
  const aMap = new Map(((assigns || []) as any[]).map((a: any) => [a.id, a]));
  const moduleIds = Array.from(new Set(((assigns || []) as any[]).map((a: any) => a.module_id)));
  // The header group: the one group all listed work belongs to, else (work in 2 groups) the main group. Each module's
  // topic link comes from ITS work's group. Single-course student: both are profiles.group_id, as before.
  const subGroups = Array.from(new Set(placed.map((x) => x.groupId).filter((g): g is string => !!g)));
  const viewGroupId: string | null = subGroups.length === 1 ? subGroups[0] : (prof?.group_id ?? null);
  const moduleGroup = new Map<string, string>();
  for (const x of placed) {
    const mid = (aMap.get(x.sub.assignment_id) as any)?.module_id;
    if (mid && x.groupId && !moduleGroup.has(mid)) moduleGroup.set(mid, x.groupId);
  }
  const topicGroupIds = Array.from(new Set([...(viewGroupId ? [viewGroupId] : []), ...moduleGroup.values()]));
  const topicsRes = topicGroupIds.length && moduleIds.length
    ? await admin.from("group_module_topics").select("group_id, module_id, telegram_topic_url").in("group_id", topicGroupIds).in("module_id", moduleIds)
    : { data: [] as any[] };
  const groupTopicRes = viewGroupId
    ? await admin.from("groups").select("homework_topic_url, name, course_id").eq("id", viewGroupId).maybeSingle()
    : { data: null as any };
  const otherGroupIds = topicGroupIds.filter((g) => g !== viewGroupId);
  const otherTopicRes = otherGroupIds.length
    ? await admin.from("groups").select("id, homework_topic_url").in("id", otherGroupIds)
    : { data: [] as any[] };
  const groupSharedUrl = new Map<string, string>();
  for (const g of ((otherTopicRes.data || []) as any[])) if (g.homework_topic_url) groupSharedUrl.set(g.id, g.homework_topic_url);
  const sharedTopicUrl: string | null = (groupTopicRes.data as any)?.homework_topic_url || null;
  if (viewGroupId && sharedTopicUrl) groupSharedUrl.set(viewGroupId, sharedTopicUrl);
  // Header scope "👥 <course> · <group>", and a course marker on any module of ANOTHER course (old-course work
  // after a move): the Challenge tasks are copies of the 5.0 tasks and the same "Modul N" differs per course.
  // Separate reads, so a failure can only drop the labels, never the list (recorded as hw_label_lookup_failed).
  const grpCourseId: string | null = (groupTopicRes.data as any)?.course_id ?? null;
  const [taskLabels, grpCourse] = await Promise.all([
    loadAssignmentLabels(admin, aIds, "telegram-bot-webhook"),
    grpCourseId ? admin.from("courses").select("title").eq("id", grpCourseId).maybeSingle() : Promise.resolve({ data: null as any }),
  ]);
  const groupCourseTitle: string | null = (grpCourse as any)?.data?.title ?? null;
  const scopeLine = breakdownScopeLine(groupCourseTitle, (groupTopicRes.data as any)?.name ?? null);
  // module → topic link, from the module's own group (its per-module topic, else that group's shared homework topic)
  const topicMap = new Map<string, string>();
  for (const tp of ((topicsRes.data || []) as any[])) {
    const g = moduleGroup.get(tp.module_id) ?? viewGroupId;
    if (tp.telegram_topic_url && tp.group_id === g) topicMap.set(tp.module_id, tp.telegram_topic_url);
  }
  for (const mid of moduleIds) {
    const shared = groupSharedUrl.get(moduleGroup.get(mid) ?? viewGroupId ?? "");
    if (shared && !topicMap.has(mid)) topicMap.set(mid, shared);
  }


  const byModule = new Map<string, { mPos: number; mTitle: string; mCourse: string | null; mid: string; items: any[] }>();
  for (const s of list) {
    const a: any = aMap.get(s.assignment_id);
    if (!a) continue;
    const key = a.module_id;
    if (!byModule.has(key)) byModule.set(key, { mPos: a.modules?.position ?? 0, mTitle: a.modules?.title || "—", mCourse: taskLabels.map.get(a.id)?.courseTitle ?? null, mid: key, items: [] });
    byModule.get(key)!.items.push({ sub: s, a });
  }
  const modules = Array.from(byModule.values()).sort((x, y) => x.mPos - y.mPos);

  const lines = [t.gradeStudentBreakdown(name), ...(scopeLine ? [scopeLine] : []), ""];
  const buttons: any[][] = [];
  for (const m of modules) {
    lines.push(`📚 <b>Modul ${m.mPos + 1} — ${csvEscapeHtml(m.mTitle)}</b>${moduleCourseMark(m.mCourse, groupCourseTitle)}`);
    let anyPostUrl = false;
    for (const it of m.items) {
      const tn = displayStepNumber(it.a);
      // 🔄 = resubmission awaiting REGRADE (old score shown); ⏳ = first-time ungraded.
      const isResub = it.sub.score != null && it.sub.score_is_stale;
      lines.push(isResub
        ? `   🔄 V${tn}: ${csvEscapeHtml(it.a.title || "")} (oldingi: ${it.sub.score}/${it.a.max_score || 10})`
        : `   ⏳ V${tn}: ${csvEscapeHtml(it.a.title || "")}`);
      buttons.push([{ text: clip(`${isResub ? "🔄 " : ""}M${m.mPos + 1}·V${tn} — ${it.a.title || ""}`, 60), callback_data: `gs:open:${it.sub.id}` }]);
      const postUrl = it.sub.telegram_message_url;
      if (postUrl) {
        anyPostUrl = true;
        buttons.push([{ text: t.gradeOpenSubmissionBtn(tn), url: postUrl }]);
      }
    }
    const url = topicMap.get(m.mid);
    if (url && !anyPostUrl) buttons.push([{ text: t.gradeOpenTopicBtn(m.mPos + 1), url }]);
    lines.push("");
  }
  buttons.push([{ text: t.gradeBackList, callback_data: "gs:list:0:all" }]);
  await sendMessage(chatId, lines.join("\n"), { inline_keyboard: buttons });
}

// =================== TEACHER ROSTER (students -> modules -> detail) ===================

const ROSTER_PAGE_SIZE = 10;

async function renderTeacherRoster(
  admin: any, chatId: number, graderId: string, locale: Locale, isAdmin: boolean, page: number, groupId?: string | null,
) {
  const t = T[locale] as any;
  const scope = await loadGradingScope(admin, graderId, isAdmin, groupId);
  const ids = scope ? scope.studentIds : null; // + secondary-course members of the teacher's groups (multi-course PR 3b)
  if (ids && ids.length === 0) {
    await sendWithKeyboard(chatId, t.rosterEmpty, locale, isAdmin, isAdmin ? "admin" : "teacher");
    return;
  }
  // Roster = all students in scope (even those with zero submissions, so teacher sees who's idle).
  let pq = admin.from("profiles").select("id, name, last_name, telegram_username").is("archived_at", null);
  if (ids) pq = pq.in("id", ids);
  const { data: profs } = await pq;
  const profList = ((profs || []) as any[]);
  if (!profList.length) {
    await sendWithKeyboard(chatId, t.rosterEmpty, locale, isAdmin, isAdmin ? "admin" : "teacher");
    return;
  }

  // Submission counts per student (any score state).
  const userIds = profList.map((p) => p.id);
  // multi-course PR 3b: a teacher counts only the work of their groups (each submission in its task course's group)
  const { data: subs } = await admin.from("homework_submissions").select("user_id, assignment_id").in("user_id", userIds);
  const counts = new Map<string, number>();
  for (const { sub: s } of await scopeSubs(admin, scope, (subs || []) as any[])) counts.set(s.user_id, (counts.get(s.user_id) || 0) + 1);

  const rows = profList.map((p) => {
    const handle = (p.telegram_username || "").toString().trim();
    const fullName = [p.name, p.last_name].filter(Boolean).join(" ") || "—";
    const label = handle ? `@${handle}` : fullName;
    return { id: p.id, label, n: counts.get(p.id) || 0, sortName: fullName.toLowerCase() };
  }).sort((a, b) => (b.n - a.n) || a.sortName.localeCompare(b.sortName));

  const totalPages = Math.max(1, Math.ceil(rows.length / ROSTER_PAGE_SIZE));
  const pageIdx = Math.min(Math.max(0, page), totalPages - 1);
  const slice = rows.slice(pageIdx * ROSTER_PAGE_SIZE, (pageIdx + 1) * ROSTER_PAGE_SIZE);

  const buttons: any[][] = slice.map((r) => [{
    text: clip(t.rosterStudentRow(r.label, r.n), 60),
    callback_data: `tr:stu:${r.id}`,
  }]);
  const nav: any[] = [];
  if (pageIdx > 0) nav.push({ text: t.gradePrevPage, callback_data: `tr:list:${pageIdx - 1}` });
  if (pageIdx < totalPages - 1) nav.push({ text: t.gradeNextPage, callback_data: `tr:list:${pageIdx + 1}` });
  if (nav.length) buttons.push(nav);

  await sendMessage(chatId, t.rosterTitle, { inline_keyboard: buttons });
  await sendKeyboardHint(chatId, locale, isAdmin, isAdmin ? "admin" : "teacher");
}

async function renderStudentModules(
  admin: any, chatId: number, graderId: string, studentId: string, locale: Locale, isAdmin: boolean,
) {
  const t = T[locale] as any;
  const scope = await loadGradingScope(admin, graderId, isAdmin);
  if (scope && !scope.studentIds.includes(studentId)) {
    await sendMessage(chatId, t.gradeNotFound);
    return;
  }
  const [{ data: prof }, { data: subs }] = await Promise.all([
    admin.from("profiles").select("name, last_name, telegram_username").eq("id", studentId).maybeSingle(),
    admin.from("homework_submissions").select("id, assignment_id, score, submitted_at").eq("user_id", studentId).order("submitted_at", { ascending: true }),
  ]);
  const fullName = [prof?.name, prof?.last_name].filter(Boolean).join(" ") || "—";
  const handle = (prof?.telegram_username || "").toString().trim();
  const headerName = handle ? `@${handle} (${fullName})` : fullName;

  // multi-course PR 3b: a teacher sees only the modules of their groups' work (admin: all)
  const list = (await scopeSubs(admin, scope, ((subs || []) as any[]).map((s) => ({ ...s, user_id: studentId })))).map((x) => x.sub);
  if (!list.length) {
    await sendMessage(chatId, `${t.studentModulesTitle(headerName)}\n\n${t.studentModulesEmpty}`, {
      inline_keyboard: [[{ text: t.backToRoster, callback_data: "tr:list:0" }]],
    });
    return;
  }
  const aIds = Array.from(new Set(list.map((s) => s.assignment_id)));
  const { data: assigns } = await admin
    .from("homework_assignments")
    .select("id, max_score, module_id, modules(position, course_id)")
    .in("id", aIds);
  const aMap = new Map(((assigns || []) as any[]).map((a: any) => [a.id, a]));

  const byModule = new Map<string, { mPos: number; mid: string; courseId: string | null; latest: number; items: { score: number | null; max: number }[] }>();
  for (const s of list) {
    const a: any = aMap.get(s.assignment_id);
    if (!a) continue;
    const key = a.module_id;
    if (!byModule.has(key)) byModule.set(key, { mPos: a.modules?.position ?? 0, mid: key, courseId: a.modules?.course_id ?? null, latest: 0, items: [] });
    const bucket = byModule.get(key)!;
    bucket.items.push({ score: s.score, max: a.max_score || 10 });
    const ts = s.submitted_at ? new Date(s.submitted_at).getTime() : 0;
    if (ts > bucket.latest) bucket.latest = ts;
  }
  const modules = Array.from(byModule.values()).sort((x, y) => x.mPos - y.mPos);

  const fmtDate = (ms: number) => ms ? new Date(ms).toISOString().slice(0, 10) : "";
  const lines = [t.studentModulesTitle(headerName), ""];
  const buttons: any[][] = modules.map((m) => {
    const scoresStr = m.items
      .map((it) => it.score == null ? t.scorePending : `${it.score}/${it.max}`)
      .join(", ");
    const dateStr = fmtDate(m.latest);
    lines.push(`📦 <b>${m.mPos + 1}-MODUL</b> — ${m.items.length} ta · ${csvEscapeHtml(scoresStr)}${dateStr ? ` · 📅 ${dateStr}` : ""}`);
    return [{
      text: clip(`${m.mPos + 1}-MODUL · ${m.items.length} ta · ${scoresStr}${dateStr ? ` · ${dateStr}` : ""}`, 60),
      // Module POSITION, not uuid: two uuids = 80 bytes > Telegram's 64-byte callback cap, which
      // made Telegram reject this whole message (BUTTON_DATA_INVALID) — audit BUG-2. PR-1: plus an 8-char
      // course token, because a student moved between courses has submissions at the SAME position in two
      // courses and the position alone opened the current course's module (≤55 bytes).
      callback_data: `tr:mod:${studentId}:${m.mPos}:${courseToken(m.courseId)}`,
    }];
  });
  buttons.push([{ text: t.backToRoster, callback_data: "tr:list:0" }]);
  await sendMessage(chatId, lines.join("\n"), { inline_keyboard: buttons });
}

async function renderStudentModuleDetail(
  admin: any, chatId: number, graderId: string, studentId: string, moduleId: string, locale: Locale, isAdmin: boolean,
) {
  const t = T[locale] as any;
  const scope = await loadGradingScope(admin, graderId, isAdmin);
  if (scope && !scope.studentIds.includes(studentId)) {
    await sendMessage(chatId, t.gradeNotFound);
    return;
  }
  const [{ data: prof }, { data: mod }] = await Promise.all([
    admin.from("profiles").select("name, last_name, telegram_username, group_id").eq("id", studentId).maybeSingle(),
    admin.from("modules").select("position, title, course_id").eq("id", moduleId).maybeSingle(),
  ]);
  // multi-course PR 3b: this module's work belongs to the student's group in the module's course, else their main
  // group — a teacher of neither is refused, like a student outside their groups
  if (scope && !inTeacherScope(scope, studentId, mod?.course_id ?? null)) {
    await sendMessage(chatId, t.gradeNotFound);
    return;
  }
  const fullName = [prof?.name, prof?.last_name].filter(Boolean).join(" ") || "—";
  const handle = (prof?.telegram_username || "").toString().trim();
  const headerName = handle ? `@${handle} (${fullName})` : fullName;
  const mPos = (mod?.position ?? 0) + 1;

  const { data: assigns } = await admin
    .from("homework_assignments")
    .select("id, title, max_score, task_number, sap_number, parent_id")
    .eq("module_id", moduleId);
  const aIds = ((assigns || []) as any[]).map((a: any) => a.id);
  const aMap = new Map(((assigns || []) as any[]).map((a: any) => [a.id, a]));
  const { data: subs } = aIds.length
    ? await admin.from("homework_submissions")
        .select("id, assignment_id, score, score_feedback, submitted_at, telegram_message_url")
        .eq("user_id", studentId).in("assignment_id", aIds).order("submitted_at", { ascending: true })
    : { data: [] as any[] };

  const list = (subs || []) as any[];
  const lines = [`👤 <b>${csvEscapeHtml(headerName)}</b>`, `📦 <b>${mPos}-modul — ${csvEscapeHtml(mod?.title || "—")}</b>`, ""];
  const buttons: any[][] = [];
  if (!list.length) {
    lines.push(t.studentModulesEmpty);
  } else {
    for (const s of list) {
      const a: any = aMap.get(s.assignment_id);
      if (!a) continue;
      const tn = displayStepNumber(a);
      const label = `V${tn}`;
      const scoreStr = s.score == null ? `⏳ ${t.scorePending || ""}`.trim() : `<b>${s.score}/${a.max_score || 10}</b>`;
      const dateStr = s.submitted_at ? new Date(s.submitted_at).toISOString().slice(0, 10) : "";
      lines.push(`• ${label} — ${csvEscapeHtml(a.title || "")}${dateStr ? ` · 📅 ${dateStr}` : ""} · ${scoreStr}`);
      if (s.score_feedback) lines.push(`   💬 ${csvEscapeHtml(s.score_feedback)}`);
      if (s.score == null) {
        buttons.push([{ text: clip(`📝 ${label} — baholash`, 60), callback_data: `gs:open:${s.id}` }]);
      }
      if (s.telegram_message_url) {
        buttons.push([{ text: t.gradeOpenSubmissionBtn(tn), url: s.telegram_message_url }]);
      }
    }
  }
  buttons.push([{ text: t.backToRoster, callback_data: `tr:stu:${studentId}` }]);
  await sendMessage(chatId, lines.join("\n"), { inline_keyboard: buttons });
}

// =================== TEACHER MODULE-GROUPED HOMEWORK ===================

const THM_MODULE_PAGE_SIZE = 10;
const THM_STUDENT_CHUNK = 40;

// Resolve which modules are visible to the grader: union of courses across owned groups
// (or the active group). Admins see every module.
async function thmListModules(
  admin: any, graderId: string, isAdmin: boolean, groupId?: string | null,
): Promise<{ id: string; position: number; title: string; course_id: string | null }[]> {
  if (isAdmin) {
    const { data } = await admin.from("modules").select("id, position, title, course_id").order("position", { ascending: true });
    return ((data || []) as any[]);
  }
  let courseIds: string[] = [];
  if (groupId) {
    const { data: g } = await admin.from("groups").select("course_id").eq("id", groupId).maybeSingle();
    if (g?.course_id) courseIds = [g.course_id];
  } else {
    const groups = await teacherGroups(admin, graderId);
    if (!groups.length) return [];
    const { data: gs } = await admin.from("groups").select("course_id").in("id", groups.map((x) => x.id));
    courseIds = Array.from(new Set(((gs || []) as any[]).map((r) => r.course_id).filter(Boolean)));
  }
  if (!courseIds.length) return [];
  const { data } = await admin.from("modules").select("id, position, title, course_id").in("course_id", courseIds).order("position", { ascending: true });
  return ((data || []) as any[]);
}

async function renderTeacherModulePicker(
  admin: any, chatId: number, graderId: string, locale: Locale, isAdmin: boolean, page: number, groupId?: string | null,
) {
  const t = T[locale] as any;
  const scope = await loadGradingScope(admin, graderId, isAdmin, groupId);
  const studentIds = scope ? scope.studentIds : null; // + secondary-course members (multi-course PR 3b)
  const modules = await thmListModules(admin, graderId, isAdmin, groupId);
  if (!modules.length) {
    await sendWithKeyboard(chatId, t.thmEmpty, locale, isAdmin, isAdmin ? "admin" : "teacher");
    return;
  }
  // Total students in scope (admins: count distinct profiles attached to a group).
  let totalStudents = 0;
  if (isAdmin) {
    const { count } = await admin.from("profiles").select("id", { count: "exact", head: true }).is("archived_at", null).not("group_id", "is", null);
    totalStudents = count || 0;
  } else {
    totalStudents = (studentIds || []).length;
  }

  // Per-module submitted count (distinct user_id with any submission for that module's leaves).
  const modIds = modules.map((m) => m.id);
  const { data: assigns } = await admin
    .from("homework_assignments")
    .select("id, module_id, parent_id, task_number, sap_number, is_active")
    .in("module_id", modIds);
  const assignsByModule = new Map<string, any[]>();
  for (const a of ((assigns || []) as any[])) {
    if (!assignsByModule.has(a.module_id)) assignsByModule.set(a.module_id, []);
    assignsByModule.get(a.module_id)!.push(a);
  }
  const allLeafIds: string[] = [];
  const leafToModule = new Map<string, string>();
  for (const m of modules) {
    const arr = assignsByModule.get(m.id) || [];
    const leaves = computeLeaves(arr);
    for (const l of leaves) {
      allLeafIds.push(l.id);
      leafToModule.set(l.id, m.id);
    }
  }
  const submittersByModule = new Map<string, Set<string>>();
  if (allLeafIds.length) {
    let sq = admin.from("homework_submissions").select("user_id, assignment_id").in("assignment_id", allLeafIds);
    if (studentIds) sq = sq.in("user_id", studentIds);
    const { data: subs } = await sq;
    const modCourse = new Map(modules.map((m) => [m.id, m.course_id ?? null]));
    for (const s of ((subs || []) as any[])) {
      const mid = leafToModule.get(s.assignment_id);
      if (!mid) continue;
      // multi-course PR 3b: a submission counts for the group of its module's course (else the main group)
      if (scope && !inTeacherScope(scope, s.user_id, modCourse.get(mid) ?? null)) continue;
      if (!submittersByModule.has(mid)) submittersByModule.set(mid, new Set());
      submittersByModule.get(mid)!.add(s.user_id);
    }
  }

  const totalPages = Math.max(1, Math.ceil(modules.length / THM_MODULE_PAGE_SIZE));
  const pageIdx = Math.min(Math.max(0, page), totalPages - 1);
  const slice = modules.slice(pageIdx * THM_MODULE_PAGE_SIZE, (pageIdx + 1) * THM_MODULE_PAGE_SIZE);

  const buttons: any[][] = slice.map((m) => {
    const sub = submittersByModule.get(m.id)?.size || 0;
    return [{
      text: t.thmModuleRow((m.position || 0) + 1, m.title || "", sub, totalStudents),
      callback_data: `thm:mod:${m.id}`,
    }];
  });
  const nav: any[] = [];
  if (pageIdx > 0) nav.push({ text: t.gradePrevPage, callback_data: `thm:list:${pageIdx - 1}` });
  if (pageIdx < totalPages - 1) nav.push({ text: t.gradeNextPage, callback_data: `thm:list:${pageIdx + 1}` });
  if (nav.length) buttons.push(nav);

  await sendMessage(chatId, t.thmTitle, { inline_keyboard: buttons });
  await sendKeyboardHint(chatId, locale, isAdmin, isAdmin ? "admin" : "teacher");
}

async function renderTeacherModuleDetail(
  admin: any, chatId: number, graderId: string, moduleId: string, locale: Locale, isAdmin: boolean, groupId?: string | null,
) {
  const t = T[locale] as any;
  const scope = await loadGradingScope(admin, graderId, isAdmin, groupId);
  const studentIds = scope ? scope.studentIds : null;

  const { data: mod } = await admin.from("modules").select("id, position, title, course_id").eq("id", moduleId).maybeSingle();
  if (!mod) { await sendMessage(chatId, t.gradeNotFound || "Not found"); return; }
  const mPos = (mod.position || 0) + 1;

  // PR-1 (d): the MODULE's course decides whose students are listed; only groups of that course count, for
  // teachers and admins alike. A stale thm:mod button tapped after /guruh switched to a group of the other
  // course is refused, instead of listing that group's students as "Topshirmagan" under a module title that
  // is identical in both courses. With no active group (all of the teacher's groups) only the teacher's
  // students in the module's course are listed.
  const { data: gs } = mod.course_id
    ? await admin.from("groups").select("id").eq("course_id", mod.course_id)
    : { data: [] as any[] };
  const courseGroupIds = ((gs || []) as any[]).map((g) => g.id);
  if (groupId && mod.course_id && !courseGroupIds.includes(groupId)) {
    const { data: g0 } = await admin.from("groups").select("course_id").eq("id", groupId).maybeSingle();
    await recordOtherCourseRefused(admin, "thm:mod", graderId, {
      taskCourseId: mod.course_id, currentCourseIds: g0?.course_id ? [g0.course_id] : [],
    }, { group_id: groupId, module_id: mod.id, role: isAdmin ? "admin" : "teacher" });
    await sendMessage(chatId, t.thmOtherCourse);
    return;
  }
  if (!courseGroupIds.length) {
    await sendMessage(chatId, t.thmEmpty);
    return;
  }

  // Load profiles in scope: the students whose group IN THIS MODULE'S COURSE is one of the course's groups (and, for a
  // teacher, one of theirs) — main members, plus (multi-course PR 3b) the members of a secondary group of that course.
  let profs: any[] = [];
  const pq = admin.from("profiles").select("id, name, last_name, telegram_username, telegram_id").is("archived_at", null);
  if (scope) {
    if (!scope.studentIds.length) {
      await sendMessage(chatId, t.thmEmpty);
      return;
    }
    const courseGroupSet = new Set(courseGroupIds);
    const listed = scope.studentIds.filter((uid) => {
      const g = submissionGroupOf(scope, uid, mod.course_id ?? null);
      return !!g && courseGroupSet.has(g) && scope.groupIds.includes(g);
    });
    if (listed.length) profs = ((await pq.in("id", listed)).data || []) as any[];
  } else {
    profs = ((await pq.in("group_id", courseGroupIds)).data || []) as any[];
  }
  const profMap = new Map(((profs || []) as any[]).map((p) => [p.id, p]));
  if (!scope && mod.course_id) {
    // admin: also the course's SECONDARY members (multi-course PR 3b); none = the old list exactly
    const sec = await secondaryCourseRows(admin, "group_id", courseGroupIds);
    const extra = Array.from(new Set(sec.map((r) => r.user_id))).filter((uid) => !profMap.has(uid));
    if (extra.length) {
      const { data: more } = await admin.from("profiles").select("id, name, last_name, telegram_username, telegram_id")
        .is("archived_at", null).in("id", extra);
      for (const p of (more || []) as any[]) profMap.set(p.id, p);
    }
  }

  // Load this module's leaf assignments
  const { data: assigns } = await admin
    .from("homework_assignments")
    .select("id, max_score, task_number, sap_number, parent_id, is_active, title")
    .eq("module_id", moduleId);
  const aArr = ((assigns || []) as any[]);
  const leaves = computeLeaves(aArr);
  const aMap = new Map(aArr.map((a) => [a.id, a]));

  // Submissions for the module
  const leafIds = leaves.map((l) => l.id);
  let subs: any[] = [];
  if (leafIds.length) {
    let sq = admin
      .from("homework_submissions")
      .select("user_id, assignment_id, score, score_feedback, submitted_at")
      .in("assignment_id", leafIds);
    if (studentIds) sq = sq.in("user_id", studentIds);
    const { data } = await sq;
    subs = (data || []) as any[];
  }

  // Group by user
  const subsByUser = new Map<string, any[]>();
  for (const s of subs) {
    if (!subsByUser.has(s.user_id)) subsByUser.set(s.user_id, []);
    subsByUser.get(s.user_id)!.push(s);
  }

  const fmtName = (p: any) => [p?.name, p?.last_name].filter(Boolean).join(" ") || "—";

  // ----- Message A: submitted -----
  const submittedHeader = t.thmSubmittedTitle(mPos, mod.title || "");
  const submittedLines: string[] = [];
  const submittedUsers = Array.from(subsByUser.keys())
    .map((uid) => profMap.get(uid))
    .filter(Boolean)
    .sort((x: any, y: any) => fmtName(x).toLowerCase().localeCompare(fmtName(y).toLowerCase()));
  if (!submittedUsers.length) {
    submittedLines.push(t.thmNoneSubmitted);
  } else {
    for (const p of submittedUsers as any[]) {
      const handle = (p.telegram_username || "").toString().trim();
      const name = fmtName(p);
      const head = handle ? `@${handle}${name && name !== "—" ? ` (${csvEscapeHtml(name)})` : ""}` : `<b>${csvEscapeHtml(name)}</b>`;
      submittedLines.push(`• ${head}`);
      const userSubs = (subsByUser.get(p.id) || []).slice().sort((a: any, b: any) => {
        const aa = aMap.get(a.assignment_id) as any, bb = aMap.get(b.assignment_id) as any;
        return ((aa?.task_number || 0) - (bb?.task_number || 0)) || ((aa?.sap_number || 0) - (bb?.sap_number || 0));
      });
      for (const s of userSubs) {
        const a: any = aMap.get(s.assignment_id);
        if (!a) continue;
        const lbl = `V${displayStepNumber(a)}`;
        const scoreStr = s.score == null ? `⏳ ${t.scorePending || ""}`.trim() : `<b>${s.score}/${a.max_score || 10}</b>`;
        const fbStr = s.score_feedback ? ` · 💬 ${csvEscapeHtml(String(s.score_feedback))}` : "";
        submittedLines.push(`   ${lbl} — ${scoreStr}${fbStr}`);
      }
    }
  }

  // Send (chunk if too long)
  await thmSendChunked(chatId, submittedHeader, submittedLines, {
    inline_keyboard: [[{ text: t.thmBackToList, callback_data: "thm:list:0" }]],
  });

  // ----- Message B: missing -----
  const missingHeader = t.thmMissingTitle(mPos, mod.title || "");
  const missingProfiles = Array.from(profMap.values())
    .filter((p: any) => !subsByUser.has(p.id))
    .sort((x: any, y: any) => fmtName(x).toLowerCase().localeCompare(fmtName(y).toLowerCase()));
  const missingLines: string[] = [];
  if (!missingProfiles.length) {
    missingLines.push(t.thmNoneMissing);
  } else {
    for (const p of missingProfiles as any[]) {
      const handle = (p.telegram_username || "").toString().trim();
      const name = fmtName(p);
      if (handle) missingLines.push(`• @${handle}${name && name !== "—" ? ` (${csvEscapeHtml(name)})` : ""}`);
      else missingLines.push(`• <b>${csvEscapeHtml(name)}</b>`);
    }
  }
  await thmSendChunked(chatId, missingHeader, missingLines, {
    inline_keyboard: [[{ text: t.thmBackToList, callback_data: "thm:list:0" }]],
  });
}

async function thmSendChunked(chatId: number, header: string, lines: string[], finalKeyboard: any) {
  // Telegram messages cap ~4096 chars. Chunk by ~40 lines (~3.5KB) to be safe.
  const chunks: string[][] = [];
  for (let i = 0; i < lines.length; i += THM_STUDENT_CHUNK) {
    chunks.push(lines.slice(i, i + THM_STUDENT_CHUNK));
  }
  if (!chunks.length) chunks.push([]);
  for (let i = 0; i < chunks.length; i++) {
    const isLast = i === chunks.length - 1;
    const body = `${i === 0 ? header + "\n\n" : ""}${chunks[i].join("\n")}`;
    await sendMessage(chatId, body, isLast ? finalKeyboard : undefined);
  }
}


// Re-send the student's submitted media INTO the grader's chat so a teacher can actually SEE the
// image/video/document while grading — the core fix for "teacher gets homework to grade but can't
// see it". Works for ANY grader regardless of group membership: a Telegram file_id captured by the
// bot is reusable by the bot to send into any chat; Mini-App/web uploads (storage path, no file_id)
// go via a short signed URL Telegram fetches itself. Best-effort per item — never blocks the grading
// prompt, never throws. Returns how many media messages were delivered.
async function sendSubmissionMedia(
  admin: any, chatId: number, media: any[], legacyFileId?: string | null, legacyKind?: string | null, legacyImagePath?: string | null,
): Promise<{ sent: number; attempted: number }> {
  const items: any[] = Array.isArray(media) ? media.slice(0, SUBMISSION_MEDIA_CAP) : [];
  // Legacy fallback: an old row with a scalar telegram_file_id but no media[] array yet.
  if (!items.length && legacyFileId) items.push({ kind: legacyKind || "photo", file_id: legacyFileId });
  let sent = 0, attempted = 0;
  for (const it of items) {
    const kind = it?.kind;
    if (kind === "link") continue; // an external link, not media bytes — surfaced as text/button elsewhere
    let src: string | null = it?.file_id || null;
    if (!src && it?.url) {
      // Already-hosted http(s) URL → use directly (matches hw-image-url's isHttp branch); a bare
      // storage path (Mini App / web upload) → short signed URL Telegram can fetch itself.
      if (/^https?:\/\//i.test(it.url)) src = it.url;
      else {
        try {
          const { data: signed } = await admin.storage.from("homework_images").createSignedUrl(it.url, 600);
          src = signed?.signedUrl || null;
        } catch (_e) { /* unresolvable storage path — skip this item */ }
      }
    }
    if (!src) continue;
    attempted++;
    try {
      const method = kind === "video" ? "sendVideo" : kind === "document" ? "sendDocument" : "sendPhoto";
      const field = kind === "video" ? "video" : kind === "document" ? "document" : "photo";
      let r = await tgApi(method, { chat_id: chatId, [field]: src });
      let j: any = await r.json().catch(() => null);
      // Up to 20 files now (2026-12-15): a burst can meet Telegram's per-chat pace. Honor retry_after once (capped).
      if (!j?.ok && Number(j?.error_code) === 429) {
        const waitSec = Math.min(Math.max(Number(j?.parameters?.retry_after) || 2, 1), 10);
        await new Promise((res) => setTimeout(res, waitSec * 1000 + 250));
        r = await tgApi(method, { chat_id: chatId, [field]: src });
        j = await r.json().catch(() => null);
      }
      if (j?.ok) sent++;
    } catch (_e) { /* best-effort per item — a bad file_id/URL must not break grading */ }
    await new Promise((r) => setTimeout(r, 80)); // light pacing between items
  }
  // Very old web-only rows: no media[] and no file_id, just a storage image path.
  if (!sent && !items.length && legacyImagePath) {
    attempted++;
    try {
      const { data: signed } = await admin.storage.from("homework_images").createSignedUrl(legacyImagePath, 600);
      if (signed?.signedUrl) {
        const r = await tgApi("sendPhoto", { chat_id: chatId, photo: signed.signedUrl });
        const j: any = await r.json().catch(() => null);
        if (j?.ok) sent++;
      }
    } catch (_e) { /* ignore */ }
  }
  // Graceful is not silent: a teacher who saw only part of the work grades it blind. (sent === 0 is grade_media_unavailable.)
  if (sent > 0 && sent < attempted) {
    await logHealth(admin, "grade_media_partial", { chat_id: chatId, sent, attempted }, { source: "telegram-bot-webhook" });
  }
  return { sent, attempted };
}

// Open a submission for grading: store conversation state and prompt for score.
async function startGradingFlow(admin: any, chatId: number, graderTgId: number, graderId: string, submissionId: string, locale: Locale, isAdmin: boolean) {
  const t = T[locale] as any;
  const { data: sub } = await admin
    .from("homework_submissions")
    .select("id, assignment_id, user_id, submitted_text, submitted_image_url, submitted_at, is_late, score, score_is_stale, previous_score, telegram_message_url, telegram_file_kind, telegram_file_id, media")
    .eq("id", submissionId)
    .maybeSingle();
  if (!sub) {
    await sendMessage(chatId, t.gradeNotFound);
    return;
  }
  // Never your own homework (a teacher-and-student user, role-mode.ts) — admins included.
  if (isSelfGrade(graderId, sub.user_id)) {
    await refuseSelfGrade(admin, chatId, graderId, submissionId, locale, "open");
    return;
  }
  // C2: a teacher may only grade work of their own groups. The grading LIST
  // functions scope by loadGradingScope, but this open-by-id path (reached from
  // forgeable / stale callback buttons) did not — so a teacher could grade
  // another group's students. The bot runs service-role, bypassing RLS, so this
  // check must be explicit. multi-course PR 3b: the SUBMISSION's group (its task course's group, else the
  // student's main group — SQL homework_group_for_submission), so a second course's teacher can open it and the
  // main-group teacher can't. Single-course student: their main group, exactly as before.
  const subGroupId = await submissionGroupId(admin, sub.id, sub.user_id);
  if (!isAdmin) {
    const tg = await teacherGroups(admin, graderId);
    if (!subGroupId || !tg.some((g) => g.id === subGroupId)) {
      await sendMessage(chatId, t.gradeNotFound);
      return;
    }
  }
  const { data: a } = await admin.from("homework_assignments").select("id, title, max_score, task_number, sap_number, parent_id").eq("id", sub.assignment_id).maybeSingle();
  const { data: p } = await admin.from("profiles").select("id, name, last_name, group_id").eq("id", sub.user_id).maybeSingle();
  const name = [p?.name, p?.last_name].filter(Boolean).join(" ") || "—";
  const tn = a ? ` #${displayStepNumber(a)}` : ""; // SAP sub-step → its sap_number (not the parent's task_number)
  // "<course> · <group> · M<n> V<step> — <title>" (course from the task, group = the SUBMISSION's group, multi-course
  // PR 3b): the Challenge tasks are copies of the 5.0 tasks, so name + title alone could be either course. A failed
  // read falls back to the old one-liner (recorded once a day as hw_label_lookup_failed).
  const lbl = await loadHwLabel(admin, sub.assignment_id, subGroupId, "telegram-bot-webhook");
  const header = gradingHeader(name, lbl.label, `${a?.title || ""}${tn}`);
  const body = sub.submitted_text ? csvEscapeHtml(sub.submitted_text) : "<i>(no text)</i>";
  // Regrade context: a resubmission carries the grade it's trying to improve — either the
  // previous_score stamp (picker-path resubmits, score reset to null) or, for STALE rows
  // (legacy/web resubmits that keep the old score with score_is_stale=true), the score itself.
  const prevLine = (sub as any).previous_score != null && sub.score == null
    ? `\n${(t as any).pkPrevGrade((sub as any).previous_score, a?.max_score || 10)}`
    : (sub.score != null && (sub as any).score_is_stale
      ? `\n🔄 ${(t as any).pkPrevGrade(sub.score, a?.max_score || 10)}` : "");
  // One grading target at a time (audit BOT-4): this session replaces whatever the teacher's ONE conversation
  // row holds. When that loses something — another student's unfinished grade, a typed score, pending Mini App
  // voice requests — say so on top of the new header, and leave a countable row (grading-guard.ts).
  const { data: prevRow } = await admin.from("bot_conversation_state")
    .select("state, context, updated_at, expires_at").eq("telegram_id", graderTgId).maybeSingle();
  const replaced = replacedSessionNotice(prevRow ?? null, [submissionId], Date.now(), locale);
  if (replaced) {
    await logHealth(admin, "grading_session_replaced", { ...replaced.details, to_submission_id: submissionId }, {
      source: "telegram-bot-webhook", actorUserId: graderId, targetResourceType: "homework_submission", targetResourceId: submissionId,
    });
  }
  // The header's message_id anchors this session: a score / comment that REPLIES to an older message (the
  // previous student's screen) is refused instead of landing here (replyPointsElsewhere).
  const anchorMid = await messageIdOf(await sendMessage(chatId, `${replaced ? `${replaced.text}\n\n` : ""}${header}\n\n${body}${prevLine}`));
  // PRIMARY FIX: re-send the actual submitted media so the teacher SEES the image/video/document
  // inline while grading — works for any grader (file_id / signed-URL based, no group membership).
  const media = await sendSubmissionMedia(admin, chatId, (sub as any).media, (sub as any).telegram_file_id, sub.telegram_file_kind, sub.submitted_image_url);
  // Health signal (doctrine: graceful is not silent): the teacher opened grading and there WAS media,
  // but none of it delivered — the exact "teacher can't see the homework" failure this fix targets.
  // Make it DB-visible so a broken re-send can't hide behind a normal grading prompt. Best-effort.
  if (media.attempted > 0 && media.sent === 0) {
    try {
      await admin.from("admin_actions").insert({
        actor_user_id: graderId, action: "grade_media_unavailable",
        target_user_id: sub.user_id, target_resource_type: "homework_submission", target_resource_id: submissionId,
        details: { attempted: media.attempted, delivered: media.sent, kind: sub.telegram_file_kind || null },
      });
    } catch (_e) { /* audit best-effort */ }
  }
  // Telegram-source submission: still offer the original post link — supplementary context for a
  // grader who IS a member of that group (the media above is what non-members rely on).
  if (sub.telegram_message_url) {
    const tt = T[locale] as any;
    await sendMessage(chatId, `📂 ${sub.telegram_file_kind || "file"}`, {
      inline_keyboard: [[
        { text: tt.hwTeacherBtnFile, url: sub.telegram_message_url },
        { text: tt.gradeOpenSubmissionPostBtn, url: sub.telegram_message_url },
      ]],
    });
  } else if (!media.sent && sub.submitted_image_url) {
    // Last resort for a legacy web row whose media re-send couldn't deliver: signed image URL as text.
    try {
      const { data: signed } = await admin.storage.from("homework_images").createSignedUrl(sub.submitted_image_url, 600);
      if (signed?.signedUrl) await sendMessage(chatId, `🖼 ${signed.signedUrl}`);
    } catch (_e) { /* ignore */ }
  }
  await admin.from("bot_conversation_state").upsert({
    telegram_id: graderTgId,
    state: "grade_score",
    // opened_sub_at: detect a resubmission landing WHILE the teacher grades (U8) — the commit
    // compares and warns instead of silently grading work that was just replaced.
    // student_name + who_tag: the score prompt, the comment prompt and the "saved" confirmation all name the
    // student and "<course> · <group> · M V", so the teacher sees whose grade her next number becomes.
    context: {
      submission_id: submissionId, max_score: a?.max_score || 10, grader_id: graderId, is_admin: isAdmin, opened_sub_at: sub.submitted_at,
      student_name: name, who_tag: lbl.tag, anchor_mid: anchorMid,
    },
    updated_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
  });
  // Re-tag offered while gradeable: ungraded OR reopened-for-regrade (stale) — mis-tag
  // remediation requires moving reopened rows too.
  const scoreKb = (sub.score == null || (sub as any).score_is_stale)
    ? { inline_keyboard: [[{ text: t.retagBtn, callback_data: `hwmv:${submissionId}` }]] }
    : undefined;
  await sendMessage(chatId, withWho(t.gradeAskScore(a?.max_score || 10), name, lbl.tag), scoreKb);
}

// Handle text replies for an in-progress grading conversation. Returns true if consumed.
async function handleGradingSession(
  admin: any, msg: any, profileId: string, locale: Locale, isAdmin: boolean, noStateVoice = true,
): Promise<boolean> {
  const t = T[locale] as any;
  const tgId = msg.from.id as number;
  const { data: state } = await admin
    .from("bot_conversation_state")
    .select("state, context, expires_at")
    .eq("telegram_id", tgId)
    .maybeSingle();
  if (!state) {
    // A voice note with no pending Mini App request used to fall through to the generic keyboard hint, and the
    // teacher could believe feedback was saved that never was (audit FB-4). Say it was NOT saved, and count it.
    // (Not for a teacher-and-student user in student mode — noStateVoice=false: they get the student reply.)
    if (noStateVoice && (msg.voice || msg.audio)) {
      await onBridgeVoice(voiceBridgeDeps(admin, msg.chat.id, tgId, profileId, locale, isAdmin), msg, locale);
      return true;
    }
    return false;
  }
  if (new Date(state.expires_at).getTime() < Date.now()) {
    // Delete only while STILL expired: teacher-voice-request may have re-parked this row a moment ago.
    await admin.from("bot_conversation_state").delete().eq("telegram_id", tgId).lt("expires_at", new Date().toISOString());
    // A voice note sent to an EXPIRED Mini App voice request would otherwise fall through to the generic
    // keyboard hint, and the teacher would believe feedback was saved that never was. Say so, and leave a
    // DB-visible trail (a steady stream of these means the request TTL is too short).
    if (state.state === "grade_voice" && (msg.voice || msg.audio)) {
      await sendMessage(msg.chat.id, t.gvExpired);
      // The row holds one request per submission now (_shared/voice-requests.ts); name it when there was one.
      const exReqs = normalizeVoiceState(state.context, state.expires_at, state.expires_at).reqs;
      try {
        await admin.from("admin_actions").insert({
          actor_user_id: profileId, action: "grade_voice_request_expired",
          target_resource_type: "homework_submission",
          target_resource_id: exReqs.length === 1 ? exReqs[0].submission_id : null,
          details: { source: "miniapp_voice_bridge", pending: exReqs.length },
        });
      } catch (_e) { /* best-effort */ }
      return true;
    }
    return false;
  }

  const text: string = (msg.text || "").trim();
  const ctx = (state.context || {}) as any;

  // 🤖 Claude Code task capture: the next message after tapping the button is the task. The state is
  // deleted immediately (one-shot), so only the first message is consumed.
  if (state.state === "awaiting_claude_task") {
    await admin.from("bot_conversation_state").delete().eq("telegram_id", tgId);
    // Empty, /cancel, a typed command, or a tapped menu button (its label maps to a command) → cancel,
    // so a stray navigation tap is never queued as a Claude task. The owner just taps again.
    if (!text || text === "/cancel" || text.startsWith("/") || buttonTextToCommand(text)) {
      await sendWithKeyboard(msg.chat.id, t.ccCancelled, locale, isAdmin, "admin");
      return true;
    }
    // Defense-in-depth: only an allowed owner may enqueue (the state is only ever set for them).
    const { data: prof } = await admin.from("profiles").select("id").eq("telegram_id", tgId).maybeSingle();
    if (!prof || !(await claudeOwnerAllowed(admin, prof.id, tgId))) { await sendWithKeyboard(msg.chat.id, t.ccDenied, locale, isAdmin, "admin"); return true; }
    await admin.from("claude_code_tasks").insert({ prompt: text.slice(0, 8000), requested_by: prof.id, requested_tg: tgId });
    // Laptop on/off from the heartbeat freshness (the poller heartbeats every ~15-30s; 90s is generous).
    const { data: hb } = await admin.from("platform_settings").select("value").eq("key", "claude_agent_heartbeat").maybeSingle();
    const at = (hb?.value as any)?.at ? new Date((hb!.value as any).at).getTime() : 0;
    const online = at > 0 && (Date.now() - at) < 90_000;
    if (online) {
      await sendWithKeyboard(msg.chat.id, t.ccQueuedOnline, locale, isAdmin, "admin");
    } else {
      const { count } = await admin.from("claude_code_tasks").select("id", { count: "exact", head: true }).eq("status", "queued");
      await sendWithKeyboard(msg.chat.id, t.ccQueuedOffline(count || 1), locale, isAdmin, "admin");
    }
    return true;
  }

  if (state.state === "grade_score") {
    if (text === "/cancel") {
      await admin.from("bot_conversation_state").delete().eq("telegram_id", tgId);
      await sendWithKeyboard(msg.chat.id, t.gradeCancelled, locale, isAdmin, isAdmin ? "admin" : "teacher");
      return true;
    }
    const max = Number(ctx.max_score || 10);
    // A reply to an OLDER message points at a previous student's screen: refuse, never grade this one with it.
    if (replyPointsElsewhere(replyMidOf(msg), ctx.anchor_mid)) {
      await refuseGradingInput(admin, msg.chat.id, profileId, locale, ctx, "grade_score", "reply_to_older_message");
      return true;
    }
    // Strictly a whole number: parseInt read "1 vazifa topilmadi" ("task 1 not found") as a score of 1.
    const parsed = parseStrictScore(text, max);
    if (!parsed.ok) {
      if (parsed.reason === "not_a_number") {
        await refuseGradingInput(admin, msg.chat.id, profileId, locale, ctx, "grade_score", "not_a_number");
      } else {
        await sendMessage(msg.chat.id, withWho(t.gradeBadScore(max), ctx.student_name, ctx.who_tag));
      }
      return true;
    }
    const score = parsed.score;
    ctx.score = score;
    await admin.from("bot_conversation_state").update({
      state: "grade_comment", context: ctx, updated_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    }).eq("telegram_id", tgId);
    await sendMessage(msg.chat.id, withWho(t.gradeAskComment, ctx.student_name, ctx.who_tag));
    return true;
  }

  // Mini App → bot VOICE BRIDGE. Telegram's in-app webview does not grant Mini Apps microphone access, so
  // the teacher's in-app recorder is dead on most devices. teacher-voice-request parks ONE REQUEST PER
  // SUBMISSION here and prompts the teacher in the bot chat, where Telegram's own recorder always works.
  // voice-bridge.ts decides which request a recording belongs to — the prompt it replies to, the only one
  // EVER pending, or the teacher's pick from per-student buttons, never simply the newest (audit FB-4) — and
  // commitBridgeVoice saves + delivers it through the same save + sendVoice path the in-bot grading flow uses.
  if (state.state === "grade_voice") {
    if (text === "/cancel") {
      const bye = await cancelVoiceRequests(voiceBridgeDeps(admin, msg.chat.id, tgId, profileId, locale, isAdmin), tgId, locale);
      await sendWithKeyboard(msg.chat.id, bye, locale, isAdmin, isAdmin ? "admin" : "teacher");
      return true;
    }
    if (msg.voice || msg.audio) {
      await onBridgeVoice(voiceBridgeDeps(admin, msg.chat.id, tgId, profileId, locale, isAdmin), msg, locale);
      return true;
    }
    // TEXT means she moved on — typically a keyboard-menu tap, which arrives as plain text and reaches this
    // handler FIRST. Let it route normally: trapping every menu tap behind "send a voice message" is the
    // opposite of member forgiveness. The pending requests STAY (a recording she sends next still reaches the
    // right student); they expire on their own, on /cancel, or when a bot grading session replaces them (which
    // names what it drops).
    if (text) return false;
    // Non-text, non-voice (sticker, photo, video note): nudge rather than silently swallow it.
    await sendMessage(msg.chat.id, t.gvNeedVoice);
    return true;
  }

  if (state.state === "grade_comment") {
    const submissionId = ctx.submission_id as string;
    const { data: sub } = await admin.from("homework_submissions")
      .select("user_id, assignment_id, score, submitted_at, attempt_number").eq("id", submissionId).maybeSingle();
    if (text === "/cancel") {
    await admin.from("bot_conversation_state").delete().eq("telegram_id", tgId);
    if (sub) cacheInvalidateUser(sub.user_id);
      await sendWithKeyboard(msg.chat.id, t.gradeCancelled, locale, isAdmin, isAdmin ? "admin" : "teacher");
      return true;
    }
    // Same binding as the score: a comment or voice note replying to an older message is not for this student.
    if (text !== "/skip" && replyPointsElsewhere(replyMidOf(msg), ctx.anchor_mid)) {
      await refuseGradingInput(admin, msg.chat.id, profileId, locale, ctx, "grade_comment", "reply_to_older_message");
      return true;
    }
    // Never your own homework (role-mode.ts) — re-checked at commit time too, whatever opened the session.
    if (sub && isSelfGrade(profileId, sub.user_id)) {
      await admin.from("bot_conversation_state").delete().eq("telegram_id", tgId);
      await refuseSelfGrade(admin, msg.chat.id, profileId, submissionId, locale, "commit");
      return true;
    }
    // C2: re-check scope at commit time (teachers only) — the submission's group (multi-course PR 3b: its task
    // course's group, else the student's main group) must still be one of the grader's groups.
    if (sub && !isAdmin) {
      if (!(await graderTeachesSubmission(admin, profileId, submissionId, sub.user_id))) {
        await admin.from("bot_conversation_state").delete().eq("telegram_id", tgId);
        await sendMessage(msg.chat.id, t.gradeNotFound);
        return true;
      }
    }
    // Feedback can be TEXT or a VOICE note (or both). A voice message arrives with no text, so
    // "/skip" only applies to typed input; a voice message is never a skip.
    const voiceFileId: string | null = msg.voice?.file_id || msg.audio?.file_id || null;
    const feedback = (text && text !== "/skip") ? text : null;
    const score = Number(ctx.score);

    // U8: detect a resubmission that landed WHILE the teacher was grading — warn instead of
    // silently scoring work the student just replaced.
    let racedResubmit = false;
    if (ctx.opened_sub_at && sub?.submitted_at
        && new Date(sub.submitted_at).getTime() > new Date(ctx.opened_sub_at).getTime()) {
      racedResubmit = true;
    }

    const { error: upErr } = await admin.from("homework_submissions").update({
      score, score_feedback: feedback, score_feedback_voice_file_id: voiceFileId,
      scored_by: profileId, scored_at: new Date().toISOString(), score_is_stale: false,
    }).eq("id", submissionId);
    if (upErr) {
      await sendMessage(msg.chat.id, `❌ ${upErr.message}`);
      // A real failure that hit a teacher mid-grade — capture it (system error, not a fumble).
      await logError(admin, "telegram-bot-webhook", upErr.message, {
        action: "grade_save", user_id: sub?.user_id ?? null, telegram_id: tgId,
        context: { submission_id: submissionId },
      });
      return true;
    }
    if (racedResubmit) {
      try {
        await sendMessage(msg.chat.id, "⚠️ Diqqat: siz baholayotgan paytda talaba YANGI variant yuborgan bo'lishi mumkin — topshiriqni yana bir ko'rib chiqing (📝 Baholash).");
      } catch (_e) { /* best-effort */ }
    }
    await admin.from("bot_conversation_state").delete().eq("telegram_id", tgId);
    if (sub) {
      cacheInvalidateUser(sub.user_id);
      try {
        await admin.from("profiles").update({ stats_dirty_at: new Date().toISOString() }).eq("id", sub.user_id);
      } catch (e) {
        console.error("mark stats dirty failed", e);
      }
    }

    // Auto-DM the student (always)
    if (sub) {
      const { data: a } = await admin.from("homework_assignments").select("title, max_score, task_number, sap_number, parent_id").eq("id", sub.assignment_id).maybeSingle();
      const { data: stu } = await admin.from("profiles").select("telegram_id, preferred_locale, name, group_id").eq("id", sub.user_id).maybeSingle();
      const max = a?.max_score || 10;
      if (stu?.telegram_id) {
        const stuLocale: Locale = normLocale(stu.preferred_locale);
        const tt = T[stuLocale] as any;
        const tn = a ? ` #${displayStepNumber(a)}` : ""; // SAP sub-step → its sap_number
        // Card heading = the shared label "<course> · <group> · M<n> V<step> — <title>" (the same heading
        // notify-grade-voice and grade-card-reconcile send), so a late 5.0 grade and a Challenge grade on the
        // copied task read differently. Read fresh here (a retag may have moved the task since the flow
        // opened); a failed read keeps the old "title #step". Group = the SUBMISSION's group (multi-course PR 3b).
        const cardLbl = await loadHwLabel(admin, sub.assignment_id,
          await submissionGroupId(admin, submissionId, sub.user_id, stu.group_id ?? null), "telegram-bot-webhook");
        const title = cardLbl.label || `${a?.title || ""}${tn}`;
        try {
          const url = await createMagicLink(admin, sub.user_id, "login", "/profile");
          // S4: low scores get a one-tap resubmit right in the grade card —
          // the existing hw:resub_yes flow handles confirmation + archiving.
          const rows: any[][] = [];
          if (score < max * 0.7 && tt.hwResubYes) {
            rows.push([{ text: tt.hwResubYes, callback_data: `hw:resub_yes:${sub.assignment_id}` }]);
          }
          rows.push([{ text: tt.btnSiteOpen, url }]);
          // If the teacher left a voice note, the card flags it and the voice follows as its own
          // message (voice notes can't carry an inline keyboard, so the card keeps the buttons).
          const cardFeedback = feedback ? feedback : (voiceFileId ? tt.gradeVoiceNote : "");
          // "+25 XP" only on the FIRST crossing into ≥9 — the +25 award (ref_key hw_score:<assignment_id>)
          // is idempotent, so a re-grade of an already-≥9 submission earns nothing and must not claim XP.
          const priorScore = (sub as any)?.score ?? null;
          const gained25xp = (priorScore == null || priorScore < 9) && score >= 9;
          // P0: the grade card is the student's ONLY notification of their score. The student HAS a
          // telegram_id here (the ~70% without one were skipped above — expected, not a failure), so a
          // non-delivery means blocked bot / deleted account: "graded but never told", and until now it
          // vanished (sendLongMessage's .ok was never read; the outer catch only fires on a throw, and a
          // Telegram {ok:false} does not throw). Record it — classified via the shared taxonomy — so it's
          // DB-visible, mirroring the grade_voice_delivery_failed row below. Best-effort: the record must
          // never block the grade (which already saved) or the teacher's "saved" confirmation.
          const gradeResp = await sendLongMessage(stu.telegram_id, tt.gradeStudentDM(csvEscapeHtml(title), score, max, csvEscapeHtml(cardFeedback), gained25xp ? 25 : undefined), {
            inline_keyboard: rows,
          });
          try {
            const gj: any = await gradeResp?.json?.().catch(() => null);
            const { ok: gradeOk, error: gradeErr } = tgResult(gj, gradeResp?.status ?? 0);
            if (!gradeOk) {
              console.error("grade card DM delivery failed", { submission_id: submissionId, student: sub.user_id, error: gradeErr });
              await admin.from("admin_actions").insert({
                actor_user_id: profileId, action: "grade_card_dm_failed",
                target_user_id: sub.user_id, target_resource_type: "homework_submission",
                target_resource_id: submissionId,
                details: { error: gradeErr, recipient_error: isRecipientError(gradeErr), terminal: isTerminal(gradeErr), score, max, has_voice: !!voiceFileId },
              });
            } else {
              // Delivery HEARTBEAT (reliability-hardening spec P0-1): a single-row last-success stamp so
              // grade_delivery_watchdog can catch the SILENCE case — grading happening but zero grade-card
              // DMs (the path died) — which a failure-counter alone can't see. Upsert = no row growth.
              await admin.from("app_settings").upsert(
                { key: "grade_card_dm_heartbeat", value: { last_sent_at: new Date().toISOString() } },
                { onConflict: "key" },
              );
              // Stamp the shared per-attempt dedup marker so all 3 grade-card senders (bot here, the app
              // path in notify-grade-voice, the grade-card-reconcile backstop) share ONE contract: this
              // bot-delivered card marks the attempt notified, so the reconciler never re-DMs it and an
              // app re-grade of the same attempt won't double-send. Best-effort — never blocks the grade.
              await admin.from("homework_submissions")
                .update({ grade_card_notified_attempt: (sub as any).attempt_number ?? 1 })
                .eq("id", submissionId);
            }
          } catch (_e) { /* delivery recording is best-effort — never block the grade */ }
          if (voiceFileId) {
            const vo = await sendVoice(Number(stu.telegram_id), voiceFileId, tt.gradeVoiceNote);
            if (!vo.ok) {
              // DB-visible signal (doctrine): a dropped voice note must not be invisible. Classified (error +
              // recipient_error) so a blocked student is not counted as a broken voice path.
              console.error("grade voice delivery failed", { submission_id: submissionId, student: sub.user_id, error: vo.error });
              try {
                await admin.from("admin_actions").insert({
                  actor_user_id: profileId, action: "grade_voice_delivery_failed",
                  target_user_id: sub.user_id, target_resource_type: "homework_submission",
                  target_resource_id: submissionId,
                  details: { has_text: !!feedback, error: vo.error, recipient_error: vo.recipient, terminal: vo.terminal, content_error: vo.content },
                });
              } catch (_e) { /* audit best-effort */ }
            }
          }
        } catch (e) {
          // Same "graded but never told" class as grade_card_dm_failed above, but for a THROW
          // (network/transport failure, or an error building the card) rather than a Telegram
          // {ok:false} — that path skips the classifier block, so record it here too. Best-effort.
          console.error("auto-DM student failed", e);
          try {
            await admin.from("admin_actions").insert({
              actor_user_id: profileId, action: "grade_card_dm_failed",
              target_user_id: sub.user_id, target_resource_type: "homework_submission",
              target_resource_id: submissionId,
              // Everything that throws here runs before sendVoice, so a voice note on this grade was lost too.
              details: { error: String((e as any)?.message ?? e), terminal: false, transport: true, score, max, has_voice: !!voiceFileId },
            });
          } catch (_e2) { /* audit best-effort */ }
        }
      } else {
        // No telegram_id: the card cannot be sent by anyone. Expected reach, but counted, not silent.
        await recordGradeCardSkipped(admin, {
          submissionId, studentId: sub.user_id, attempt: (sub as any).attempt_number ?? 1,
          source: "telegram-bot-webhook", actorUserId: profileId, details: { score, max, has_voice: !!voiceFileId },
        });
        // The voice note gets its own row, keyed by the note: the card row above exists once per attempt, so a
        // re-grade of the same attempt with a new note would otherwise leave no trace.
        if (voiceFileId) {
          await recordGradeVoiceSkipped(admin, {
            submissionId, studentId: sub.user_id, voiceKey: botVoiceKey(msg), source: "telegram-bot-webhook",
            actorUserId: profileId, details: { score, has_text: !!feedback },
          });
        }
      }
      // Name whose grade this was (ctx survives the state delete above; a retag-reset session has no name →
      // the old text).
      await sendWithKeyboard(msg.chat.id, thenWho(t.gradeSaved(score, max), ctx.student_name, ctx.who_tag), locale, isAdmin, isAdmin ? "admin" : "teacher");
    }
    return true;
  }

  return false;
}

// A score / comment the grading session will not take (grading-guard.ts): say why, name whose grade the session
// is waiting for, and leave a countable row. The session itself is untouched — she just types again.
async function refuseGradingInput(
  admin: any, chatId: number, profileId: string, locale: Locale, ctx: any,
  state: "grade_score" | "grade_comment", reason: "reply_to_older_message" | "not_a_number",
): Promise<void> {
  const text = reason === "not_a_number"
    ? withWho(notANumberText(locale, Number(ctx.max_score || 10)), ctx.student_name, ctx.who_tag)
    : replyElsewhereText(locale, ctx.student_name, ctx.who_tag);
  await sendMessage(chatId, text);
  await logHealth(admin, "bot_grading_input_refused", { reason, state, submission_id: ctx.submission_id ?? null }, {
    source: "telegram-bot-webhook", actorUserId: profileId,
  });
}

// The Telegram + commit side of voice-bridge.ts for one teacher chat.
function voiceBridgeDeps(admin: any, chatId: number, tgId: number, profileId: string, locale: Locale, isAdmin: boolean): VoiceBridgeDeps {
  return {
    admin,
    actorId: profileId,
    send: async (c, text, markup) => messageIdOf(await sendMessage(c, text, markup)),
    edit: async (c, mid, text, markup) => {
      try {
        await tgApi("editMessageText", { chat_id: c, message_id: mid, text, parse_mode: "HTML", ...(markup ? { reply_markup: markup } : {}) });
      } catch (_e) { /* best-effort: the callback answer already told her */ }
    },
    answer: async (id, text) => { await answerCallback(id, text); },
    commit: (req, voice, remaining) => commitBridgeVoice(admin, chatId, tgId, profileId, isAdmin, locale, req, voice, remaining),
  };
}

// Save a Mini App-requested voice note on ITS submission and deliver it to the student. voice-bridge.ts already
// took the request out of the teacher's pending set in the same write that matched it, so no other recording can
// land on it; if the save fails the request is put back and she simply resends.
async function commitBridgeVoice(
  admin: any, chatId: number, tgId: number, profileId: string, isAdmin: boolean, locale: Locale,
  req: VoiceRequest, voice: { file_id: string; key: string | null }, remaining: number,
): Promise<void> {
  const t = T[locale] as any;
  const submissionId = req.submission_id;
  const voiceFileId = voice.file_id;
  const { data: sub } = await admin.from("homework_submissions")
    .select("user_id, assignment_id").eq("id", submissionId).maybeSingle();
  if (!sub) {
    await sendMessage(chatId, t.gradeNotFound);
    return;
  }
  // Never a feedback note on your own homework (role-mode.ts).
  if (isSelfGrade(profileId, sub.user_id)) {
    await refuseSelfGrade(admin, chatId, profileId, submissionId, locale, "voice_commit");
    return;
  }
  // Re-check scope at COMMIT time (teachers only) — same guard the grade_comment path applies, so a
  // stale parked request can never attach a note to a student outside the grader's groups.
  if (!isAdmin) {
    // multi-course PR 3b: by the SUBMISSION's group (task course's group, else the main group)
    if (!(await graderTeachesSubmission(admin, profileId, submissionId, sub.user_id))) {
      await sendMessage(chatId, t.gradeNotFound);
      return;
    }
  }
  // Clear score_feedback_voice_path in the SAME write: hw-audio-url plays the app-recorded path FIRST and
  // the bot file_id only as a fallback, so leaving an older in-app note in place would silently shadow the
  // note the teacher just recorded here. Newest recording must win. (submitScore never touches the
  // file_id column, so a later in-app save can't wipe this one either.)
  const { error: vErr } = await admin.from("homework_submissions")
    .update({ score_feedback_voice_file_id: voiceFileId, score_feedback_voice_path: null }).eq("id", submissionId);
  if (vErr) {
    await sendMessage(chatId, `❌ ${vErr.message}`);
    // Same capture as the grade_save failure: the teacher is told, and so is the DB.
    await logError(admin, "telegram-bot-webhook", vErr.message, {
      action: "grade_voice_save", user_id: sub.user_id, telegram_id: tgId, context: { submission_id: submissionId },
    });
    await restoreVoiceRequest(admin, tgId, req);
    return;
  }
  // Deliver to the student in THEIR locale; a non-delivery stays DB-visible (doctrine), mirroring the
  // grade_voice_delivery_failed row the in-bot grading path writes. Most students (~70%) never pressed
  // Start, so "not delivered" is common and expected — the note is still saved and playable in the app.
  let studentName = "";
  let delivered = false;
  try {
    const { data: stu, error: stuErr } = await admin.from("profiles")
      .select("telegram_id, preferred_locale, name, last_name").eq("id", sub.user_id).maybeSingle();
    if (stuErr) throw stuErr; // a failed read is not "no telegram_id"
    studentName = [stu?.name, stu?.last_name].filter(Boolean).join(" ");
    if (stu?.telegram_id) {
      const stuT = T[normLocale(stu.preferred_locale)];
      // req.label = the hw-label teacher-voice-request parked with the request ("<course> · <group> · M V —
      // <title>"), so a voice note arriving on its own says which homework it is about.
      const vo = await sendVoice(Number(stu.telegram_id), voiceFileId, withLabelLine(stuT.gradeVoiceNote, req.label));
      delivered = vo.ok;
      if (!vo.ok) {
        // Classified, so the watchdogs can tell "student blocked the bot" (expected) from a broken path.
        await admin.from("admin_actions").insert({
          actor_user_id: profileId, action: "grade_voice_delivery_failed",
          target_user_id: sub.user_id, target_resource_type: "homework_submission",
          target_resource_id: submissionId,
          details: { source: "miniapp_voice_bridge", error: vo.error, recipient_error: vo.recipient, terminal: vo.terminal, content_error: vo.content },
        });
      }
    } else {
      // No telegram_id: nobody can send this note. Expected reach, counted (grade_voice_dm_skipped), not silent.
      await recordGradeVoiceSkipped(admin, {
        submissionId, studentId: sub.user_id, voiceKey: voice.key || `tgfile:${voiceFileId}`, source: "miniapp_voice_bridge", actorUserId: profileId,
      });
    }
  } catch (e) {
    console.error("grade_voice deliver threw", String(e));
    try {
      await admin.from("admin_actions").insert({
        actor_user_id: profileId, action: "grade_voice_delivery_failed",
        target_user_id: sub.user_id, target_resource_type: "homework_submission",
        target_resource_id: submissionId,
        // A throw (e.g. the profile read failed), not a Telegram refusal: no recipient_error, so the watchdogs count it.
        details: { source: "miniapp_voice_bridge", error: redactSecrets((e as any)?.message ?? e), terminal: false, thrown: true },
      });
    } catch (_e2) { /* audit best-effort */ }
  }
  cacheInvalidateUser(sub.user_id);
  // Name the student (and the course/group/task label) in the confirmation, and say how many requests are still
  // waiting — each one needs its own recording, replying to its own prompt.
  const more = remainingLine(remaining, locale);
  await sendWithKeyboard(
    chatId,
    withLabelLine(t.gvSaved(csvEscapeHtml(studentName || req.student || "—"), delivered), req.label) + (more ? `\n\n${more}` : ""),
    locale, isAdmin, isAdmin ? "admin" : "teacher",
  );
}

async function handleTeacherSession(admin: any, msg: any, profileId: string, locale: Locale): Promise<boolean> {
  const t = T[locale] as any;
  const { data: sess } = await admin.from("bot_sessions").select("state, data").eq("user_id", profileId).maybeSingle();
  if (!sess || sess.state !== "teacher_broadcast") return false;
  const text: string = (msg.text || "").trim();
  if (!text || text.startsWith("/")) return false;
  if (text.length > 300) {
    await sendWithKeyboard(msg.chat.id, t.teacherBroadcastTooLong, locale, false, "teacher");
    return true;
  }
  const sessGroupId: string | undefined = (sess as any)?.data?.group_id;
  const groups = await teacherGroups(admin, profileId);
  const sessGroup = sessGroupId ? groups.find((g: any) => g.id === sessGroupId) : null;
  const groupName = sessGroup ? sessGroup.name : groups.map((g: any) => g.name).join(", ");
  const ids = await teacherStudentIds(admin, profileId, sessGroupId || null);
  const { data: profs } = ids.length
    ? await admin.from("profiles").select("id, telegram_id, name").in("id", ids)
    : { data: [] };
  const recipients = (profs || []).filter((p: any) => p.telegram_id);
  if (!recipients.length) {
    await admin.from("bot_sessions").delete().eq("user_id", profileId);
    await sendWithKeyboard(msg.chat.id, t.teacherBroadcastEmpty, locale, false, "teacher");
    return true;
  }
  const body = `${t.teacherFromTeacher(csvEscapeHtml(groupName || "—"))}${csvEscapeHtml(text)}`;
  // Delivery = Telegram's own verdict (HTTP ok AND the JSON `ok`) via the shared sendTelegram() classifier.
  // The old loop counted every send that didn't THROW as "sent" — but a blocked bot / a student who never
  // pressed Start / a deactivated account comes back as an ordinary 403/400 with {ok:false}, which never
  // throws, so the teacher was told those students got the message. Same bug the Mini App broadcast had
  // (teacher-broadcast-group, fixed in #93). Counting rule lives in broadcast-fanout.ts (CI-tested).
  //
  // record:false — NO health row per recipient-class miss (never pressed Start / blocked / deactivated):
  // that is expected for part of any group, and one row per student would turn routine member reach into
  // anomaly noise (member-forgiveness: member behaviour must never inflate a health flag). Instead ONE
  // summary admin_actions row per broadcast (below). A NON-recipient failure (transport / flood control /
  // unparseable content) is a real fault, so it IS written as `telegram_send_failed` with
  // recipient_error:false — the exact shape sendTelegram records — which the existing "Telegram itself is
  // failing" detectors already count (grade_delivery_watchdog[_fast], hw_dm_health_stats; baseline ~0).
  const tally = await fanOutBroadcast(
    recipients,
    (r: any) => sendTelegram(BOT_TOKEN, "sendMessage", {
      chat_id: Number(r.telegram_id), text: body, parse_mode: "HTML", disable_web_page_preview: true,
    }, { record: false }),
    // Ledger row only for a DM Telegram actually accepted (same as the Mini App path).
    (r: any) => admin.from("bot_broadcast_rate").insert({ actor_user_id: profileId, recipient_user_id: r.id, scope: "recipient" }),
    (r: any, out) => logHealth(admin, "telegram_send_failed", {
      method: "sendMessage", purpose: "teacher_broadcast_bot", recipient: Number(r.telegram_id),
      error: out.error, terminal: out.terminal, recipient_error: out.recipient, content_error: out.content,
    }, { source: "telegram-bot-webhook", actorUserId: profileId }),
  );
  await admin.from("bot_broadcast_rate").insert({ actor_user_id: profileId, scope: "teacher" });
  await admin.from("bot_sessions").delete().eq("user_id", profileId);

  // One DB-visible summary row per broadcast (mirrors the Mini App's `teacher_broadcast_miniapp` row).
  // logHealth is best-effort and never throws, so the teacher still gets their result message below.
  await logHealth(admin, "teacher_broadcast_bot", {
    group_id: sessGroupId || null, ...tally,
    skipped_no_telegram: (profs || []).length - recipients.length,
  }, {
    actorUserId: profileId, source: "telegram-bot-webhook",
    targetResourceType: "group", targetResourceId: sessGroupId || null,
  });

  await sendWithKeyboard(
    msg.chat.id, t.teacherBroadcastSent(groupName || "—", tally.sent, tally.failed, tally.total),
    locale, false, "teacher",
  );
  return true;
}

// /start (and a typed "Start") for a registered student: the welcome of student-welcome.ts, carrying the
// CURRENT keyboard, then one "▶️ Keyingi dars" button (Mini App /continue, or today's magic link when off).
async function studentWelcome(admin: any, chatId: number, profile: any, locale: Locale) {
  await sendStudentWelcome(admin, {
    chatId, locale, profile,
    labels: { davom: T[locale].kbDavom, homework: T[locale].kbHomework, profil: PROF_T[locale].kbProfil },
    appOn: __studentMiniAppEnabled?.on === true,
    sendWithKeyboard: (text) => sendWithKeyboard(chatId, text, locale, false, "student"),
    primaryCourseId: () => getPrimaryCourseIdForUser(admin, profile.id),
    // Multi-course (PR 3a): each secondary course as "course · group" (none for a single-course student).
    secondaryCourses: async () => {
      const sc = await loadStudentCourseGroups(admin, profile.id);
      if (!sc.secondary.length) return [];
      const [{ data: cs }, { data: gs }] = await Promise.all([
        admin.from("courses").select("id, title").in("id", sc.secondary.map((s) => s.course_id)),
        admin.from("groups").select("id, name").in("id", sc.secondary.map((s) => s.group_id)),
      ]);
      const ct = new Map(((cs || []) as any[]).map((c) => [c.id, c.title ?? null]));
      const gn = new Map(((gs || []) as any[]).map((g) => [g.id, g.name ?? null]));
      return sc.secondary.filter((s) => s.published)
        .map((s) => ({ course: ct.get(s.course_id) ?? null, group: gn.get(s.group_id) ?? null }));
    },
    nextLessonId: async (courseId) => (await getNextIncompleteLesson(admin, profile.id, courseId))?.id ?? null,
    watch: (o) => studentWatchButton(admin, {
      chatId, text: o.text, miniPath: o.miniPath, legacyPath: o.legacyPath, src: "bot_start",
      webhookOn: __studentMiniAppEnabled?.on === true,
      magicLink: (p) => createMagicLink(admin, profile.id, p.startsWith("/course/") ? "deeplink_course" : "deeplink_lesson", p),
    }),
  });
}

// ── 🎁 Bonus darslar / 📣 Kurs Telegrami (links-menu.ts) ──────────────────────────────────────────────────────
// platform_settings 'bonus_courses' (Admin → Sozlamalar), cached 60 s per isolate like the Mini App flags. A missing
// row, a malformed value or a read error = no items (the student gets "tez orada"; the admins get the signal below).
let __bonusCourses: { items: BonusItem[]; at: number; readError: boolean } | null = null;
async function loadBonusCourses(admin: any): Promise<{ items: BonusItem[]; readError: boolean }> {
  if (__bonusCourses && Date.now() - __bonusCourses.at < 60_000) return __bonusCourses;
  let items: BonusItem[] = [];
  let readError = false;
  try {
    const { data, error } = await admin.from("platform_settings").select("value").eq("key", "bonus_courses").maybeSingle();
    if (error) readError = true;
    else items = parseBonusCourses(data?.value);
  } catch (_e) {
    readError = true;
  }
  // a read error is NOT cached: the next tap retries (a DB blip must not look like "no bonus courses" for a minute)
  if (readError) return { items, readError };
  __bonusCourses = { items, at: Date.now(), readError };
  return __bonusCourses;
}

// "Bonus list is empty" → at most one admin_actions row per Tashkent day platform-wide (logHealthOnce dedupes in the DB;
// a student tapping it ten times is not ten signals — member taps must never inflate a health flag).

// URL-button reply through sendTelegram, so a non-delivery is DB-visible (telegram_send_failed). One bad URL makes
// Telegram refuse the whole message; links-menu.ts drops those first, and a content error that still slips through
// gets a friendly line instead of silence.
async function sendLinksMessage(admin: any, chatId: number, locale: Locale, text: string, rows: any[][], purpose: string) {
  const out = await sendTelegram(BOT_TOKEN, "sendMessage", {
    chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true,
    reply_markup: { inline_keyboard: rows },
  }, { admin, purpose, recipientId: chatId });
  if (!out.ok && !out.recipient) await sendWithKeyboard(chatId, LINKS_COPY[locale].sendFailed, locale);
}

async function handleBonusCommand(admin: any, chatId: number, profile: any, locale: Locale) {
  // Paid students only (owner, 2026-11-27): a trial account gets the trial lock.
  if (bonusLocked(profile?.account_type)) { await sendWithKeyboard(chatId, TRIAL_LOCKED[locale] || TRIAL_LOCKED.uz, locale); return; }
  const { items, readError } = await loadBonusCourses(admin);
  const rows = bonusRows(items, locale);
  if (!rows.length) {
    await sendWithKeyboard(chatId, LINKS_COPY[locale].bonusEmpty, locale);
    await logHealthOnce(admin, "bonus_links_missing", readError ? "read_error" : "empty",
      { read_error: readError }, { source: "telegram-bot-webhook" });
    return;
  }
  await sendLinksMessage(admin, chatId, locale, LINKS_COPY[locale].bonusIntro, rows, "bot_bonus_links");
}

async function handleKanalCommand(admin: any, chatId: number, profile: any, locale: Locale) {
  // Every registered student, trial included. Main group (profiles.group_id) first, then secondary course groups.
  let entries: ReturnType<typeof kanalEntries> = [];
  try {
    const sc = await loadStudentCourseGroups(admin, profile.id);
    const courseIds = [sc.main?.course_id, ...sc.secondary.map((s) => s.course_id)].filter(Boolean) as string[];
    const groupIds = [sc.main?.group_id, ...sc.secondary.map((s) => s.group_id)].filter(Boolean) as string[];
    const [cRes, gRes] = await Promise.all([
      courseIds.length
        ? admin.from("courses").select("id, title, telegram_channel_url, channel_group_id").in("id", courseIds)
        : Promise.resolve({ data: [], error: null }),
      groupIds.length
        ? admin.from("groups").select("id, name, telegram_group_url").in("id", groupIds)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (cRes?.error || gRes?.error) throw new Error(cRes?.error?.message || gRes?.error?.message || "read_failed");
    entries = kanalEntries({
      main: sc.main ? { group_id: sc.main.group_id, course_id: sc.main.course_id } : null,
      secondary: sc.secondary,
      courses: cRes?.data || [],
      groups: gRes?.data || [],
    });
  } catch (e) {
    await logHealth(admin, "course_links_read_failed", { profile_id: profile?.id ?? null, error: String(e).slice(0, 200) },
      { source: "telegram-bot-webhook" });
    await sendWithKeyboard(chatId, LINKS_COPY[locale].sendFailed, locale);
    return;
  }
  const rows = kanalRows(entries, locale);
  if (!rows.length) await sendWithKeyboard(chatId, LINKS_COPY[locale].kanalEmpty, locale);
  else await sendLinksMessage(admin, chatId, locale, LINKS_COPY[locale].kanalIntro, rows, "bot_course_links");
  // AFTER the reply: a link the admin has not filled in yet — one row per (course, group) per Tashkent day, never one
  // per tap (logHealthOnce cannot throw).
  for (const m of kanalMissing(entries)) {
    await logHealthOnce(admin, "course_links_missing", `${m.course_id ?? "-"}:${m.group_id ?? "-"}`,
      { course_id: m.course_id, group_id: m.group_id, channel_missing: m.channel_missing, group_missing: m.group_missing },
      { source: "telegram-bot-webhook" });
  }
}

async function handleCommand(admin: any, msg: any, cmdRaw: string) {
  const chatId = msg.chat.id;
  const tgId = msg.from.id as number;
  const tgUsername = (msg.from.username || "").toLowerCase();
  const profile = await resolveProfileForTelegramUser(admin, tgId, tgUsername, "bot");
  const locale: Locale = profile?.preferred_locale
    ? normLocale(profile.preferred_locale)
    : normLocale(msg.from.language_code);
  const t = T[locale];

  const cmd = cmdRaw.split("@")[0].toLowerCase();

  // /myid works for ANY user (registered or not). Handle before profile gate.
  if (cmd === "/myid") {
    await sendMessage(chatId, t.myidResponse(tgId));
    return;
  }

  if (!profile) {
    await sendUnregisteredReply(admin, chatId, msg.from, locale);
    return;
  }

  // Admin / teacher routing (with impersonation override for admins)
  const realPersona = await getPersona(admin, profile.id);

  // --- Admin "act as" entry: /asteacher or /aststudent <@username|tg_id> ---
  if (realPersona === "admin") {
    const rawLower = cmdRaw.trim().toLowerCase();
    if (rawLower.startsWith("/asteacher") || rawLower.startsWith("/aststudent")) {
      const argRaw = cmdRaw.trim().split(/\s+/).slice(1).join(" ").trim();
      if (!argRaw) {
        await sendMessage(chatId, "Foydalanish: /asteacher @username yoki Telegram ID");
        return;
      }
      let target: any = null;
      let ambiguous = false;
      if (/^\d+$/.test(argRaw)) {
        const { data } = await admin
          .from("profiles")
          .select("id, name, last_name, telegram_username")
          .eq("telegram_id", Number(argRaw))
          .maybeSingle();
        target = data || null;
      } else {
        const uname = argRaw.replace(/^@+/, "").toLowerCase();
        const { data } = await admin
          .from("profiles")
          .select("id, name, last_name, telegram_username")
          .ilike("telegram_username", likeEscape(uname))
          .limit(2);
        if (data && data.length === 1) target = data[0];
        else if (data && data.length > 1) ambiguous = true;
      }
      if (ambiguous) {
        await sendMessage(chatId, "Bir nechta foydalanuvchi topildi, aniqroq kiriting.");
        return;
      }
      if (!target) {
        await sendMessage(chatId, "Foydalanuvchi topilmadi.");
        return;
      }
      const { data: tRoles } = await admin.from("user_roles").select("role").eq("user_id", target.id);
      const roleSet = new Set((tRoles || []).map((r: any) => r.role));
      if (roleSet.has("admin") || roleSet.has("superadmin")) {
        await sendMessage(chatId, "Admin impersonatsiya qilinmaydi");
        return;
      }
      const asPersona: Persona = roleSet.has("teacher") ? "teacher" : "student";
      const asName =
        [target.name, target.last_name].filter(Boolean).join(" ") ||
        (target.telegram_username ? `@${target.telegram_username}` : "user");
      await admin.from("bot_sessions").upsert({
        user_id: profile.id,
        state: "impersonate",
        data: { as_user_id: target.id, as_persona: asPersona, as_name: asName },
        updated_at: new Date().toISOString(),
      });
      await sendWithKeyboard(
        chatId,
        `👁 ${asName} sifatida ko'ryapsiz (faqat o'qish). Chiqish uchun /admin yozing.`,
        locale,
        false,
        asPersona,
      );
      return;
    }
  }

  // --- Active impersonation override (admins only) ---
  let effectivePersona: Persona | null = null;
  let effectiveProfileId: string | null = null;
  let impAsName = "";
  if (realPersona === "admin") {
    const { data: sess } = await admin
      .from("bot_sessions")
      .select("state, data")
      .eq("user_id", profile.id)
      .maybeSingle();
    if (sess?.state === "impersonate" && sess?.data?.as_user_id) {
      if (cmd === "/admin") {
        // Exit impersonation, then fall through to normal admin routing.
        await admin.from("bot_sessions").delete().eq("user_id", profile.id);
      } else {
        effectivePersona = sess.data.as_persona as Persona;
        effectiveProfileId = sess.data.as_user_id as string;
        impAsName = sess.data.as_name || "user";
      }
    }
  }

  // 🎓 / 👨‍🏫 mode switch (role-mode.ts) — before any persona routing, so it works from either keyboard. A write:
  // refused read-only under admin impersonation, like every other write there.
  const switchTo = modeForCommand(cmd);
  if (switchTo) {
    if (effectivePersona) {
      await sendWithKeyboard(chatId, (MODE_COPY[locale] ?? MODE_COPY.uz).readOnly, locale, false, effectivePersona);
      return;
    }
    await handleModeSwitch(admin, chatId, profile.id, locale, switchTo);
    return;
  }

  if (effectivePersona && effectiveProfileId) {
    const WRITE_BLOCKED = new Set(["/baholash", "/grade", "/tbroadcast"]);
    if (WRITE_BLOCKED.has(cmd)) {
      await sendWithKeyboard(
        chatId,
        "👁 Faqat o'qish rejimi. Chiqish: /admin",
        locale,
        false,
        effectivePersona,
      );
      return;
    }
    if (effectivePersona === "teacher") {
      const handled = await handleTeacherCommand(admin, chatId, effectiveProfileId, locale, cmd);
      if (handled) return;
      // Unknown teacher command while impersonating — keep keyboard and exit.
      await sendWithKeyboard(chatId, `👁 ${impAsName} (read-only)`, locale, false, "teacher");
      return;
    }
    // Student impersonation: rebind profile to target and fall through to student handlers.
    const { data: tProfile } = await admin
      .from("profiles")
      .select(
        "id, name, last_name, telegram_username, telegram_id, telegram_onboarded_at, preferred_locale, group_id, status, account_type",
      )
      .eq("id", effectiveProfileId)
      .maybeSingle();
    if (tProfile) Object.assign(profile as any, tProfile);
    // Skip admin/teacher branches below — proceed straight to normal student command routing.
  } else {
    if (realPersona === "admin") {
      const handled = await handleAdminCommand(admin, chatId, profile.id, locale, cmd);
      if (handled) return;
    } else if (realPersona === "teacher") {
      const handled = await handleTeacherCommand(admin, chatId, profile.id, locale, cmd);
      if (handled) return;
    }
  }


  if (cmd === "/davom") {
    if ((profile as any).account_type === "provisional") { await sendWithKeyboard(chatId, TRIAL_LOCKED[locale] || TRIAL_LOCKED.uz, locale); return; }
    const davomScope = await getStudentCourseScope(admin, profile.id);
    if (davomScope.multi) {
      // Multi-course (PR 3a): one ▶️ button per course (its own next lesson), main course first.
      const { data: crows } = await admin.from("courses").select("id, title").in("id", davomScope.ids);
      const titleById = new Map((crows || []).map((c: any) => [c.id, c.title]));
      const rows: any[][] = [];
      for (const cid of davomScope.ids) {
        const nx = await getNextIncompleteLesson(admin, profile.id, cid);
        if (!nx) continue;
        rows.push([await studentWatchButton(admin, { chatId, text: `▶️ ${String(titleById.get(cid) || t.btnFirstLesson)}`, miniPath: continuePath(cid), legacyPath: `/lesson/${cid}/${nx.id}`, src: "bot_davom", webhookOn: __studentMiniAppEnabled?.on === true, magicLink: (p) => createMagicLink(admin, profile.id, "deeplink_lesson", p) })]);
      }
      if (!rows.length) { await sendWithKeyboard(chatId, t.noNextLesson, locale); return; }
      await sendStudentWatchMessage(admin, chatId, (t as any).davomPickCourse, rows);
      return;
    }
    const courseId = davomScope.ids[0] ?? null; // = getPrimaryCourseIdForUser
    if (!courseId) {
      await sendWithKeyboard(chatId, t.noCourse, locale);
      return;
    }
    const next = await getNextIncompleteLesson(admin, profile.id, courseId);
    if (!next) {
      await sendWithKeyboard(chatId, t.noNextLesson, locale);
      return;
    }
    const w = await studentWatchButton(admin, { chatId, text: t.btnFirstLesson, miniPath: continuePath(courseId), legacyPath: `/lesson/${courseId}/${next.id}`, src: "bot_davom", webhookOn: __studentMiniAppEnabled?.on === true, magicLink: (p) => createMagicLink(admin, profile.id, "deeplink_lesson", p) });
    await sendStudentWatchMessage(admin, chatId, t.nextLesson, [[w]]);
    return;
  }

  if (cmd === "/dars") {
    if ((profile as any).account_type === "provisional") { await sendWithKeyboard(chatId, TRIAL_LOCKED[locale] || TRIAL_LOCKED.uz, locale); return; }
    const courseIds = await getCourseIdsForUser(admin, profile.id);
    if (!courseIds.length) {
      await sendWithKeyboard(chatId, t.noCourse, locale);
      return;
    }
    if (courseIds.length === 1) {
      const w = await studentWatchButton(admin, { chatId, text: t.btnCourse, miniPath: coursePath(courseIds[0]), legacyPath: `/course/${courseIds[0]}`, src: "bot_dars", webhookOn: __studentMiniAppEnabled?.on === true, magicLink: (p) => createMagicLink(admin, profile.id, "deeplink_course", p) });
      await sendStudentWatchMessage(admin, chatId, t.coursePage, [[w]]);
      return;
    }
    // Rare: student enrolled in more than one course → one button per course (by title).
    const { data: crows } = await admin.from("courses").select("id, title").in("id", courseIds);
    const titleById = new Map((crows || []).map((c: any) => [c.id, c.title]));
    const buttons: any[][] = [];
    for (const cid of courseIds) {
      buttons.push([await studentWatchButton(admin, { chatId, text: String(titleById.get(cid) || t.btnCourse), miniPath: coursePath(cid), legacyPath: `/course/${cid}`, src: "bot_dars", webhookOn: __studentMiniAppEnabled?.on === true, magicLink: (p) => createMagicLink(admin, profile.id, "deeplink_course", p) })]);
    }
    await sendStudentWatchMessage(admin, chatId, t.coursePage, buttons);
    return;
  }

  // 📸 /instagram: set the Instagram username from the bot (ig-handle.ts). Never under impersonation (a write).
  if (cmd === "/instagram" || cmd === "/ig") {
    if (effectivePersona) { await sendMessage(chatId, igCopy(locale).readOnly); return; }
    await startIgFlow(admin, chatId, tgId, profile.id, locale, igDeps());
    return;
  }

  if (cmd === "/profil" || cmd === "/profile") {
    console.time(`bot:profile:${profile.id}`);
    // Teachers/admins get the mentor card with per-group stats + group switching;
    // students (incl. student impersonation) get the student profile card.
    const persona = effectivePersona || realPersona;
    if (persona === "teacher" || persona === "admin") {
      const { text, keyboard } = await buildTeacherProfileCard(admin, profile.id, locale, null, { chatId, readOnly: !!effectivePersona });
      await sendTeacherCard(admin, chatId, text, keyboard);
    } else {
      const { text } = await buildProfileCard(admin, profile.id, locale);
      await sendStudentWatchMessage(admin, chatId, text, await profileViewRows(admin, chatId, profile.id, locale, "card"));
    }
    console.timeEnd(`bot:profile:${profile.id}`);
    return;
  }

  if (cmd === "/galaba" || cmd === "/streak") {
    console.time(`bot:stats:${profile.id}`);
    const cacheKey = `stats:${profile.id}:${locale}`;
    let text = cacheGet(cacheKey);
    if (!text) { text = await buildStatsMessage(admin, profile.id, locale); cacheSet(cacheKey, text); }
    const url = await createMagicLink(admin, profile.id, "login", "/dashboard");
    await sendMessage(chatId, text, { inline_keyboard: [[{ text: t.btnSiteOpen, url }]] });
    await sendKeyboardHint(chatId, locale);
    console.timeEnd(`bot:stats:${profile.id}`);
    // One-time "confirm your name" prompt — real students only, not while impersonating.
    try {
      if (realPersona === "student" && !effectivePersona) {
        const { data: np } = await admin
          .from("profiles")
          .select("name_confirmed_at, name_prompt_last_at")
          .eq("id", profile.id)
          .maybeSingle();
        if (np && !np.name_confirmed_at) {
          const lastP = np.name_prompt_last_at ? new Date(np.name_prompt_last_at).getTime() : 0;
          if (Date.now() - lastP > 3 * 86400_000) {
            await admin.from("profiles").update({ name_prompt_last_at: new Date().toISOString() }).eq("id", profile.id);
            const disp = csvEscapeHtml(`${profile.name || ""} ${profile.last_name || ""}`.trim() || "—");
            await sendMessage(chatId, t.namePrompt(disp), { inline_keyboard: [[
              { text: t.nameBtnOk, callback_data: "name:ok" },
              { text: t.nameBtnEdit, callback_data: "name:edit" },
            ], [
              { text: t.nameBtnLater, callback_data: "name:later" },
            ]] });
          }
        }
      }
    } catch (_e) { /* best-effort */ }
    return;
  }

  if (cmd === "/vazifalar" || cmd === "/homework") {
    console.time(`bot:hw:${profile.id}`);
    // No cache: message contains personalized inline submit buttons.
    const { text, keyboard } = await buildHomeworkMessage(admin, profile.id, locale);
    const url = await createMagicLink(admin, profile.id, "login", "/dashboard");
    const submitRows = keyboard?.inline_keyboard || [];
    const inline_keyboard = [...submitRows, [{ text: t.btnHwSite, url }]];
    await sendMessage(chatId, text, { inline_keyboard });
    console.timeEnd(`bot:hw:${profile.id}`);
    return;
  }

  if (cmd === "/sertifikat") {
    const s = await computeStats(admin, profile.id);
    if (s.pct >= 100) {
      await sendWithKeyboard(chatId, t.certReady, locale);
    } else {
      await sendWithKeyboard(chatId, t.certNotYet, locale);
    }
    return;
  }

  if (cmd === "/yordam") {
    // 🆘 support inside the bot (support.ts, 2026-10-06): describe the problem → the admins get it → the answer
    // comes back here. (The old reply only showed a link when TELEGRAM_SUPPORT_HANDLE was set — it never was.)
    await startSupport(admin, chatId, tgId, profile.id, locale, supportDeps(admin));
    return;
  }

  // 🎁 Bonus darslar (paid students only) and 📣 Kurs Telegrami (every student) — links-menu.ts. Reply-keyboard only:
  // not in the slash-command menu (bot-commands.ts), but typing /bonus or /kanal works too.
  if (cmd === "/bonus" || cmd === "/kanal") {
    // student buttons: a teacher / admin typing them (not impersonating a student) keeps their own keyboard
    if ((effectivePersona ?? realPersona) !== "student") {
      const staff = (effectivePersona ?? realPersona) as Persona;
      await sendWithKeyboard(chatId, LINKS_COPY[locale].studentsOnly, locale, false, staff);
      return;
    }
    if (cmd === "/bonus") await handleBonusCommand(admin, chatId, profile, locale);
    else await handleKanalCommand(admin, chatId, profile, locale);
    return;
  }

  if (cmd === "/til") {
    await sendMessage(chatId, t.chooseLang, {
      inline_keyboard: [
        [
          { text: "🇺🇿 O'zbek", callback_data: "setlang:uz" },
          { text: "🇷🇺 Русский", callback_data: "setlang:ru" },
          { text: "🇬🇧 English", callback_data: "setlang:en" },
        ],
      ],
    });
    return;
  }

  if (cmd === "/sozlamalar" || cmd === "/settings") {
    await renderSettings(admin, chatId, profile.id, locale);
    return;
  }
}

function settingsKeyboard(locale: Locale, prefs: { notifications_enabled: boolean; reminder_time: string; timezone: string }) {
  const t = T[locale];
  const time = (prefs.reminder_time || "20:00:00").slice(0, 5);
  const tz = prefs.timezone || "Asia/Tashkent";
  return {
    inline_keyboard: [
      // The button carries the state it sets (bot-settings.ts bellCallback / parseBellTarget), not "toggle".
      [{ text: t.settingsBell(prefs.notifications_enabled), callback_data: bellCallback(prefs.notifications_enabled) }],
      [{ text: t.settingsTime(time), callback_data: "settings:pick_time" }],
      [{ text: t.settingsTz(tz), callback_data: "settings:pick_tz" }],
      [{ text: t.settingsDisableAll, callback_data: "settings:disable_all" }],
    ],
  };
}

async function renderSettings(admin: any, chatId: number, userId: string, locale: Locale) {
  const { data: prefs } = await admin
    .from("profiles")
    .select("notifications_enabled, reminder_time, timezone")
    .eq("id", userId)
    .maybeSingle();
  const t = T[locale];
  await sendMessage(chatId, t.settingsTitle, settingsKeyboard(locale, prefs || { notifications_enabled: true, reminder_time: "20:00:00", timezone: "Asia/Tashkent" }));
}

// =================== HOMEWORK SUBMISSION (BOT-FIRST) ===================

// Parse a Telegram topic URL like:
//   https://t.me/c/2123456789/15           → { chatId: -1002123456789, threadId: 15 }
//   https://t.me/c/2123456789/15/42        → same (extra is message id, ignored)
// Returns null if it can't parse a private (c/) supergroup topic URL.
function parseTopicUrl(url: string): { chatId: number; threadId: number } | null {
  try {
    const m = (url || "").match(/^https:\/\/t\.me\/c\/(\d+)\/(\d+)(?:\/\d+)?/);
    if (!m) return null;
    const stripped = m[1];
    const threadId = parseInt(m[2], 10);
    if (!Number.isFinite(threadId)) return null;
    // Telegram supergroup chat ids are -100 + the public id
    const chatId = -1 * Number("100" + stripped);
    return { chatId, threadId };
  } catch {
    return null;
  }
}

// Resolve the submission topic URL for a (group, module) pair.
// Per-module override in `group_module_topics` wins; otherwise fall back to
// the group's shared `homework_topic_url` (Admin → Groups setting).
async function resolveModuleTopicUrl(
  admin: any,
  groupId: string | null | undefined,
  moduleId: string,
): Promise<{ url: string | null; source: "per_module" | "shared" | null }> {
  if (!groupId) return { url: null, source: null };
  try {
    const { data: gmt } = await admin
      .from("group_module_topics")
      .select("telegram_topic_url")
      .eq("group_id", groupId).eq("module_id", moduleId)
      .maybeSingle();
    if (gmt?.telegram_topic_url) return { url: gmt.telegram_topic_url, source: "per_module" };
  } catch (_e) { /* fall through */ }
  try {
    const { data: g } = await admin
      .from("groups")
      .select("homework_topic_url")
      .eq("id", groupId)
      .maybeSingle();
    if (g?.homework_topic_url) return { url: g.homework_topic_url, source: "shared" };
  } catch (_e) { /* noop */ }
  return { url: null, source: null };
}



// Build a re-openable link to a specific message inside a private supergroup topic.
function buildMessageLink(chatId: number, threadId: number, messageId: number): string {
  // chatId is -100xxxxxxxxxx → strip -100 → xxxxxxxxxx
  const s = String(chatId).replace(/^-100/, "");
  return `https://t.me/c/${s}/${threadId}/${messageId}`;
}

async function setMessageReaction(chatId: number, messageId: number, emoji = "✅") {
  try {
    await tgApi("setMessageReaction", {
      chat_id: chatId,
      message_id: messageId,
      reaction: [{ type: "emoji", emoji }],
      is_big: false,
    });
  } catch (_e) { /* best-effort */ }
}

// PR-1: the course a student's homework must belong to = the course of their CURRENT GROUP, published or not:
// the group decides which topic the work goes to and which teachers get it. (getCourseIdsForUser drops an
// unpublished group course, which would refuse every task of a finished course whose students still post
// late work.) Only a student with no group, or a course-less group, falls back to the /vazifalar scope.
// Multi-course (PR 3a): the main group's course ∪ every SECONDARY course (student_course_groups), published or not
// for the same reason (multi-course.ts taskScopeIds). Any other course is still a previous course, refused as before.
async function currentCourseScope(admin: any, userId: string): Promise<string[]> {
  try {
    if ((await loadSecondaryCourseGroups(admin, userId)).length) {
      const ids = taskScopeIds(await loadStudentCourseGroups(admin, userId));
      if (ids.length) return ids;
    } else {
      // single-course student: exactly the pre-multi-course read
      const { data: p } = await admin.from("profiles").select("group_id, groups:group_id(course_id)").eq("id", userId).maybeSingle();
      const c = (p as any)?.groups?.course_id;
      if (c) return [c];
    }
  } catch (_e) { /* fall back */ }
  return await getCourseIdsForUser(admin, userId);
}

// PR-1: the one previous-course check behind every student homework button (hw:mod, hw:start, hw:resub_ask,
// hw:resub_yes) and the intent they open. Refuses only a PROVEN mismatch with currentCourseScope: a friendly
// sentence in the student's language, never an error, and one DB-visible admin_actions row
// ('stale_course_button_refused'). true = refused, stop.
// CLOSED COURSES (2026-12-03) come first: a task of an unpublished course (5.0, 6.0) is refused with the closed-course
// sentence and an admin_actions 'homework_refused_course_closed' row (course-closed-bot.ts refuseClosedTask), whether or
// not the student has moved on. It is the permanent reason, so it wins over the previous-course one.
async function refuseOtherCourseTask(
  admin: any, chatId: number | null, userId: string, locale: Locale, path: OtherCoursePath,
  ref: { moduleId?: string | null; assignmentId?: string | null },
  record = true, // false under admin impersonation (read-only view): an expected result, not a student's tap
): Promise<boolean> {
  if (path !== "intent" && path !== "thm:mod" &&
    await refuseClosedTask(closedDeps(admin), { chatId, userId, lang: locale, path, ref, record })) return true;
  const mismatch = await otherCourseTask(admin, userId, ref, (uid) => currentCourseScope(admin, uid));
  if (!mismatch) return false;
  if (record) {
    await recordOtherCourseRefused(admin, path, userId, mismatch, {
      module_id: ref.moduleId ?? null, assignment_id: ref.assignmentId ?? null,
    });
  }
  if (chatId) {
    try { await sendMessage(chatId, (T[locale] as any).hwOtherCourseTask); } catch (_e) { /* best-effort */ }
  }
  console.log("hw:other-course-refused", JSON.stringify({ path, user_id: userId, ...ref, task_course_id: mismatch.taskCourseId }));
  return true;
}

// Student tapped "📤 Topshirish" in /vazifalar — open intent and point to topic.
async function startHomeworkIntent(
  admin: any, chatId: number, profile: any, locale: Locale, assignmentId: string,
  path: OtherCoursePath = "hw:start",
) {
  const t = T[locale] as any;

  // 1. Load assignment + module
  const { data: a } = await admin
    .from("homework_assignments")
    .select("id, title, max_score, task_number, sap_number, parent_id, module_id, modules(id, title, position, course_id)")
    .eq("id", assignmentId)
    .maybeSingle();
  if (!a) { await sendMessage(chatId, t.gradeNotFound); return; }

  // 1a. Course guard (PR-1): an old /vazifalar list or grade card can name a task of the student's PREVIOUS
  // course. Its intent would point at the CURRENT group's topic (resolveModuleTopicUrl falls back to it), so
  // the next post there would be filed onto the old course's task and sent to the new group's teachers.
  if (await refuseOtherCourseTask(admin, chatId, profile.id, locale, path, { moduleId: a.module_id, assignmentId })) return;

  // 1b. Tier gate (Phase 2): block opening an intent for a module beyond the student's tier.
  if (await isModuleBlocked(admin, profile.id, a.module_id)) { await sendMessage(chatId, tierLockedMsg(locale)); return; }

  // 2. Already graded? Block — unless the score is stale (student already started a resubmission).
  const { data: existing } = await admin
    .from("homework_submissions")
    .select("id, score, score_is_stale")
    .eq("user_id", profile.id).eq("assignment_id", assignmentId)
    .maybeSingle();
  if (existing && existing.score != null && !existing.score_is_stale) {
    await sendMessage(chatId, t.hwIntentAlreadyScored);
    return;
  }

  // 3. Resolve student group + topic (per-module override → group shared topic). Multi-course (PR 3a): the group of
  // the TASK's course — a secondary course's group for its tasks, else profiles.group_id exactly as before.
  let intentGroupId: string | null = profile.group_id ?? null;
  try {
    const secondary = await loadSecondaryCourseGroups(admin, profile.id);   // one read; none = as before
    if (secondary.length) {
      const sc: StudentCourseGroups = { main: profile.group_id ? { group_id: profile.group_id, course_id: null, published: true } : null, secondary };
      intentGroupId = groupForTaskCourse((a as any).modules?.course_id ?? null, sc) ?? intentGroupId;
    }
  } catch (_e) { /* the main group, as before */ }
  if (!intentGroupId) { await sendMessage(chatId, t.hwIntentNoGroup); return; }
  const { url: topicUrl } = await resolveModuleTopicUrl(admin, intentGroupId, a.module_id);
  if (!topicUrl) { await sendMessage(chatId, t.hwIntentNoTopic); return; }

  const parsed = parseTopicUrl(topicUrl);
  if (!parsed) { await sendMessage(chatId, t.hwIntentNoTopic); return; }


  // 4. Upsert intent (10 min TTL). submission_id is EXPLICITLY reset: a revived intent used to
  // inherit the previous post's submission_id, so a 🔁-resubmission post silently APPENDED to the
  // stale-scored row — no attempt bump, no score reset, no teacher DM (adversarial-review HIGH-2).
  // An explicit Topshirish must always start a fresh attempt.
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
  await admin.from("bot_homework_intents").upsert({
    user_id: profile.id,
    assignment_id: assignmentId,
    module_id: a.module_id,
    group_id: intentGroupId,
    telegram_chat_id: parsed.chatId,
    telegram_thread_id: parsed.threadId,
    submission_id: null,
    expires_at: expiresAt,
    created_at: new Date().toISOString(),
  }, { onConflict: "user_id,assignment_id" });

  const mn = (a.modules?.position ?? 0) + 1;
  const tn = displayStepNumber(a); // SAP sub-step → its sap_number ("Vazifa 1/2/3"), not the parent's task_number
  await sendMessage(chatId, t.hwIntentReady(mn, tn), {
    inline_keyboard: [[{ text: t.hwIntentBtnGoTopic, url: topicUrl }]],
  });
}

// v3.14.33: resolve group from supergroup chat_id by trying multiple URL patterns.
// Returns { groupId, pattern } or null. Bug fix: groups.telegram_group_url stores
// invite links like https://t.me/+abc, NOT /c/{id}/ links. So we have to look at
// group_module_topics.telegram_topic_url which DOES contain /c/{stripped}/{thread}.
async function resolveGroupFromChatId(
  admin: any,
  chatId: number,
): Promise<{ groupId: string | null; pattern: string }> {
  const stripped = String(chatId).replace(/^-100/, "");
  const needle = `/c/${stripped}/`;

  // Pattern 1: group_module_topics.telegram_topic_url contains /c/{stripped}/
  try {
    const { data: gmt } = await admin
      .from("group_module_topics")
      .select("group_id")
      .ilike("telegram_topic_url", `%${needle}%`)
      .limit(1);
    if (gmt?.[0]?.group_id) return { groupId: gmt[0].group_id, pattern: "gmt_topic_url" };
  } catch (_e) { /* noop */ }

  // Pattern 1b: groups.homework_topic_url contains /c/{stripped}/ (shared topic config)
  try {
    const { data: gh } = await admin
      .from("groups")
      .select("id")
      .ilike("homework_topic_url", `%${needle}%`)
      .limit(1);
    if (gh?.[0]?.id) return { groupId: gh[0].id, pattern: "group_homework_topic_url" };
  } catch (_e) { /* noop */ }

  // Pattern 2: groups.telegram_group_url contains /c/{stripped}/ (legacy/manual)

  try {
    const { data: g2 } = await admin
      .from("groups")
      .select("id")
      .ilike("telegram_group_url", `%${needle}%`)
      .limit(1);
    if (g2?.[0]?.id) return { groupId: g2[0].id, pattern: "group_url_c" };
  } catch (_e) { /* noop */ }

  // Pattern 3: groups.telegram_group_url contains raw chat_id
  try {
    const { data: g3 } = await admin
      .from("groups")
      .select("id")
      .ilike("telegram_group_url", `%${chatId}%`)
      .limit(1);
    if (g3?.[0]?.id) return { groupId: g3[0].id, pattern: "group_url_raw" };
  } catch (_e) { /* noop */ }

  return { groupId: null, pattern: "none" };
}

// v3.14.33: log every incoming update to webhook_inbox. Best-effort.
async function logWebhookInbox(admin: any, update: any): Promise<number | null> {
  try {
    const m = update.message || update.channel_post || update.edited_message || update.callback_query?.message;
    const cb = update.callback_query;
    let updateType = "unknown";
    if (update.message) updateType = "message";
    else if (update.edited_message) updateType = "edited_message";
    else if (update.channel_post) updateType = "channel_post";
    else if (update.callback_query) updateType = "callback_query";
    const fromUser = update.callback_query?.from || update.message?.from || update.channel_post?.from || update.edited_message?.from;
    const text = update.message?.text || update.message?.caption || update.channel_post?.text || cb?.data || "";
    const { data, error } = await admin.from("webhook_inbox").insert({
      update_type: updateType,
      chat_id: m?.chat?.id ?? null,
      chat_type: m?.chat?.type ?? null,
      chat_title: m?.chat?.title ?? null,
      message_thread_id: m?.message_thread_id ?? null,
      message_id: m?.message_id ?? null,
      from_user_id: fromUser?.id ?? null,
      from_username: fromUser?.username ?? null,
      text_preview: clip(String(text), 200),
      raw_update: update,
      resolution: null,
    }).select("id").maybeSingle();
    if (error) { console.error("webhook_inbox insert err", error); return null; }
    return data?.id ?? null;
  } catch (e) {
    console.error("logWebhookInbox failed", e);
    return null;
  }
}

async function updateInboxResolution(admin: any, inboxId: number | null, patch: Record<string, any>) {
  if (!inboxId) return;
  try {
    // Merge with existing resolution
    const { data: row } = await admin.from("webhook_inbox").select("resolution").eq("id", inboxId).maybeSingle();
    const merged = { ...(row?.resolution || {}), ...patch };
    await admin.from("webhook_inbox").update({ resolution: merged }).eq("id", inboxId);
  } catch (e) { console.error("updateInboxResolution failed", e); }
}

// Group/supergroup post inside a topic — try to attach it to a pending intent.
// v3.14.29: persist topic message event for teacher statistics. Best-effort, never throws.
async function recordGroupMessageEvent(admin: any, msg: any) {
  const chatType = msg.chat?.type;
  if (chatType !== "supergroup" && chatType !== "group") return;
  const chatId: number = msg.chat?.id;
  // v2: teachers answer ANONYMOUSLY ("as the group"). Telegram delivers those via GroupAnonymousBot
  // with sender_chat == the group itself, so the is_bot guard below was silently dropping EVERY
  // anonymous teacher answer. Detect anonymous-admin and keep it; all other bot messages still drop.
  const isAnonAdmin: boolean = !!(msg.sender_chat && chatId && msg.sender_chat.id === chatId);
  if (!isAnonAdmin && (!msg.from || msg.from.is_bot)) return;
  // capture ALL group messages, not only topic threads (General/main chat has no message_thread_id).
  const threadId: number | null = msg.message_thread_id ?? null;
  const messageId: number = msg.message_id;
  const tgUserId: number | null = msg.from?.id ?? null;
  const authorSignature: string | null = msg.author_signature ?? null;
  if (!chatId || !messageId) return;

  // v3.14.33: use multi-pattern resolver (groups.telegram_group_url is invite-link only)
  const { groupId } = await resolveGroupFromChatId(admin, chatId);
  if (!groupId) return; // unknown group, skip

  // Resolve module via topic mapping (only for topic messages; General/main chat has no thread)
  let moduleId: string | null = null;
  if (threadId != null) {
    const { data: topicRow } = await admin
      .from("group_module_topics")
      .select("module_id")
      .eq("group_id", groupId)
      .eq("telegram_topic_id", threadId)
      .maybeSingle();
    moduleId = topicRow?.module_id || null;
  }

  // Resolve profile. Anonymous admin = the group's staff answering → attribute to the group's teacher.
  let profileId: string | null = null;
  if (isAnonAdmin) {
    const { data: gRow } = await admin.from("groups").select("teacher_id").eq("id", groupId).maybeSingle();
    profileId = (gRow as any)?.teacher_id ?? null;
  } else {
    const tgUsername = (msg.from?.username || "").toLowerCase();
    const byId = tgUserId != null ? await findProfileByTelegramId(admin, tgUserId) : null;
    if (byId) profileId = byId.id;
    else if (tgUsername) {
      const byU = await findProfileByUsername(admin, tgUsername);
      if (byU) profileId = byU.id;
    }
  }

  // v2 teacher-stats signals: identify questions DIRECTED at the group's teacher (reply / @tag /
  // "ustoz") so we can measure if/when they're answered. Best-effort, never throws.
  // Telegram marks EVERY message posted in a forum topic as a reply to that topic's creation service
  // message. That is not a reply to a person, and storing it as one is what let an ordinary post look
  // like "helping a peer": the community XP engine credits reply_to_user_id with +3, so whoever created
  // the topic would collect a point from every classmate who posts in it, every day.
  // 61,911 such rows already exist. Nothing has been minted from them only because the two accounts
  // that have ever created a topic here are an admin (excluded as staff) and GroupAnonymousBot (no
  // profile). That is an accident of who taps "create topic", not a rule — and it stops protecting us
  // the first time a student, an assistant or an unroled co-teacher creates one in a 6.0 group.
  // Both fields are dropped together so the row cannot resolve to a peer downstream.
  const _implicitTopicReply = !!msg.reply_to_message?.forum_topic_created;
  const replyMsgId = _implicitTopicReply ? null : (msg.reply_to_message?.message_id ?? null);
  const replyUserId = _implicitTopicReply ? null : (msg.reply_to_message?.from?.id ?? null);
  const _txt = ((msg.text || msg.caption || "") + "").toLowerCase();
  // "Ustoz" (teacher) is how a student opens a question to their teacher — but they type it in Latin
  // OR Cyrillic, and many tag it #savol ("question") instead. A Latin-only substring match silently
  // denied the community question point to everyone writing in Cyrillic: over 90 days, 525 messages
  // from 88 distinct students matched устоз/савол/#savol with no Latin "ustoz" anywhere, and earned
  // nothing. Measured effect of this fix over 30 days: 51 extra student-days across 21 students
  // (~+102 XP/month against a ~99,000 XP base) — a fairness correction, not a generosity change.
  // Deliberately NOT matching bare Latin "savol": 776 messages contain it, far beyond the measured
  // question population, so it would broaden the rule into territory nobody has checked.
  const hasUstoz = /ustoz|устоз|савол|#savol/.test(_txt);
  let mentionsTeacher = false;
  const _ents = [...(msg.entities || []), ...(msg.caption_entities || [])]
    .filter((e: any) => e.type === "mention" || e.type === "text_mention");
  if (_ents.length) {
    try {
      const { data: _g } = await admin.from("groups").select("teacher_id").eq("id", groupId).maybeSingle();
      const _tid = (_g as any)?.teacher_id;
      if (_tid) {
        const { data: _tp } = await admin.from("profiles").select("telegram_id, telegram_username").eq("id", _tid).maybeSingle();
        const _ttg = (_tp as any)?.telegram_id != null ? Number((_tp as any).telegram_id) : null;
        const _tuser = ((_tp as any)?.telegram_username || "").toLowerCase();
        const _full = msg.text || msg.caption || "";
        for (const e of _ents) {
          if (e.type === "text_mention" && e.user?.id && _ttg != null && Number(e.user.id) === _ttg) { mentionsTeacher = true; break; }
          if (e.type === "mention" && _tuser) {
            const mu = String(_full).slice(e.offset, e.offset + e.length).replace(/^@/, "").toLowerCase();
            if (mu === _tuser) { mentionsTeacher = true; break; }
          }
        }
      }
    } catch (_e) { /* best-effort */ }
  }

  await admin
    .from("group_message_events")
    .upsert({
      group_id: groupId,
      module_id: moduleId,
      profile_id: profileId,
      telegram_user_id: tgUserId,
      telegram_chat_id: chatId,
      telegram_message_id: messageId,
      telegram_thread_id: threadId,
      sent_at: msg.date ? new Date(msg.date * 1000).toISOString() : new Date().toISOString(),
      reply_to_message_id: replyMsgId,
      reply_to_user_id: replyUserId,
      mentions_teacher: mentionsTeacher,
      has_ustoz: hasUstoz,
      is_anon_admin: isAnonAdmin,
      author_signature: authorSignature,
    }, { onConflict: "telegram_chat_id,telegram_message_id" });
}

// v3.14.40: Resolve an active leaf assignment for a sender posting in a homework topic.
// Used when a student posts without an explicit /vazifalar → 📤 Topshirish intent.
// Strict per-sender: each call resolves the next un-graded leaf for THIS profile only.
// PR-1: the post's CHAT is part of the match (capture-guard.ts findOwnHomeworkTopic): a thread number that
// equals this group's topic number in another chat resolves to nothing. `own` lets a caller that already
// matched the topic skip the second read.
async function resolveAssignmentForTopic(
  admin: any,
  group: {
    id: string; course_id: string | null; homework_topic_id: number | null;
    homework_topic_url: string | null; telegram_group_url?: string | null;
  },
  chatId: number,
  threadId: number,
  profileId: string,
  own?: OwnHomeworkTopic | null,
  pickedModuleId?: string | null, // the module the student tapped in the picker (the sweep passes it)
): Promise<{ moduleId: string; assignment: any; resolvedVia: "shared_topic" | "group_module_topic"; pickHonorable?: boolean } | null> {
  const topic = own ?? await findOwnHomeworkTopic(admin, group, chatId, threadId);
  if (!topic) return null;
  // Path A: shared-topic mode (groups.homework_topic_id matches the thread, in the group's chat).
  if (topic.via === "shared") {
    if (!group.course_id) return null;
    const { data: mods } = await admin.from("modules").select("id, position").eq("course_id", group.course_id).order("position");
    const modIds = ((mods as any[]) || []).map((m: any) => m.id);
    if (!modIds.length) return null;
    const { data: courseAsgs } = await admin
      .from("homework_assignments")
      .select("id, title, task_number, sap_number, max_score, module_id, parent_id, is_active, created_at, due_days_after_module_unlock")
      .in("module_id", modIds)
      .eq("is_active", true)
      .order("created_at", { ascending: false });
    const leaves = computeLeaves((courseAsgs || []) as any);
    if (!leaves.length) return null;
    const leafIds = leaves.map((l: any) => l.id);
    const { data: existingSubs } = await admin
      .from("homework_submissions")
      .select("assignment_id, score")
      .eq("user_id", profileId)
      .in("assignment_id", leafIds);
    // SMARTER AUTO-TAG (v3.14.42): a bare post used to attach to the FIRST un-submitted leaf of
    // the whole course, so anyone not submitting strictly in order got "Module 1 · Task 1".
    // Bias the guess to the student's CURRENT module — where they most recently watched a lesson
    // or submitted homework — then its successor (just-finished-a-module case). If neither has an
    // open task (or the student has no history), fall back to exactly the old global behavior.
    // TIER-AWARE (2026-10-03): only modules the student can open are guessed (chooseGuessLeaf). A read
    // failure leaves the set empty, i.e. the old untiered guess, and finalize's tier gate still applies.
    let blocked = new Set<string>();
    try { blocked = await getBlockedModuleIds(admin, profileId); } catch (e) { console.error("hw:group:blocked-read-err", String(e)); }
    let currentModuleId: string | null = null;
    try {
      const [lpRes, hwRes] = await Promise.all([
        admin.from("lesson_progress")
          .select("updated_at, lessons!inner(module_id)")
          .eq("user_id", profileId).in("lessons.module_id", modIds)
          .order("updated_at", { ascending: false }).limit(1),
        admin.from("homework_submissions")
          .select("submitted_at, homework_assignments!inner(module_id)")
          .eq("user_id", profileId).in("homework_assignments.module_id", modIds)
          .order("submitted_at", { ascending: false }).limit(1),
      ]);
      const lp = (lpRes.data || [])[0] as any;
      const hw = (hwRes.data || [])[0] as any;
      const lpTs = lp?.updated_at ? Date.parse(lp.updated_at) : 0;
      const hwTs = hw?.submitted_at ? Date.parse(hw.submitted_at) : 0;
      currentModuleId =
        lpTs || hwTs
          ? (lpTs >= hwTs ? (lp?.lessons?.module_id ?? null) : (hw?.homework_assignments?.module_id ?? null))
          : null;
    } catch (e) {
      console.error("hw:group:smart-tag-err", String(e)); // heuristic is best-effort — never block capture
    }
    const asg: any = chooseGuessLeaf({
      leaves: leaves as any, moduleOrder: modIds, blocked, subs: (existingSubs || []) as any, currentModuleId, pickedModuleId,
    });
    if (!asg) return null;
    console.log("hw:group:smart-tag", JSON.stringify({ profile_id: profileId, module_id: asg.module_id, assignment_id: asg.id, current: currentModuleId, blocked: blocked.size }));
    return { moduleId: asg.module_id, assignment: asg, resolvedVia: "shared_topic", pickHonorable: pickIsHonorable(leaves as any, blocked, pickedModuleId, (existingSubs || []) as any) };
  }
  // Path B: legacy per-module topic mapping (matched in the topic's own chat by findOwnHomeworkTopic).
  const moduleId = topic.moduleId;
  const { data: allAssignsForModule } = await admin
    .from("homework_assignments")
    .select("id, title, task_number, sap_number, max_score, module_id, parent_id, is_active, created_at, due_days_after_module_unlock")
    .eq("module_id", moduleId)
    .eq("is_active", true);
  const leaves = computeLeaves(((allAssignsForModule || []) as any));
  if (!leaves.length) return null;
  const leafIds = leaves.map((l: any) => l.id);
  const { data: existingSubs } = await admin
    .from("homework_submissions")
    .select("assignment_id, score")
    .eq("user_id", profileId)
    .in("assignment_id", leafIds);
  const asg =
    pickNextLeaf(leaves as any, (existingSubs || []) as any) ||
    [...leaves].sort((a: any, b: any) => String(b.created_at || "").localeCompare(String(a.created_at || "")))[0];
  if (!asg) return null;
  return { moduleId, assignment: asg, resolvedVia: "group_module_topic" };
}

// v3.14.41: Teacher-DM dedupe is now enforced inside notifyTeachersOfSubmission
// by message_url (per-submission), so resubmissions always notify.

// ---------------- In-group picker ("ask, then guess") ----------------
// Picker mode holds a media post in hw_pending_posts and asks the student in-thread
// (inline buttons work in groups for ANY member — no bot Start needed, unlike DMs,
// which only ~30% of students can receive). On pick → real submission for the chosen
// task. No pick in ~10 min → the smart auto-tag fallback files it anyway (sweep below),
// so work is NEVER lost. Explicit /vazifalar intents bypass the picker entirely.

// The sweep's second ask stays open this long; a "not filed" note stays in the thread this long.
const AUTO_ASK_MS = 15 * 60_000;
const NOT_FILED_NOTE_MS = 6 * 3600_000;

// "M1 · V2" for one assignment (the same label the picker and receipts use).
async function assignmentLabel(admin: any, assignmentId: string): Promise<string> {
  const { data: a } = await admin.from("homework_assignments")
    .select("task_number, sap_number, parent_id, modules:module_id(position)").eq("id", assignmentId).maybeSingle();
  return `M${(((a as any)?.modules?.position ?? 0) as number) + 1} · V${a ? displayStepNumber(a as any) : 1}`;
}

// Put a short note on the student's post: edit the picker if it is still there, else reply to the post.
// The message id is kept on the row so the done-row pass removes the note after its expires_at.
async function showNotFiledNote(admin: any, pending: any, text: string): Promise<void> {
  const chatId = Number(pending.telegram_chat_id);
  try {
    if (pending.picker_message_id) {
      const r = await tgApi("editMessageText", {
        chat_id: chatId, message_id: Number(pending.picker_message_id), text, parse_mode: "HTML", disable_web_page_preview: true,
      });
      const b: any = await r.json().catch(() => null);
      if (r.ok && b?.ok) return;
    }
    const r = await tgApi("sendMessage", {
      chat_id: chatId, message_thread_id: Number(pending.telegram_thread_id), reply_to_message_id: Number(pending.first_message_id),
      allow_sending_without_reply: true, text, parse_mode: "HTML", disable_web_page_preview: true,
    });
    const b: any = await r.json().catch(() => null);
    const mid = b?.result?.message_id;
    await admin.from("hw_pending_posts").update({ picker_message_id: mid ?? null }).eq("id", pending.id);
    if (!mid) console.log("pk:not-filed-note-unsent", JSON.stringify({ pending_id: pending.id, desc: b?.description ?? r.status }));
  } catch (e) { console.error("pk:not-filed-note-err", String(e)); /* the skip row is the record */ }
}

// The sweep's guess hit a GRADED task: keep the post pending for AUTO_ASK_MS and ask, in the thread,
// whether it is a new version. The buttons are the picker's own (hwpk:<id>:r:<mod>:<leaf> = the
// resubmit confirmation, hwpk:<id>:back = the module list), so a tap goes through the normal pick path.
// false = could not ask (the caller consumes the post with a note instead).
async function askResubmitOnce(admin: any, pending: any, assignmentId: string, moduleId: string, score: number, t: any): Promise<boolean> {
  let claimedAsk = false;
  try {
    const { data: mods } = await admin.from("modules").select("id, position").eq("course_id", pending.course_id).order("position");
    const ordered = (mods || []) as any[];
    const mi = ordered.findIndex((m: any) => m.id === moduleId);
    if (mi < 0) return false;
    // Same query as the picker's task step, so the leaf index resolves to the same task on the tap.
    const { data: asgs } = await admin.from("homework_assignments")
      .select("id, title, task_number, sap_number, parent_id, is_active, created_at, max_score")
      .eq("module_id", moduleId).eq("is_active", true);
    const leaves = computeLeaves((asgs || []) as any) as any[];
    const li = leaves.findIndex((l: any) => l.id === assignmentId);
    if (li < 0) return false;
    const now = Date.now();
    // Claim the second ask (reminder_at too, so the reminder backstop leaves it alone). A missing column
    // (the seconds between the function deploy and its migration) errors here and falls back to the note.
    const { data: claimed, error } = await admin.from("hw_pending_posts")
      .update({ auto_asked_at: new Date(now).toISOString(), expires_at: new Date(now + AUTO_ASK_MS).toISOString(), reminder_at: new Date(now).toISOString() })
      .eq("id", pending.id).eq("state", "pending").is("auto_asked_at", null).select("id");
    if (error || !claimed || !claimed.length) return false;
    claimedAsk = true;
    const lbl = `M${(ordered[mi].position ?? 0) + 1} · V${displayStepNumber(leaves[li])}`;
    const text = t.pkAutoResubAsk(lbl, score, (leaves[li].max_score ?? 10) as number);
    const kb = [
      [{ text: t.pkResubYes, callback_data: `hwpk:${pending.id}:r:${mi}:${li}` }],
      [{ text: t.pkPickOther, callback_data: `hwpk:${pending.id}:back` }],
    ];
    const chatId = Number(pending.telegram_chat_id);
    let shown = false;
    if (pending.picker_message_id) {
      const r = await tgApi("editMessageText", {
        chat_id: chatId, message_id: Number(pending.picker_message_id), text, parse_mode: "HTML",
        disable_web_page_preview: true, reply_markup: { inline_keyboard: kb },
      });
      const b: any = await r.json().catch(() => null);
      shown = !!(r.ok && b?.ok);
    }
    if (!shown) {
      const r = await tgApi("sendMessage", {
        chat_id: chatId, message_thread_id: Number(pending.telegram_thread_id), reply_to_message_id: Number(pending.first_message_id),
        allow_sending_without_reply: true, text, parse_mode: "HTML", disable_web_page_preview: true,
        reply_markup: { inline_keyboard: kb },
      });
      const b: any = await r.json().catch(() => null);
      if (b?.result?.message_id) {
        await admin.from("hw_pending_posts").update({ picker_message_id: b.result.message_id }).eq("id", pending.id);
      } else {
        console.log("pk:auto-ask-unsent", JSON.stringify({ pending_id: pending.id, desc: b?.description ?? r.status }));
      }
    }
    console.log("pk:auto-ask", JSON.stringify({ pending_id: pending.id, assignment_id: assignmentId }));
    return true; // claimed: even if the message failed, the next expiry consumes it with a note
  } catch (e) {
    console.error("pk:auto-ask-err", String(e));
    return claimedAsk; // once claimed the row is the ask's; its next expiry consumes it with a note
  }
}

// Turn a pending post into a real submission (shared by the pick tap and the expiry sweep).
async function finalizePendingPost(
  admin: any,
  pending: any,
  assignmentId: string,
  moduleId: string,
  guessed: boolean,
  // "fresh": no prior work expected. "append": add these files to the existing ungraded
  // submission. "replace": full resubmission (attempt bump, score reset) — ONLY after the
  // student explicitly confirmed. Back-to-back different-homework posts each get their own
  // picker (the old 5-min post-finalize append window is gone — it hijacked the next post).
  action: "fresh" | "append" | "replace" = "fresh",
): Promise<"created" | "appended" | "already_graded" | "asked" | "tier_locked" | "course_mismatch" | "course_closed" | "error"> {
  // Coordinates for the capture-drop signals below (plain reads of the row, so the catch can use them too).
  const dropAt = {
    chatId: Number(pending.telegram_chat_id), threadId: Number(pending.telegram_thread_id),
    messageId: Number(pending.first_message_id), fromId: Number(pending.from_tg_id) || null,
    userId: pending.user_id ?? null, pending_id: pending.id, assignment_id: assignmentId, guessed,
  };
  try {
    const chatId = Number(pending.telegram_chat_id);
    const threadId = Number(pending.telegram_thread_id);
    const firstMsgId = Number(pending.first_message_id);
    const deletePicker = async () => {
      if (pending.picker_message_id) {
        try { await tgApi("deleteMessage", { chat_id: chatId, message_id: Number(pending.picker_message_id) }); } catch (_e) { /* best-effort */ }
      }
    };
    // Morph the picker into a visible receipt, then self-delete (~30s; sweep is the backstop).
    const morphReceipt = async (text: string) => {
      if (!pending.picker_message_id) return;
      const pickerMsgId = Number(pending.picker_message_id);
      try {
        await tgApi("editMessageText", { chat_id: chatId, message_id: pickerMsgId, text, parse_mode: "HTML" });
        const delayedDelete = (async () => {
          await new Promise((r) => setTimeout(r, 30_000));
          try { await tgApi("deleteMessage", { chat_id: chatId, message_id: pickerMsgId }); } catch (_e) { /* sweep backstop */ }
          try { await admin.from("hw_pending_posts").update({ picker_message_id: null }).eq("id", pending.id); } catch (_e) { /* ignore */ }
        })();
        const er: any = (globalThis as any).EdgeRuntime;
        if (er?.waitUntil) er.waitUntil(delayedDelete); else delayedDelete.catch(() => {});
      } catch (_e) { /* receipt is best-effort; ✅ reaction + DM still stand */ }
    };
    const { data: profile } = await admin.from("profiles")
      .select("id, name, last_name, telegram_id, telegram_username, preferred_locale")
      .eq("id", pending.user_id).maybeSingle();
    const locale: Locale = normLocale(profile?.preferred_locale);
    const t = T[locale] as any;

    // CLOSED COURSE (2026-12-03), first: a post held before its course closed is never filed (pick or sweep). It is
    // consumed, its picker turns into the closed-course sentence, and one refusal row is written.
    if (await consumeClosedPending(closedDeps(admin), pending, guessed ? "picker_sweep" : "picker", locale,
      (html) => showNotFiledNote(admin, pending, html))) {
      return "course_closed";
    }

    // Already-graded short-circuit (same rule as the auto path).
    // On an EXPLICIT pick (guessed=false) do NOT consume the pending post: the student is told
    // "pick another" — so the picker must stay alive and the post must stay pending. Consuming it
    // here (v1 bug, caught in owner testing) silently lost the post while showing a ✅ reaction.
    const { data: prior } = await admin.from("homework_submissions")
      .select("id, score, score_is_stale, previous_score, media, submitted_text").eq("user_id", pending.user_id).eq("assignment_id", assignmentId).maybeSingle();
    // Carry the grade memory: a graded prior stamps its score; an ungraded prior (pending regrade)
    // keeps whatever previous_score it already carried. Fresh submissions carry null.
    const prevScore: number | null = prior && prior.score != null ? prior.score : ((prior as any)?.previous_score ?? null);
    if (prior && prior.score != null && !prior.score_is_stale && action !== "replace") {
      if (!guessed) return "already_graded"; // picker stays open; nothing consumed
      // Sweep fallback. Every open task is graded, so the guess is a graded one (on the 6.0 ladder that
      // is every graded student, because module 1 has one task). The post is most likely a new version,
      // so ask ONCE, in the thread, with the same resubmit button the picker shows; the post stays
      // pending for AUTO_ASK_MS. Only an unanswered second ask consumes it, and then it says so in the
      // thread. It used to consume at once behind a ✅ reaction, which read as "accepted".
      if (!pending.auto_asked_at && await askResubmitOnce(admin, pending, assignmentId, moduleId, prior.score as number, t)) {
        return "asked";
      }
      const { data: gone } = await admin.from("hw_pending_posts")
        .update({ state: "done", expires_at: new Date(Date.now() + NOT_FILED_NOTE_MS).toISOString() })
        .eq("id", pending.id).eq("state", "pending").select("id");
      if (!gone || !gone.length) return "error"; // a tap or another sweep got there first
      await showNotFiledNote(admin, pending, t.pkAutoNotFiledGraded(await assignmentLabel(admin, assignmentId)));
      if (profile?.telegram_id) { try { await sendMessage(Number(profile.telegram_id), t.hwIntentAlreadyScored); } catch (_e) { /* ignore */ } }
      // The row now reads state='done' like a filed post, but its media is in no submission. Say so.
      await recordCaptureSkipped(admin, "guess_already_graded", dropAt);
      return "already_graded";
    }
    // Tier gate (defense-in-depth). The guess no longer picks a locked module (chooseGuessLeaf), so this
    // is reached only by a per-module topic of a locked module or a student who can open nothing; the
    // post is not filed, and the thread is told so instead of the picker silently vanishing.
    if (await isModuleBlocked(admin, pending.user_id, moduleId)) {
      if (!guessed) return "tier_locked"; // explicit pick: picker stays open, pick another module
      const { data: gone } = await admin.from("hw_pending_posts").update({ state: "expired" })
        .eq("id", pending.id).eq("state", "pending").select("id");
      if (!gone || !gone.length) return "error";
      await showNotFiledNote(admin, pending, t.pkAutoNotFiledLocked);
      await recordCaptureSkipped(admin, "guess_tier_locked", dropAt);
      return "tier_locked";
    }
    // PR-1 COURSE GUARD (defense in depth): the held post was stamped with the group/course of the homework
    // topic it was posted in, which the chat guard made the student's own. If they moved to another course
    // before this pick/sweep (a stale picker), filing now would put a previous-course task in front of the
    // new group's teachers. Consume it instead (the file stays in the Telegram thread) and count it.
    if (await otherCourseTask(admin, pending.user_id, { moduleId }, (uid) => currentCourseScope(admin, uid))) {
      await admin.from("hw_pending_posts").update({ state: "expired" }).eq("id", pending.id).eq("state", "pending");
      await deletePicker();
      await recordCaptureSkipped(admin, "pending_other_course", { ...dropAt, module_id: moduleId });
      return "course_mismatch";
    }

    // ATOMIC CLAIM (adversarial-review MED-1): the sweep and a late tap both read state='pending'
    // and could double-file one post under two assignments (two submissions, two teacher DMs).
    // First writer wins; the loser aborts here. Downstream failures revert to 'pending' so the
    // sweep retries. (All read-only guards above return WITHOUT consuming, so claiming here is
    // exactly the commit point.)
    const { data: _claimed } = await admin.from("hw_pending_posts")
      .update({ state: "done", expires_at: new Date(Date.now() + 90_000).toISOString() })
      .eq("id", pending.id).eq("state", "pending").select("id");
    if (!_claimed || !_claimed.length) {
      console.log("pk:finalize-claim-lost", JSON.stringify({ pending_id: pending.id }));
      return "error";
    }
    const revertClaim = async () => {
      try {
        await admin.from("hw_pending_posts")
          .update({ state: "pending", expires_at: new Date(Date.now() + 60_000).toISOString() })
          .eq("id", pending.id);
      } catch (_e) { /* sweep's done-pass will still clean the picker */ }
    };

    // APPEND: the task already has an UNGRADED submission and the student chose ➕ (or this is
    // the auto-fallback / an unscreened path — a guess must never wipe already-submitted files).
    // Adds the new files to the existing submission: no attempt bump, no score change, no new
    // teacher DM (the teacher was already notified for the original submission).
    if (prior && prior.score == null && action !== "replace") {
      const priorMedia = Array.isArray((prior as any).media) ? (prior as any).media : [];
      const addMedia = Array.isArray(pending.media) ? pending.media : [];
      // Capped at 10 like every other media path. What does not fit is the tail of the NEW files; it used to
      // vanish behind a clean ✅ (3 posts / 19 unique files in July), so it is now counted and told.
      const { merged: mergedMedia, added: addedN, dropped: capDropped } = mergeCappedMedia(priorMedia, addMedia);
      const addText = (pending.submitted_text || "").slice(0, 4000);
      const priorText = ((prior as any).submitted_text || "") as string;
      const mergedText = priorText && addText && !priorText.includes(addText)
        ? `${priorText}\n${addText}`.slice(0, 4000) : (priorText || addText);
      const { error: mergeErr } = await admin.from("homework_submissions")
        .update({ media: mergedMedia, submitted_text: mergedText }).eq("id", (prior as any).id);
      if (mergeErr) {
        console.error("pk:append-err", mergeErr);
        await revertClaim();
        await recordCaptureFailed(admin, "finalize_write_failed", { ...dropAt, step: "append", error: String(mergeErr.message ?? mergeErr).slice(0, 200) });
        return "error";
      }
      const { data: a0 } = await admin.from("homework_assignments")
        .select("task_number, sap_number, parent_id, modules:module_id(position)").eq("id", assignmentId).maybeSingle();
      const lbl0 = `M${(((a0 as any)?.modules?.position ?? 0) as number) + 1} · V${a0 ? displayStepNumber(a0 as any) : ""}`;
      await admin.from("hw_pending_posts")
        .update({ state: "done", expires_at: new Date(Date.now() + 90_000).toISOString() })
        .eq("id", pending.id);
      // Over the cap: the same two Telegram calls, but they say so. 🙈 when none of this post's files fit
      // (as the auto path and the pending post react at the cap), and the receipt names the count left out.
      try { await setMessageReaction(chatId, firstMsgId, addedN > 0 ? "✅" : "🙈"); } catch (_e) { /* ignore */ }
      await morphReceipt(capDropped.length
        ? `${addedN > 0 ? t.pkAppended(lbl0, mergedMedia.length) : `🙈 <b>${lbl0}</b>`}\n${t.pkCapDropped(capDropped.length)}`
        : t.pkAppended(lbl0, mergedMedia.length));
      if (capDropped.length) {
        await recordCaptureSkipped(admin, "media_cap_reached", {
          ...dropAt, submission_id: (prior as any).id, step: "finalize_append", added: addedN, dropped: capDropped.length,
          dropped_msg_urls: capDropped.map((it: any) => it?.msg_url ?? null),
        });
      }
      cacheInvalidateUser(pending.user_id);
      console.log("pk:appended", JSON.stringify({ pending_id: pending.id, submission_id: (prior as any).id, n: mergedMedia.length, dropped: capDropped.length, guessed }));
      return "appended";
    }

    const media = Array.isArray(pending.media) ? pending.media.slice(0, SUBMISSION_MEDIA_CAP) : [];
    const first = media[0] || {};
    const messageUrl = buildMessageLink(chatId, threadId, firstMsgId);
    const { data: existingSub } = await admin.from("homework_submissions")
      .select("attempt_number").eq("user_id", pending.user_id).eq("assignment_id", assignmentId).maybeSingle();
    const nextAttempt = ((existingSub?.attempt_number as number | null) ?? 0) + 1;
    const { data: upserted, error: upErr } = await admin.from("homework_submissions").upsert({
      user_id: pending.user_id,
      assignment_id: assignmentId,
      submitted_text: (pending.submitted_text || "").slice(0, 4000),
      submitted_at: new Date().toISOString(),
      attempt_number: nextAttempt,
      score: null, score_feedback: null, score_feedback_voice_file_id: null, scored_by: null, scored_at: null,
      score_is_stale: false, is_late: false,
      previous_score: prevScore,
      telegram_chat_id: chatId,
      telegram_thread_id: threadId,
      telegram_message_id: firstMsgId,
      telegram_message_url: messageUrl,
      telegram_file_id: (first as any).file_id || null,
      telegram_file_kind: (first as any).kind || null,
      media,
      source: "telegram_topic",
    }, { onConflict: "user_id,assignment_id" }).select("id").maybeSingle();
    if (upErr || !upserted?.id) {
      console.error("pk:finalize-upsert-err", upErr);
      await revertClaim();
      await recordCaptureFailed(admin, "finalize_write_failed", { ...dropAt, step: "upsert", error: String(upErr?.message ?? "no_row").slice(0, 200) });
      return "error";
    }

    // NOTE: no post-finalize intent window anymore. It made the NEXT image silently append to
    // this submission (owner-reported). Now every new post opens its own picker; adding files to
    // this task = pick the same task again → ➕ "Fayl qo'shish".

    try { await setMessageReaction(chatId, firstMsgId, "✅"); } catch (_e) { /* ignore */ }

    // Assignment meta for the notifications + the visible receipt.
    const { data: a } = await admin.from("homework_assignments")
      .select("title, task_number, sap_number, parent_id, module_id, max_score, modules(position)")
      .eq("id", assignmentId).maybeSingle();
    const mn = ((a?.modules?.position ?? 0) as number) + 1;
    // SAP sub-step → its sap_number ("Vazifa 1/2/3"); a normal task → task_number. The step now
    // rides on `tn`, so the title stays the plain descriptive text (no more "V3.S1" prefix that
    // read as "step 3" for every sub-step — the reported bug).
    const tn = a ? displayStepNumber(a) : 1;
    let aTitle = a?.title || "";
    if (guessed) aTitle = `${aTitle} (taxminiy)`; // teacher sees the tag was auto-guessed → ✏️ if wrong

    // VISIBLE RECEIPT (owner feedback: the toast alone is too easy to miss): morph the picker
    // message into a short confirmation everyone can see, then self-delete after ~30s.
    // waitUntil gives the precise 30s; the sweep's done-row pass is the backstop if the
    // instance dies first (expires_at doubles as the deletion deadline once state='done').
    await admin.from("hw_pending_posts")
      .update({ state: "done", expires_at: new Date(Date.now() + 90_000).toISOString() })
      .eq("id", pending.id);
    // Resubmission receipt carries the grade being improved — the student sees what they had.
    // U2: if the files span 2+ distinct Telegram albums (or an album plus extra singles), the
    // student may have bundled DIFFERENT homeworks into one submission — say so in the receipt.
    const mgids = new Set<string>();
    let singles = 0;
    for (const it of media as any[]) { if (it?.mgid) mgids.add(String(it.mgid)); else singles++; }
    const multiAlbum = mgids.size >= 2 || (mgids.size >= 1 && singles > 0);
    const albumWarn = multiAlbum
      ? `\n⚠️ Bir nechta yuklama aniqlandi — agar bular BOSHQA vazifalar bo'lsa, ularni alohida yuborib, to'g'ri vazifani tanlang.` : "";
    const confLbl = `M${mn} · V${tn}${guessed ? " (avto)" : ""}`;
    await morphReceipt(t.pkDoneMsg(confLbl)
      + (prevScore != null ? `\n${t.pkPrevGrade(prevScore, (a?.max_score ?? 10) as number)}` : "")
      + albumWarn);

    if (profile?.telegram_id) {
      try { await sendMessage(Number(profile.telegram_id), t.hwReceived(mn, tn, undefined, undefined, nextAttempt === 1 ? 15 : undefined)); } catch (_e) { /* ~70% can't be DMed — the ✅ reaction is the receipt */ }
    }
    await notifyTeachersOfSubmission(admin, profile || { id: pending.user_id }, pending.group_id, mn, tn, aTitle, messageUrl, upserted.id, assignmentId, moduleId);
    cacheInvalidateUser(pending.user_id);
    console.log("pk:finalized", JSON.stringify({ pending_id: pending.id, submission_id: upserted.id, assignment_id: assignmentId, guessed }));
    return "created";
  } catch (e) {
    console.error("pk:finalize-err", String(e));
    // Before the atomic claim the row stays pending (the sweep retries, and would throw again); after it
    // and before the write, the row is left state='done' with its media in no submission. Either way, say so.
    await recordCaptureFailed(admin, "finalize_error", { ...dropAt, error: redactSecrets(e).slice(0, 200) });
    return "error";
  }
}

// U5: throttle map for the anonymous-poster hint (one per topic per 15 min).
const __anonHintAt = new Map<string, number>();

// Expiry sweep: unanswered pickers fall back to the smart auto-tag guess. Runs opportunistically
// on group traffic (throttled) — a quiet night just delays the fallback, which is harmless
// because grading happens on a scale of days.
// ~10s "choose your task" nudge after the picker if the student neither picks nor engages.
const PICK_REMINDER_MS = 10_000;

// Sends the one-time pick-reminder for a pending picker post, IF it is still pending and neither
// reminded nor engaged. The atomic claim (set reminder_at where it is null) both dedupes and defers
// to the hwpk handler, which sets reminder_at the moment the student taps any picker button — so an
// actively-choosing student is never nagged (member-forgiving). Best-effort; re-sends the modules.
async function maybeSendPickReminder(admin: any, pendingId: string) {
  const { data: p } = await admin.from("hw_pending_posts")
    .update({ reminder_at: new Date().toISOString() })
    .eq("id", pendingId).eq("state", "pending").is("reminder_at", null)
    .select("id, user_id, course_id, telegram_chat_id, telegram_thread_id, first_message_id")
    .maybeSingle();
  if (!p?.id) return; // picked, engaged, expired, or already reminded
  try {
    const { data: prof } = await admin.from("profiles").select("preferred_locale").eq("id", p.user_id).maybeSingle();
    const t = T[normLocale(prof?.preferred_locale)] as any;
    const { data: mods } = await admin.from("modules").select("id, position").eq("course_id", p.course_id).order("position");
    const btns = ((mods || []) as any[]).map((m: any, i: number) => ({ text: `M${(m.position ?? 0) + 1}`, callback_data: `hwpk:${p.id}:m:${i}` }));
    const rows: any[][] = [];
    for (let i = 0; i < btns.length; i += 4) rows.push(btns.slice(i, i + 4));
    const resp = await tgApi("sendMessage", {
      chat_id: Number(p.telegram_chat_id), message_thread_id: Number(p.telegram_thread_id),
      reply_to_message_id: Number(p.first_message_id),
      text: t.pkRemind, parse_mode: "HTML", disable_web_page_preview: true,
      reply_markup: { inline_keyboard: rows },
    });
    const body: any = await resp.json().catch(() => null);
    if (resp.ok && body?.ok) {
      console.log("pk:reminder-sent", JSON.stringify({ pending_id: p.id }));
    } else {
      // Benign: the student deleted their post before the nudge (reply target gone) — no work lost,
      // the 10-min auto-tag still finalizes. Systemic (bot kicked / topic closed / write forbidden)
      // → a DB-visible signal so the watchdog/digest layer sees reminders failing, not just logs.
      const desc = String(body?.description || resp.status);
      if (/reply/i.test(desc)) {
        console.log("pk:reminder-skip-benign", JSON.stringify({ pending_id: p.id, desc }));
      } else {
        await logError(admin, "pk-reminder", `send failed: ${desc}`.slice(0, 200),
          { action: "pick_reminder_failed", user_id: p.user_id, telegram_id: Number(p.telegram_chat_id), context: { pending_id: p.id } });
      }
    }
  } catch (e) {
    await logError(admin, "pk-reminder", e instanceof Error ? e.message : String(e),
      { action: "pick_reminder_failed", user_id: p.user_id, context: { pending_id: p.id } });
  }
}

let __pkLastSweep = 0;
async function sweepExpiredPendingPosts(admin: any) {
  if (Date.now() - __pkLastSweep < 60_000) return;
  __pkLastSweep = Date.now();
  try {
    const { data: rows } = await admin.from("hw_pending_posts")
      .select("*").eq("state", "pending").lt("expires_at", new Date().toISOString())
      .order("expires_at", { ascending: true }) // oldest first — a bursty backlog drains fairly
      .limit(5);
    for (const p of (rows || []) as any[]) {
      try {
        // Re-read right before guessing (review 2026-12-15): a picker tap since the batch read stores picked_module_id
        // and pushes expires_at out — an active student is never swept from under their tap, and the latest tap counts.
        const { data: fresh } = await admin.from("hw_pending_posts")
          .select("state, expires_at, picked_module_id").eq("id", p.id).maybeSingle();
        if (!fresh || fresh.state !== "pending" || Date.parse(fresh.expires_at) > Date.now()) continue;
        p.picked_module_id = fresh.picked_module_id ?? null;
        const { data: grp } = await admin.from("groups")
          .select("id, course_id, homework_topic_id, homework_topic_url, telegram_group_url").eq("id", p.group_id).maybeSingle();
        const resolved = grp
          ? await resolveAssignmentForTopic(admin, grp, Number(p.telegram_chat_id), Number(p.telegram_thread_id), p.user_id, undefined, p.picked_module_id ?? null)
          : null;
        // Never-fires detector (2026-12-15): the student tapped an open module that has a task, yet the guess left it.
        // chooseGuessLeaf honors such a tap by construction — this only fires if that ever regresses.
        if (resolved && p.picked_module_id && resolved.pickHonorable && resolved.moduleId !== p.picked_module_id) {
          await logHealth(admin, "hw_sweep_pick_lost", {
            pending_id: p.id, user_id: p.user_id ?? null, picked_module_id: p.picked_module_id, filed_module_id: resolved.moduleId,
          }, { source: "telegram-bot-webhook" });
        }
        if (!resolved) {
          await admin.from("hw_pending_posts").update({ state: "expired" }).eq("id", p.id);
          if (p.picker_message_id) { try { await tgApi("deleteMessage", { chat_id: Number(p.telegram_chat_id), message_id: Number(p.picker_message_id) }); } catch (_e) { /* ignore */ } }
          console.log("pk:sweep-unresolved", JSON.stringify({ pending_id: p.id }));
          await recordCaptureSkipped(admin, "sweep_unresolved", {
            chatId: Number(p.telegram_chat_id), threadId: Number(p.telegram_thread_id), messageId: Number(p.first_message_id),
            fromId: Number(p.from_tg_id) || null, userId: p.user_id ?? null, pending_id: p.id, group_id: p.group_id ?? null,
          });
          continue;
        }
        const fin = await finalizePendingPost(admin, p, resolved.assignment.id, resolved.moduleId, true);
        // Daily Tasks PR-4 (G14): an auto-tag in a challenge-scope group may be daily work in the wrong topic.
        if (fin === "created" || fin === "appended") {
          try { await dailyTasks.noteMisplacedHomework(admin, p, fin); } catch (_e) { /* a counter, never the sweep */ }
        }
      } catch (e) {
        console.error("pk:sweep-row-err", String(e));
        // The row stays pending, so the next sweep retries it; a persistent throw would loop unseen.
        await recordCaptureFailed(admin, "sweep_error", {
          chatId: Number(p.telegram_chat_id), threadId: Number(p.telegram_thread_id), messageId: Number(p.first_message_id),
          fromId: Number(p.from_tg_id) || null, userId: p.user_id ?? null, pending_id: p.id, error: redactSecrets(e).slice(0, 200),
        });
      }
    }
    // Reminder backstop: pending posts whose ~10s pick-reminder never fired (this instance died
    // before waitUntil). Still pending, not yet reminded/engaged, past the delay, not yet expired.
    const remindCutoff = new Date(Date.now() - PICK_REMINDER_MS).toISOString();
    const { data: needRemind } = await admin.from("hw_pending_posts")
      .select("id").eq("state", "pending").is("reminder_at", null)
      .lt("created_at", remindCutoff).gt("expires_at", new Date().toISOString()).limit(5);
    for (const r of (needRemind || []) as any[]) {
      try { await maybeSendPickReminder(admin, r.id); } catch (_e) { /* ignore */ }
    }

    // Backstop pass: receipts whose timed self-delete didn't run (instance died) —
    // done rows past their deletion deadline that still hold a picker/receipt message.
    const { data: doneRows } = await admin.from("hw_pending_posts")
      .select("id, telegram_chat_id, picker_message_id")
      .eq("state", "done").not("picker_message_id", "is", null)
      .lt("expires_at", new Date().toISOString()).limit(10);
    for (const d of (doneRows || []) as any[]) {
      try { await tgApi("deleteMessage", { chat_id: Number(d.telegram_chat_id), message_id: Number(d.picker_message_id) }); } catch (_e) { /* may already be gone */ }
      await admin.from("hw_pending_posts").update({ picker_message_id: null }).eq("id", d.id);
    }
  } catch (e) { console.error("pk:sweep-err", String(e)); }
}

// AUTO-REGISTER (flag "auto_register"): an unknown Telegram member posting valid homework media
// in a registered homework topic becomes a PROVISIONAL student on the spot — name/username/id
// come from their Telegram profile (no form), the group comes from the chat they posted in.
// Routed through the admin-create-students engine so all dedupe/role rules apply. CRITICAL:
// account_type is NOT passed to the engine — an existing platform student matched by username
// must never be downgraded; provisional is set only when the engine reports status='created'.
async function autoRegisterProvisionalPoster(
  admin: any,
  msg: any,
  chatId: number,
  threadId: number,
): Promise<any | null> {
  let regGrp: { id: string } | null = null;
  try {
    const from = msg.from;
    if (!from?.id || from.is_bot) return null;
    const cfg = await getHomeworkCaptureConfig(admin);
    // The flag is checked AFTER the topic lookup below (it used to return first): only the lookup can
    // tell a homework post that the kill-switch drops from general chat, which must stay silent. That
    // costs the group lookup on a flag-off day; it changes nothing while the flag is on.
    // COURSE-AWARE chat→group resolution. One Telegram chat can host TWO platform groups (real
    // case: 9-GURUH 4.0 and 1-GURUH PRE 5.0 share t.me/c/3718576417 — the chat was reused for the
    // new cohort). resolveGroupFromChatId's limit(1) picked the finished-4.0 group and the course
    // scope silently bailed (caught in owner testing). Fetch ALL candidates whose homework topic
    // is THIS thread and prefer the in-scope (active-course) one — new members of a reused chat
    // belong to the current cohort.
    const stripped = String(chatId).replace(/^-100/, "");
    const needle = `%/c/${stripped}/%`;
    const { data: cands } = await admin.from("groups")
      .select("id, course_id, homework_topic_id, courses:course_id(published)")
      .or(`homework_topic_url.ilike.${needle},telegram_group_url.ilike.${needle}`);
    const all = (cands || []) as any[];
    const withTopic: any[] = [];
    for (const g of all) {
      if (!g.course_id) continue;
      let ok = g.homework_topic_id != null && Number(g.homework_topic_id) === Number(threadId);
      if (!ok) {
        const { data: gmt } = await admin.from("group_module_topics")
          .select("module_id").eq("group_id", g.id).eq("telegram_topic_id", threadId).maybeSingle();
        ok = !!gmt?.module_id;
      }
      if (ok) withTopic.push(g);
    }
    const grp = withTopic.find((g: any) => cfg.courseIds.length === 0 || cfg.courseIds.includes(g.course_id))
      ?? null;
    const drop = { chatId, threadId, messageId: msg.message_id, fromId: from.id };
    if (!cfg.autoRegister || !grp) {
      const reason = !cfg.autoRegister ? "flag_off" : "no_in_scope_group_for_topic";
      console.log("hw:autoreg:skip", JSON.stringify({
        reason, chatId, threadId,
        candidates: all.map((g: any) => ({ id: g.id, course: g.course_id })),
      }));
      // withTopic non-empty = this thread IS a registered homework topic, so real homework was dropped.
      if (withTopic.length > 0) {
        await recordCaptureSkipped(admin, !cfg.autoRegister ? "autoreg_off" : "topic_course_out_of_scope", {
          ...drop, group_ids: withTopic.map((g: any) => g.id),
        });
      }
      return null;
    }
    regGrp = grp;

    // U4: never auto-register the CHAT'S ADMINS as students — unregistered staff posting an
    // example image in the homework topic must not become a provisional student + submission.
    try {
      const cmResp = await tgApi("getChatMember", { chat_id: chatId, user_id: from.id });
      const cm: any = await cmResp.json().catch(() => null);
      const st = cm?.result?.status;
      if (st === "administrator" || st === "creator") {
        console.log("hw:autoreg:skip", JSON.stringify({ reason: "chat_admin", tg: from.id }));
        // Recorded so every unknown-sender post in a homework topic is explained by exactly one row.
        await recordCaptureSkipped(admin, "chat_admin", { ...drop, group_id: grp.id });
        return null;
      }
    } catch (_e) { /* best-effort — proceed */ }

    // CLOSED COURSE (2026-12-03): a member with no account posting in a closed course's homework topic is not
    // registered (nothing is created). One sentence in the thread (15 min per sender), one refusal row.
    if (await refuseClosedTopicPost(closedDeps(admin), {
      ref: { courseId: grp.course_id }, path: "topic_autoreg",
      who: { userId: null, tgId: Number(from.id), lang: normLocale(from.language_code) },
      at: { chatId, threadId, messageId: msg.message_id, mediaGroupId: msg.media_group_id ? String(msg.media_group_id) : null },
      extra: { group_id: grp.id },
    })) return null;

    // Shared creation engine (also used by the DM /start membership path). It records its own failures.
    const reg = await registerProvisionalViaEngine(admin, from, grp, "homework_topic_post");
    if (!reg) return null;
    if (reg.created) {
      // Welcome them in-thread (they can't be DMed — they never started the bot).
      try {
        const t = T.uz as any;
        const botU = Deno.env.get("TELEGRAM_BOT_USERNAME") || "";
        const kb = botU ? { inline_keyboard: [[{ text: t.pkWelcomeBtn, url: `https://t.me/${botU}` }]] } : undefined;
        await tgApi("sendMessage", {
          chat_id: chatId, message_thread_id: threadId, reply_to_message_id: msg.message_id,
          text: t.pkWelcome(csvEscapeHtml((from.first_name || from.username || "do'st").slice(0, 40))),
          parse_mode: "HTML", disable_web_page_preview: true,
          ...(kb ? { reply_markup: kb } : {}),
        });
      } catch (_e) { /* welcome is best-effort */ }
    }
    const prof = await findProfileByTelegramId(admin, from.id);
    if (!prof) {
      // The engine answered with a profile id, but no profile carries this telegram_id. It happens when
      // the engine MATCHES an existing profile without linking it: 'role_conflict' (a staff profile),
      // 'telegram_id_conflict' (the profile is linked to another Telegram account), or 'already_in_group'
      // when the telegram_id is not free (since PR-0b it links when it is). From the homework path a
      // username match never gets here any more (resolveGroupPoster gates it first); the DM /start
      // member path still can. The post is dropped either way.
      console.log("hw:autoreg:profile-not-linked", JSON.stringify({ tg: from.id, status: reg.status, group_id: grp.id }));
      await recordAutoRegisterFailed(admin, "profile_not_linked", from, grp, "homework_topic_post", {
        engine_status: reg.status ?? null, matched_user_id: reg.userId ?? null, chat_id: chatId, message_id: msg.message_id,
      });
    }
    return prof;
  } catch (e) {
    console.error("hw:autoreg:err", String(e));
    if (msg?.from?.id) {
      await recordAutoRegisterFailed(admin, "error", msg.from, regGrp, "homework_topic_post", {
        error: redactSecrets(e).slice(0, 200), chat_id: chatId, message_id: msg.message_id,
      });
    }
    return null;
  }
}

// ═══ KUNLIK VAZIFALAR (Daily Tasks PR-4) ═══════════════════════════════════════════════════════════════════
// Everything daily-task lives in daily-tasks.ts (I/O) / daily-task-dispatch.ts (decisions) /
// _shared/daily-task-render.ts (copy); index.ts only wires it in at five points: the group dispatcher, the
// edited_message hook, the dt: callbacks, /start dt_<id> | ig, and my_chat_member (+ the U1 hint buttons and the
// misplaced-homework counter). The registrar below is the daily-topic twin of autoRegisterProvisionalPoster: the
// group comes from challenge_task_topics() (chat AND thread — never the thread alone), chat admins never register
// (U4), the same admin-create-students engine, and NO in-thread welcome (it is folded into the first receipt, G7).
async function autoRegisterDailyTaskPoster(
  admin: any,
  msg: any,
  grp: { id: string; course_id: string },
): Promise<{ profile: any; created: boolean } | null> {
  const from = msg?.from;
  if (!from?.id || from.is_bot || !grp?.id || !grp?.course_id) return null;
  try {
    const cmResp = await tgApi("getChatMember", { chat_id: msg.chat.id, user_id: from.id });
    const cm: any = await cmResp.json().catch(() => null);
    const st = cm?.result?.status;
    if (st === "administrator" || st === "creator") {
      await logHealthOnce(admin, "challenge_task_autoreg_skipped", `chat_admin:${msg.chat.id}:${from.id}`, {
        reason: "chat_admin", chat_id: msg.chat.id, thread_id: msg.message_thread_id ?? null, message_id: msg.message_id,
        telegram_id: from.id, group_id: grp.id,
      }, { source: "telegram-bot-webhook" });
      return null;
    }
  } catch (_e) { /* best-effort — proceed, like the homework registrar */ }
  try {
    const reg = await registerProvisionalViaEngine(admin, from, grp, "daily_task_post");
    if (!reg) return null; // the engine path recorded its own auto_register_failed row
    const prof = await findProfileByTelegramId(admin, from.id);
    if (!prof) {
      await recordAutoRegisterFailed(admin, "profile_not_linked", from, grp, "daily_task_post", {
        engine_status: reg.status ?? null, matched_user_id: reg.userId ?? null, chat_id: msg.chat.id, message_id: msg.message_id,
      });
      return null;
    }
    return { profile: prof, created: reg.created };
  } catch (e) {
    await recordAutoRegisterFailed(admin, "error", from, grp, "daily_task_post", {
      error: redactSecrets(e).slice(0, 200), chat_id: msg.chat.id, message_id: msg.message_id,
    });
    return null;
  }
}

const dailyTasks = createDailyTasks({
  botToken: BOT_TOKEN,
  botUsername: () => Deno.env.get("TELEGRAM_BOT_USERNAME") || "",
  answerCallback: (id, text) => answerCallback(id, text),
  autoRegister: (admin, msg, grp) => autoRegisterDailyTaskPoster(admin, msg, grp),
  magicLink: async (admin, userId, path) => {
    try { return await createMagicLink(admin, userId, "login", path); } catch (_e) { return null; }
  },
});

// Daily Tasks PR-9: the admins' weekly approval buttons (dtw:). isAdmin = the REAL clicker's persona, like ops:.
const weekApproval = createWeekApproval({
  botToken: BOT_TOKEN,
  answerCallback: (id, text) => answerCallback(id, text),
  isAdmin: async (admin, userId) => (await getPersona(admin, userId)) === "admin",
});

// ── One task at a time (dtt:): the owner walks a week task by task in the DM ──────────────────────
// ADMIN ONLY, checked here on the REAL clicker (impersonation is already refused above); each RPC
// re-checks the actor, so a forged callback cannot approve anything. Every refusal the RPCs report as
// data (past day, cancelled, too long, the approval guard) becomes a toast, never an exception.
async function handleTaskCardCallback(
  admin: any,
  cq: any,
  chatId: number,
  clicker: { id: string; preferred_locale?: string | null } | null,
): Promise<void> {
  if (!clicker) { await answerCallback(cq.id); return; }
  if ((await getPersona(admin, clicker.id)) !== "admin") { await answerCallback(cq.id, "⛔"); return; }
  const cb = parseTaskCardCb(String(cq.data || ""));
  if (!cb) { await answerCallback(cq.id); return; }
  const locale = normLocale(clicker.preferred_locale) as TaskLocale;
  const t = taskCardTexts(locale);
  const msgId = cq.message?.message_id;

  const card = async (id: number) => {
    // challenge_task_admin_card, NOT challenge_task_card: the engine owns challenge_task_card(bigint, bigint
    // DEFAULT NULL), and a _task_id-only call to a same-named function is ambiguous (20261003040000).
    const { data } = await admin.rpc("challenge_task_admin_card", { _task_id: id });
    return (data && (data as any).ok) ? data as any : null;
  };
  const show = async (id: number, opts: { editing?: boolean; note?: string | null } = {}) => {
    const c = await card(id);
    if (!c) { await answerCallback(cq.id, t.notFound); return; }
    const v = renderTaskCard(c, locale, opts);
    await tgApi("editMessageText", {
      chat_id: chatId, message_id: msgId, text: v.text, parse_mode: "HTML",
      disable_web_page_preview: true, reply_markup: v.keyboard,
    });
  };

  try {
    if (cb.kind === "list") {
      await answerCallback(cq.id);
      const { data: view } = await admin.rpc("challenge_task_week_view", { _week_start: cb.week, _course_id: null });
      const tasks: any[] = Array.isArray((view as any)?.tasks) ? (view as any).tasks : [];
      if (!tasks.length) { await sendMessage(chatId, t.noTasks); return; }
      await sendMessage(chatId, t.header(tasks.length, cb.week));
      for (const row of tasks) {
        const c = await card(Number(row.task_id ?? row.id));
        if (!c) continue;
        const v = renderTaskCard(c, locale);
        await tgApi("sendMessage", {
          chat_id: chatId, text: v.text, parse_mode: "HTML",
          disable_web_page_preview: true, reply_markup: v.keyboard,
        });
      }
      return;
    }

    if (cb.kind === "approve") {
      const { data, error } = await admin.rpc("challenge_tasks_approve_task", { _task_id: cb.taskId, _actor: clicker.id });
      if (error) { await answerCallback(cq.id, t.refused); return; }
      const r = data as any;
      if (r?.ok) {
        await answerCallback(cq.id, r.already ? t.alreadyApproved : t.approvedOk);
        await show(cb.taskId);
      } else {
        await answerCallback(cq.id, refusalText(r?.reason, locale, { error: r?.error }));
        await show(cb.taskId, { note: refusalText(r?.reason, locale, { error: r?.error }) });
      }
      return;
    }

    if (cb.kind === "change") {
      await admin.from("bot_conversation_state").upsert({
        telegram_id: cq.from?.id,
        state: TASK_BODY_STATE,
        context: { task_id: cb.taskId, chat_id: chatId, message_id: msgId },
        updated_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + TASK_BODY_TTL_MS).toISOString(),
      });
      await answerCallback(cq.id);
      await show(cb.taskId, { editing: true });
      return;
    }

    // cancel
    await admin.from("bot_conversation_state").delete().eq("telegram_id", cq.from?.id).eq("state", TASK_BODY_STATE);
    await answerCallback(cq.id, t.changeCancelled);
    await show(cb.taskId);
  } catch (e: any) {
    console.error("[bot:dtt] failed", redactSecrets(e).slice(0, 200));
    try { await answerCallback(cq.id, "⚠️ Xato — qayta urinib ko'ring"); } catch (_e) { /* best-effort */ }
  }
}

/**
 * The ✏️ reply capture: an admin's plain message while TASK_BODY_STATE is live replaces that task's
 * body. Returns true when it consumed the message. An expired state is cleared and told, never acted
 * on silently.
 */
async function captureTaskBodyReply(admin: any, msg: any, clicker: { id: string; preferred_locale?: string | null }, text: string): Promise<boolean> {
  const { data: st } = await admin.from("bot_conversation_state")
    .select("state, context, expires_at").eq("telegram_id", msg.from.id).maybeSingle();
  if (!st || st.state !== TASK_BODY_STATE) return false;
  const locale = normLocale(clicker.preferred_locale) as TaskLocale;
  const t = taskCardTexts(locale);
  const taskId = Number((st.context as any)?.task_id);
  await admin.from("bot_conversation_state").delete().eq("telegram_id", msg.from.id).eq("state", TASK_BODY_STATE);
  if (!st.expires_at || new Date(st.expires_at).getTime() <= Date.now() || !Number.isSafeInteger(taskId)) {
    await sendMessage(msg.chat.id, t.expired);
    return true;
  }
  const { data, error } = await admin.rpc("challenge_tasks_set_task_body", {
    _task_id: taskId, _body: text, _actor: clicker.id,
  });
  const r = data as any;
  if (error || !r?.ok) {
    await sendMessage(msg.chat.id, error ? t.refused : refusalText(r?.reason, locale, { error: r?.error }));
    return true;
  }
  const c = r.card && (r.card as any).ok ? r.card : null;
  if (!c) { await sendMessage(msg.chat.id, t.savedBody); return true; }
  const v = renderTaskCard(c, locale, { note: t.savedBody });
  await tgApi("sendMessage", {
    chat_id: msg.chat.id, text: v.text, parse_mode: "HTML",
    disable_web_page_preview: true, reply_markup: v.keyboard,
  });
  return true;
}

// Server-to-server into the proven creation engine (same pattern as staff-intake). Shared by
// the in-topic auto-register and the DM /start membership path — one engine, all dedupe/role
// rules apply in one place. CRITICAL: account_type is NOT passed to the engine — an existing
// platform student matched by username must never be downgraded; provisional is set only when
// the engine reports status='created'.
async function registerProvisionalViaEngine(
  admin: any,
  from: { id: number; username?: string; first_name?: string; last_name?: string },
  grp: { id: string; course_id: string },
  source: AutoRegisterSource,
): Promise<{ created: boolean; status?: string; userId?: string; moduleLimit?: number | null } | null> {
  const { data: sec } = await admin.rpc("internal_fn_secret");
  if (!sec) {
    console.error("hw:autoreg:no-internal-secret", JSON.stringify({ tg: from.id, source }));
    await recordAutoRegisterFailed(admin, "internal_secret_missing", from, grp, source);
    return null;
  }
  let resp: Response;
  try {
    resp = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/admin-create-students`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-internal-secret": String(sec),
        "Authorization": `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
        "apikey": Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      },
      body: JSON.stringify({
        students: [{
          name: (from.first_name || "").slice(0, 60) || (from.username || `tg-${from.id}`),
          last_name: (from.last_name || "").slice(0, 60) || undefined,
          telegram_user_id: from.id,
          telegram_username: from.username || undefined,
          role: "student",
        }],
        target_group_id: grp.id,
        target_course_id: grp.course_id,
      }),
    });
  } catch (e) {
    // A transport failure used to throw out of here: the in-topic caller logged it to console only, and
    // the DM /start caller never reached its enrollment-form fallback. Now both treat it like a refusal.
    console.error("hw:autoreg:engine-error", JSON.stringify({ tg: from.id, source }));
    await recordAutoRegisterFailed(admin, "engine_error", from, grp, source, { error: redactSecrets(e).slice(0, 200) });
    return null;
  }
  const out = await resp.json().catch(() => ({}));
  const r0 = (out?.results || [])[0] || {};
  if (!r0.userId) {
    console.log("hw:autoreg:engine-refused", JSON.stringify({ tg: from.id, status: r0.status, err: r0.error, source }));
    await recordAutoRegisterFailed(admin, "engine_refused", from, grp, source, {
      http_status: resp.status, engine_status: r0.status ?? null,
      engine_error: redactSecrets(r0.error ?? out?.error ?? "").slice(0, 200) || null,
    });
    return null;
  }
  if (r0.status === "created") {
    // New account. On a LADDER course (see autoRegisterLadderLimit) the account is a normal one and the
    // group's tier decides what they may watch — limit 1 means the first module only. Everywhere else it
    // stays a trial (no video at all), which is the old behaviour and the safe default on any doubt.
    // (Existing matched accounts keep their type untouched, here and below.)
    const cfgL = await getHomeworkCaptureConfig(admin);
    const ladderLimit = await autoRegisterLadderLimit(admin, grp, cfgL.paidCourseIds);
    const acct = ladderLimit === null ? "provisional" : "paid";
    await admin.from("profiles").update({ account_type: acct }).eq("id", r0.userId);
    try {
      await admin.from("admin_actions").insert({
        actor_user_id: null, action: "auto_registered_provisional", target_user_id: r0.userId,
        target_resource_type: "profile", target_resource_id: r0.userId,
        details: {
          telegram_id: from.id, telegram_username: from.username || null, group_id: grp.id, source,
          account_type: acct, module_limit: ladderLimit,
        },
      });
    } catch (_e) { /* audit best-effort */ }
    console.log("hw:autoreg:created", JSON.stringify({ user_id: r0.userId, tg: from.id, group_id: grp.id, source, account_type: acct, module_limit: ladderLimit }));
    return { created: true, status: r0.status, userId: r0.userId, moduleLimit: ladderLimit };
  }
  console.log("hw:autoreg:matched-existing", JSON.stringify({ user_id: r0.userId, tg: from.id, status: r0.status, source }));
  return { created: false, status: r0.status, userId: r0.userId };
}

// A media post under picker mode: append to the live pending post (albums) or create one + ask.
async function handlePickerPost(
  admin: any,
  profile: any,
  grp: any,
  chatId: number,
  threadId: number,
  messageId: number,
  item: Record<string, unknown>,
  caption: string,
) {
  const nowIso = new Date().toISOString();
  const { data: live } = await admin.from("hw_pending_posts")
    .select("id, media, submitted_text")
    .eq("user_id", profile.id).eq("telegram_chat_id", chatId).eq("telegram_thread_id", threadId)
    .eq("state", "pending").gt("expires_at", nowIso).maybeSingle();
  if (live) {
    // U14: atomic SQL append — concurrent album siblings can no longer lose items to
    // read-modify-write races.
    const { data: n } = await admin.rpc("append_pending_media", { _id: live.id, _item: item, _caption: caption || "" });
    if (typeof n === "number" && n >= 0) {
      try { await tgApi("setMessageReaction", { chat_id: chatId, message_id: messageId, reaction: [{ type: "emoji", emoji: "👍" }] }); } catch (_e) { /* ignore */ }
    } else if (n === -1) {
      try { await tgApi("setMessageReaction", { chat_id: chatId, message_id: messageId, reaction: [{ type: "emoji", emoji: "🙈" }] }); } catch (_e) { /* ignore */ }
    } else {
      // -2: the pending finalized between our select and the append (album tail) — the file
      // remains visible in the topic thread but is in no pending post or submission. null: the RPC
      // itself failed.
      console.log("pk:append-after-finalize-ignored", JSON.stringify({ pending_id: live.id, messageId, n }));
    }
    // Every outcome that leaves this item out of the submission (🙈 cap, album tail, RPC error) is DB-visible.
    await recordPendingAppendDrop(admin, n, {
      chatId, threadId, messageId, fromId: Number(profile.telegram_id) || null, userId: profile.id, pending_id: live.id,
    });
    return;
  }
  // Create the pending row. A racing album sibling may win the unique index — append instead.
  const { data: created, error: insErr } = await admin.from("hw_pending_posts").insert({
    user_id: profile.id,
    from_tg_id: Number(profile.telegram_id),
    group_id: grp.id,
    course_id: grp.course_id,
    telegram_chat_id: chatId,
    telegram_thread_id: threadId,
    first_message_id: messageId,
    media: [item],
    submitted_text: (caption || "").slice(0, 4000),
    expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  }).select("id").maybeSingle();
  if (insErr || !created?.id) {
    // unique-violation race (album): retry as append
    const { data: live2 } = await admin.from("hw_pending_posts")
      .select("id").eq("user_id", profile.id).eq("telegram_chat_id", chatId)
      .eq("telegram_thread_id", threadId).eq("state", "pending").maybeSingle();
    if (live2) {
      const { data: n2 } = await admin.rpc("append_pending_media", { _id: live2.id, _item: item, _caption: caption || "" });
      const emoji = (typeof n2 === "number" && n2 >= 0) ? "👍" : (n2 === -1 ? "🙈" : null);
      if (emoji) {
        try { await tgApi("setMessageReaction", { chat_id: chatId, message_id: messageId, reaction: [{ type: "emoji", emoji }] }); } catch (_e) { /* ignore */ }
      }
      // Same outcomes as the append branch above.
      await recordPendingAppendDrop(admin, n2, {
        chatId, threadId, messageId, fromId: Number(profile.telegram_id) || null, userId: profile.id, pending_id: live2.id,
      });
    } else {
      // No pending row was created and none exists to append to: the post is in nothing.
      console.error("pk:insert-err", insErr);
      await recordCaptureFailed(admin, "pending_insert_failed", {
        chatId, threadId, messageId, fromId: Number(profile.telegram_id) || null, userId: profile.id,
        group_id: grp.id, error: String(insErr?.message ?? "no_row").slice(0, 200),
      });
    }
    return;
  }
  // Ask, in-thread, in the student's language. Buttons work for everyone; only the poster's taps count.
  const locale: Locale = normLocale(profile.preferred_locale);
  const t = T[locale] as any;
  const { data: mods } = await admin.from("modules")
    .select("id, position").eq("course_id", grp.course_id).order("position");
  const ordered = (mods || []) as any[];
  const btns = ordered.map((m: any, i: number) => ({ text: `M${(m.position ?? 0) + 1}`, callback_data: `hwpk:${created.id}:m:${i}` }));
  const rows: any[][] = [];
  for (let i = 0; i < btns.length; i += 4) rows.push(btns.slice(i, i + 4));
  try {
    const resp = await tgApi("sendMessage", {
      chat_id: chatId,
      message_thread_id: threadId,
      reply_to_message_id: messageId,
      text: t.pkAsk,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: rows },
    });
    const body: any = await resp.json().catch(() => null);
    const pickerMsgId = body?.result?.message_id;
    if (pickerMsgId) await admin.from("hw_pending_posts").update({ picker_message_id: pickerMsgId }).eq("id", created.id);
  } catch (e) { console.error("pk:ask-send-err", String(e)); /* sweep will auto-tag it */ }
  console.log("pk:pending-created", JSON.stringify({ pending_id: created.id, user_id: profile.id, chatId, threadId, messageId }));

  // ~10s nudge if the student neither picks nor engages. waitUntil gives the precise delay; the
  // expiry sweep is the backstop if this instance dies first. Suppressed the instant they tap any button.
  const remindTask = (async () => {
    await new Promise((r) => setTimeout(r, PICK_REMINDER_MS));
    await maybeSendPickReminder(admin, created.id);
  })();
  const erR: any = (globalThis as any).EdgeRuntime;
  if (erR?.waitUntil) erR.waitUntil(remindTask); else remindTask.catch(() => {});
}

// ── Multi-course students (PR 3a; multi-course.ts) ──

const GROUP_TOPIC_COLS = "id, course_id, homework_topic_id, homework_topic_url, telegram_group_url";

/** Staff (teacher / admin / superadmin) are never auto-added to a course as students. A read error = staff (fail closed). */
async function isStaffUser(admin: any, userId: string): Promise<boolean> {
  try {
    const { data, error } = await admin.from("user_roles").select("role").eq("user_id", userId)
      .in("role", ["teacher", "admin", "superadmin"]).limit(1);
    if (error) return true;
    return Array.isArray(data) && data.length > 0;
  } catch (_e) {
    return true;
  }
}

/** add_student_course_group (the SQL engine audits every add). An RPC error is DB-visible and = not added. */
async function addCourseGroupViaEngine(
  admin: any, userId: string, groupId: string, source: "bot_topic",
): Promise<string | null> {
  try {
    const { data, error } = await admin.rpc("add_student_course_group", { _uid: userId, _group: groupId, _source: source, _actor: null });
    if (error) {
      await logHealth(admin, "multi_course_auto_add_failed", { group_id: groupId, source, error: String(error.message ?? error).slice(0, 200) },
        { source: "telegram-bot-webhook", targetUserId: userId });
      return null;
    }
    return typeof (data as any)?.status === "string" ? (data as any).status : null;
  } catch (e) {
    await logHealth(admin, "multi_course_auto_add_failed", { group_id: groupId, source, error: redactSecrets(e).slice(0, 200) },
      { source: "telegram-bot-webhook", targetUserId: userId });
    return null;
  }
}

/**
 * A registered student's homework-topic post outside their MAIN group's topic: the student's SECONDARY group whose
 * homework topic (chatId, threadId) is, else — for a course listed in platform_settings multi_course
 * .auto_add_course_ids — the group they are added to right now (add_student_course_group, source 'bot_topic').
 * null = today's behaviour (the foreign-topic redirect / silence). `topicGroupIds` = homeworkTopicGroupIds(chat, thread).
 */
async function secondaryTopicGroup(
  admin: any, profile: any, mainGroupId: string | null, chatId: number, threadId: number, topicGroupIds: string[],
): Promise<{ grp: any; own: OwnHomeworkTopic } | null> {
  const others = topicGroupIds.filter((id) => id !== mainGroupId);
  if (!others.length) return null; // not another group's homework topic (general chat): nothing to look up
  try {
    const secondary = await loadSecondaryCourseGroups(admin, profile.id);   // one read
    let groupId: string | null = pickCaptureGroup(others, secondary)?.group_id ?? null;
    if (!groupId) {
      const autoAdd = await loadAutoAddCourseIds(admin);                     // cached 5 min
      if (!autoAdd.length) return null;
      const sc = await loadStudentCourseGroups(admin, profile.id);
      const { data: tgs } = await admin.from("groups").select("id, course_id").in("id", others);
      const topicGroups = ((tgs || []) as any[]).filter((g) => g?.course_id && autoAdd.includes(String(g.course_id).toLowerCase()));
      if (!topicGroups.length) return null;
      const { data: cs } = await admin.from("courses").select("id, published, channel_group_id")
        .in("id", Array.from(new Set(topicGroups.map((g) => g.course_id))));
      const cand = autoAddTopicCandidate(topicGroups, autoAdd, (cs || []) as CourseMeta[], sc);
      if (!cand) return null;
      if (await isStaffUser(admin, profile.id)) return null;
      const status = await addCourseGroupViaEngine(admin, profile.id, cand.group_id, "bot_topic");
      if (status !== "added" && status !== "changed" && status !== "already") return null; // main_course / error: as today
      console.log("hw:group:multi-course-auto-added", JSON.stringify({ profile_id: profile.id, group_id: cand.group_id, status, chatId, threadId }));
      cacheInvalidateUser(profile.id);
      groupId = cand.group_id;
    }
    const { data: g } = await admin.from("groups").select(GROUP_TOPIC_COLS).eq("id", groupId).maybeSingle();
    if (!g) return null;
    const own = await findOwnHomeworkTopic(admin, g, chatId, threadId);
    return own ? { grp: g, own } : null;
  } catch (e) {
    console.error("hw:group:multi-course-lookup-err", String(e).slice(0, 200));
    return null;
  }
}

// PR-1 CHAT GUARD, the refusal side: a registered student's media post that is NOT in their own group's
// homework topic (capture-guard.ts findOwnHomeworkTopic said no). Never captured. Member-forgiving:
//   - inside ANOTHER group's homework topic (this chat or any other): an in-thread redirect to their own
//     topic, rate-limited 15 min per student (works for the ~70% the bot cannot DM), plus ONE DB-visible
//     hw_capture_skipped 'other_group_topic' row per (chat, sender, day). The uncaptured_24h detector only
//     counts posts in the sender's OWN (chat, thread), so these refusals never inflate it;
//   - anywhere else (any chat's general topics, their own chat's other topics): silence and no row. That is
//     their space (CLAUDE.md "Members vs non-members"); the old hint fired for a photo in ANY topic of another
//     group's chat.
async function handleForeignTopicPost(
  admin: any, profile: any, grp: any,
  at: { chatId: number; threadId: number; messageId: number; fromId: number | null },
  knownTopicGroupIds?: string[], // homeworkTopicGroupIds already read by the caller (multi-course lookup)
) {
  const { chatId, threadId, messageId, fromId } = at;
  const owners = (knownTopicGroupIds ?? await homeworkTopicGroupIds(admin, chatId, threadId)).filter((id) => id !== grp.id);
  if (!owners.length) {
    console.log("hw:group:not-own-hw-topic-ignored", JSON.stringify({ profile_id: profile.id, group_id: grp.id, chatId, threadId, messageId }));
    return;
  }
  await recordCaptureSkipped(admin, "other_group_topic", {
    chatId, threadId, messageId, fromId, userId: profile.id, group_id: grp.id, topic_group_ids: owners,
  });
  if (!grp.homework_topic_url) return;
  try {
    const since = new Date(Date.now() - 15 * 60_000).toISOString();
    const { data: recentHint } = await admin.from("notifications_log")
      .select("id").eq("user_id", profile.id).eq("notification_type", "hw_wrong_topic_hint")
      .gte("sent_at", since).limit(1);
    if (!recentHint || !recentHint.length) {
      const loc0: Locale = normLocale(profile.preferred_locale);
      // Their own group's course is closed (2026-12-03): do not send them to that topic, say the course has ended.
      const ownClosed = grp.course_id ? await closedCourseFor(admin, { courseId: grp.course_id }) : null;
      await tgApi("sendMessage", {
        chat_id: chatId, message_thread_id: threadId, reply_to_message_id: messageId,
        text: ownClosed ? courseClosedText(loc0, ownClosed.title) : (T[loc0] as any).pkWrongTopic(grp.homework_topic_url),
        disable_web_page_preview: true,
      });
      await admin.from("notifications_log").insert({
        user_id: profile.id, notification_type: "hw_wrong_topic_hint", sent_at: new Date().toISOString(),
      });
    }
  } catch (_e) { /* hint is best-effort; the skip row above is the signal */ }
  console.log("hw:group:other-group-topic-redirected", JSON.stringify({ profile_id: profile.id, group_id: grp.id, topic_group_ids: owners, chatId, threadId, messageId }));
}

async function handleGroupTopicMessage(admin: any, msg: any) {
  try {
    // Opportunistic fallback sweep: unanswered pickers auto-tag after expiry (throttled, cheap).
    sweepExpiredPendingPosts(admin).catch(() => {});
    const chatId = msg.chat?.id;
    const threadId = msg.message_thread_id;
    const fromId = msg.from?.id;
    const senderChatId = msg.sender_chat?.id;
    const messageId = msg.message_id;
    // Telegram's anonymous-admin proxy bot id (when an admin posts "as the group")
    const ANON_ADMIN_BOT_ID = 1087968824;
    const isAnon = fromId === ANON_ADMIN_BOT_ID;
    console.log("hw:group:enter", JSON.stringify({ chatId, threadId, fromId, senderChatId, messageId, isAnon }));
    if (!chatId || !threadId || !messageId) {
      console.log("hw:group:skip-missing-fields");
      return;
    }

    // STRICT MEDIA GATE: homework must be a photo, a video, or an uploaded file
    // (document) — e.g. a video sent "as a file" to preserve quality. Any other
    // message type (text, caption-only, voice, video_note, sticker, animation,
    // audio, poll, etc.) is ignored silently — casual chat in the topic must
    // never become a submission.
    let fileId: string | null = null;
    let kind: "photo" | "video" | "document" | "link" | null = null;
    if (Array.isArray(msg.photo) && msg.photo.length) {
      fileId = msg.photo[msg.photo.length - 1].file_id;
      kind = "photo";
    } else if (msg.video) {
      fileId = msg.video.file_id;
      kind = "video";
    } else if (msg.document) {
      fileId = msg.document.file_id;
      kind = "document";
    }
    // Links are NOT homework (owner decision 2026-07-11): only photos, videos, and uploaded
    // files count. A text message containing a URL is treated like any other chat message and
    // ignored. (linkUrl stays declared because the media-item builders reference it.)
    const linkUrl: string | null = null;
    if (!kind) {
      console.log("hw:group:non-media-ignored", JSON.stringify({ chatId, threadId, messageId }));
      return;
    }

    // Try to identify the student (only useful when not anonymous)
    let profile: any = null;
    if (fromId && !isAnon) {
      profile = await findProfileByTelegramId(admin, fromId);
    }

    // U5: ANONYMOUS posts (send-as-group / send-as-channel) can't be attributed to a student —
    // they used to vanish with zero feedback. Teachers commonly answer anonymously WITH media as
    // replies, so neither the hint nor the signal fires for a real reply.
    // SIGNAL: every other anonymous media post in a REGISTERED homework topic. It must not be gated on
    // `!msg.reply_to_message`: Telegram points every forum-topic post at the topic-creation message, so
    // that gate recorded none of the 7 fresh anonymous posts of the last 90 days (see isRealReply).
    // HINT: keeps its original `!msg.reply_to_message` gate on purpose, which in a forum topic means it
    // does not fire in practice (in 90 days of webhook_inbox, the only topic messages without
    // reply_to_message were service messages: pins and topic creations). All 7 of those posts came from
    // GroupAnonymousBot (group admins posting as the group), and the captioned ones were staff
    // instructions/announcements, so widening the hint would answer staff with "anonymous homework is
    // not accepted". Changing that is an owner decision.
    if (isAnon || msg.sender_chat) {
      if (!isRealReply(msg)) {
        const stripped0 = String(chatId).replace(/^-100/, "");
        const { data: hwg } = await admin.from("groups").select("id")
          .eq("homework_topic_id", threadId)
          .ilike("homework_topic_url", `%/c/${stripped0}/%`).limit(1);
        if (hwg && hwg.length) {
          if (!msg.reply_to_message) {
            const k = `${chatId}:${threadId}`;
            if ((Date.now() - (__anonHintAt.get(k) || 0)) > 15 * 60_000) {
              __anonHintAt.set(k, Date.now());
              try {
                await tgApi("sendMessage", {
                  chat_id: chatId, message_thread_id: threadId, reply_to_message_id: messageId,
                  text: "⚠️ Anonim rejimda yuborilgan vazifa qabul qilinmaydi. Iltimos, anonim rejimni o'chirib, o'z nomingizdan qaytadan yuboring.",
                });
              } catch (_e) { /* best-effort */ }
            }
            console.log("hw:group:anon-poster-hinted", JSON.stringify({ chatId, threadId, messageId }));
          }
          // The post itself is dropped (hinted or not), so count it. sender_kind separates an admin posting
          // as the group (anonymous_admin: staff) from a user posting as a channel ("channel"), which is the
          // case a student can produce.
          await recordCaptureSkipped(admin, "anonymous_sender", {
            chatId, threadId, messageId, fromId: null, sender_chat_id: senderChatId ?? null, group_id: hwg[0].id,
            sender_kind: isAnon ? "anonymous_admin" : (msg.sender_chat?.type ?? "unknown"),
          });
        }
      }
      return;
    }

    // Strict per-student attribution — but an unknown group member posting real homework in a
    // registered homework topic can now SELF-REGISTER as a provisional student (flag-gated;
    // name/username/id come from Telegram, group from the chat — no form, no bot-start needed).
    // IDENTITY (PR-0b): resolveGroupPoster first LINKS an intake student (username only, no telegram_id)
    // whose current group lives in this chat, and refuses any other username match before the engine
    // can move/link it; only a sender no profile knows by username reaches autoRegisterProvisionalPoster.
    if (!profile) {
      const who = await resolveGroupPoster(admin, {
        from: msg.from, chatId, threadId, messageId, topicKinds: ["homework", "module"], source: "homework_topic_post",
      }, { autoRegister: () => autoRegisterProvisionalPoster(admin, msg, chatId, threadId) });
      profile = who.profile;
      if (!profile) {
        // Not re-recorded here: resolveGroupPoster (group_poster_unresolved) or autoRegisterProvisionalPoster
        // already wrote the one row that explains a drop in a homework topic, and a post outside one is
        // general chat (silent by design).
        console.log("hw:group:unknown-sender-ignored", JSON.stringify({ fromId, isAnon, chatId, threadId, messageId, reason: who.reason }));
        return;
      }
      if (who.via === "username_link") {
        console.log("hw:group:poster-linked-by-username", JSON.stringify({ profile_id: profile.id, fromId, chatId, threadId, messageId }));
      }
    }

    const nowIso = new Date().toISOString();
    const { data: intents, error: intentErr } = await admin
      .from("bot_homework_intents")
      .select("id, user_id, assignment_id, module_id, group_id, submission_id")
      .eq("telegram_chat_id", chatId)
      .eq("telegram_thread_id", threadId)
      .eq("user_id", profile.id)
      .gt("expires_at", nowIso)
      .order("created_at", { ascending: false })
      .limit(1);
    if (intentErr) console.error("hw:group:intent-query-err", intentErr);
    let intent = (intents && intents[0]) as any;

    // PR-1 COURSE GUARD on the explicit-intent path: an intent opened by a button tapped before a course move
    // (or racing one) names a task of the student's PREVIOUS course. Filing onto it would put this post on the
    // old course's task and DM the new group's teachers. Drop the intent and treat the post like any direct
    // post in this topic (chat guard + picker below), so the work lands in the current course, never lost.
    if (intent) {
      const mm = await otherCourseTask(admin, profile.id, { moduleId: intent.module_id, assignmentId: intent.assignment_id },
        (uid) => currentCourseScope(admin, uid));
      if (mm) {
        if (intent.id) await admin.from("bot_homework_intents").delete().eq("id", intent.id);
        await recordOtherCourseRefused(admin, "intent", profile.id, mm, {
          assignment_id: intent.assignment_id, module_id: intent.module_id, chat_id: chatId, thread_id: threadId, message_id: messageId,
        });
        console.log("hw:group:intent-other-course-dropped", JSON.stringify({ profile_id: profile.id, assignment_id: intent.assignment_id, chatId, threadId, messageId }));
        intent = null;
      }
    }

    // CLOSED COURSE on the explicit-intent path (2026-12-03): an intent opened before the course closed names a task of a
    // closed course. Nothing is filed: the intent is dropped, the thread hears the closed-course sentence (rate-limited).
    if (intent && await refuseClosedTopicPost(closedDeps(admin), {
      ref: { moduleId: intent.module_id, assignmentId: intent.assignment_id }, path: "topic_intent",
      who: { userId: profile.id, tgId: fromId ?? null, lang: profile.preferred_locale },
      at: { chatId, threadId, messageId, mediaGroupId: msg.media_group_id ? String(msg.media_group_id) : null },
      extra: { assignment_id: intent.assignment_id, group_id: intent.group_id ?? null },
    })) {
      if (intent.id) await admin.from("bot_homework_intents").delete().eq("id", intent.id);
      return;
    }

    // v3.14.40 AUTO-SYNTHESIS (restored 2026-07-07): students post their work
    // DIRECTLY in the homework topic — almost nobody presses 📤 Topshirish first
    // (of ~280 intents ever, ~all submissions came from direct posts). A prior
    // revert re-enabled a strict gate here and silently dropped every direct
    // post. So when there's no explicit intent, resolve THIS identified sender's
    // current assignment for the topic and synthesize an intent. Strict per-
    // sender: profile is the confirmed poster (anon/bot/unknown already filtered
    // above), so a post can never be attributed to anyone else.
    if (!intent) {
      const { data: prof2 } = await admin.from("profiles").select("group_id").eq("id", profile.id).maybeSingle();
      let groupId = prof2?.group_id ?? null;
      let grp = groupId
        ? (await admin.from("groups").select("id, course_id, homework_topic_id, homework_topic_url, telegram_group_url").eq("id", groupId).maybeSingle()).data
        : null;

      // CHAT GUARD (PR-1), for every capture mode below: a homework topic is (chat, thread), never the thread
      // number alone. Topic numbers repeat across chats (live: 7 = 1-GURUH PRE 5.0, 2-GURUH VIP 5.0 and AC
      // CHALLENGE | 4-GURUH), and the old number-only check filed a post from ANY chat's topic 7 as this
      // student's homework (4 real misfiles in August; across 5.0 ↔ Challenge it would cross courses). A post
      // outside the student's own homework topic is never captured: inside another group's homework topic it
      // gets the redirect hint + a DB-visible skip; anywhere else (general chat) it stays silent.
      let ownTopic = grp ? await findOwnHomeworkTopic(admin, grp, chatId, threadId) : null;
      let topicGroupIds: string[] | undefined;
      if (!ownTopic) {
        // Multi-course (PR 3a): not their MAIN group's homework topic — it may be the homework topic of one of their
        // SECONDARY groups (or of an auto-add course's group, which adds them). Then THAT group (and its course)
        // drives everything below: picker, pending post, intent, teachers. Reached only by posts outside the main
        // group's homework topic, so a normal post costs nothing extra.
        // A student with NO main group (rare) and no secondary course, with auto-add off, keeps the old zero-query
        // silence (review: no new cost on their general-chat posts).
        const mayMatter = !!grp || (await loadAutoAddCourseIds(admin)).length > 0 ||
          (await loadSecondaryCourseGroups(admin, profile.id)).length > 0;
        topicGroupIds = mayMatter ? await homeworkTopicGroupIds(admin, chatId, threadId) : [];
        const sec = mayMatter ? await secondaryTopicGroup(admin, profile, grp?.id ?? null, chatId, threadId, topicGroupIds) : null;
        if (sec) {
          grp = sec.grp;
          groupId = sec.grp.id;
          ownTopic = sec.own;
        }
      }
      if (grp && !ownTopic) {
        // A teacher-and-student user (role-mode.ts) posting in the homework topic of a group they TEACH is the
        // teacher there: no "wrong topic" redirect in front of their students, no skip row — silence, as for any
        // teacher's post. (Their own group's topic never reaches here: captured above as a student, whatever the mode.)
        const owners = (topicGroupIds ?? []).filter((gid) => gid !== grp.id);
        // Dual users only (role-mode.ts): plain teachers / admins / students keep today's behaviour exactly.
        if (owners.length && isDual(await getUserRoles(admin, profile.id))) {
          const taught = await teacherGroups(admin, profile.id);
          if (taught.some((g) => owners.includes(g.id))) {
            console.log("hw:group:teacher-post-in-taught-topic", JSON.stringify({ profile_id: profile.id, chatId, threadId, messageId }));
            return;
          }
        }
        await handleForeignTopicPost(admin, profile, grp, { chatId, threadId, messageId, fromId }, topicGroupIds);
        return;
      }

      // CLOSED COURSE (2026-12-03), for every capture mode below (require_intent, picker, auto): the chat guard made this
      // the student's own (or secondary) group's homework topic; if that group's course is closed, nothing is held or
      // filed and nobody is DMed. The thread hears one sentence (rate-limited per student); the row is the record.
      if (grp?.course_id && await refuseClosedTopicPost(closedDeps(admin), {
        ref: { courseId: grp.course_id }, path: "topic_post",
        who: { userId: profile.id, tgId: fromId ?? null, lang: profile.preferred_locale },
        at: { chatId, threadId, messageId, mediaGroupId: msg.media_group_id ? String(msg.media_group_id) : null },
        extra: { group_id: grp.id },
      })) return;

      // ENFORCE-BOT-FLOW gate (course-scoped): if this student's course is configured for
      // "require_intent", a post NOT initiated via /vazifalar → 📤 Topshirish is not homework.
      // Send a one-time hint (rate-limited ~1/15 min) and stop — no submission, no teacher ping.
      // Courses out of scope (e.g. finished 4.0) fall through to auto-synthesis (today's behavior).
      const cfg = await getHomeworkCaptureConfig(admin);
      const enforce = cfg.mode === "require_intent" && !!grp?.course_id
        && (cfg.courseIds.length === 0 || cfg.courseIds.includes(grp.course_id));
      if (enforce) {
        try {
          if (profile.telegram_id) {
            const since = new Date(Date.now() - 15 * 60_000).toISOString();
            const { data: recentHint } = await admin.from("notifications_log")
              .select("id").eq("user_id", profile.id).eq("notification_type", "hw_require_intent_hint")
              .gte("sent_at", since).limit(1);
            if (!recentHint || !recentHint.length) {
              const loc: Locale = normLocale(profile.preferred_locale);
              await sendMessage(profile.telegram_id, (T[loc] as any).hwRequireIntentHint);
              await admin.from("notifications_log").insert({
                user_id: profile.id, notification_type: "hw_require_intent_hint", sent_at: new Date().toISOString(),
              });
            }
          }
        } catch (_e) { /* hint is best-effort */ }
        console.log("hw:group:require-intent-uninitiated-ignored", JSON.stringify({ profile_id: profile.id, course_id: grp?.course_id, chatId, threadId, messageId }));
        return;
      }

      // PICKER MODE ("ask, then guess"): hold the post + ask in-thread with buttons.
      const pickerOn = cfg.mode === "picker" && !!grp?.course_id
        && (cfg.courseIds.length === 0 || cfg.courseIds.includes(grp.course_id));
      if (pickerOn) {
        // The chat guard above already established this is the student's own group's homework topic.
        const messageUrl0 = buildMessageLink(chatId, threadId, messageId);
        const item0 = { kind, ...(linkUrl ? { url: linkUrl } : { file_id: fileId }), msg_url: messageUrl0, ...(msg.media_group_id ? { mgid: String(msg.media_group_id) } : {}) };
        await handlePickerPost(admin, profile, grp, chatId, threadId, messageId, item0, (msg.caption || msg.text || "").slice(0, 4000));
        return;
      }

      const resolved = grp ? await resolveAssignmentForTopic(admin, grp, chatId, threadId, profile.id, ownTopic) : null;
      if (!resolved) {
        console.log("hw:group:no-intent-unresolved-ignored", JSON.stringify({ profile_id: profile.id, groupId, chatId, threadId, messageId }));
        // Reached by a profile with no group, or one outside picker scope (auto mode, e.g. a finished
        // course) whose next task cannot be resolved. The uncaptured_24h detector joins groups by
        // profile.group_id, so a group-less sender is invisible to it. Recorded only when this thread IS a
        // homework topic; a member's general chat stays silent.
        if (await isRegisteredHomeworkTopic(admin, chatId, threadId)) {
          await recordCaptureSkipped(admin, grp ? "assignment_unresolved" : "sender_has_no_group", {
            chatId, threadId, messageId, fromId, userId: profile.id, group_id: grp?.id ?? null,
          });
        }
        return;
      }
      // Create a real intent row so album/follow-up files append to one submission.
      const { data: synth } = await admin.from("bot_homework_intents").upsert({
        user_id: profile.id,
        assignment_id: resolved.assignment.id,
        module_id: resolved.moduleId,
        group_id: grp.id,
        telegram_chat_id: chatId,
        telegram_thread_id: threadId,
        expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
        created_at: new Date().toISOString(),
      }, { onConflict: "user_id,assignment_id" }).select("id, user_id, assignment_id, module_id, group_id, submission_id").maybeSingle();
      intent = synth || { id: null, user_id: profile.id, assignment_id: resolved.assignment.id, module_id: resolved.moduleId, group_id: grp.id, submission_id: null };
      console.log("hw:group:auto-synth", JSON.stringify({ profile_id: profile.id, assignment_id: resolved.assignment.id, via: resolved.resolvedVia }));
    }
    // Defensive — never attribute a message to a user other than the intent owner.
    if (intent.user_id !== profile.id) {
      console.log("hw:group:intent-user-mismatch", JSON.stringify({ intent_user: intent.user_id, sender_user: profile.id, chatId, threadId, messageId }));
      return;
    }

    // Already-graded short-circuit: react ✅ and DM "already scored", no resubmission row, no teacher DM.
    const { data: prior } = await admin
      .from("homework_submissions")
      .select("id, score, score_is_stale")
      .eq("user_id", profile.id)
      .eq("assignment_id", intent.assignment_id)
      .maybeSingle();
    if (prior && prior.score != null && !prior.score_is_stale) {
      try { await setMessageReaction(chatId, messageId, "✅"); } catch (_e) { /* ignore */ }
      if (profile.telegram_id) {
        const loc: Locale = normLocale(profile.preferred_locale);
        try { await sendMessage(profile.telegram_id, (T[loc] as any).hwIntentAlreadyScored); } catch (_e) { /* ignore */ }
      }
      console.log("hw:group:already-graded", JSON.stringify({ profile_id: profile.id, assignment_id: intent.assignment_id }));
      if (intent.id) await admin.from("bot_homework_intents").delete().eq("id", intent.id);
      await recordCaptureSkipped(admin, "already_graded", {
        chatId, threadId, messageId, fromId, userId: profile.id, assignment_id: intent.assignment_id,
      });
      return;
    }

    // Tier gate (Phase 2): never record a submission for a module beyond the student's tier
    // (defense-in-depth — the intent path already blocks this). Consume intent and stop.
    if (await isModuleBlocked(admin, profile.id, intent.module_id)) {
      console.log("hw:group:tier-locked-ignored", JSON.stringify({ profile_id: profile.id, module_id: intent.module_id }));
      if (intent.id) await admin.from("bot_homework_intents").delete().eq("id", intent.id);
      await recordCaptureSkipped(admin, "tier_locked", {
        chatId, threadId, messageId, fromId, userId: profile.id, module_id: intent.module_id ?? null,
      });
      return;
    }


    const messageUrl = buildMessageLink(chatId, threadId, messageId);
    const submittedText = (msg.caption || msg.text || "").slice(0, 4000);
    const mediaItem = { kind, ...(linkUrl ? { url: linkUrl } : { file_id: fileId }), msg_url: messageUrl, ...(msg.media_group_id ? { mgid: String(msg.media_group_id) } : {}) };

    // APPEND MODE: the intent already produced a submission (album photos and
    // follow-up files arrive as separate messages). Attach to it — up to SUBMISSION_MEDIA_CAP
    // items — without bumping attempt_number or re-notifying the teacher.
    if (intent.submission_id) {
      const { data: cur } = await admin.from("homework_submissions")
        .select("id, media, submitted_text, score, score_is_stale").eq("id", intent.submission_id).maybeSingle();
      // Defense-in-depth for HIGH-2: never append onto a STALE-SCORED row — that's a resubmission
      // awaiting regrade; it must fall through to the fresh upsert (attempt bump + teacher DM).
      if (cur && (cur as any).score != null && (cur as any).score_is_stale) {
        console.log("hw:group:append-diverted-stale", JSON.stringify({ submission_id: cur.id }));
      } else if (cur) {
        // U14: atomic SQL append (concurrent album siblings can't lose items anymore).
        const { data: nApp } = await admin.rpc("append_submission_media",
          { _id: cur.id, _item: mediaItem, _caption: submittedText || "" });
        if (typeof nApp === "number" && nApp >= 0) {
          // keep the window open a bit longer for slow uploads
          await admin.from("bot_homework_intents")
            .update({ expires_at: new Date(Date.now() + 5 * 60_000).toISOString() }).eq("id", intent.id);
          try { await tgApi("setMessageReaction", { chat_id: chatId, message_id: messageId, reaction: [{ type: "emoji", emoji: "👍" }] }); } catch (_e) { /* best-effort */ }
          console.log("hw:group:media-appended", JSON.stringify({ submission_id: cur.id, n: nApp, kind }));
          return;
        }
        if (nApp === -1) {
          console.log("hw:group:media-cap-reached", JSON.stringify({ submission_id: cur.id }));
          try { await tgApi("setMessageReaction", { chat_id: chatId, message_id: messageId, reaction: [{ type: "emoji", emoji: "🙈" }] }); } catch (_e) { /* best-effort */ }
          await recordCaptureSkipped(admin, "media_cap_reached", {
            chatId, threadId, messageId, fromId, userId: profile.id, submission_id: cur.id,
          });
          return;
        }
        // -2: row became graded/vanished between the read and the append — fall through to the
        // fresh path (attempt bump + teacher DM), which is the correct semantics for a new post.
      }
      // Submission vanished (deleted?) — fall through and recreate below.
    }

    // v3.14.39: bump attempt_number on every consumed-intent post so the
    // homework_submissions_guard trigger permits clearing a previously-set
    // score. Without this bump, a resubmission post is silently rolled back
    // to keep the old score, hiding the new attempt from the teacher's
    // pending list (both /galaba and the web dashboard filter by score IS NULL).
    const { data: existingSub } = await admin
      .from("homework_submissions")
      .select("attempt_number, score, previous_score")
      .eq("user_id", profile.id)
      .eq("assignment_id", intent.assignment_id)
      .maybeSingle();
    const nextAttempt = ((existingSub?.attempt_number as number | null) ?? 0) + 1;
    // Grade memory across resubmissions (mirrors the picker path).
    const prevScore0: number | null = existingSub && (existingSub as any).score != null
      ? (existingSub as any).score : ((existingSub as any)?.previous_score ?? null);

    // Upsert submission. Unique key (user_id, assignment_id) — idempotent.
    const { data: upserted, error: upErr } = await admin
      .from("homework_submissions")
      .upsert({
        user_id: profile.id,
        assignment_id: intent.assignment_id,
        submitted_text: submittedText,
        submitted_at: new Date().toISOString(),
        attempt_number: nextAttempt,
        score: null,
        score_feedback: null,
        score_feedback_voice_file_id: null,
        scored_by: null,
        scored_at: null,
        score_is_stale: false,
        is_late: false,
        previous_score: prevScore0,
        telegram_chat_id: chatId,
        telegram_thread_id: threadId,
        telegram_message_id: messageId,
        telegram_message_url: messageUrl,
        telegram_file_id: fileId,
        telegram_file_kind: kind,
        media: [mediaItem],
        source: "telegram_topic",
      }, { onConflict: "user_id,assignment_id" })
      .select("id")
      .maybeSingle();
    if (upErr) {
      console.error("hw upsert error", upErr);
      await recordCaptureFailed(admin, "submission_upsert_failed", {
        chatId, threadId, messageId, fromId, userId: profile.id, assignment_id: intent.assignment_id,
        error: String(upErr.message ?? upErr).slice(0, 200),
      });
      return;
    }

    // Keep the intent alive as an UPLOAD WINDOW (5 min, refreshed per file):
    // album photos / extra files / links from this student append to this
    // submission. Other students' posts never match (intent is per-user).
    if (intent.id && upserted?.id) {
      await admin.from("bot_homework_intents")
        .update({ submission_id: upserted.id, expires_at: new Date(Date.now() + 5 * 60_000).toISOString() })
        .eq("id", intent.id);
    } else if (intent.id) {
      await admin.from("bot_homework_intents").delete().eq("id", intent.id);
    }

    // ✅ React to confirm in-thread
    await setMessageReaction(chatId, messageId, "✅");

    // Locale + assignment meta for messages
    const locale: Locale = normLocale(profile.preferred_locale);
    const t = T[locale] as any;
    const { data: a } = await admin
      .from("homework_assignments")
      .select("title, task_number, sap_number, parent_id, module_id, modules(position)")
      .eq("id", intent.assignment_id)
      .maybeSingle();
    const mn = ((a?.modules?.position ?? 0) as number) + 1;
    // SAP sub-step → its sap_number ("Vazifa 1/2/3"); a normal task → task_number. Step rides on `tn`.
    const tn = a ? displayStepNumber(a) : 1;
    const aTitle = a?.title || "";
    const moduleId = a?.module_id || intent.module_id;

    // Private DM to student (confirmation). Log Telegram errors so failures are visible.
    if (profile.telegram_id) {
      try {
        // S1 receipt: echo what was submitted + honest expectation from the
        // platform's real median grading turnaround (last 100 graded).
        let expectStr: string | undefined;
        try {
          const { data: gr } = await admin.from("homework_submissions")
            .select("submitted_at, scored_at").not("scored_at", "is", null)
            .order("scored_at", { ascending: false }).limit(100);
          const ds = ((gr || []) as any[])
            .map((r) => (new Date(r.scored_at).getTime() - new Date(r.submitted_at).getTime()) / 86400_000)
            .filter((d) => d >= 0).sort((a, b) => a - b);
          if (ds.length >= 10) {
            const med = ds[Math.floor(ds.length / 2)];
            expectStr = med <= 1 ? { uz: "24 soat", ru: "24 часа", en: "24 hours" }[locale]
              : `${Math.ceil(med)} ${{ uz: "kun", ru: "дн.", en: "days" }[locale]}`;
          }
        } catch (_e) { /* fall back to default phrasing */ }
        const preview = submittedText
          ? escHtml(submittedText.length > 80 ? submittedText.slice(0, 80) + "…" : submittedText)
          : undefined;
        const moreHint = { uz: `📎 Yana rasm/video/PDF yoki havola yuborsangiz — shu topshiriqqa qo'shiladi (jami ${SUBMISSION_MEDIA_CAP} tagacha, 5 daqiqa ichida).`,
          ru: `📎 Ещё фото/видео/PDF или ссылка — добавятся к этой сдаче (до ${SUBMISSION_MEDIA_CAP}, в течение 5 минут).`,
          en: `📎 More photos/videos/PDFs or links will be attached to this submission (up to ${SUBMISSION_MEDIA_CAP}, within 5 minutes).` }[locale];
        const resp = await sendMessage(profile.telegram_id, t.hwReceived(mn, tn, preview, expectStr, nextAttempt === 1 ? 15 : undefined) + "\n" + moreHint);
        if (!resp.ok) {
          const errTxt = await resp.text().catch(() => "");
          console.error("hw:group:student-dm-fail", JSON.stringify({ profile_id: profile.id, status: resp.status, err: errTxt.slice(0, 200) }));
        } else {
          console.log("hw:group:student-dm-ok", JSON.stringify({ profile_id: profile.id, mn, tn }));
        }
      } catch (e) {
        console.error("hw:group:student-dm-exc", JSON.stringify({ profile_id: profile.id, err: String(e) }));
      }
    } else {
      console.log("hw:group:student-no-telegram-id", JSON.stringify({ profile_id: profile.id }));
    }

    // Teacher DM. Idempotency is enforced inside notifyTeachersOfSubmission by
    // message_url (Telegram webhook retries won't duplicate). New posts and
    // resubmissions always notify because they carry a fresh message URL.

    const subId = upserted?.id;
    await notifyTeachersOfSubmission(admin, profile, intent.group_id, mn, tn, aTitle, messageUrl, subId, intent.assignment_id, moduleId);

    // Invalidate any cached "stats" for the student so next /galaba is fresh
    cacheInvalidateUser(profile.id);
  } catch (e) {
    console.error("handleGroupTopicMessage error", e);
    // An unexpected throw on a media post. The submission may or may not have been saved before it,
    // so the row says only that the handler crashed; baseline 0 either way.
    if (msg?.chat?.id) {
      await recordCaptureFailed(admin, "handler_error", {
        chatId: msg.chat.id, threadId: msg.message_thread_id ?? null, messageId: msg.message_id ?? null,
        fromId: msg.from?.id ?? null, error: redactSecrets(e).slice(0, 200),
      });
    }
  }
}

// v3.14.40: auto-detect path removed — handleGroupTopicMessage now auto-synthesizes
// intents for sender-attributed topic posts. hwTeacherBody (./hw-labels.ts) is still used by
// notifyTeachersOfSubmission below.

async function notifyTeachersOfSubmission(
  admin: any,
  studentProfile: any,
  groupId: string | null,
  mn: number, tn: number, aTitle: string,
  messageUrl: string,
  submissionId: string | undefined,
  assignmentId: string,
  moduleId: string,
) {
  try {
    if (!submissionId) return;
    if (!groupId) {
      // NO_TEACHER edge case (no group) — log to audit so admin sees ungraded submissions accumulating
      try {
        await admin.from("admin_actions").insert({
          actor_user_id: studentProfile.id,
          action: "homework_submission_dm_sent",
          target_user_id: null,
          target_resource_type: "homework_submission",
          target_resource_id: submissionId,
          details: { reason: "no_group", student_id: studentProfile.id, message_url: messageUrl, queued: false },
        });
      } catch { /* ignore */ }
      return;
    }
    // Feature 2 Stage B: fan out to EVERY teacher of the group — primary (groups.teacher_id) ∪
    // co-teachers (group_teachers) — so a co-teacher is notified IMMEDIATELY (not only via the 15-min
    // reconciler). Attribution/analytics elsewhere (anon-admin, teacher-stats) stay primary-only.
    const [{ data: g }, { data: gt }] = await Promise.all([
      admin.from("groups").select("teacher_id").eq("id", groupId).maybeSingle(),
      admin.from("group_teachers").select("teacher_id").eq("group_id", groupId),
    ]);
    const teacherIds = Array.from(new Set([
      ...(g?.teacher_id ? [g.teacher_id] : []),
      ...((gt || []) as any[]).map((r: any) => r.teacher_id),
    ])).filter((id) => !isSelfGrade(id, studentProfile.id)); // never ask a teacher-and-student user to grade their own
    if (teacherIds.length === 0) {
      try {
        await admin.from("admin_actions").insert({
          actor_user_id: studentProfile.id,
          action: "homework_submission_dm_sent",
          target_user_id: null,
          target_resource_type: "homework_submission",
          target_resource_id: submissionId,
          details: { reason: "no_teacher", student_id: studentProfile.id, group_id: groupId, module_id: moduleId, message_url: messageUrl, queued: false },
        });
      } catch { /* ignore */ }
      return;
    }

    // Throttle: only dedupe DMs for the EXACT same submission row (e.g. webhook retries).
    // Resubmissions reuse the submission row but get a fresh telegram_message_url + reset score,
    // so they must always queue a new DM — see plan v3.14.38. Now keyed PER-TEACHER (teacher_id in
    // the select) so one teacher's existing row never dedupes another co-teacher's DM. No .limit()
    // here: with N co-teachers a submission legitimately has up to N rows per message_url, so a small
    // cap could truncate the set and let a dup slip through — the row set per submission is tiny.
    const { data: recent } = await admin
      .from("homework_teacher_dm_queue")
      .select("id, teacher_id, message_url")
      .eq("submission_id", submissionId);

    // Quiet hours 22:00–08:00 Tashkent (teacher-independent — computed ONCE before the fan-out loop)
    const now = new Date();
    const tashHour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tashkent", hour: "2-digit", hour12: false }).format(now));
    let scheduled = now;
    let quiet = false;
    if (tashHour >= 22 || tashHour < 8) {
      quiet = true;
      // Compute next 08:00 Tashkent (UTC+5, no DST)
      const utcMs = now.getTime();
      const tashMs = utcMs + 5 * 60 * 60 * 1000;
      const tashDate = new Date(tashMs);
      const y = tashDate.getUTCFullYear(); const m = tashDate.getUTCMonth(); const d = tashDate.getUTCDate();
      const targetTashMs = Date.UTC(y, m, d + (tashHour >= 22 ? 1 : 0), 8, 0, 0);
      scheduled = new Date(targetTashMs - 5 * 60 * 60 * 1000);
    }

    // Name + @username: teachers recognize students by handle at least as often as by name.
    // Baked into student_name so BOTH delivery paths (immediate DM + quiet-hours queue cron)
    // show it without touching the queue schema or the cron renderer. Teacher-independent.
    const _uname = (studentProfile.telegram_username || "").toString().trim().replace(/^@/, "");
    const studentName = ([studentProfile.name, studentProfile.last_name].filter(Boolean).join(" ") || "—")
      + (_uname ? ` (@${_uname})` : "");

    // Immediate-DM body + inline keyboard are teacher-independent too → build ONCE, reuse per teacher.
    // The course is read from the TASK (assignment → module → course); a failed read only drops the course
    // from the label (recorded once a day as hw_label_lookup_failed).
    const [{ data: grp }, courseRead] = await Promise.all([
      admin.from("groups").select("name").eq("id", groupId).maybeSingle(),
      loadAssignmentLabels(admin, [assignmentId], "telegram-bot-webhook"),
    ]);
    // A3: the step is shown here (tn is sap-aware). The label "<course> · <group> · M<n> V<step> — <title>"
    // replaces the separate group / module / task lines: the Challenge tasks are copies of the 5.0 tasks.
    const label = hwLabel({
      courseTitle: courseRead.map.get(assignmentId)?.courseTitle ?? null,
      groupName: grp?.name ?? null, moduleNumber: mn, step: tn, title: aTitle || "",
    });
    // A4: an auto-GUESSED attribution (student ignored the picker) carries the "(taxminiy)" marker
    // on aTitle. Make it loud + give the teacher a one-tap ✏️ retag right on the notification.
    const guessed = /\(taxminiy\)/.test(aTitle || "");
    const body = hwTeacherBody(studentName, label)
      + (guessed ? "\n\n⚠️ <b>Avto-belgilangan</b> — vazifa taxminan tanlandi. Noto'g'ri bo'lsa ✏️ bilan to'g'rilang." : "");
    // The keyboard is teacher-ux.ts hwTeacherDmKeyboard: 🎯 Baholash opens THIS submission in the teacher Mini App
    // (teacher_miniapp on) with the in-chat grade:open flow second; off → today's [🎯][✏️?][📌], byte-identical.

    // Fan out: one queue row + one immediate DM per teacher (primary ∪ co-teachers).
    for (const teacherId of teacherIds) {
      // Per-teacher webhook-retry dedupe: THIS teacher already has a row for THIS exact message_url.
      if ((recent || []).some((r: any) => r.teacher_id === teacherId && r.message_url === messageUrl)) continue;

      // NOTE on the enqueue mechanism: the spec asked for
      //   .upsert(row, { onConflict: "submission_id,teacher_id,message_url", ignoreDuplicates: true })
      // to be race-safe against the reconciler's uq_dm_submission_teacher_msg unique index. That index
      // is PARTIAL (`... WHERE message_url IS NOT NULL`), and PostgREST's on_conflict emits the TARGETED
      // form `ON CONFLICT (cols)` with no predicate → Postgres cannot infer a partial index and raises
      // 42P10 on EVERY insert (verified via EXPLAIN on prod). That would break enqueue outright and,
      // during quiet hours, permanently lose the DM. The DB-side reconciler avoids this by using the
      // TARGET-LESS `on conflict do nothing`, which supabase-js cannot express. So we faithfully realize
      // the SAME intent with .insert() + app-level dedupe (above) + treating the benign unique-violation
      // (23505) from a genuine concurrent writer as a no-op — NOT a health-signal failure. Any OTHER
      // error still trips the load-bearing enqueue_failed signal below (byte-for-byte with before).
      const { data: queued, error: queueErr } = await admin.from("homework_teacher_dm_queue").insert({
        submission_id: submissionId,
        teacher_id: teacherId,
        student_id: studentProfile.id,
        group_id: groupId,
        module_id: moduleId,
        assignment_id: assignmentId,
        module_number: mn,
        task_number: tn,
        assignment_title: aTitle,
        student_name: studentName,
        message_url: messageUrl,
        scheduled_for: scheduled.toISOString(),
        queued_for_quiet_hours: quiet,
      }).select("id").maybeSingle();
      if (queueErr && queueErr.code !== "23505") {
        // Class-A/C fix (2026-08-18 review): this insert's error used to be silently discarded
        // (`const { data: queued } = ...`, error never named) — supabase-js does not throw on a
        // Postgres error. Outside quiet hours the immediate-send block below still fires regardless
        // (unchanged — no `queued` gate on it), so the teacher is usually still notified; DURING
        // quiet hours there is no fallback at all, so a masked failure here meant a permanently,
        // invisibly missed teacher DM with no cron row to ever deliver it. Make it DB-visible.
        // (23505 = a concurrent writer already inserted this exact row → benign no-op, per above.)
        console.error("hw:teacher-dm-queue-insert-failed", JSON.stringify({ submission_id: submissionId, teacher_id: teacherId, err: queueErr.message }));
        try {
          await admin.from("admin_actions").insert({
            actor_user_id: studentProfile.id,
            action: "homework_submission_dm_sent",
            target_user_id: null,
            target_resource_type: "homework_submission",
            target_resource_id: submissionId,
            details: { reason: "enqueue_failed", student_id: studentProfile.id, teacher_id: teacherId, group_id: groupId, module_id: moduleId, message_url: messageUrl, queued: false, error: queueErr.message },
          });
        } catch (_e) { /* best-effort health signal; already console.error'd above */ }
      }

      // Immediate teacher DM (skip during quiet hours so cron delivers at 08:00). Per-send try/catch
      // keeps one teacher's send failure from aborting the fan-out to the others.
      if (!quiet) {
        const { data: teacher } = await admin
          .from("profiles")
          .select("id, telegram_id, notifications_enabled, name, last_name")
          .eq("id", teacherId)
          .maybeSingle();
        if (!teacher?.telegram_id || teacher.notifications_enabled === false) {
          console.log("hw:group:teacher-skip", JSON.stringify({ teacher_id: teacherId, has_tg: !!teacher?.telegram_id, notif: teacher?.notifications_enabled }));
        } else {
          try {
            const out = await sendHwTeacherDm(admin, { chatId: Number(teacher.telegram_id), body, submissionId, messageUrl, guessed });
            if (out.ok) {
              if (queued?.id) {
                await admin.from("homework_teacher_dm_queue").update({ sent_at: new Date().toISOString() }).eq("id", queued.id);
              }
              console.log("hw:group:teacher-dm-ok", JSON.stringify({ teacher_id: teacherId, submission_id: submissionId, button: out.button }));
            } else {
              console.error("hw:group:teacher-dm-fail", JSON.stringify({ teacher_id: teacherId, status: out.status, err: String(out.error ?? "").slice(0, 200) }));
              // leave queue row unsent so cron retries
            }
          } catch (e) {
            console.log("teacher_dm_immediate_failed", JSON.stringify({ teacher_id: teacherId, err: String(e) }));
            // leave queue row unsent so cron retries
          }
        }
      }
    }
  } catch (e) {
    console.error("notifyTeachersOfSubmission error", e);
  }
}

async function handleCallback(admin: any, cq: any) {
  const data: string = cq.data || "";
  const tgId = cq.from.id as number;
  const chatId = cq.message?.chat?.id;

  // ❓ any inline tap other than ✍️ ends a teacher's pending curator answer: the next unrelated message must never be
  // posted to the group as «Kurator javobi» (teacher-questions-bot.ts). One keyed delete, a no-op for everyone else.
  if (!data.startsWith("tq:r:")) {
    try {
      await admin.from("bot_conversation_state").delete().eq("telegram_id", tgId).eq("state", TQ_ANSWER_STATE);
    } catch (_e) { /* best-effort: the 15-minute expiry still ends it */ }
  }

  if (data === "ack:not_today") {
    // 🌙 Bugun emas: skip tonight's streak warning, say so, remove the buttons (reminder-snooze.ts).
    await handleNotToday(admin, cq, {
      call: (method, payload) => sendTelegram(BOT_TOKEN, method, payload, { record: false }),
      findProfile: (id) => findProfileByTelegramId(admin, id),
      answer: (text) => answerCallback(cq.id, text),
    });
    return;
  }

  // Resolve effective actor (honor admin impersonation via bot_sessions)
  const _clicker = await findProfileByTelegramId(admin, tgId);
  let _effId: string | null = _clicker?.id ?? null;
  // By ROLE (getRolePersona): every branch below uses it as a permission gate for an inline button already in the
  // chat, which must keep working for a teacher-and-student user in student mode (role-mode.ts). Admin = same either way.
  let _effPersona: any = _clicker ? await getRolePersona(admin, _clicker.id) : null;
  let _isImp = false;
  if (_clicker && _effPersona === "admin") {
    const { data: _imp } = await admin.from("bot_sessions").select("state, data").eq("user_id", _clicker.id).maybeSingle();
    if (_imp?.state === "impersonate" && _imp?.data?.as_user_id) {
      _effId = _imp.data.as_user_id;
      _effPersona = _imp.data.as_persona;
      _isImp = true;
    }
  }
  if (_isImp && (/^grade_task:|^grade:open:|^gs:open:|^settings:|^setlang:|^ops:|^ast:/.test(data) || /^hw:(start|resub_yes):/.test(data))) {
    await answerCallback(cq.id, "👁 Faqat o'qish — /admin");
    return;
  }
  // Daily Tasks PR-4 (§7.5): the dt: correction buttons (move / "Bu topshiriq emas" / undo) are WRITES — denied
  // under impersonation like the list above (kept as its own line so the shared regex stays untouched).
  // PR-9: ^dtw: (the weekly approval, an admin write) is refused here too.
  // ^dtt: (walking a week task by task: approve one / rewrite its text) is an admin write too.
  // 🤖 sa: (the support agent's approve / reject — support_apply_fix runs a data fix) is an admin write too.
  if (_isImp && /^(dt|dtw|dtt|sa):/.test(data)) {
    await answerCallback(cq.id, "👁 Faqat o'qish — /admin");
    return;
  }
  if (data.startsWith("dt:")) {
    // The owner lock is SQL-side (challenge_task_tg_actor on the REAL tapper's telegram id); an admin tap is a
    // logged override. Every refusal is a friendly toast, never an error (member forgiveness).
    await dailyTasks.onCallback(admin, cq);
    return;
  }
  // --- Daily Tasks PR-9: weekly approval dtw:a|y|b:<yyyymmdd> — ADMIN ONLY (the real clicker; SQL re-checks) ---
  if (data.startsWith("dtw:")) {
    await weekApproval.onCallback(admin, cq, { clicker: _clicker, impersonating: _isImp });
    return;
  }
  // --- One task at a time: dtt:l|a|c|x — ADMIN ONLY (the real clicker; every RPC re-checks) ---
  if (data.startsWith("dtt:") && chatId) {
    await handleTaskCardCallback(admin, cq, chatId, _clicker);
    return;
  }

  // --- Admin statistics drill-down: ast:all | ast:g:<groupId> — ADMIN ONLY ---
  // Renders in place (editMessageText) so the admin flips between overall and
  // per-group views on one message. Group data comes from teacher_group_statistics
  // (the RPC admits admins), keeping admin and teacher numbers identical.
  if (data.startsWith("ast:") && chatId) {
    if (!_clicker) { await answerCallback(cq.id); return; }
    const astPersona = await getPersona(admin, _clicker.id);
    if (astPersona !== "admin") { await answerCallback(cq.id, "⛔"); return; }
    const astLocale: Locale = normLocale(_clicker?.preferred_locale);
    try {
      let view: { text: string; keyboard: any } | null = null;
      if (data === "ast:all") {
        view = await buildAdminOverallStats(admin, astLocale);
      } else {
        const gm = /^ast:g:([0-9a-f-]{36})$/.exec(data);
        if (gm) view = await buildAdminGroupStats(admin, astLocale, gm[1], _clicker.id);
      }
      if (!view) { await answerCallback(cq.id); return; }
      await answerCallback(cq.id);
      await tgApi("editMessageText", {
        chat_id: chatId, message_id: cq.message?.message_id,
        text: view.text, parse_mode: "HTML", disable_web_page_preview: true,
        reply_markup: view.keyboard,
      });
    } catch (e: any) {
      console.error("[bot:ast] failed", e?.message || e);
      await answerCallback(cq.id, "⚠️ Xato — qayta urinib ko'ring");
    }
    return;
  }

  // --- Autonomous-ops approve flow (Phase 2): ops:a|c|x|reject:<pr#> — ADMIN ONLY ---
  // Verification is layered: real-clicker admin persona → parseOpsCallback (strict format) →
  // verifyOpsPr (label/branch/fork/workflow rules) → checksAllGreen (the CI merge gate — no
  // server-side branch protection on the Free plan, so THIS is the gate) → two-tap confirm.
  if (data.startsWith("ops:") && chatId) {
    if (!_clicker) { await answerCallback(cq.id); return; }
    const opsPersona = await getPersona(admin, _clicker.id);
    if (opsPersona !== "admin") { await answerCallback(cq.id, "⛔"); return; }
    const cb = parseOpsCallback(data);
    if (!cb) { await answerCallback(cq.id); return; }
    const { data: pat } = await admin.rpc("ops_github_pat");
    if (!pat) { await answerCallback(cq.id, "OPS_GITHUB_PAT Vaultda yo'q — sozlang"); return; }
    const opsAudit = async (action: string, details: Record<string, unknown>) => {
      try {
        await admin.from("admin_actions").insert({
          actor_user_id: _clicker.id, action, target_resource_type: "github_pr",
          target_resource_id: String(cb.pr), details,
        });
      } catch (_e) { /* audit best-effort */ }
    };

    const pr = await ghFetchPr(fetch, String(pat), cb.pr);
    if (!pr) { await answerCallback(cq.id, "PR topilmadi"); return; }
    const v = verifyOpsPr(pr);

    if (cb.kind === "ask") {
      if (!v.ok) { await answerCallback(cq.id, `Rad: ${v.reason}`); return; }
      const checks = checksAllGreen(await ghFetchChecks(fetch, String(pat), pr.headSha));
      if (!checks.ok) { await answerCallback(cq.id, `CI yashil emas: ${checks.reason}`); return; }
      await answerCallback(cq.id);
      const migLine = pr.changedMigration ? "\n\n⚠️ <b>DIQQAT: MIGRATION BOR</b> — ma'lumotlar bazasi o'zgaradi!" : "";
      await tgApi("editMessageText", {
        chat_id: chatId, message_id: cq.message?.message_id,
        text: `Merge <b>PR #${pr.number}</b> — ${csvEscapeHtml(pr.title.slice(0, 120))}?${migLine}\n\nCI: ✅ yashil. Tasdiqlaysizmi?`,
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: [[
          { text: "✅ Ha, merge", callback_data: `ops:c:${pr.number}` },
          { text: "⬅️ Bekor", callback_data: `ops:x:${pr.number}` },
        ]] },
      });
      await opsAudit("ops_pr_confirm_shown", { title: pr.title, migration: pr.changedMigration });
      return;
    }

    if (cb.kind === "confirm") {
      if (!v.ok) { await answerCallback(cq.id, `Rad: ${v.reason}`); return; }
      const checks = checksAllGreen(await ghFetchChecks(fetch, String(pat), pr.headSha));
      if (!checks.ok) { await answerCallback(cq.id, `CI yashil emas: ${checks.reason}`); return; }
      if (pr.changedMigration) {
        await ghAddLabel(fetch, String(pat), pr.number, "migration-approved"); // arms the deploy gate
      }
      const merged = await ghMergePr(fetch, String(pat), pr.number);
      if (!merged.ok) {
        await answerCallback(cq.id, `Merge xato: ${(merged.message || "?").slice(0, 60)}`);
        await opsAudit("ops_pr_merge_failed", { message: merged.message });
        return;
      }
      await answerCallback(cq.id, "✅ Merged");
      await tgApi("editMessageText", {
        chat_id: chatId, message_id: cq.message?.message_id,
        text: `✅ <b>PR #${pr.number}</b> merged — deploy pipeline ishga tushdi.\n${csvEscapeHtml(pr.title.slice(0, 120))}`,
        parse_mode: "HTML",
      });
      await opsAudit("ops_pr_merged", { title: pr.title, migration: pr.changedMigration });
      return;
    }

    if (cb.kind === "cancel") {
      await answerCallback(cq.id, "Bekor qilindi");
      await tgApi("editMessageText", {
        chat_id: chatId, message_id: cq.message?.message_id,
        text: `⏸ PR #${cb.pr} — qaror keyinga qoldirildi (PR ochiq qoladi).`,
      });
      await opsAudit("ops_pr_deferred", {});
      return;
    }

    // reject: close the PR + delete its ops/ branch
    const closed = await ghClosePr(fetch, String(pat), pr.number, pr.headRef);
    await answerCallback(cq.id, closed ? "❌ Yopildi" : "Yopishda xato");
    if (closed) {
      await tgApi("editMessageText", {
        chat_id: chatId, message_id: cq.message?.message_id,
        text: `❌ <b>PR #${pr.number}</b> rad etildi va yopildi.\n${csvEscapeHtml(pr.title.slice(0, 120))}`,
        parse_mode: "HTML",
      });
    }
    await opsAudit("ops_pr_rejected", { closed });
    return;
  }

  // --- Profile card callbacks (student: prof:*, teacher group switch: tprof:g:*) ---
  if (data.startsWith("prof:") && chatId) {
    if (!_effId) { await answerCallback(cq.id); return; }
    const locale: Locale = normLocale(_clicker?.preferred_locale);
    const action = data.slice("prof:".length);
    await answerCallback(cq.id);
    // card | home | stats | badges | group: ONE message whose tabs edit it in place (profile-tabs.ts);
    // prof:card (from other messages) still posts a new card.
    const pv = parseProfAction(action);
    if (pv) {
      const text = pv.view === "card" ? (await buildProfileCard(admin, _effId, locale)).text
        : pv.view === "stats" ? await buildStatsMessage(admin, _effId, locale)
        : pv.view === "badges" ? await buildBadgesMessage(admin, _effId, locale)
        : await buildGroupBoardMessage(admin, _effId, locale);
      await showProfileView(admin, {
        chatId, messageId: cq.message?.message_id, edit: pv.edit, text,
        rows: await profileViewRows(admin, chatId, _effId, locale, pv.view),
      });
    } else if (action === "lang") {
      await sendMessage(chatId, T[locale].chooseLang, langChooserKeyboard());
    } else if (action === "settings") {
      // Same panel as /sozlamalar. Under admin impersonation it shows the student's settings read-only: every
      // settings:* tap is already refused for an impersonating admin (the _isImp guard above).
      await renderSettings(admin, chatId, _effId, locale);
    }
    return;
  }

  if (data.startsWith("tprof:g:") && chatId) {
    // One-tap group switch: re-render the teacher profile card in place.
    if (!_effId || (_effPersona !== "teacher" && _effPersona !== "admin")) { await answerCallback(cq.id); return; }
    const locale: Locale = normLocale(_clicker?.preferred_locale);
    const gid = data.slice("tprof:g:".length);
    // Persist as the active group so other teacher flows follow along, but only a group this user
    // teaches: callback data is client-supplied (teacher-scope.ts). The card below falls back on its own.
    if (!_isImp) {
      if (taughtScope(gid, await teacherGroups(admin, _effId))) {
        await admin.from("profiles").update({ active_teacher_group_id: gid }).eq("id", _effId);
      } else {
        await logHealthOnce(admin, "teacher_scope_ignored", `${_effId}:${gid}`,
          { teacher_id: _effId, group_id: gid, callback: "tprof:g" },
          { targetUserId: _effId, source: "telegram-bot-webhook" });
      }
    }
    const { text, keyboard } = await buildTeacherProfileCard(admin, _effId, locale, gid, { chatId, readOnly: _isImp });
    await answerCallback(cq.id);
    await editTeacherCard(admin, chatId, cq.message?.message_id, text, keyboard);
    return;
  }

  // --- "Confirm your name" flow callbacks (also the profile card's ✏️ Edit name button) ---
  // 🆘 support (support.ts): the student's ↩️ cancel; an admin's ✍️ Javob yozish / ✅ Hal boʻldi (real clicker only)
  if (data === SUPPORT_CANCEL && chatId) {
    await answerCallback(cq.id);
    await cancelSupport(admin, chatId, tgId, normLocale(_clicker?.preferred_locale), supportDeps(admin));
    return;
  }
  // 🤖 the question assistant (question-assist-bot.ts): qa:s / qa:x — a curator's ✅ / ❌ on a trial draft (real clicker,
  // teacher/admin, not impersonating; the group is re-checked there) · qa:n — the asking student's «❌ Yordam bermadi».
  if (data === "qa:noop") { await answerCallback(cq.id); return; }
  if (data.startsWith("qa:") && chatId) {
    const qaCb = parseQaCallback(data);
    if (!qaCb) { await answerCallback(cq.id); return; }
    let viewer: { id: string; isAdmin: boolean } | null = null;
    if (qaCb.kind !== "not_helped" && _clicker && !_isImp) {
      const p = await getRolePersona(admin, _clicker.id);
      if (p === "teacher" || p === "admin") viewer = { id: _clicker.id, isAdmin: p === "admin" };
    }
    let answered = false;
    await handleQaCallback(admin, qaCb, {
      tgId, chatId, messageId: cq.message?.message_id ?? null, viewer,
      answer: async (text?: string) => { if (!answered) { answered = true; await answerCallback(cq.id, text); } },
    }, supportDeps(admin));
    if (!answered) await answerCallback(cq.id);
    return;
  }
  // ❓ the curator-question inbox: tq:s · tq:l (n/o, h = 🙈 hidden) · tq:o (open) · tq:r (✍️ answer) · tq:d (✅) · tq:u (undo)
  // · tq:x (🙅 not a question) · tq:q (↩️ restore a hidden one). The REAL clicker
  // must be a teacher or an admin and not impersonating; the handler re-checks the question's group (client-supplied).
  if (data.startsWith("tq:") && chatId) {
    const tqCb = parseTqCallback(data);
    if (!tqCb || !_clicker) { await answerCallback(cq.id); return; }
    if (_isImp) { await answerCallback(cq.id, "👁 Faqat o'qish — /admin"); return; }
    const p = await getRolePersona(admin, _clicker.id);
    if (p !== "teacher" && p !== "admin") { await answerCallback(cq.id, "⛔"); return; }
    await answerCallback(cq.id);
    const inPlace = tqCb.kind === "summary" || tqCb.kind === "list";
    await handleTqCallback(admin, tqCb, {
      chatId, messageId: inPlace ? (cq.message?.message_id ?? null) : null,
      viewer: { id: _clicker.id, isAdmin: p === "admin" }, tgId,
    }, supportDeps(admin));
    return;
  }
  // 🆘 the support inbox: sup:i (summary) · sup:l:<n|o>:<page> (a list) · sup:o:<id> (open a ticket). Admin, real clicker.
  const inboxCb = data.startsWith("sup:") ? parseInboxCallback(data) : null;
  if (inboxCb && chatId) {
    if (!_clicker) { await answerCallback(cq.id); return; }
    if (_isImp) { await answerCallback(cq.id, "👁 Faqat o'qish — /admin"); return; }
    if ((await getPersona(admin, _clicker.id)) !== "admin") { await answerCallback(cq.id, "⛔"); return; }
    await answerCallback(cq.id);
    await handleInboxCallback(admin, inboxCb, chatId, inboxCb.kind === "open" ? null : (cq.message?.message_id ?? null), supportDeps(admin));
    return;
  }
  if (data.startsWith("sup:") && chatId) {
    const sc = parseSupportCallback(data);
    if (!sc || !_clicker) { await answerCallback(cq.id); return; }
    if (_isImp) { await answerCallback(cq.id, "👁 Faqat o'qish — /admin"); return; }
    if ((await getPersona(admin, _clicker.id)) !== "admin") { await answerCallback(cq.id, "⛔"); return; }
    await answerCallback(cq.id);
    if (sc.action === "reply") await startAdminReply(admin, chatId, tgId, sc.id, supportDeps(admin));
    else await markSolved(admin, sc.id, _clicker.id, chatId, supportDeps(admin));
    return;
  }
  // 🤖 the support agent's proposal card (support-agent.ts): ✅ approve (+ confirm for a data fix) / ❌ reject.
  // Real clicker only (impersonation refused above); support_apply_fix re-checks the admin role in SQL.
  if (data.startsWith("sa:") && chatId) {
    if (!_clicker) { await answerCallback(cq.id); return; }
    if ((await getPersona(admin, _clicker.id)) !== "admin") { await answerCallback(cq.id, "⛔"); return; }
    await answerCallback(cq.id, data.startsWith("sa:c:") || data.startsWith("sa:r:") ? "⏳" : undefined);
    await handleSupportAgentCallback(admin, data, _clicker.id, chatId, cq.message?.message_id ?? null, supportDeps(admin));
    return;
  }

  // 📸 the profile card's Instagram button (ig-handle.ts)
  if (data === IG_CALLBACK && chatId) {
    if (!_clicker) { await answerCallback(cq.id); return; }
    if (_isImp) { await answerCallback(cq.id, "👁 Faqat o'qish — /admin"); return; }
    await answerCallback(cq.id);
    await startIgFlow(admin, chatId, tgId, _clicker.id, normLocale(_clicker.preferred_locale), igDeps());
    return;
  }

  if (data.startsWith("name:") && chatId) {
    if (!_clicker) { await answerCallback(cq.id); return; }
    if (_isImp) { await answerCallback(cq.id, "👁 Faqat o'qish — /admin"); return; }
    const locale: Locale = normLocale(_clicker.preferred_locale);
    const t = T[locale] as any;
    const action = data.slice("name:".length);

    if (action === "ok") {
      await admin.from("profiles").update({ name_confirmed_at: new Date().toISOString() }).eq("id", _clicker.id);
      await answerCallback(cq.id);
      await sendMessage(chatId, t.nameConfirmedOk);
      return;
    }
    if (action === "edit" || action === "retry") {
      await admin.from("bot_conversation_state").upsert({
        telegram_id: tgId,
        state: "awaiting_name",
        context: {},
        updated_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      });
      await answerCallback(cq.id);
      await sendMessage(chatId, t.nameAskInput);
      return;
    }
    if (action === "later") {
      await answerCallback(cq.id);
      await sendMessage(chatId, t.nameLater);
      return;
    }
    if (action === "yes") {
      const { data: st } = await admin
        .from("bot_conversation_state")
        .select("state, context, expires_at")
        .eq("telegram_id", tgId)
        .maybeSingle();
      const ctx = (st?.context || {}) as any;
      const notExpired = st?.expires_at ? new Date(st.expires_at).getTime() > Date.now() : false;
      if (st?.state === "confirm_name" && notExpired && typeof ctx.first === "string" && ctx.first) {
        const { error: upErr } = await admin.from("profiles").update({
          name: ctx.first,
          last_name: ctx.last || null,
          name_confirmed_at: new Date().toISOString(),
        }).eq("id", _clicker.id);
        if (upErr) {
          // Don't claim success on a failed write, and keep confirm_name so the student can
          // retry the same name with one more tap. Emit a DB-visible signal for the watchdog.
          console.error("name:yes update failed", { user_id: _clicker.id, err: upErr.message });
          try {
            await admin.from("admin_actions").insert({
              actor_user_id: _clicker.id, action: "name_update_failed",
              target_user_id: _clicker.id, details: { err: upErr.message },
            });
          } catch (_e) { /* audit best-effort */ }
          await answerCallback(cq.id, t.nameSaveError);
          return;
        }
        await admin.from("bot_conversation_state").delete().eq("telegram_id", tgId);
        cacheInvalidateUser(_clicker.id);
        await answerCallback(cq.id);
        const disp = `${ctx.first}${ctx.last ? " " + String(ctx.last).charAt(0) + "." : ""}`;
        await sendMessage(chatId, t.nameSaved(disp));
      } else {
        await answerCallback(cq.id);
      }
      return;
    }
    await answerCallback(cq.id);
    return;
  }



  // Student tapped a per-module button in /vazifalar — show per-SAP submit buttons for that module.
  if (data.startsWith("hw:mod:") && chatId) {
    const moduleId = data.slice("hw:mod:".length);
    if (!_clicker) { await answerCallback(cq.id); return; }
    await answerCallback(cq.id);
    // PR-1: an old /vazifalar message can list a module of the student's PREVIOUS course; its task buttons
    // would reopen and file work onto that course. Refuse before listing anything.
    if (_effId && await refuseOtherCourseTask(admin, chatId, _effId, normLocale(_clicker.preferred_locale), "hw:mod", { moduleId }, !_isImp)) return;
    const { data: allList } = await admin
      .from("homework_assignments")
      .select("id, title, max_score, task_number, sap_number, parent_id, module_id, is_active, modules(id, title, position)")
      .eq("module_id", moduleId)
      .eq("is_active", true);
    const list = (allList || []) as any[];
    if (!list.length) { await sendMessage(chatId, "Vazifa topilmadi."); return; }
    const parentIdsWithSap = new Set(list.filter((a) => a.parent_id).map((a) => a.parent_id));
    const leaves = list.filter((a) => a.parent_id || !parentIdsWithSap.has(a.id));
    leaves.sort((a, b) => (a.task_number ?? 1) - (b.task_number ?? 1) || ((a.sap_number ?? 0) - (b.sap_number ?? 0)));
    const leafIds = leaves.map((a) => a.id);
    const { data: subs } = await admin
      .from("homework_submissions")
      .select("id, assignment_id, score")
      .eq("user_id", _effId)
      .in("assignment_id", leafIds);
    const subMap = new Map((subs || []).map((s: any) => [s.assignment_id, s]));
    const modulePos = (list[0]?.modules?.position ?? 0) + 1;
    const moduleTitle = list[0]?.modules?.title || "";
    const buttons: any[][] = [];
    for (const a of leaves) {
      const tnLabel = `Vazifa ${displayStepNumber(a)}`;
      const title = (a.title || "").slice(0, 30);
      const s: any = subMap.get(a.id);
      if (s && s.score != null) {
        buttons.push([{ text: `🔁 ${tnLabel} — ${s.score}/${a.max_score} — qayta topshirish`, callback_data: `hw:resub_ask:${a.id}` }]);
      } else if (s) {
        buttons.push([{ text: `⏳ ${tnLabel} — kutilmoqda`, callback_data: `hw:start:${a.id}` }]);
      } else {
        buttons.push([{ text: `📤 ${tnLabel} — ${title}`, callback_data: `hw:start:${a.id}` }]);
      }
    }
    await sendMessage(chatId, `📝 ${modulePos}-MODUL — ${moduleTitle}\n\nVazifani qayta topshirish uchun, pastdagi tugmalardan birini bosib, topshiring`, { inline_keyboard: buttons });
    return;
  }

  // Student tapped "📤 Topshirish" in /vazifalar
  if (data.startsWith("hw:start:") && chatId) {
    const assignmentId = data.slice("hw:start:".length);
    const profile = await findProfileByTelegramId(admin, tgId);
    if (!profile) { await answerCallback(cq.id); return; }
    const locale: Locale = normLocale(profile.preferred_locale);
    await answerCallback(cq.id);
    await startHomeworkIntent(admin, chatId, profile, locale, assignmentId);
    return;
  }

  // Student tapped "🔁 qayta topshirish" — confirm with Yes/No before resetting score.
  if (data.startsWith("hw:resub_ask:") && chatId) {
    const assignmentId = data.slice("hw:resub_ask:".length);
    if (!_clicker) { await answerCallback(cq.id); return; }
    const locale: Locale = normLocale(_clicker.preferred_locale);
    const t = T[locale] as any;
    await answerCallback(cq.id);
    // PR-1: never offer to reopen a previous course's grade (the Yes button would reopen it).
    if (_effId && await refuseOtherCourseTask(admin, chatId, _effId, locale, "hw:resub_ask", { assignmentId }, !_isImp)) return;
    const { data: a } = await admin
      .from("homework_assignments")
      .select("id, max_score")
      .eq("id", assignmentId).maybeSingle();
    const { data: sub } = await admin
      .from("homework_submissions")
      .select("id, score, score_feedback")
      .eq("user_id", _effId).eq("assignment_id", assignmentId)
      .maybeSingle();
    if (!a || !sub || sub.score == null) {
      await sendMessage(chatId, t.gradeNotFound);
      return;
    }
    await sendMessage(chatId, t.hwResubAsk(sub.score, a.max_score, sub.score_feedback || ""), {
      inline_keyboard: [[
        { text: t.hwResubYes, callback_data: `hw:resub_yes:${assignmentId}` },
        { text: t.hwResubNo, callback_data: `hw:resub_no:${assignmentId}` },
      ]],
    });
    return;
  }

  if (data.startsWith("hw:resub_no:") && chatId) {
    const locale: Locale = normLocale(_clicker?.preferred_locale);
    const t = T[locale] as any;
    await answerCallback(cq.id, "OK");
    await sendMessage(chatId, t.hwResubCancelled);
    return;
  }

  if (data.startsWith("hw:resub_yes:") && chatId) {
    const assignmentId = data.slice("hw:resub_yes:".length);
    const profile = await findProfileByTelegramId(admin, tgId);
    if (!profile) { await answerCallback(cq.id); return; }
    const locale: Locale = normLocale(profile.preferred_locale);
    const t = T[locale] as any;
    await answerCallback(cq.id);
    const { data: sub } = await admin
      .from("homework_submissions")
      .select("id")
      .eq("user_id", profile.id).eq("assignment_id", assignmentId)
      .maybeSingle();
    if (!sub?.id) {
      await sendMessage(chatId, t.gradeNotFound);
      return;
    }
    // PR-1: the course check runs BEFORE start_homework_resubmission. That RPC flags the old grade stale
    // first, so a refusal only inside startHomeworkIntent would still leave a previous-course grade
    // reopened with no new attempt coming (every grade card below 70% carries this one-tap button, and it
    // never expires: 91 such 5.0 grades on 2026-09-30).
    if (await refuseOtherCourseTask(admin, chatId, profile.id, locale, "hw:resub_yes", { assignmentId })) return;
    const { error: rpcErr } = await admin.rpc("start_homework_resubmission", { p_submission_id: sub.id });
    if (rpcErr) {
      console.error("start_homework_resubmission failed", rpcErr);
      await sendMessage(chatId, t.hwResubError);
      return;
    }
    cacheInvalidateUser(profile.id);
    await startHomeworkIntent(admin, chatId, profile, locale, assignmentId, "hw:resub_yes");
    return;
  }


  // v3.14.32: teacher taps "🎯 Baholash" on auto-detected submission DM.
  if (data.startsWith("grade_task:") && chatId) {
    const parts = data.split(":");
    const assignmentId = parts[1];
    const studentProfileId = parts[2];
    const profile = await findProfileByTelegramId(admin, tgId);
    if (!profile) { await answerCallback(cq.id); return; }
    const persona = await getRolePersona(admin, profile.id);
    if (persona !== "admin" && persona !== "teacher") { await answerCallback(cq.id); return; }
    const { data: sub } = await admin
      .from("homework_submissions")
      .select("id")
      .eq("user_id", studentProfileId)
      .eq("assignment_id", assignmentId)
      .maybeSingle();
    await answerCallback(cq.id);
    if (!sub?.id) {
      await sendMessage(chatId, "Topshiriq topilmadi.");
      return;
    }
    const locale: Locale = normLocale(profile.preferred_locale);
    await startGradingFlow(admin, chatId, tgId, profile.id, sub.id, locale, persona === "admin");
    return;
  }

  if (data.startsWith("grade:open:") && chatId) {
    const submissionId = data.slice("grade:open:".length);
    const profile = await findProfileByTelegramId(admin, tgId);
    if (!profile) { await answerCallback(cq.id); return; }
    const persona = await getRolePersona(admin, profile.id);
    if (persona !== "admin" && persona !== "teacher") { await answerCallback(cq.id); return; }
    const locale: Locale = normLocale(profile.preferred_locale);
    await answerCallback(cq.id);
    await startGradingFlow(admin, chatId, tgId, profile.id, submissionId, locale, persona === "admin");
    return;
  }

  // Mini App voice bridge: "who is this voice note for?" (voice-bridge.ts). The question lives in the teacher's
  // private bot chat, and the held note + requests are read by the tapper's own telegram_id — owner-locked.
  if (data.startsWith("gvp:") && chatId) {
    if (_isImp) { await answerCallback(cq.id, "👁 Faqat o'qish — /admin"); return; }
    if (!_clicker || (_effPersona !== "admin" && _effPersona !== "teacher")) { await answerCallback(cq.id); return; }
    const locale: Locale = normLocale(_clicker.preferred_locale);
    await onVoicePick(voiceBridgeDeps(admin, chatId, tgId, _clicker.id, locale, _effPersona === "admin"), cq, locale);
    return;
  }

  // Teacher re-tag at grading time: hwmv:<subId> -> module picker -> hwmv:<subId>:<mIdx> ->
  // task picker -> hwmv:<subId>:<mIdx>:<lIdx> -> atomic move via admin_retag_submission RPC.
  // Indices (not UUIDs) keep callback_data under Telegram's 64-byte cap; the server re-derives
  // the real assignment through the SAME deterministic ordering (modules.position, computeLeaves).
  if (data.startsWith("hwmv:") && chatId) {
    if (_isImp) { await answerCallback(cq.id, "👁 Faqat o'qish — /admin"); return; }
    if (!_clicker) { await answerCallback(cq.id); return; }
    const persona = await getRolePersona(admin, _clicker.id);
    if (persona !== "admin" && persona !== "teacher") { await answerCallback(cq.id); return; }
    const locale: Locale = normLocale(_clicker.preferred_locale);
    const t = T[locale] as any;
    const parts = data.split(":"); // hwmv, subId[, mIdx[, lIdx]]
    const subId = parts[1];
    const { data: sub } = await admin.from("homework_submissions")
      .select("id, user_id, assignment_id, score, score_is_stale").eq("id", subId).maybeSingle();
    if (!sub) { await answerCallback(cq.id, t.gradeNotFound); return; }
    if (isSelfGrade(_clicker.id, sub.user_id)) {
      await answerCallback(cq.id);
      await refuseSelfGrade(admin, chatId, _clicker.id, subId, locale, "retag");
      return;
    }
    // C2 scope: a teacher may only re-tag work of their own groups (admins pass). multi-course PR 3b: the
    // SUBMISSION's group (a retag stays inside the task's course, so the group does not change with it).
    if (persona !== "admin") {
      if (!(await graderTeachesSubmission(admin, _clicker.id, sub.id, sub.user_id))) { await answerCallback(cq.id, "⛔"); return; }
    }
    // Movable while gradeable: ungraded OR reopened (stale). Firm grades stay immutable.
    if (sub.score != null && !(sub as any).score_is_stale) { await answerCallback(cq.id, t.retagGraded); return; }
    const { data: curA } = await admin.from("homework_assignments")
      .select("module_id, modules:module_id(course_id)").eq("id", sub.assignment_id).maybeSingle();
    const courseId = (curA as any)?.modules?.course_id;
    if (!courseId) { await answerCallback(cq.id, t.gradeNotFound); return; }
    const { data: mods } = await admin.from("modules")
      .select("id, position, title").eq("course_id", courseId).order("position");
    const ordered = (mods || []) as any[];
    if (!ordered.length) { await answerCallback(cq.id, t.retagNoTasks); return; }

    if (parts.length === 2) {
      await answerCallback(cq.id);
      const rows = ordered.map((m: any, i: number) =>
        [{ text: `M${(m.position ?? 0) + 1} · ${String(m.title || "").slice(0, 28)}`, callback_data: `hwmv:${subId}:${i}` }]);
      await sendMessage(chatId, t.retagPickModule, { inline_keyboard: rows });
      return;
    }

    const mIdx = Number(parts[2]);
    const mod = ordered[mIdx];
    if (!mod) { await answerCallback(cq.id); return; }
    const { data: asgs } = await admin.from("homework_assignments")
      .select("id, title, task_number, sap_number, parent_id, is_active, created_at, max_score, module_id")
      .eq("module_id", mod.id).eq("is_active", true);
    const allRows = (asgs || []) as any[];
    const leaves = computeLeaves(allRows as any) as any[];
    const leafLabel = (l: any) =>
      `V${displayStepNumber(l)} · ${String(l.title || "").slice(0, l.parent_id ? 20 : 24)}`;

    if (parts.length === 3) {
      await answerCallback(cq.id);
      if (!leaves.length) { await sendMessage(chatId, t.retagNoTasks); return; }
      const rows = leaves.map((l: any, i: number) =>
        [{ text: leafLabel(l), callback_data: `hwmv:${subId}:${mIdx}:${i}` }]);
      await sendMessage(chatId, t.retagPickTask(`M${(mod.position ?? 0) + 1}`), { inline_keyboard: rows });
      return;
    }

    const lIdx = Number(parts[3]);
    const leaf = leaves[lIdx];
    if (!leaf) { await answerCallback(cq.id); return; }
    const { data: res, error: rpcErr } = await admin.rpc("admin_retag_submission", {
      _submission: subId, _new_assignment: leaf.id,
    });
    if (rpcErr) {
      console.error("hwmv:rpc-err", JSON.stringify({ subId, leaf: leaf.id, err: rpcErr.message }));
      await answerCallback(cq.id, "⚠️");
      return;
    }
    const status = (res as any)?.status;
    const survivorId = (res as any)?.submission_id || subId;
    if (status === "same") { await answerCallback(cq.id, t.retagSame); return; }
    if (status === "already_graded") { await answerCallback(cq.id, t.retagGraded); return; }
    if (status === "target_graded") { await answerCallback(cq.id, t.retagTargetGraded); return; }
    if (status !== "moved" && status !== "merged") { await answerCallback(cq.id, t.gradeNotFound); return; }
    const lbl = `M${(mod.position ?? 0) + 1} · ${leafLabel(leaf)}`;
    await answerCallback(cq.id, "✅");
    // Refresh the grading session so the score prompt targets the surviving row + right max. One target at a
    // time (grading-guard.ts): this button sits on an OLDER prompt, so if she has since opened another homework,
    // this tap takes the session back — say what it replaces and name whose score the prompt now wants. The
    // reply anchor carries over only when the session was already on this homework.
    const { data: prevRow } = await admin.from("bot_conversation_state")
      .select("state, context, updated_at, expires_at").eq("telegram_id", tgId).maybeSingle();
    const replaced = replacedSessionNotice(prevRow ?? null, [subId, survivorId], Date.now(), locale);
    const prevCtx: any = prevRow?.context ?? {};
    const sameSession = (prevRow?.state === "grade_score" || prevRow?.state === "grade_comment")
      && [subId, survivorId].includes(prevCtx.submission_id);
    const { data: rStu } = await admin.from("profiles").select("name, last_name").eq("id", sub.user_id).maybeSingle();
    const rName = [rStu?.name, rStu?.last_name].filter(Boolean).join(" ") || null;
    await admin.from("bot_conversation_state").upsert({
      telegram_id: tgId,
      state: "grade_score",
      context: {
        submission_id: survivorId, max_score: leaf.max_score || 10, grader_id: _clicker.id, is_admin: persona === "admin",
        student_name: rName, ...(sameSession && typeof prevCtx.anchor_mid === "number" ? { anchor_mid: prevCtx.anchor_mid } : {}),
      },
      updated_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    });
    if (replaced) {
      await logHealth(admin, "grading_session_replaced", { ...replaced.details, to_submission_id: survivorId, via: "retag" }, {
        source: "telegram-bot-webhook", actorUserId: _clicker.id, targetResourceType: "homework_submission", targetResourceId: survivorId,
      });
    }
    await sendMessage(chatId, `${replaced ? `${replaced.text}\n\n` : ""}${t.retagDone(lbl)}\n${withWho(t.gradeAskScore(leaf.max_score || 10), rName, null)}`);
    // Tell the student (best-effort, their locale).
    try {
      const { data: stu } = await admin.from("profiles")
        .select("telegram_id, preferred_locale").eq("id", sub.user_id).maybeSingle();
      if (stu?.telegram_id) {
        const sLoc: Locale = normLocale(stu.preferred_locale);
        await sendMessage(Number(stu.telegram_id), (T[sLoc] as any).retagStudentNote(lbl));
      }
    } catch (_e) { /* best-effort */ }
    console.log("hwmv:done", JSON.stringify({ subId, survivorId, status, to: leaf.id, by: _clicker.id }));
    return;
  }

  // In-group homework picker taps: hwpk:<pendingId>:m:<mIdx> | :back | :t:<mIdx>:<lIdx>
  // Buttons are visible to the whole group — only the poster (or staff) may operate them.
  if (data.startsWith("hwpk:") && chatId) {
    const parts = data.split(":");
    const pid = parts[1];
    const { data: pending } = await admin.from("hw_pending_posts").select("*").eq("id", pid).maybeSingle();
    // Locale: prefer the pending owner's language (the picker is theirs).
    const { data: ownerProf } = pending
      ? await admin.from("profiles").select("id, preferred_locale").eq("id", pending.user_id).maybeSingle()
      : { data: null };
    const locale: Locale = normLocale(ownerProf?.preferred_locale || _clicker?.preferred_locale);
    const t = T[locale] as any;
    if (!pending || pending.state !== "pending") {
      await answerCallback(cq.id, t.pkExpired);
      try { await tgApi("deleteMessage", { chat_id: chatId, message_id: cq.message?.message_id }); } catch (_e) { /* ignore */ }
      return;
    }
    const isOwner = Number(pending.from_tg_id) === tgId;
    let allowed = isOwner;
    if (!allowed && _clicker) {
      const roles2 = await getUserRoles(admin, _clicker.id);
      const p2 = personaFor(roles2, null); // by role, whatever the mode (role-mode.ts)
      allowed = p2 === "admin" || p2 === "teacher";
      // A teacher-and-student user may operate someone else's picker only in a group they TEACH — never in the group
      // they study in, where the poster is a classmate. (Plain teachers: unchanged.)
      if (allowed && isDual(roles2)) {
        allowed = (await teacherGroups(admin, _clicker.id)).some((g) => g.id === pending.group_id);
      }
    }
    if (!allowed) { await answerCallback(cq.id, t.pkNotYours); return; }
    // CLOSED COURSE (2026-12-03): a picker opened before its course closed. Any tap consumes it with the sentence.
    const closedPk = await consumeClosedPending(closedDeps(admin), pending, "picker", locale,
      (html) => showNotFiledNote(admin, pending, html));
    if (closedPk) { await answerCallback(cq.id, courseClosedText(locale, closedPk.title)); return; }
    // Keep an actively-used picker from being swept mid-tap.
    await admin.from("hw_pending_posts")
      .update({ expires_at: new Date(Date.now() + 5 * 60_000).toISOString() }).eq("id", pid);
    // Engaged → suppress the pending ~10s "choose your task" reminder (set-once; never overwrites a
    // reminder already sent). Only a student who taps nothing gets nudged.
    await admin.from("hw_pending_posts")
      .update({ reminder_at: new Date().toISOString() }).eq("id", pid).is("reminder_at", null);

    const { data: mods } = await admin.from("modules")
      .select("id, position").eq("course_id", pending.course_id).order("position");
    const ordered = (mods || []) as any[];
    const editPicker = async (text: string, kb: any[][]) => {
      try {
        await tgApi("editMessageText", {
          chat_id: chatId, message_id: cq.message?.message_id,
          text, parse_mode: "HTML", disable_web_page_preview: true,
          reply_markup: { inline_keyboard: kb },
        });
      } catch (_e) { /* e.g. unchanged content — ignore */ }
    };

    if (parts[2] === "back") {
      await answerCallback(cq.id);
      const btns = ordered.map((m: any, i: number) => ({ text: `M${(m.position ?? 0) + 1}`, callback_data: `hwpk:${pid}:m:${i}` }));
      const rows: any[][] = [];
      for (let i = 0; i < btns.length; i += 4) rows.push(btns.slice(i, i + 4));
      await editPicker(t.pkAsk, rows);
      return;
    }

    if (parts[2] === "m") {
      const mod = ordered[Number(parts[3])];
      if (!mod) { await answerCallback(cq.id); return; }
      // Remember the student's module choice: if the picker expires before a task is tapped, the sweep files the post
      // INSIDE this module (chooseGuessLeaf). 2026-12-15: a tapped module 3 was ignored and the work filed under module 4.
      await admin.from("hw_pending_posts").update({ picked_module_id: mod.id }).eq("id", pid).eq("state", "pending");
      const { data: asgs } = await admin.from("homework_assignments")
        .select("id, title, task_number, sap_number, parent_id, is_active, created_at")
        .eq("module_id", mod.id).eq("is_active", true);
      const allRows = (asgs || []) as any[];
      const leaves = computeLeaves(allRows as any) as any[];
      // One task in the module: the module tap IS the choice (owner 2026-12-15) — continue as a tap on that task below,
      // so the already-graded / ungraded-prior screens still run. (That is where the student stopped: one more tap.)
      if (leaves.length === 1) {
        parts[2] = "t";
        parts[4] = "0";
      } else {
        await answerCallback(cq.id);
        if (!leaves.length) { await editPicker(`${t.pkAsk}\n\n${t.retagNoTasks}`, [[{ text: t.pkBack, callback_data: `hwpk:${pid}:back` }]]); return; }
        const rows = leaves.map((l: any, i: number) => [{
          // Step number = sap_number for SAP sub-steps ("V1/V2/V3" within the module), task_number
          // otherwise. Module context is already in the header (pkAskTask), so "V1" is unambiguous.
          text: `V${displayStepNumber(l)} · ${String(l.title || "").slice(0, l.parent_id ? 20 : 24)}`,
          callback_data: `hwpk:${pid}:t:${parts[3]}:${i}`,
        }]);
        rows.push([{ text: t.pkBack, callback_data: `hwpk:${pid}:back` }]);
        await editPicker(t.pkAskTask(`M${(mod.position ?? 0) + 1}`), rows);
        return;
      }
    }

    if (parts[2] === "t" || parts[2] === "r" || parts[2] === "a") {
      // "t" = first tap on a task; "a"/"r" only exist on the explicit choice buttons.
      const action: "fresh" | "append" | "replace" =
        parts[2] === "r" ? "replace" : (parts[2] === "a" ? "append" : "fresh");
      const mod = ordered[Number(parts[3])];
      if (!mod) { await answerCallback(cq.id); return; }
      const { data: asgs } = await admin.from("homework_assignments")
        .select("id, title, task_number, sap_number, parent_id, is_active, created_at, max_score")
        .eq("module_id", mod.id).eq("is_active", true);
      const leaves = computeLeaves(((asgs || []) as any)) as any[];
      const leaf = leaves[Number(parts[4])];
      if (!leaf) { await answerCallback(cq.id); return; }
      const lbl = `M${(mod.position ?? 0) + 1} · V${displayStepNumber(leaf)}`;
      // "Back" from the screens below goes to the task list — or, for a one-task module (where the module tap jumps
      // straight here), to the module list, so it can never loop back onto the same screen.
      const backCb = leaves.length > 1 ? `hwpk:${pid}:m:${parts[3]}` : `hwpk:${pid}:back`;
      // Refresh the pending row (media may have grown since the callback row was loaded).
      const { data: freshPending } = await admin.from("hw_pending_posts").select("*").eq("id", pid).maybeSingle();
      if (!freshPending || freshPending.state !== "pending") { await answerCallback(cq.id, t.pkExpired); return; }

      // First tap on a task that already has work → screen the choice BEFORE filing anything.
      if (parts[2] === "t") {
        const { data: prior } = await admin.from("homework_submissions")
          .select("id, score, score_is_stale, previous_score, media")
          .eq("user_id", freshPending.user_id).eq("assignment_id", leaf.id).maybeSingle();
        if (prior && prior.score != null && !prior.score_is_stale) {
          // Graded → resubmit-to-improve confirmation (shows the grade being improved).
          await answerCallback(cq.id);
          await editPicker(t.pkResubAsk(lbl, (prior.score ?? 0) as number, (leaf.max_score ?? 10) as number), [
            [{ text: t.pkResubYes, callback_data: `hwpk:${pid}:r:${parts[3]}:${parts[4]}` }],
            [{ text: t.pkBack, callback_data: backCb }],
          ]);
          return;
        }
        if (prior && prior.score == null) {
          // Ungraded prior work (e.g. forgot a file, or improving before grading) →
          // add files to it, or replace it entirely — the student decides.
          const n = Array.isArray((prior as any).media) ? (prior as any).media.length : 0;
          const gradeLine = (prior as any).previous_score != null
            ? `\n${t.pkPrevGrade((prior as any).previous_score, (leaf.max_score ?? 10) as number)}` : "";
          await answerCallback(cq.id);
          await editPicker(t.pkExistingAsk(lbl, n, gradeLine), [
            [{ text: t.pkAddFiles, callback_data: `hwpk:${pid}:a:${parts[3]}:${parts[4]}` }],
            [{ text: t.pkResubYes, callback_data: `hwpk:${pid}:r:${parts[3]}:${parts[4]}` }],
            [{ text: t.pkBack, callback_data: backCb }],
          ]);
          return;
        }
        // No prior work → file it fresh below.
      }

      const result = await finalizePendingPost(admin, freshPending, leaf.id, mod.id, false, action);
      if (result === "created" || result === "appended") {
        await answerCallback(cq.id, t.pkDone(lbl));
      } else if (result === "already_graded") {
        await answerCallback(cq.id, t.pkGradedAlready); // race: graded between screen and confirm
      } else if (result === "tier_locked") {
        await answerCallback(cq.id, t.pkTierLocked);
      } else if (result === "course_mismatch") {
        await answerCallback(cq.id, t.hwOtherCourseTask); // PR-1: stale picker after a course move
      } else if (result === "course_closed") {
        await answerCallback(cq.id); // the picker itself now carries the closed-course sentence
      } else {
        await answerCallback(cq.id, "⚠️");
      }
      return;
    }
    await answerCallback(cq.id);
    return;
  }

  // Teacher: re-show group picker
  // Teacher: per-module homework drilldown (thw:sub / thw:not : <groupId> : <moduleId>)
  if ((data.startsWith("thw:sub:") || data.startsWith("thw:not:")) && chatId) {
    if (!_clicker) { await answerCallback(cq.id); return; }
    if (_effPersona !== "teacher" && _effPersona !== "admin") { await answerCallback(cq.id); return; }
    const isSubmitted = data.startsWith("thw:sub:");
    const rest = data.slice(isSubmitted ? "thw:sub:".length : "thw:not:".length);
    const sep = rest.indexOf(":");
    if (sep <= 0) { await answerCallback(cq.id); return; }
    const groupId = rest.slice(0, sep);
    const modRef = rest.slice(sep + 1);
    // Validate teacher owns group (admins ok)
    if (_effPersona === "teacher") {
      const groups = await teacherGroups(admin, _effId);
      if (!groups.find((x) => x.id === groupId)) { await answerCallback(cq.id, "⛔"); return; }
    }
    await answerCallback(cq.id);
    // Payload carries the module POSITION (uuid pairs blow the 64-byte cap — audit BUG-3).
    // Resolve via the group's course; accept a 36-char uuid defensively.
    let moduleId = modRef.length === 36 ? modRef : "";
    if (!moduleId) {
      const { data: gRow } = await admin.from("groups").select("course_id").eq("id", groupId).maybeSingle();
      if (gRow?.course_id) {
        const { data: mRow } = await admin.from("modules").select("id")
          .eq("course_id", gRow.course_id).eq("position", parseInt(modRef, 10) || 0).maybeSingle();
        moduleId = mRow?.id ?? "";
      }
    }
    if (!moduleId) { return; }
    // Load group, module, students, submissions
    const [{ data: grp }, { data: mod }, { data: profs }, { data: asgs }] = await Promise.all([
      admin.from("groups").select("id,name").eq("id", groupId).maybeSingle(),
      admin.from("modules").select("id,position,title").eq("id", moduleId).maybeSingle(),
      admin.from("profiles").select("id,name,last_name,telegram_username,telegram_id").eq("group_id", groupId).is("archived_at", null),
      admin.from("homework_assignments").select("id,title,task_number,sap_number,parent_id").eq("module_id", moduleId).eq("is_active", true),
    ]);
    const students = (profs || []) as any[];
    const asgIds = ((asgs || []) as any[]).map((a) => a.id);
    const asgMap = new Map(((asgs || []) as any[]).map((a) => [a.id, a]));
    const { data: subs } = asgIds.length
      ? await admin.from("homework_submissions").select("user_id, assignment_id, telegram_message_url").in("assignment_id", asgIds).in("user_id", students.map((s) => s.id))
      : { data: [] as any[] };
    const byUser = new Map<string, any[]>();
    ((subs || []) as any[]).forEach((s) => {
      const arr = byUser.get(s.user_id) || [];
      arr.push(s);
      byUser.set(s.user_id, arr);
    });
    const tag = `M${(mod?.position ?? 0) + 1}`;
    const title = (mod?.title || "").slice(0, 40);
    const groupName = grp?.name || "";
    const submitted = students.filter((s) => byUser.has(s.id));
    const notSubmitted = students.filter((s) => !byUser.has(s.id));
    const list = isSubmitted ? submitted : notSubmitted;
    const fmtName = (p: any) => {
      const handle = (p.telegram_username || "").toString().trim();
      const h = handle ? (handle.startsWith("@") ? handle : `@${handle}`) : (p.telegram_id ? `(id:${p.telegram_id})` : "—");
      const n = [p.name, p.last_name].filter(Boolean).join(" ").trim();
      return n ? `<b>${csvEscapeHtml(n)}</b> ${csvEscapeHtml(h)}` : csvEscapeHtml(h);
    };
    const header = `${isSubmitted ? "✅" : "❌"} <b>${tag} — ${isSubmitted ? "Topshirgan" : "Topshirmagan"}</b> (${list.length}/${students.length})\n<i>${csvEscapeHtml(groupName)} · ${csvEscapeHtml(title)}</i>`;
    if (!list.length) {
      await sendMessage(chatId, `${header}\n\n—`);
      return;
    }
    const lines = list.map((p) => {
      if (isSubmitted) {
        const items = (byUser.get(p.id) || []).map((s) => {
          const a = asgMap.get(s.assignment_id) as any;
          const label = a ? `${tag}·V${displayStepNumber(a)}` : "vazifa";
          return s.telegram_message_url ? `<a href="${s.telegram_message_url}">${label}</a>` : label;
        }).join(", ");
        return `• ${fmtName(p)} — ${items}`;
      }
      return `• ${fmtName(p)}`;
    });
    const MAX = 3500;
    let buf = header + "\n\n";
    for (const ln of lines) {
      if ((buf + ln + "\n").length > MAX) {
        await sendMessage(chatId, buf);
        buf = "";
      }
      buf += ln + "\n";
    }
    if (buf.trim().length) await sendMessage(chatId, buf);
    return;
  }

  if (data === "tg:switch" && chatId) {
    if (!_clicker || _effPersona !== "teacher") { await answerCallback(cq.id); return; }
    const locale: Locale = normLocale(_clicker.preferred_locale);
    const groups = await teacherGroups(admin, _effId);
    await answerCallback(cq.id);
    if (groups.length >= 2) await showGroupPicker(chatId, locale, "switch", groups);
    return;
  }
  // Teacher group picker: tg:pick:<action>:<groupId>  (action = "switch" or a teacher cmd key)
  if (data.startsWith("tg:pick:") && chatId) {
    const rest = data.slice("tg:pick:".length);
    const idx = rest.lastIndexOf(":");
    if (idx <= 0) { await answerCallback(cq.id); return; }
    const action = rest.slice(0, idx);
    const groupId = rest.slice(idx + 1);
    if (!_clicker || _effPersona !== "teacher") { await answerCallback(cq.id); return; }
    const locale: Locale = normLocale(_clicker.preferred_locale);
    const t = T[locale] as any;
    if (_isImp && action === "baholash") { await answerCallback(cq.id, "👁 Faqat o'qish — /admin"); return; }
    const groups = await teacherGroups(admin, _effId);
    const g = groups.find((x) => x.id === groupId);
    if (!g) { await answerCallback(cq.id); return; }
    await admin.from("profiles").update({ active_teacher_group_id: g.id }).eq("id", _effId);
    await answerCallback(cq.id);
    if (action === "switch") {
      await sendWithKeyboard(chatId, t.tGroupSwitched(g.name), locale, false, "teacher");
    } else {
      const cmd = TEACHER_ACTION_CMD[action];
      if (cmd) await handleTeacherCommand(admin, chatId, _effId, locale, cmd, g.id);
    }
    return;
  }
  if ((data.startsWith("gs:list:") || data.startsWith("gs:pick:") || data.startsWith("gs:open:") || data.startsWith("gs:grp:") || data.startsWith("tr:") || data.startsWith("thm:")) && chatId) {
    if (!_clicker) { await answerCallback(cq.id); return; }
    if (_effPersona !== "admin" && _effPersona !== "teacher") { await answerCallback(cq.id); return; }
    const locale: Locale = normLocale(_clicker.preferred_locale);
    const isAdmin = _effPersona === "admin";
    let groupIdScope: string | null = null;
    if (!isAdmin) {
      const { data: pr } = await admin.from("profiles").select("active_teacher_group_id").eq("id", _effId).maybeSingle();
      const stored: string | null = pr?.active_teacher_group_id || null;
      // A preference, not a grant (teacher-scope.ts): a foreign or stale group falls back to all own groups.
      if (stored && _effId) {
        groupIdScope = taughtScope(stored, await teacherGroups(admin, _effId));
        if (!groupIdScope) {
          await logHealthOnce(admin, "teacher_scope_ignored", `${_effId}:${stored}`,
            { teacher_id: _effId, group_id: stored, callback: data.split(":").slice(0, 2).join(":") },
            { targetUserId: _effId, source: "telegram-bot-webhook" });
        }
      }
    }
    await answerCallback(cq.id);
    if (data.startsWith("gs:grp:")) {
      // Group chooser tap: explicit scope ("all" or a group the teacher owns).
      const tok = data.slice("gs:grp:".length);
      let scope: string | null = null;
      if (tok !== "all") {
        if (!isAdmin) {
          const tg2 = await teacherGroups(admin, _effId);
          if (!tg2.find((x: any) => x.id === tok)) { return; }
        }
        scope = tok;
      }
      await renderStudentPicker(admin, chatId, _effId, locale, isAdmin, 0, scope);
    } else if (data.startsWith("gs:list:")) {
      // gs:list:<page>[:<groupId|all>] — the token pins pagination to the chosen scope.
      const parts0 = data.slice("gs:list:".length).split(":");
      const page = parseInt(parts0[0], 10) || 0;
      const tok = parts0[1];
      let scope: string | null = null;
      if (tok && tok !== "all") {
        if (!isAdmin) {
          const tg2 = await teacherGroups(admin, _effId);
          if (!tg2.find((x: any) => x.id === tok)) { return; }
        }
        scope = tok;
      } else if (!tok) {
        scope = groupIdScope; // legacy buttons (pre-scope-token) keep old behavior
      }
      await renderStudentPicker(admin, chatId, _effId, locale, isAdmin, page, scope);
    } else if (data.startsWith("gs:pick:")) {
      const sid = data.slice("gs:pick:".length);
      await renderStudentBreakdown(admin, chatId, _effId, sid, locale, isAdmin);
    } else if (data.startsWith("gs:open:")) {
      const subId = data.slice("gs:open:".length);
      await startGradingFlow(admin, chatId, tgId, _effId, subId, locale, isAdmin);
    } else if (data.startsWith("tr:list:")) {
      const page = parseInt(data.slice("tr:list:".length), 10) || 0;
      await renderTeacherRoster(admin, chatId, _effId, locale, isAdmin, page, groupIdScope);
    } else if (data.startsWith("tr:stu:")) {
      const sid = data.slice("tr:stu:".length);
      await renderStudentModules(admin, chatId, _effId, sid, locale, isAdmin);
    } else if (data.startsWith("tr:mod:")) {
      const rest = data.slice("tr:mod:".length);
      const [sid, midOrPos, courseTok] = rest.split(":");
      if (sid && midOrPos) {
        // Payload carries the module POSITION (uuid pairs blow the 64-byte cap — audit BUG-2).
        // PR-1: resolve it among the modules the student has SUBMISSIONS in (the list this button came
        // from), by the submission's own course: the button's course token, else the only candidate, else
        // the current group's course. Accept a 36-char uuid defensively.
        let mid: string | null = midOrPos.length === 36 ? midOrPos : null;
        const { data: sp } = await admin.from("profiles").select("group_id, groups:group_id(course_id)").eq("id", sid).maybeSingle();
        const courseId = (sp as any)?.groups?.course_id ?? null;
        if (!mid) {
          const { data: sm } = await admin.from("homework_submissions")
            .select("homework_assignments!inner(modules!inner(id, position, course_id))").eq("user_id", sid);
          const submitted = ((sm || []) as any[]).map((r) => r?.homework_assignments?.modules).filter(Boolean);
          mid = pickSubmissionModule(submitted, parseInt(midOrPos, 10) || 0, { coursePrefix: courseTok ?? null, currentCourseId: courseId });
        }
        if (!mid && courseId) {
          // No submitted module at that position: the old rule (the current group's course), which shows "empty".
          const { data: m } = await admin.from("modules").select("id")
            .eq("course_id", courseId).eq("position", parseInt(midOrPos, 10) || 0).maybeSingle();
          mid = m?.id ?? null;
        }
        if (mid) await renderStudentModuleDetail(admin, chatId, _effId, sid, mid, locale, isAdmin);
      }
    } else if (data.startsWith("thm:list:")) {
      const page = parseInt(data.slice("thm:list:".length), 10) || 0;
      await renderTeacherModulePicker(admin, chatId, _effId, locale, isAdmin, page, groupIdScope);
    } else if (data.startsWith("thm:mod:")) {
      const mid = data.slice("thm:mod:".length);
      if (mid) await renderTeacherModuleDetail(admin, chatId, _effId, mid, locale, isAdmin, groupIdScope);
    }
    return;
  }

  if (data.startsWith("setlang:") && chatId) {
    const lang = data.split(":")[1] as Locale;
    if (["uz", "ru", "en"].includes(lang)) {
      const profile = await findProfileByTelegramId(admin, tgId);
      let persona: Persona = "student";
      if (profile) {
        await admin.from("profiles").update({ preferred_locale: lang }).eq("id", profile.id);
        persona = await getPersona(admin, profile.id);
      }
      await answerCallback(cq.id);
      await sendWithKeyboard(chatId, T[lang].langSet, lang, persona === "admin", persona);
      return;
    }
  }

  if (data.startsWith("settings:") && chatId) {
    const profile = await findProfileByTelegramId(admin, tgId);
    if (!profile) {
      await answerCallback(cq.id);
      return;
    }
    const locale: Locale = normLocale(profile.preferred_locale);
    const t = T[locale];
    const action = data.slice("settings:".length);

    // Every save is checked (saveBotSetting: error AND row count). A failed one answers an honest "not saved"
    // toast and leaves a bot_settings_save_failed row; the re-rendered panel shows what is really stored.
    const hourPicker = () => hourPickerKeyboard(t.back);
    const tzPicker = () => tzPickerKeyboard(t.back);

    const bellTarget = parseBellTarget(action);
    if (bellTarget !== null || action === "toggle_bell") {
      let newVal = bellTarget;
      if (newVal === null) {
        // Legacy keyboards (sent before the button carried its target state) still say "toggle_bell".
        const { data: cur } = await admin
          .from("profiles")
          .select("notifications_enabled")
          .eq("id", profile.id)
          .maybeSingle();
        newVal = !(cur?.notifications_enabled ?? true);
      }
      const ok = await saveBotSetting(admin, profile.id, { notifications_enabled: newVal });
      await answerCallback(cq.id, ok ? (newVal ? t.settingsBellOn : t.settingsBellOff) : t.settingsSaveFailed);
      await renderSettings(admin, chatId, profile.id, locale);
      return;
    }

    if (action === "disable_all") {
      const ok = await saveBotSetting(admin, profile.id, { notifications_enabled: false });
      await answerCallback(cq.id, ok ? t.settingsAllOff : t.settingsSaveFailed);
      await renderSettings(admin, chatId, profile.id, locale);
      return;
    }

    if (action === "pick_time") {
      // 08:00-22:00 only: cron-engagement never sends a daily reminder before 08:00 (bot-settings.ts).
      await answerCallback(cq.id);
      await sendMessage(chatId, t.settingsPickHour, hourPicker());
      return;
    }

    if (action.startsWith("set_time:")) {
      const hh = parseReminderHour(action.slice("set_time:".length));
      if (!hh) {
        // An old keyboard's 00:00-07:00 / 23:00 (or a forged value): say why, offer the valid hours, save nothing.
        await answerCallback(cq.id, t.settingsHourOutOfRange);
        await sendMessage(chatId, t.settingsPickHour, hourPicker());
        return;
      }
      const ok = await saveBotSetting(admin, profile.id, { reminder_time: `${hh}:00:00` });
      await answerCallback(cq.id, ok ? t.settingsTimeSet(`${hh}:00`) : t.settingsSaveFailed);
      await renderSettings(admin, chatId, profile.id, locale);
      return;
    }

    if (action === "pick_tz") {
      await answerCallback(cq.id);
      await sendMessage(chatId, t.settingsPickTz, tzPicker());
      return;
    }

    if (action.startsWith("set_tz:")) {
      const tz = parseTimezone(action.slice("set_tz:".length));
      if (!tz) {
        await answerCallback(cq.id, t.settingsNotOffered);
        await sendMessage(chatId, t.settingsPickTz, tzPicker());
        return;
      }
      const ok = await saveBotSetting(admin, profile.id, { timezone: tz });
      await answerCallback(cq.id, ok ? t.settingsTzSet(tz) : t.settingsSaveFailed);
      await renderSettings(admin, chatId, profile.id, locale);
      return;
    }

    if (action === "back") {
      await answerCallback(cq.id);
      await renderSettings(admin, chatId, profile.id, locale);
      return;
    }
  }

  await answerCallback(cq.id);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  // Warmth ping (GET) — keeps Edge Function warm via pg_cron net.http_get
  if (req.method === "GET") {
    return new Response(JSON.stringify({ ok: true, warm: true }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: corsHeaders });
  }

  // Internal ops branch (not from Telegram): migration broadcast, guarded by
  // INTERNAL_FN_SECRET — same pattern as the canary/cron functions.
  const internalSecret = req.headers.get("x-internal-secret") || "";
  const INTERNAL = Deno.env.get("INTERNAL_FN_SECRET") || "";
  if (internalSecret) {
    // Accept the env secret OR the DB-side internal_fn_secret() (callers like the minute
    // drainer only have the DB one).
    let okInternal = !!INTERNAL && internalSecret === INTERNAL;
    if (!okInternal) {
      try {
        const adminX = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
        const { data: s } = await adminX.rpc("internal_fn_secret");
        okInternal = !!s && internalSecret === String(s);
      } catch (_e) { /* fall through to 403 */ }
    }
    if (!okInternal) return new Response("Forbidden", { status: 403, headers: corsHeaders });
    let body: any = {};
    try { body = await req.json(); } catch { /* ignore */ }
    if (body?.action === "migration_broadcast") {
      const adminC = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const report = await runMigrationBroadcast(adminC, body.mode === "all" ? "all" : "test");
      return new Response(JSON.stringify(report), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    if (body?.action === "sweep_pending") {
      // Cron tick from the minute drainer: guarantees picker auto-fallback even when the group
      // is silent (the sweep used to run only on organic group traffic — quiet nights starved it).
      const adminC = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      __pkLastSweep = 0; // bypass the per-instance throttle for explicit ticks
      await sweepExpiredPendingPosts(adminC);
      // The ☰ sweep rides this minute tick in the background: bounded, lease-guarded, usually a no-op read
      // (menu-sweep.ts; kill-switch platform_settings.menu_button_sweep {"enabled": false}).
      scheduleMenuSweepTick(adminC, { base: MINIAPP_BASE });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    if (body?.action === "start_join_reconcile") {
      // cron 'bot-start-join-reconcile' (every 15 min): re-probe refused / never-onboarded /start senders (start-join.ts)
      const adminC = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      try {
        const report = await runStartJoinReconcileTick(adminC);
        return new Response(JSON.stringify(report), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      } catch (e) {
        await logHealth(adminC, "start_join_failed", { leg: "reconcile", error: redactSecrets(e).slice(0, 300) },
          { source: "telegram-bot-webhook" });
        return new Response(JSON.stringify({ status: "crashed" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
    }
    if (body?.action === "gated_channel_reconcile") {
      const adminC = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      try {
        const report = await runGatedChannelReconcile(adminC);
        return new Response(JSON.stringify(report), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      } catch (e) {
        await logHealthOnce(adminC, "gated_channel_failed", "reconcile", { step: "reconcile", error: redactSecrets(e).slice(0, 300) },
          { source: "telegram-bot-webhook" });
        return new Response(JSON.stringify({ status: "crashed" }), { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
    }
    if (body?.action === "menu_button_sweep") {
      // On demand: one tick now ({"restart": true} starts a fresh pass). Same bounds as the minute tick.
      const adminC = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const report = await runMenuSweepTick(adminC, { base: MINIAPP_BASE, restart: body.restart === true });
      return new Response(JSON.stringify(report), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
    return new Response(JSON.stringify({ error: "unknown action" }), { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  // Verify Telegram secret
  const incomingSecret = req.headers.get("x-telegram-bot-api-secret-token") || "";
  if (!WEBHOOK_SECRET || incomingSecret !== WEBHOOK_SECRET) {
    console.warn("webhook secret mismatch");
    return new Response("Forbidden", { status: 403, headers: corsHeaders });
  }
  if (!BOT_TOKEN) {
    return new Response("Bot not configured", { status: 500, headers: corsHeaders });
  }

  let update: any;
  try {
    update = await req.json();
  } catch {
    return new Response("Bad JSON", { status: 400, headers: corsHeaders });
  }

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
  const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(SUPABASE_URL, SERVICE_KEY);

  // Prime the teacher Mini App kill-switch (60s-cached) so every teacher-keyboard render in this
  // invocation reflects the current state. Best-effort — on failure the keyboard falls back to the
  // plain bot command.
  try { await loadTeacherMiniAppEnabled(admin); } catch (_e) { /* best-effort */ }
  try { await loadStudentMiniAppEnabled(admin); } catch (_e) { /* best-effort */ }

  // Diagnostic: log every incoming update shape (top-level keys + chat type/thread)
  try {
    const topKeys = Object.keys(update).filter((k) => k !== "update_id");
    const m = update.message || update.channel_post || update.edited_message;
    console.log("tg:update", JSON.stringify({
      keys: topKeys,
      chat_type: m?.chat?.type,
      chat_id: m?.chat?.id,
      thread_id: m?.message_thread_id,
      from_id: m?.from?.id,
      has_photo: !!m?.photo,
      has_doc: !!m?.document,
      has_video: !!m?.video,
      text_preview: (m?.text || m?.caption || "").slice(0, 40),
    }));
  } catch (_e) { /* noop */ }

  // v3.14.33: persist EVERY incoming update to webhook_inbox (best-effort, never fails request).
  const inboxId = await logWebhookInbox(admin, update);

  try {
    // Daily Tasks PR-4 (G15): the bot's own membership / rights changed in a chat. Recorded only for a chat
    // that holds a daily-task topic ('challenge_bot_status_changed' → health bot_status, watchdog alarm).
    // Nothing handled my_chat_member before (it fell through to the 200 below), so nothing else changes.
    if (update.my_chat_member) {
      try { await dailyTasks.onMyChatMember(admin, update.my_chat_member); } catch (e) { console.error("dt:mcm:err", String(e).slice(0, 200)); }
      return new Response("ok", { status: 200, headers: corsHeaders });
    }

    // Course membership (20261030145000, Challenge 7.0): someone joined or left a chat of a course that requires
    // Telegram membership. A join marks them a member at once (unlocks); a leave asks course-membership-check to
    // re-probe them (they may still be in the channel or another group) — the lock itself only ever comes from it.
    // Both RPCs are no-ops for a chat that belongs to no such course, and for anyone who is not enrolled there.
    // Gated channels (gated-channel.ts): a request to join CLAUDE MONTAJ — approved for DARSLIKLAR members, otherwise
    // left pending (never declined). Not a gated chat → ignored (200).
    if (update.chat_join_request) {
      try {
        const gate = gateFor(await loadGatedConfig(admin), Number(update.chat_join_request?.chat?.id));
        if (gate) await onJoinRequest(gatedDeps(admin), gate, update.chat_join_request);
      } catch (e) {
        await logHealthOnce(admin, "gated_channel_failed", `jr:${update.chat_join_request?.from?.id}`,
          { step: "join_request", error: String(e).slice(0, 200) }, { source: "telegram-bot-webhook" });
      }
      return new Response("ok", { status: 200, headers: corsHeaders });
    }

    if (update.chat_member) {
      const cm = update.chat_member;
      // Gated channels: someone joined CLAUDE MONTAJ by themselves (an open link) — kept if a DARSLIKLAR member,
      // removed otherwise. Approved requests / admin adds are never touched. Independent of the course logic below.
      try {
        const gate = gateFor(await loadGatedConfig(admin), Number(cm?.chat?.id));
        // removal is OFF unless the channel opts in (remove_non_members) — owner 2026-12-05: non-members are left alone
        if (gate?.remove_non_members && classifyChatMember(cm) === "self_join") await onSelfJoin(gatedDeps(admin), gate, cm.new_chat_member.user);
      } catch (e) {
        await logHealthOnce(admin, "gated_channel_failed", `cm:${cm?.new_chat_member?.user?.id}`,
          { step: "self_join", error: String(e).slice(0, 200) }, { source: "telegram-bot-webhook" });
      }
      const tg = Number(cm?.new_chat_member?.user?.id);
      const chat = Number(cm?.chat?.id);
      const st = cm?.new_chat_member?.status;
      if (Number.isSafeInteger(tg) && Number.isSafeInteger(chat) && !cm?.new_chat_member?.user?.is_bot) {
        const joined = st === "member" || st === "administrator" || st === "creator" ||
          (st === "restricted" && cm?.new_chat_member?.is_member === true);
        // supabase-js returns RPC failures as { error } (it does not throw): record them, or a broken join/leave path
        // would be silent (the 15-min checker still converges, so nobody is wrongly locked either way)
        let failure: string | null = null;
        try {
          const { error } = await admin.rpc(joined ? "course_membership_seen" : "course_membership_flag", { _telegram_id: tg, _chat_id: chat });
          if (error) failure = String(error.message ?? error).slice(0, 200);
        } catch (e) { failure = String(e).slice(0, 200); }
        if (failure) {
          console.error("course-membership:err", failure);
          await logHealth(admin, "course_membership_event_failed", { kind: joined ? "join" : "leave", chat_id: chat, error: failure },
            { source: "telegram-bot-webhook" });
        }
        // Multi-course (PR 3a): a registered student who JOINS a chat of an auto-add course (platform_settings
        // multi_course.auto_add_course_ids) gets that course as a second course, decided in SQL
        // (auto_add_course_on_join: not staff, not their main course, channel → its holding group, a real group's
        // chat → that group). Event-driven: no getChatMember probe ever runs for a registered user (CLAUDE.md).
        if (st === "member" || (st === "restricted" && cm?.new_chat_member?.is_member === true)) {
          try {
            const { data: aa, error: aaErr } = await admin.rpc("auto_add_course_on_join", { _telegram_id: tg, _chat_id: chat });
            if (aaErr) {
              await logHealth(admin, "multi_course_auto_add_failed", { source: "telegram_join", chat_id: chat, error: String(aaErr.message ?? aaErr).slice(0, 200) },
                { source: "telegram-bot-webhook" });
            } else if (aa && (aa.status === "added" || aa.status === "changed") && aa.user_id) {
              cacheInvalidateUser(String(aa.user_id));
            } else if (aa?.status === "ambiguous") {
              // two real groups behind one chat of an auto-add course: nobody is added (the group decides the tier) —
              // graceful, but never silent
              await logHealth(admin, "multi_course_auto_add_ambiguous", { chat_id: chat, groups: aa.groups ?? null },
                { source: "telegram-bot-webhook" });
            }
          } catch (e) {
            await logHealth(admin, "multi_course_auto_add_failed", { source: "telegram_join", chat_id: chat, error: String(e).slice(0, 200) },
              { source: "telegram-bot-webhook" });
          }
        }
        // Start-join (2026-12-02): someone the bot refused before they joined ("Bu bot faqat AI Creators talabalari
        // uchun.") is onboarded the moment they join. ONLY for a joiner WITHOUT a profile who pressed Start before;
        // a registered user is never probed (start-join.ts). The reconciler covers a missed join update.
        if (joined) await onStartJoin(admin, cm.new_chat_member.user, String(st));
      }
      return new Response("ok", { status: 200, headers: corsHeaders });
    }

    // U7: a student EDITING their homework post (e.g. replacing the photo) used to be ignored —
    // the submission kept the original file. Update the stored file_id + matching media item.
    if (update.edited_message) {
      const em = update.edited_message;
      // Daily Tasks PR-4 (C17): an edit to a captured daily-task item is re-judged by the engine (inert while
      // challenge_tasks is off). Best-effort and first, so the homework edit handling below is unchanged.
      try { await dailyTasks.onEdited(admin, em); } catch (e) { console.error("dt:edit:err", String(e).slice(0, 200)); }
      const emChatType = em.chat?.type;
      if ((emChatType === "supergroup" || emChatType === "group") && em.from?.id && !em.from.is_bot) {
        try {
          let newFileId: string | null = null; let newKind: string | null = null;
          if (Array.isArray(em.photo) && em.photo.length) { newFileId = em.photo[em.photo.length - 1].file_id; newKind = "photo"; }
          else if (em.video) { newFileId = em.video.file_id; newKind = "video"; }
          else if (em.document) { newFileId = em.document.file_id; newKind = "document"; }
          if (newFileId) {
            const emProfile = await findProfileByTelegramId(admin, em.from.id);
            if (emProfile) {
              // Update the submission that anchors on this exact message…
              const { data: hit } = await admin.from("homework_submissions")
                .select("id, media").eq("user_id", emProfile.id)
                .eq("telegram_chat_id", em.chat.id).eq("telegram_message_id", em.message_id).maybeSingle();
              if (hit) {
                const media2 = (Array.isArray(hit.media) ? hit.media : []).map((it: any) =>
                  (it?.msg_url && String(it.msg_url).endsWith(`/${em.message_id}`)) ? { ...it, file_id: newFileId, kind: newKind } : it);
                await admin.from("homework_submissions")
                  .update({ telegram_file_id: newFileId, telegram_file_kind: newKind, media: media2 }).eq("id", hit.id);
                console.log("hw:edit:updated-submission", JSON.stringify({ submission_id: hit.id, msg: em.message_id }));
              } else {
                // …or a media item appended under a different anchor (album member). Scan the
                // student's recent submissions in JS (jsonb text-matching isn't PostgREST-filterable).
                const { data: subs2 } = await admin.from("homework_submissions")
                  .select("id, media").eq("user_id", emProfile.id)
                  .order("submitted_at", { ascending: false }).limit(10);
                for (const s2 of (subs2 || []) as any[]) {
                  const arr = Array.isArray(s2.media) ? s2.media : [];
                  if (!arr.some((it: any) => it?.msg_url && String(it.msg_url).endsWith(`/${em.message_id}`))) continue;
                  const media3 = arr.map((it: any) =>
                    (it?.msg_url && String(it.msg_url).endsWith(`/${em.message_id}`)) ? { ...it, file_id: newFileId, kind: newKind } : it);
                  await admin.from("homework_submissions").update({ media: media3 }).eq("id", s2.id);
                  console.log("hw:edit:updated-media-item", JSON.stringify({ submission_id: s2.id, msg: em.message_id }));
                  break;
                }
              }
            }
          }
        } catch (e) { console.error("hw:edit:err", String(e)); }
      }
      return new Response("ok", { status: 200, headers: corsHeaders });
    }

    // Treat both message and channel_post as inbound for group topics (forum supergroups can deliver either)
    const inbound = update.message || update.channel_post;
    if (inbound) {
      const msg = inbound;
      // Group/supergroup posts (e.g. inside a forum topic) → homework intake only
      const chatType = msg.chat?.type;
      if (chatType === "supergroup" || chatType === "group" || chatType === "channel") {
        // v3.14.29: passively record topic messages for Statistika analytics.
        try { await recordGroupMessageEvent(admin, msg); } catch (e) { console.error("recordGroupMessageEvent failed", e); }
        // Daily Tasks PR-4 (§11.1): a post in a KUNLIK VAZIFALAR topic — (chat, thread) from the 60-second
        // challenge_task_topics() snapshot, never the thread number alone — goes to the SQL engine. FAIL CLOSED:
        // not a daily topic, challenge_tasks inactive (INERT at merge), the snapshot unavailable, or the engine
        // not taking it → handled:false, and today's handler below runs exactly as before.
        let dtHandled = false;
        try {
          const dt = await dailyTasks.onGroupMessage(admin, msg);
          if (dt.handled) {
            dtHandled = true;
            await updateInboxResolution(admin, inboxId, { skip_reason: "daily_task_topic", daily_task_outcome: dt.outcome ?? null });
          }
        } catch (e) {
          console.error("dt:dispatch:err", String(e).slice(0, 200));
          try {
            await logHealth(admin, "challenge_task_capture_failed", {
              reason: "handler_error", error: redactSecrets(e).slice(0, 200), chat_id: msg.chat?.id ?? null, message_id: msg.message_id ?? null,
            }, { source: "telegram-bot-webhook" });
          } catch (_e) { /* never let logging break the 200 */ }
        }
        if (dtHandled) return new Response("ok", { status: 200, headers: corsHeaders });
        // v3.14.40: handleGroupTopicMessage now auto-synthesizes an intent for the
        // sender when there's no pending /vazifalar intent. Strict per-sender
        // attribution is preserved inside the handler (anon/bot/unknown senders
        // are ignored; one student's post can never overwrite another's row).
        await updateInboxResolution(admin, inboxId, { skip_reason: "delegated_to_handler", homework_detector_fired: false });
        await handleGroupTopicMessage(admin, msg);
        return new Response("ok", { status: 200, headers: corsHeaders });
      }
    }
    if (update.message) {
      const msg = update.message;
      const text: string = msg.text || "";
      const tgUsername = (msg.from.username || "").toLowerCase();
      // v3.14.32: identity gate ONLY runs for private chats. Group/supergroup/channel
      // posts are handled above and must not be short-circuited here.
      const isPrivateChat = msg.chat?.type === "private";
      // v3.14.27: identity gate. Login deeplinks are the ONE exception (token carries identity).
      const isStartLogin = text.startsWith("/start ") && text.slice(7).trim().startsWith("login_");
      let profileForLocale: any = null;
      if (!isStartLogin) {
        profileForLocale = await resolveProfileForTelegramUser(admin, msg.from.id, tgUsername, "bot");
        if (isPrivateChat && profileForLocale) await stampBotWriteAccess(admin, profileForLocale, msg.from.id);
        if (!profileForLocale) {
          if (!isPrivateChat) {
            // Non-private and unregistered: silently ignore (no rate-limited reply).
            return new Response("ok", { status: 200, headers: corsHeaders });
          }
          // /myid is allowed for unregistered users so they can share their id with admin.
          if (text === "/myid") {
            const loc: Locale = normLocale(msg.from.language_code);
            await sendMessage(msg.chat.id, T[loc].myidResponse(msg.from.id));
          } else {
            await sendUnregisteredReply(admin, msg.chat.id, msg.from);
          }
          return new Response("ok", { status: 200, headers: corsHeaders });
        }
      }
      const locale: Locale = profileForLocale?.preferred_locale
        ? normLocale(profileForLocale.preferred_locale)
        : normLocale(msg.from.language_code);

      const persona: Persona = profileForLocale ? await getPersona(admin, profileForLocale.id) : "student";
      const adminFlag = persona === "admin";
      // By ROLE (getRolePersona), for flows a teacher explicitly started — a grading session, a curator answer: a
      // teacher-and-student user in student mode (role-mode.ts) is still a teacher there. getPersona just recorded
      // a dual user's chat, so this costs no query; for everyone else it equals `persona`.
      const rolePersona: Persona = persona === "student" && isPrivateChat && isDualChat(msg.chat.id) ? "teacher" : persona;

      // ☰ menu button for a RESOLVED member (non-members returned upstream), private chat only: 📝 Ustoz
      // (teacher/admin, teacher_miniapp) or 🚀 Ilovani ochish (student, student_miniapp); the default menu when
      // that flag is off. Throttled 1h/chat; can never block or break the actual interaction (menu-button.ts).
      if (isPrivateChat && profileForLocale) {
        try { await syncMenuLive(admin, msg.chat.id, menuSyncOpts(persona, locale)); } catch (_e) { /* best-effort */ }
      }

      // 🎓 / 👨‍🏫 mode switch (role-mode.ts): the button or a typed /oquvchi · /ustoz goes straight to handleCommand,
      // BEFORE any half-finished flow (a grading comment, a broadcast text, a curator answer) can swallow the label.
      if (isPrivateChat && profileForLocale && text) {
        const first = text.trim().split(/\s+/)[0] || "";
        const swCmd = modeButtonToCommand(text) ?? (modeForCommand(first) ? first : null);
        if (swCmd) {
          await handleCommand(admin, msg, swCmd);
          return new Response("ok", { status: 200, headers: corsHeaders });
        }
      }

      // ❓ a teacher's / admin's answer after «✍️ Javob yozish» on a curator question (teacher-questions-bot.ts)
      if (isPrivateChat && profileForLocale && (rolePersona === "teacher" || rolePersona === "admin")) {
        try {
          const consumedTq = await captureTqAnswer(admin, msg, { id: profileForLocale.id, isAdmin: rolePersona === "admin" },
            supportDeps(admin));
          if (consumedTq) return new Response("ok", { status: 200, headers: corsHeaders });
        } catch (e) {
          await logHealth(admin, "teacher_question_answer_failed", { stage: "capture", error: String((e as any)?.message ?? e).slice(0, 200) },
            { source: "telegram-bot-webhook", targetUserId: profileForLocale.id });
        }
      }

      // 🆘 support (support.ts): a pending description (text or screenshot), an admin's pending answer, or an admin's
      // REPLY to a ticket card. Runs before the media hint, so a screenshot sent for «❓ Yordam» is not taken as homework.
      if (isPrivateChat && profileForLocale) {
        try {
          const consumedSupport = await captureSupport(admin, msg, {
            id: profileForLocale.id,
            name: [profileForLocale.name, profileForLocale.last_name].filter(Boolean).join(" ") || (msg.from.first_name ?? ""),
            username: profileForLocale.telegram_username ?? msg.from.username ?? null,
            groupId: profileForLocale.group_id ?? null,
          }, persona === "admin", locale, supportDeps(admin));
          if (consumedSupport) return new Response("ok", { status: 200, headers: corsHeaders });
        } catch (e) {
          await logHealth(admin, "support_capture_failed", { error: String((e as any)?.message ?? e).slice(0, 200) },
            { source: "telegram-bot-webhook", targetUserId: profileForLocale.id });
        }
      }

      // U1: students WILL try DMing homework media to the bot. Point them to their group's
      // homework topic instead of ignoring them (rate-limited 15 min).
      if (isPrivateChat && persona === "student" && profileForLocale
          && (msg.photo || msg.video || msg.document)) {
        try {
          const since = new Date(Date.now() - 15 * 60_000).toISOString();
          const { data: rh } = await admin.from("notifications_log")
            .select("id").eq("user_id", profileForLocale.id)
            .eq("notification_type", "hw_dm_media_hint").gte("sent_at", since).limit(1);
          if (!rh || !rh.length) {
            let topicUrl: string | null = null;
            if (profileForLocale.group_id) {
              const { data: g0 } = await admin.from("groups")
                .select("homework_topic_url").eq("id", profileForLocale.group_id).maybeSingle();
              topicUrl = g0?.homework_topic_url ?? null;
            }
            const hint = {
              uz: "📌 Vazifalar botga emas, guruhingizdagi <b>UYGA VAZIFA</b> topigiga yuboriladi. O'sha yerga yuborsangiz, modul va vazifani tugmalar bilan tanlaysiz.",
              ru: "📌 Задания отправляются не боту, а в топик <b>UYGA VAZIFA</b> вашей группы. Там вы выберете модуль и задание кнопками.",
              en: "📌 Homework goes to your group's <b>UYGA VAZIFA</b> topic, not to the bot. Post it there and pick the module/task with the buttons.",
            }[locale];
            // Daily Tasks PR-4 (G14): a challenge-scope student (only while challenge_tasks is active) gets BOTH
            // topic buttons — the DM'd media may just as well be a daily task.
            let dailyUrl: string | null = null;
            try { dailyUrl = await dailyTasks.dailyTopicUrlFor(admin, profileForLocale.group_id); } catch (_e) { dailyUrl = null; }
            if (dailyUrl) {
              const dc = DAILY_COPY[locale];
              const rows: any[] = [];
              if (topicUrl) rows.push([{ text: dc.btnHwTopic, url: topicUrl }]);
              rows.push([{ text: dc.btnDailyTopic, url: dailyUrl }]);
              await sendMessage(msg.chat.id, `${hint}\n${dc.u1Daily}`, { inline_keyboard: rows });
            } else {
              await sendMessage(msg.chat.id, hint,
                topicUrl ? { inline_keyboard: [[{ text: "📥 Vazifa topigiga o'tish", url: topicUrl }]] } : undefined);
            }
            await admin.from("notifications_log").insert({
              user_id: profileForLocale.id, notification_type: "hw_dm_media_hint", sent_at: new Date().toISOString(),
            });
          }
        } catch (_e) { /* hint is best-effort */ }
        return new Response("ok", { status: 200, headers: corsHeaders });
      }

      if (text.startsWith("/start ")) {
        const arg = text.slice(7).trim();
        if (arg.startsWith("login_")) {
          const tok = arg.slice(6);
          await handleStartLogin(admin, msg, tok, locale);
        } else if (arg === "ig" && profileForLocale && isPrivateChat) {
          // ?start=ig (the daily Instagram card, the reminder DM): ask for the username right here (ig-handle.ts)
          // instead of only linking to the website's Sozlamalar.
          await startIgFlow(admin, msg.chat.id, msg.from.id, profileForLocale.id, locale, igDeps());
        } else if (/^(dt_[0-9]+|ig)$/.test(arg)) {
          // Daily Tasks PR-4 (§10.5): t.me/<bot>?start=dt_<id> from the group post → the task card with a
          // button to the student's OWN group's daily topic (G14); ?start=ig → where to set the Instagram handle.
          let answered = false;
          try { answered = await dailyTasks.onStart(admin, msg, arg, locale, profileForLocale); } catch (e) { console.error("dt:start:err", String(e).slice(0, 200)); }
          if (!answered) await sendWithKeyboard(msg.chat.id, T[locale].helpReply, locale, adminFlag, persona);
        } else {
          await sendWithKeyboard(msg.chat.id, T[locale].helpReply, locale, adminFlag, persona);
        }
      } else if (text === "/start") {
        // Teacher greeting: name + live pending count + where things are.
        if (persona === "teacher" && profileForLocale) {
          let pend = 0;
          try {
            const { data: pg } = await admin.rpc("teacher_groups", { uid: profileForLocale.id });
            pend = ((pg || []) as any[]).reduce((s, g) => s + (g.pending_homework || 0), 0);
          } catch (_e) { /* best-effort */ }
          const nm = csvEscapeHtml(profileForLocale.name || "");
          // teacher-ux.ts: the Profil line is now true (the card has TOP / Faolsizlar / Sozlamalar buttons), plus
          // where the ☰ "📝 Ustoz" app is. The reply keyboard is unchanged.
          const greet = teacherStartGreeting(locale, nm, pend, __teacherMiniAppEnabled?.on === true);
          await sendMessage(msg.chat.id, greet, withModeRow(msg.chat.id, getTeacherKeyboard(locale, pend), "teacher", locale));
        } else if (isPrivateChat && persona === "student" && profileForLocale) {
          await studentWelcome(admin, msg.chat.id, profileForLocale, locale);
        } else {
          await sendWithKeyboard(msg.chat.id, T[locale].helpReply, locale, adminFlag, persona);
        }
      } else if (text.startsWith("/")) {
        // Grading session intercepts /skip and /cancel for the in-progress flow
        if ((rolePersona === "teacher" || rolePersona === "admin") && profileForLocale) {
          const cmd0 = text.split(/\s+/)[0].toLowerCase();
          const passCmd = (cmd0 === "/asteacher" || cmd0 === "/aststudent") ? text.trim() : cmd0;
          if (cmd0 === "/skip" || cmd0 === "/cancel") {
            const consumed = await handleGradingSession(admin, msg, profileForLocale.id, locale, rolePersona === "admin");
            if (consumed) { /* done */ }
            else { await handleCommand(admin, msg, passCmd); }
          } else {
            await handleCommand(admin, msg, passCmd);
          }
        } else {
          const cmd0 = text.split(/\s+/)[0].toLowerCase();
          const passCmd = (cmd0 === "/asteacher" || cmd0 === "/aststudent") ? text.trim() : cmd0;
          await handleCommand(admin, msg, passCmd);
        }
      } else {
        // Grading conversation captures plain text replies first
        let consumed = false;
        if ((rolePersona === "teacher" || rolePersona === "admin") && profileForLocale) {
          // student mode: a session the teacher opened is still theirs, but a stray voice note with NO session gets
          // the student reply, not the teacher's "voice not saved" (noStateVoice=false)
          consumed = await handleGradingSession(admin, msg, profileForLocale.id, locale, rolePersona === "admin", persona !== "student");
        }
        if (!consumed && persona === "teacher" && profileForLocale) {
          consumed = await handleTeacherSession(admin, msg, profileForLocale.id, locale);
        }
        // ✏️ O'zgartirish: an admin's plain reply replaces that task's text (dtt: flow)
        if (!consumed && persona === "admin" && profileForLocale && isPrivateChat) {
          try {
            consumed = await captureTaskBodyReply(admin, msg, profileForLocale, text);
          } catch (_e) { /* a failed capture must not swallow the message */ }
        }
        // 📸 the Instagram username the bot asked for (ig-handle.ts)
        if (!consumed && profileForLocale && isPrivateChat) {
          try {
            consumed = await captureIgReply(admin, msg, profileForLocale.id, locale, text, igDeps());
          } catch (_e) { /* a failed capture must not swallow the message */ }
        }
        if (!consumed && profileForLocale && persona === "student") {
          // "Confirm your name" text capture (awaiting_name → confirm_name)
          try {
            const { data: nst } = await admin
              .from("bot_conversation_state")
              .select("state, expires_at")
              .eq("telegram_id", msg.from.id)
              .maybeSingle();
            if (nst?.state === "awaiting_name" && nst.expires_at && new Date(nst.expires_at).getTime() > Date.now()) {
              const t = T[locale] as any;
              const parsed = normalizeNameInput(text);
              if (!parsed) {
                await sendMessage(msg.chat.id, t.nameInvalid);
              } else {
                await admin.from("bot_conversation_state").upsert({
                  telegram_id: msg.from.id,
                  state: "confirm_name",
                  context: { first: parsed.first, last: parsed.last },
                  updated_at: new Date().toISOString(),
                  expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
                });
                await sendMessage(msg.chat.id, t.namePreview(parsed.first, parsed.last), { inline_keyboard: [[
                  { text: t.nameBtnYes, callback_data: "name:yes" },
                  { text: t.nameBtnRetry, callback_data: "name:retry" },
                ]] });
              }
              consumed = true;
            }
          } catch (_e) { /* best-effort */ }
        }
        if (!consumed) {
          const mapped = buttonTextToCommand(text);
          // A student who TYPES a problem ("darslar ochilmayapti", "ballarim qo'shilmagan") gets a «❓ Yordam» ticket, not a
          // menu screen (2026-10-11: 23 such messages were turned into screens and lost). The ticket path is the same as
          // after the button: open the support state, then capture this very message as the description.
          if (!mapped && isPrivateChat && persona === "student" && profileForLocale && looksLikeProblem(text)) {
            let opened = false;
            try {
              // Never over a flow the student is in the middle of (e.g. confirm_name) — only over nothing, an expired row
              // or the membership cache.
              const { data: live } = await admin.from("bot_conversation_state").select("state, expires_at")
                .eq("telegram_id", msg.from.id).maybeSingle();
              const busy = !!live && live.state !== "nm_cache" &&
                (!live.expires_at || new Date(live.expires_at).getTime() > Date.now());
              if (busy) throw new Error(`busy:${live!.state}`);
              await admin.from("bot_conversation_state").upsert({
                telegram_id: msg.from.id, state: "awaiting_support", context: { profile_id: profileForLocale.id, via: "typed_problem" },
                updated_at: new Date().toISOString(), expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
              });
              opened = true;
              const ticketed = await captureSupport(admin, msg, {
                id: profileForLocale.id,
                name: [profileForLocale.name, profileForLocale.last_name].filter(Boolean).join(" ") || (msg.from.first_name ?? ""),
                username: profileForLocale.telegram_username ?? msg.from.username ?? null,
                groupId: profileForLocale.group_id ?? null,
              }, false, locale, supportDeps(admin));
              if (ticketed) {
                await logHealth(admin, "support_ticket_from_typed_problem", { text: text.slice(0, 120) },
                  { source: "telegram-bot-webhook", targetUserId: profileForLocale.id });
                return new Response("ok", { status: 200, headers: corsHeaders });
              }
              await logHealth(admin, "support_capture_failed", { stage: "typed_problem", error: "not_ticketed" },
                { source: "telegram-bot-webhook", targetUserId: profileForLocale.id });
            } catch (e) {
              const err = String((e as any)?.message ?? e);
              if (!err.startsWith("busy:")) {
                await logHealth(admin, "support_capture_failed", { stage: "typed_problem", error: err.slice(0, 200) },
                  { source: "telegram-bot-webhook", targetUserId: profileForLocale.id });
              }
            }
            // No ticket → don't leave a live description state behind (the NEXT message would become a stray ticket).
            if (opened) {
              try {
                await admin.from("bot_conversation_state").delete()
                  .eq("telegram_id", msg.from.id).eq("state", "awaiting_support");
              } catch (_e) { /* expires in 30 min anyway */ }
            }
          }
          // A student who TYPES "uyga vazifa" / "Давом этамиз" / "Start" gets that screen (typed-intents.ts);
          // anything else still gets kbHint with the keyboard re-sent.
          const intent = !mapped && isPrivateChat && persona === "student" && profileForLocale ? typedIntent(text) : null;
          if (mapped) await handleCommand(admin, msg, mapped);
          else if (intent === "/start") await studentWelcome(admin, msg.chat.id, profileForLocale, locale);
          else if (intent) await handleCommand(admin, msg, intent);
          else if (isPrivateChat) await sendWithKeyboard(msg.chat.id, T[locale].kbHint, locale, adminFlag, persona);
        }
      }
    } else if (update.callback_query) {
      // v3.14.27: gate every callback on registered profile.
      const cq = update.callback_query;
      const tgUsername = (cq.from.username || "").toLowerCase();
      const cbProfile = await resolveProfileForTelegramUser(admin, cq.from.id, tgUsername, "bot");
      if (!cbProfile) {
        // Group-button taps by unknown users: ephemeral toast to the tapper only — the bot
        // must never post enrollment/non-member text INTO a group chat (pre-existing leak,
        // fixed with the membership gate 2026-07-13).
        if (cq.message?.chat?.type !== "private") {
          const loc: Locale = normLocale(cq.from.language_code);
          try { await answerCallback(cq.id, (T[loc] as any).nmNotMember); } catch (_e) {}
          return new Response("ok", { status: 200, headers: corsHeaders });
        }
        try { await answerCallback(cq.id); } catch (_e) {}
        if (cq.message?.chat?.id) {
          await sendUnregisteredReply(admin, cq.message.chat.id, cq.from);
        }
        return new Response("ok", { status: 200, headers: corsHeaders });
      }
      await handleCallback(admin, cq);
      // ☰ re-sync on an inline-button tap too (not only on typed messages) — after the reply, for the clicker's
      // OWN persona, private chat only; skips the persona lookup when this chat is fresh (menu-button.ts).
      if (cq.message?.chat?.type === "private") {
        try {
          const cbLocale: Locale = cbProfile.preferred_locale ? normLocale(cbProfile.preferred_locale) : normLocale(cq.from.language_code);
          const sig = flagSig(__studentMiniAppEnabled?.on === true, __teacherMiniAppEnabled?.on === true, MINIAPP_BASE);
          if (!liveFresh(Number(cq.message.chat.id), sig)) {
            const cbPersona = await getPersona(admin, cbProfile.id);
            await syncMenuLive(admin, Number(cq.message.chat.id), menuSyncOpts(cbPersona, cbLocale));
          }
        } catch (_e) { /* best-effort */ }
      }
    }
  } catch (e) {
    // A genuine, unhandled failure while processing a Telegram update — capture it DB-visibly so
    // the agent can classify it (real code bug vs transient) rather than it vanishing into logs.
    console.error("update handler error", redactSecrets((e as any)?.stack ?? e));
    try {
      const from = update?.message?.from || update?.callback_query?.from || update?.edited_message?.from;
      await logError(admin, "telegram-bot-webhook", e, {
        action: "update_handler",
        telegram_id: from?.id ?? null,
        context: { update_keys: Object.keys(update || {}).filter((k) => k !== "update_id") },
      });
    } catch (_e) { /* never let logging break the 200 */ }
  }

  // Always 200 OK so Telegram doesn't retry
  return new Response("ok", { status: 200, headers: corsHeaders });
});
