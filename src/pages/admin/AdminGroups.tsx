import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { SB_BASE } from "@/lib/supabaseBase";
import { PageShell } from "@/components/Layout";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Plus, Trash2, Users as UsersIcon, Upload, RefreshCw, UserPlus, Pencil, X } from "lucide-react";
import { Link } from "react-router-dom";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Checkbox } from "@/components/ui/checkbox";
import { useAuth } from "@/contexts/AuthContext";
import { getSiteUrl } from "@/lib/siteUrl";
import { mutate, mutateMany } from "@/lib/mutate";
import { escapeLike, parseTeacherInput, pickTeacher, TEACHER_PICK_ERROR } from "@/lib/teacherLookup";
import { DAILY_TOPIC_MSG, dailyTopicError, dailyTopicSaveMessage, parseTopicUrl } from "@/lib/dailyTaskTopic";
import { CLEAR_GROUP_WARNING, dbMoveRefusalText, isEngineFailure, loadGroupMovePlan } from "@/lib/courseMove";
import { toast } from "sonner";

const FN_BASE = `${SB_BASE}/functions/v1`;
const randPassword = () => Math.random().toString(36).slice(2, 10) + "!A1";

type Group = {
  id: string;
  name: string;
  course_id: string | null;
  tier_id: string | null;
  teacher_id: string | null;
  is_default: boolean;
  created_at: string;
  daily_task_topic_url?: string | null;
};

type Course = { id: string; title: string };

/** Challenge scope as platform_settings.challenge defines it (course_ids ∪ group_ids); display-only here. */
type ChallengeScope = { courses: string[]; groups: string[] };
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
type CourseTier = { id: string; course_id: string; name: string; position: number };

// Sentinel for "no tier / full access" inside the <Select> (Radix forbids an empty value).
const NO_TIER = "__none__";

type ProfileLite = {
  id: string;
  name: string | null;
  last_name?: string | null;
  email: string;
  telegram_username: string | null;
  telegram_id: number | null;
  group_id: string | null;
  status?: string | null;
  role_name?: "student" | "teacher" | "admin" | "superadmin";
};

const roleBadgeFor = (r?: string) => {
  const role = r || "student";
  const map: Record<string, { label: string; cls: string }> = {
    student: { label: "Talaba", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30" },
    teacher: { label: "Ustoz", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-400 border-sky-500/30" },
    admin: { label: "Admin", cls: "bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/30" },
    superadmin: { label: "Superadmin", cls: "bg-rose-700/20 text-rose-800 dark:text-rose-300 border-rose-700/40" },
  };
  const m = map[role] || map.student;
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${m.cls}`}>{m.label}</span>;
};

export default function AdminGroups() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [tiers, setTiers] = useState<CourseTier[]>([]);
  const [teachers, setTeachers] = useState<ProfileLite[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [topics, setTopics] = useState<Record<string, { configured: number; total: number }>>({});
  const [challengeScope, setChallengeScope] = useState<ChallengeScope>({ courses: [], groups: [] });
  const [loading, setLoading] = useState(true);

  const [openCreate, setOpenCreate] = useState(false);
  const [editGroup, setEditGroup] = useState<Group | null>(null);
  const [deleteGroup, setDeleteGroup] = useState<Group | null>(null);
  const [studentsGroup, setStudentsGroup] = useState<Group | null>(null);
  const [assignTeacherGroup, setAssignTeacherGroup] = useState<Group | null>(null);
  const [courseFilter, setCourseFilter] = useState<string>("all");
  // group id → its secondary teachers (group_teachers.is_primary=false), shown after the primary: «Barno, Feruza»
  const [coTeachersByGroup, setCoTeachersByGroup] = useState<Record<string, string[]>>({});

  const reload = async () => {
    setLoading(true);
    const [g, c, p, ct, ch, gt] = await Promise.all([
      supabase.from("groups").select("*").order("created_at", { ascending: false }),
      supabase.from("courses").select("id,title").order("title"),
      supabase.rpc("admin_list_users"),
      supabase.from("course_tiers").select("id,course_id,name,position").order("position"),
      // Which groups are in the 6.0 challenge (the daily-task topic badge is shown for those).
      supabase.from("platform_settings").select("value").eq("key", "challenge").maybeSingle(),
      supabase.from("group_teachers" as any).select("group_id, teacher_id, created_at").eq("is_primary", false).order("created_at"),
    ]);
    const coMap: Record<string, string[]> = {};
    for (const r of ((gt.data as unknown as { group_id: string; teacher_id: string }[]) || [])) {
      (coMap[r.group_id] ||= []).push(r.teacher_id);
    }
    setCoTeachersByGroup(coMap);
    const chv = ((ch.data as { value?: Record<string, unknown> } | null)?.value) ?? {};
    setChallengeScope({ courses: strList(chv.course_ids), groups: strList(chv.group_ids) });
    setGroups((g.data as Group[]) || []);
    setCourses((c.data as Course[]) || []);
    setTiers((ct.data as CourseTier[]) || []);
    const profiles = ((p.data as any[]) || []) as ProfileLite[];
    // teachers = users that already have role teacher (via has_role); fall back to anyone marked is_admin? we'll fetch from user_roles
    const { data: tr } = await supabase.from("user_roles").select("user_id").eq("role", "teacher" as any);
    const teacherIds = new Set((tr || []).map((r: any) => r.user_id));
    setTeachers(profiles.filter((u) => teacherIds.has(u.id)));
    // counts
    const { data: cnt } = await supabase.from("profiles").select("group_id");
    const map: Record<string, number> = {};
    ((cnt as any[]) || []).forEach((r) => {
      if (r.group_id) map[r.group_id] = (map[r.group_id] || 0) + 1;
    });
    setCounts(map);

    // Shared homework topic configured per group?
    const groupRows = ((g.data as any[]) || []) as any[];
    const tmap: Record<string, { configured: number; total: number }> = {};
    groupRows.forEach((gg) => {
      tmap[gg.id] = { configured: gg.homework_topic_url ? 1 : 0, total: 1 };
    });
    setTopics(tmap);
    setLoading(false);
  };

  useEffect(() => { reload(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const teacherLabel = (id: string | null) => {
    const t = teachers.find((u) => u.id === id);
    if (!t) return id ? id.slice(0, 8) : "—";
    return t.name || t.email || (t.telegram_username ? `@${t.telegram_username}` : t.id.slice(0, 8));
  };

  const courseTitle = (id: string | null) => courses.find((c) => c.id === id)?.title || "—";
  const tierName = (id: string | null) => tiers.find((t) => t.id === id)?.name || "To'liq";
  const visibleGroups = courseFilter === "all" ? groups : groups.filter((g) => g.course_id === courseFilter);

  return (
    <PageShell>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-2xl font-semibold">Groups</h1>
            <p className="text-sm text-muted-foreground">Manage student groups and assign teachers.</p>
          </div>
          <div className="flex items-center gap-2">
            <Select value={courseFilter} onValueChange={setCourseFilter}>
              <SelectTrigger className="w-[200px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All courses</SelectItem>
                {courses.map((c) => <SelectItem key={c.id} value={c.id}>{c.title}</SelectItem>)}
              </SelectContent>
            </Select>
            <Button onClick={() => setOpenCreate(true)}><Plus className="mr-2 h-4 w-4" />Create group</Button>
          </div>
        </div>

        <Card className="p-0 overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Course</TableHead>
                <TableHead>Tarif</TableHead>
                <TableHead>Teacher</TableHead>
                <TableHead>Students</TableHead>
                <TableHead>Topiklar</TableHead>
                <TableHead>Default</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-8">Loading…</TableCell></TableRow>
              ) : visibleGroups.length === 0 ? (
                <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-8">No groups yet.</TableCell></TableRow>
              ) : visibleGroups.map((g) => {
                return (
                <TableRow key={g.id}>
                  <TableCell className="font-medium">
                    <Link to={`/admin/groups/${g.id}`} className="hover:underline text-left">{g.name}</Link>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">{courseTitle(g.course_id)}</TableCell>
                  <TableCell>
                    {g.tier_id
                      ? <Badge variant="outline" className="text-[11px]">{tierName(g.tier_id)}</Badge>
                      : <span className="text-xs text-muted-foreground">To'liq</span>}
                  </TableCell>
                  <TableCell>
                    {g.teacher_id ? (
                      <span>
                        {teacherLabel(g.teacher_id)}
                        {(coTeachersByGroup[g.id] || []).filter((tid) => tid !== g.teacher_id).map((tid) => (
                          <span key={tid} title="Yordamchi ustoz">, {teacherLabel(tid)}</span>
                        ))}
                      </span>
                    ) : (coTeachersByGroup[g.id] || []).length ? (
                      <span title="Yordamchi ustoz(lar); asosiy ustoz tayinlanmagan">
                        {(coTeachersByGroup[g.id] || []).map(teacherLabel).join(", ")}
                      </span>
                    ) : (
                      <button
                        className="text-xs text-emerald-600 hover:text-emerald-700 hover:underline font-medium inline-flex items-center gap-1"
                        onClick={() => setAssignTeacherGroup(g)}
                      >
                        <Plus className="h-3 w-3" /> Ustoz tayinlash
                      </button>
                    )}
                  </TableCell>
                  <TableCell><Badge variant="secondary">{counts[g.id] || 0}</Badge></TableCell>
                  <TableCell>{(() => {
                    const tt = topics[g.id] || { configured: 0, total: 0 };
                    const hw = tt.configured > 0
                      ? <span className="inline-block px-2 py-0.5 rounded text-xs bg-emerald-500 text-white">✓ Topik sozlangan</span>
                      : <span className="inline-block px-2 py-0.5 rounded text-xs bg-rose-500 text-white">✗ Topik yo'q</span>;
                    // Daily-task topic: shown for 6.0 challenge groups (and any group that has one set).
                    const inChallenge = (!!g.course_id && challengeScope.courses.includes(g.course_id)) || challengeScope.groups.includes(g.id);
                    if (!inChallenge && !g.daily_task_topic_url) return hw;
                    return (
                      <div className="flex flex-wrap items-center gap-1">
                        {hw}
                        <span
                          title={g.daily_task_topic_url ? `Qo‘shimcha vazifalar topiki: ${g.daily_task_topic_url}` : "Qo‘shimcha vazifalar topiki sozlanmagan"}
                          className={`inline-block px-2 py-0.5 rounded text-xs border ${g.daily_task_topic_url
                            ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-400"
                            : "border-amber-500/40 text-amber-700 dark:text-amber-400"}`}
                        >{g.daily_task_topic_url ? "📅 ✓" : "📅 —"}</span>
                      </div>
                    );
                  })()}</TableCell>
                  <TableCell>
                    <Button
                      variant={g.is_default ? "default" : "outline"}
                      size="sm"
                      onClick={async () => {
                        if (!g.is_default) await mutateMany(() => supabase.from("groups").update({ is_default: false }).neq("id", g.id));
                        const r = await mutate(() => supabase.from("groups").update({ is_default: !g.is_default }).eq("id", g.id));
                        if (!r.ok) { if (r.reason !== "impersonation_readonly") toast.error(r.message ?? "Saqlanmadi"); return; }
                        toast.success(g.is_default ? "Cleared default" : "Set as default"); reload();
                      }}
                    >{g.is_default ? "Default" : "Set"}</Button>
                  </TableCell>
                  <TableCell className="text-right space-x-2">
                    <TooltipProvider delayDuration={150}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button variant="outline" size="sm" onClick={() => setEditGroup(g)} aria-label="Tahrirlash"><Pencil className="h-4 w-4" /></Button>
                        </TooltipTrigger>
                        <TooltipContent>Tahrirlash (nom, kurs, tarif, ustoz)</TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button variant="outline" size="sm" onClick={() => setStudentsGroup(g)} aria-label="Talabalar"><UsersIcon className="h-4 w-4" /></Button>
                        </TooltipTrigger>
                        <TooltipContent>Talabalar</TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button variant="outline" size="sm" onClick={() => setDeleteGroup(g)} aria-label="O'chirish"><Trash2 className="h-4 w-4" /></Button>
                        </TooltipTrigger>
                        <TooltipContent>O'chirish</TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  </TableCell>
                </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      </div>

      {(openCreate || editGroup) && (
        <GroupFormDialog
          group={editGroup}
          courses={courses}
          tiers={tiers}
          teachers={teachers}
          defaultCourseId={courseFilter !== "all" ? courseFilter : ""}
          onClose={() => { setOpenCreate(false); setEditGroup(null); }}
          onSaved={() => { setOpenCreate(false); setEditGroup(null); reload(); }}
        />
      )}

      <AlertDialog open={!!deleteGroup} onOpenChange={(o) => !o && setDeleteGroup(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete group?</AlertDialogTitle>
            <AlertDialogDescription>
              Group "{deleteGroup?.name}" will be removed. Students currently in this group will become ungrouped.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={async () => {
              if (!deleteGroup) return;
              const r = await mutate(() => supabase.from("groups").delete().eq("id", deleteGroup.id));
              if (!r.ok) { if (r.reason !== "impersonation_readonly") toast.error(r.message ?? "Saqlanmadi"); }
              else toast.success("Group deleted");
              setDeleteGroup(null); reload();
            }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {studentsGroup && (
        <GroupStudentsDialog
          group={studentsGroup}
          onClose={() => { setStudentsGroup(null); reload(); }}
        />
      )}
      {assignTeacherGroup && (
        <AddStudentToGroupDialog
          group={assignTeacherGroup}
          initialRole="teacher"
          onClose={() => setAssignTeacherGroup(null)}
          onCreated={() => { setAssignTeacherGroup(null); reload(); }}
        />
      )}
    </PageShell>
  );
}

const TG_URL_RE = /^https:\/\/t\.me\/(c\/\d+\/\d+|\+[\w-]+)/;

function GroupFormDialog({
  group, courses, tiers, teachers, defaultCourseId, onClose, onSaved,
}: {
  group: Group | null;
  courses: Course[];
  tiers: CourseTier[];
  teachers: ProfileLite[];
  defaultCourseId?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(group?.name || "");
  const [courseId, setCourseId] = useState<string>(group?.course_id || defaultCourseId || "");
  const [tierId, setTierId] = useState<string>(group?.tier_id || NO_TIER);
  const [teacherInput, setTeacherInput] = useState<string>("");
  const [teacherPick, setTeacherPick] = useState<string>(group?.teacher_id || "");
  // Additional (co-)teachers = group_teachers rows with is_primary=false. The primary stays on
  // teacherPick / groups.teacher_id (a DB trigger mirrors it as the is_primary row).
  const [coTeacherIds, setCoTeacherIds] = useState<string[]>([]);
  const { session } = useAuth();
  const [busy, setBusy] = useState(false);

  const [tgGroupUrl, setTgGroupUrl] = useState<string>("");
  const [tgGroupErr, setTgGroupErr] = useState<string>("");
  const [hwTopicUrl, setHwTopicUrl] = useState<string>("");
  const [hwTopicErr, setHwTopicErr] = useState<string>("");
  // «QO‘SHIMCHA VAZIFALAR» topic (6.0 challenge daily tasks). The DB trigger is the authority; dailyTopicError()
  // mirrors it so the admin sees the same message before saving.
  const [dailyUrl, setDailyUrl] = useState<string>("");
  const [dailyErr, setDailyErr] = useState<string>("");
  // undefined = not looked up (yet), null = the bot never saw this topic, string = its name.
  const [dailyTopicName, setDailyTopicName] = useState<string | null | undefined>(undefined);
  const [dailyLookupFailed, setDailyLookupFailed] = useState(false);
  // Whether groups.daily_task_topic_url exists yet. Vercel ships this page on merge while the migration applies
  // separately, so the column is probed ON ITS OWN: a missing column must never blank the other fields or make
  // the whole save fail. null = still probing.
  const [dailySupported, setDailySupported] = useState<boolean | null>(null);

  const editingId = group?.id ?? null;
  useEffect(() => {
    (async () => {
      const base = supabase.from("groups").select("daily_task_topic_url");
      const { data, error } = editingId ? await base.eq("id", editingId) : await base.limit(1);
      if (error) { setDailySupported(false); return; }
      setDailySupported(true);
      if (editingId) setDailyUrl(((data ?? [])[0]?.daily_task_topic_url) || "");
    })();
  }, [editingId]);

  // Load existing group telegram_group_url + shared homework topic on edit
  useEffect(() => {
    (async () => {
      if (group) {
        const { data: g } = await supabase
          .from("groups")
          .select("telegram_group_url, homework_topic_url")
          .eq("id", group.id)
          .maybeSingle();
        setTgGroupUrl(((g as any)?.telegram_group_url) || "");
        setHwTopicUrl(((g as any)?.homework_topic_url) || "");
        // Load current co-teachers (is_primary=false); the primary is shown via the Teacher picker.
        const { data: cts } = await supabase
          .from("group_teachers" as any)
          .select("teacher_id, is_primary")
          .eq("group_id", group.id);
        setCoTeacherIds((((cts as any[]) || []).filter((r) => !r.is_primary).map((r) => r.teacher_id)));
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group?.id]);

  const HW_TOPIC_RE = /^https?:\/\/t\.me\/c\/\d+\/(\d+)/;
  const parsedTopicId = (() => {
    const m = hwTopicUrl.trim().match(HW_TOPIC_RE);
    return m ? Number(m[1]) : null;
  })();

  const parsedDaily = useMemo(() => parseTopicUrl(dailyUrl), [dailyUrl]);
  const dailyLookupKey = parsedDaily && parsedDaily.topic > 1 ? `${parsedDaily.chatId}:${parsedDaily.topic}` : "";
  // Confirm the pasted topic by the name the bot recorded when it was created (admin_topic_lookup, admin-only).
  useEffect(() => {
    setDailyTopicName(undefined);
    setDailyLookupFailed(false);
    if (!dailyLookupKey) return;
    const [chat, topic] = dailyLookupKey.split(":").map(Number);
    let cancelled = false;
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc("admin_topic_lookup", { _chat: chat, _topic: topic });
      if (cancelled) return;
      if (error) { setDailyLookupFailed(true); return; }
      setDailyTopicName((data as string | null) ?? null);
    }, 350);
    return () => { cancelled = true; clearTimeout(t); };
  }, [dailyLookupKey]);

  // Tiers offered for the picked course (empty for non-tiered courses → only "To'liq").
  const courseTiers = useMemo(() => tiers.filter((t) => t.course_id === courseId), [tiers, courseId]);

  const submit = async () => {
    if (!name.trim()) { toast.error("Name required"); return; }
    if (!courseId) { toast.error("Course required — pick the course this group belongs to"); return; }

    let groupErr = "";
    let hwErr = "";
    if (tgGroupUrl.trim() && !TG_URL_RE.test(tgGroupUrl.trim())) {
      groupErr = "URL noto'g'ri (https://t.me/...)";
    }
    if (hwTopicUrl.trim() && !HW_TOPIC_RE.test(hwTopicUrl.trim())) {
      hwErr = "URL noto'g'ri (https://t.me/c/<chat>/<topic>)";
    }
    const dErr = dailySupported ? dailyTopicError(dailyUrl.trim(), hwTopicUrl.trim()) ?? "" : "";
    setTgGroupErr(groupErr);
    setHwTopicErr(hwErr);
    setDailyErr(dErr);
    if (groupErr || hwErr || dErr) { toast.error(dErr || "URL formatlarini tekshiring"); return; }

    setBusy(true);
    try {
      let teacher_id: string | null = teacherPick || null;
      const tIn = parseTeacherInput(teacherInput);
      if (tIn) {
        // 2026-12-03 identity audit (F7): case-insensitive, unique, and LINKED to a Telegram account — never the first
        // profile that happens to carry a (possibly stale) @username. See src/lib/teacherLookup.ts.
        const base = supabase.from("profiles").select("id, name, telegram_id, telegram_username").limit(5);
        const { data, error } = tIn.kind === "telegram_id"
          ? await base.eq("telegram_id", tIn.id)
          : await base.ilike("telegram_username", escapeLike(tIn.username));
        if (error) { toast.error("Ustozni qidirib bo'lmadi: " + error.message); setBusy(false); return; }
        const pick = pickTeacher((data || []) as any, tIn);
        if (!pick.ok) { toast.error(TEACHER_PICK_ERROR[pick.reason]); setBusy(false); return; }
        teacher_id = pick.id;
        await mutate(() => supabase.from("user_roles").insert({ user_id: teacher_id!, role: "teacher" as any }));
        toast.message(`Ustoz: ${pick.name || teacher_id}`);
      }
      const payload: any = {
        name: name.trim(),
        course_id: courseId,
        tier_id: tierId === NO_TIER ? null : tierId,
        teacher_id,
        telegram_group_url: tgGroupUrl.trim() || null,
        homework_topic_url: hwTopicUrl.trim() || null,
      };
      // Saved in the SAME statement as the homework URL: the trigger validates the pair together. Only sent once
      // the column exists (see dailySupported).
      if (dailySupported) payload.daily_task_topic_url = dailyUrl.trim() || null;
      let gid = group?.id as string | undefined;
      if (group) {
        const r = await mutate(() => supabase.from("groups").update(payload).eq("id", group.id));
        if (!r.ok) {
          if (r.reason === "impersonation_readonly") return;
          throw new Error(dailyTopicSaveMessage(r.message) ?? "Saqlab bo'lmadi");
        }
      } else {
        const { data: ins, error } = await supabase.from("groups").insert(payload).select("id").single();
        if (error) throw new Error(dailyTopicSaveMessage(error.message) ?? "Saqlab bo'lmadi");
        gid = (ins as any)?.id;
      }

      // Reconcile co-teachers (group_teachers.is_primary=false). The primary is handled by
      // teacher_id + the DB sync trigger, so exclude it and never touch the is_primary=true row.
      if (gid) {
        const desired = coTeacherIds.filter((tid) => tid && tid !== teacher_id);
        const { data: curRows } = await supabase
          .from("group_teachers" as any)
          .select("teacher_id")
          .eq("group_id", gid)
          .eq("is_primary", false);
        const current: string[] = (((curRows as any[]) || []).map((r) => r.teacher_id));
        const toInsert = desired.filter((tid) => !current.includes(tid));
        const toDelete = current.filter((tid) => !desired.includes(tid));
        if (toInsert.length) {
          const ir = await mutateMany(
            () => supabase.from("group_teachers" as any).insert(
              toInsert.map((tid) => ({ group_id: gid, teacher_id: tid, is_primary: false, created_by: session?.user?.id ?? null })),
            ),
            { expected: toInsert.length, returning: "teacher_id" },
          );
          if (!ir.ok) {
            if (ir.reason === "impersonation_readonly") return;
            throw new Error(ir.message ?? "Saqlab bo'lmadi");
          }
        }
        if (toDelete.length) {
          const dr = await mutateMany(
            () => supabase
              .from("group_teachers" as any)
              .delete()
              .eq("group_id", gid)
              .eq("is_primary", false)
              .in("teacher_id", toDelete),
            { expected: toDelete.length, returning: "teacher_id" },
          );
          if (!dr.ok) {
            if (dr.reason === "impersonation_readonly") return;
            throw new Error(dr.message ?? "Saqlab bo'lmadi");
          }
        }
      }

      toast.success("Guruh saqlandi");
      onSaved();
    } catch (e: any) {
      const msg: string = e?.message || "Saqlashda xatolik";
      // A daily-topic refusal from the trigger / unique index is also shown under its field.
      if ((Object.values(DAILY_TOPIC_MSG) as string[]).some((m) => msg.includes(m))) setDailyErr(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{group ? "Edit group" : "Create group"}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Group A" />
          </div>
          <div>
            <Label>Course <span className="text-rose-500">*</span></Label>
            <Select value={courseId} onValueChange={(v) => { setCourseId(v); setTierId(NO_TIER); }}>
              <SelectTrigger><SelectValue placeholder="Select a course" /></SelectTrigger>
              <SelectContent>
                {courses.map((c) => <SelectItem key={c.id} value={c.id}>{c.title}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Tarif</Label>
            <Select value={tierId} onValueChange={setTierId} disabled={!courseId}>
              <SelectTrigger><SelectValue placeholder="To'liq (tarifsiz)" /></SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_TIER}>To'liq (tarifsiz)</SelectItem>
                {courseTiers.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground mt-1">
              Bu guruhga qo'shilgan o'quvchilar shu tarifni oladi (ustozning uzaytirilgan yordami).
            </p>
          </div>
          <div>
            <Label>Teacher (existing)</Label>
            <Select value={teacherPick} onValueChange={(v) => { setTeacherPick(v); setCoTeacherIds((ids) => ids.filter((id) => id !== v)); }}>
              <SelectTrigger><SelectValue placeholder="— none —" /></SelectTrigger>
              <SelectContent>
                {teachers.map((t) => <SelectItem key={t.id} value={t.id}>{t.name || t.email}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label>Or assign teacher by Telegram id / @username</Label>
            <Input value={teacherInput} onChange={(e) => setTeacherInput(e.target.value)} placeholder="123456789 or @username" />
            <p className="text-xs text-muted-foreground mt-1">Will grant teacher role if not already assigned.</p>
          </div>
          <div>
            <Label>Qo'shimcha ustozlar (yordamchi)</Label>
            <Select
              value=""
              onValueChange={(v) => { if (v && !coTeacherIds.includes(v)) setCoTeacherIds([...coTeacherIds, v]); }}
            >
              <SelectTrigger><SelectValue placeholder="Yordamchi ustoz qo'shish…" /></SelectTrigger>
              <SelectContent>
                {teachers.filter((t) => t.id !== teacherPick && !coTeacherIds.includes(t.id)).map((t) => (
                  <SelectItem key={t.id} value={t.id}>{t.name || t.email}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {coTeacherIds.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-2">
                {coTeacherIds.map((cid) => {
                  const t = teachers.find((x) => x.id === cid);
                  return (
                    <Badge key={cid} variant="secondary" className="gap-1 pr-1">
                      {t ? (t.name || t.email) : cid}
                      <button
                        type="button"
                        aria-label="Olib tashlash"
                        className="ml-0.5 rounded hover:bg-muted p-0.5"
                        onClick={() => setCoTeacherIds(coTeacherIds.filter((x) => x !== cid))}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  );
                })}
              </div>
            )}
            <p className="text-xs text-muted-foreground mt-1">
              Bosh ustozdan tashqari, bu guruhni baholay oladigan qo'shimcha ustozlar (biri kasal bo'lsa yordam uchun).
            </p>
          </div>

          <div className="border-t pt-3 mt-3 space-y-3">
            <div className="font-semibold text-sm">📲 Telegram (ixtiyoriy)</div>
            <div>
              <Label className="text-xs">Telegram guruh URL</Label>
              <Input
                value={tgGroupUrl}
                onChange={(e) => { setTgGroupUrl(e.target.value); setTgGroupErr(""); }}
                placeholder="https://t.me/+abc123"
              />
              {tgGroupErr && <p className="text-xs text-rose-600 mt-1">{tgGroupErr}</p>}
            </div>
            <div>
              <Label className="text-xs">Vazifalar topiki URL</Label>
              <Input
                value={hwTopicUrl}
                onChange={(e) => { setHwTopicUrl(e.target.value); setHwTopicErr(""); }}
                placeholder="https://t.me/c/2123456789/65"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Bitta topik barcha vazifalar uchun (yoki bo'sh qoldiring).
              </p>
              {hwTopicErr && <p className="text-xs text-rose-600 mt-1">{hwTopicErr}</p>}
              {parsedTopicId !== null && (
                <p className="text-xs text-emerald-600 mt-1">Topik ID: {parsedTopicId}</p>
              )}
            </div>
            <div>
              <Label className="text-xs">Qo‘shimcha vazifalar topiki URL</Label>
              <Input
                value={dailyUrl}
                onChange={(e) => { setDailyUrl(e.target.value); setDailyErr(""); }}
                placeholder="https://t.me/c/4440955972/144"
                disabled={dailySupported !== true}
              />
              <p className="text-xs text-muted-foreground mt-1">
                Challenge guruhi uchun «QO‘SHIMCHA VAZIFALAR» topigi. Shu topikdagi xabarlar faqat qo‘shimcha vazifa ballarini oladi
                (chat, media va javob ballari berilmaydi). Bo'sh qoldirilsa — o'chiriladi.
              </p>
              {dailySupported === false && (
                <p className="text-xs text-amber-600 mt-1">Bu maydon hali bazada yo‘q (migratsiya qo‘llanmagan) — boshqa maydonlar odatdagidek saqlanadi.</p>
              )}
              {dailyErr && <p className="text-xs text-rose-600 mt-1">{dailyErr}</p>}
              {!dailyErr && parsedDaily && parsedDaily.topic > 1 && (
                <p className="text-xs mt-1">
                  <span className="text-emerald-600">Topik ID: {parsedDaily.topic}</span>
                  {dailyTopicName && <span className="text-emerald-600"> · Topik: «{dailyTopicName}»</span>}
                  {dailyTopicName === null && (
                    <span className="text-amber-600"> · Bu topik bot tomonidan ko‘rilmagan — havolani tekshiring</span>
                  )}
                  {dailyLookupFailed && <span className="text-muted-foreground"> · Topik nomini tekshirib bo‘lmadi</span>}
                </p>
              )}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{group ? "Save" : "Create"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function GroupStudentsDialog({ group, onClose }: { group: Group; onClose: () => void }) {
  const [students, setStudents] = useState<ProfileLite[]>([]);
  const [loginStats, setLoginStats] = useState<{ logged: number; total: number }>({ logged: 0, total: 0 });
  const [includeArchived, setIncludeArchived] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [importReport, setImportReport] = useState<{ created: number; moved: number; alreadyInGroup: number; errors: string[] } | null>(null);
  // Batch account type for CSV import. "" = keep (new users default 'paid', existing untouched).
  const [csvAcctType, setCsvAcctType] = useState<"" | "paid" | "provisional">("");
  const [openAdd, setOpenAdd] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const reload = async () => {
    setLoading(true);
    const { data } = await supabase
      .from("profiles")
      .select("id,name,last_name,email,telegram_username,telegram_id,group_id,status")
      .eq("group_id", group.id);
    const list = ((data as any[]) || []) as ProfileLite[];
    if (list.length) {
      const ids = list.map((p) => p.id);
      const { data: rs } = await supabase.from("user_roles").select("user_id, role").in("user_id", ids);
      const rank: Record<string, number> = { superadmin: 1, admin: 2, teacher: 3, student: 4 };
      const rolesMap: Record<string, string[]> = {};
      ((rs as any[]) || []).forEach((r) => { (rolesMap[r.user_id] ||= []).push(r.role); });
      list.forEach((p) => {
        const top = (rolesMap[p.id] || []).sort((a, b) => (rank[a] || 99) - (rank[b] || 99))[0];
        p.role_name = (top || "student") as any;
      });
    }
    setStudents(list);
    // admin_group_login_stats was DROPPED (migration 20260506142751 → admin_group_engagement_stats);
    // the dead call silently returned null → login stats showed 0/0. Use the live RPC, scoped to this
    // group; passing {p_window_days} selects the 3-arg overload unambiguously.
    const { data: ls } = await supabase.rpc("admin_group_engagement_stats" as any, { p_window_days: 7, p_group_id: group.id });
    const row = ((ls as any[]) || []).find((r: any) => r.group_id === group.id);
    setLoginStats({ logged: row?.logged_in_count || 0, total: row?.total_active || 0 });
    setLoading(false);
  };
  useEffect(() => { reload(); }, [group.id]);

  const exportCsvWithLogins = async () => {
    setExporting(true);
    try {
      const { data, error } = await supabase.rpc("admin_export_group_csv" as any, { _group_id: group.id, _include_archived: includeArchived });
      if (error) throw error;
      const rows = (data as any[]) || [];
      const headers = ["name","last_name","email","telegram_user_id","telegram_username","role","group_name","first_login_at","last_login_at","has_logged_in","lessons_completed","homework_avg","status","created_at"];
      const escape = (v: unknown) => {
        const s = v === null || v === undefined ? "" : String(v);
        return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const csv = [headers.join(","), ...rows.map((r: any) => headers.map((h) => escape(r[h])).join(","))].join("\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `group_${group.name.replace(/\s+/g, "_")}_logins.csv`; a.click();
      URL.revokeObjectURL(url);
      try {
        const { data: u } = await supabase.auth.getUser();
        await mutate(() => supabase.from("admin_actions" as any).insert({
          actor_user_id: u.user?.id,
          action: "exported_group_csv",
          target_resource_type: "group",
          target_resource_id: group.id,
          details: { row_count: rows.length, has_login_data: true },
        }));
      } catch {}
      toast.success(`${rows.length} qator eksport qilindi`);
    } catch (e: any) {
      toast.error(e?.message || "Eksport xatosi");
    } finally {
      setExporting(false);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm(`Talaba guruhdan chiqarilsinmi?\n\n${CLEAR_GROUP_WARNING}`)) return;
    const r = await mutate(() => supabase.from("profiles").update({ group_id: null }).eq("id", id));
    if (!r.ok) { if (r.reason !== "impersonation_readonly") toast.error(r.message ?? "Saqlanmadi"); return; }
    toast.success("Removed"); reload();
  };

  const findProfileId = async (rawValue: string): Promise<string | null> => {
    const v = rawValue.trim().replace(/^@+/, "");
    if (!v) return null;
    let q = supabase.from("profiles").select("id").limit(1);
    if (/^\d+$/.test(v)) q = q.eq("telegram_id", Number(v));
    else if (v.includes("@")) q = q.eq("email", v.toLowerCase());
    else q = q.eq("telegram_username", v as any);
    const { data } = await q.maybeSingle();
    return (data as any)?.id ?? null;
  };

  const handleCsv = async (file: File) => {
    setImporting(true);
    setImportReport(null);
    try {
      const text = await file.text();
      const rows = text.split(/\r?\n/).map(r => r.trim()).filter(Boolean);
      const first = rows[0]?.toLowerCase() || "";
      const hasHeader = /email|telegram|username|identifier/.test(first);
      const dataRows = hasHeader ? rows.slice(1) : rows;
      const identifiers = dataRows
        .map(r => r.split(",")[0]?.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);

      let created = 0, moved = 0, alreadyInGroup = 0;
      const errors: string[] = [];
      const toCreate: { email?: string; telegram_username?: string; telegram_user_id?: number; account_type?: "paid" | "provisional" }[] = [];
      const acct = csvAcctType || undefined; // only override when admin explicitly picked one

      for (const ident of identifiers) {
        const v = ident.replace(/^@+/, "");
        // Try existing match first
        const existingId = await findProfileId(ident);
        if (existingId) {
          // Check if already in this group
          const { data: prof } = await supabase.from("profiles").select("group_id").eq("id", existingId).maybeSingle();
          if ((prof as any)?.group_id === group.id) { alreadyInGroup++; continue; }
          // PR-3a: this direct write bypasses the engine's move guard, so apply the same rule here: a student
          // of ANOTHER course is never moved by a CSV (their waiting homework would follow them to this group's
          // teachers). Same-course moves go ahead as before. A check that cannot run moves nobody.
          if ((prof as any)?.group_id) {
            try {
              const plan = await loadGroupMovePlan(supabase, [existingId], group.id);
              const c = plan.cross[0];
              if (c) {
                errors.push(`${ident}: boshqa kursda ("${c.fromGroupName || "—"}", ${c.fromCourseTitle || "boshqa kurs"}) — ro'yxat bilan o'tkazilmaydi. Bittalab ko'chirish uchun: guruh sahifasi → «Talaba qo'shish».`);
                continue;
              }
            } catch (e: any) {
              errors.push(`${ident}: kursni tekshirib bo'lmadi (${e?.message || "xato"}) — o'tkazilmadi`);
              continue;
            }
          }
          const patch: Record<string, any> = { group_id: group.id };
          if (acct) patch.account_type = acct; // batch choice also applies to moved existing students
          const r = await mutate(() => supabase.from("profiles").update(patch as any).eq("id", existingId));
          // The database guard (20260930181010) may still refuse: homework can arrive after the check above, and it
          // also judges a student with no group yet (a placement), which the check above does not.
          if (!r.ok) { if (r.reason !== "impersonation_readonly") errors.push(`${ident}: ${dbMoveRefusalText(r.message) ?? r.message ?? "saqlanmadi"}`); }
          else moved++;
        } else {
          // Queue for creation
          if (/^\d+$/.test(v)) toCreate.push({ telegram_user_id: Number(v), account_type: acct });
          else if (v.includes("@")) toCreate.push({ email: v.toLowerCase(), account_type: acct });
          else toCreate.push({ telegram_username: v, account_type: acct });
        }
      }

      if (toCreate.length > 0) {
        const { data, error } = await supabase.functions.invoke("admin-create-students", {
          body: { students: toCreate, target_group_id: group.id, target_course_id: group.course_id ?? undefined, csv_import: true },
        });
        if (error) {
          errors.push(`create: ${error.message}`);
        } else {
          const results: any[] = (data as any)?.results || [];
          for (const r of results) {
            if (r.status === "created") created++;
            else if (r.status === "updated") moved++;
            else if (r.status === "already_in_group" || r.status === "skipped_already_in_group") alreadyInGroup++;
            // Every other status is a refusal/failure to SHOW (cross_course_refused, telegram_id_conflict, ...);
            // it used to vanish from the report when it wasn't "error"/"invalid_email".
            else if (isEngineFailure(r.status)) errors.push(`${r.identifier_used || r.email}: ${r.error || r.status}`);
          }
        }
      }

      setImportReport({ created, moved, alreadyInGroup, errors });
      const total = created + moved + alreadyInGroup;
      toast.success(`${total} ta talaba qo'shildi · ${created} yangi · ${moved} mavjud · ${alreadyInGroup} allaqachon guruhda`);
      if (errors.length) toast.error(`${errors.length} ta xato`);
      reload();
    } catch (e: any) {
      toast.error(e.message || "CSV o'qishda xato");
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase().replace(/^@/, "");
    const sorted = [...students].sort((a, b) =>
      ((a.name || "") + " " + (a.last_name || "")).localeCompare((b.name || "") + " " + (b.last_name || ""))
    );
    if (!s) return sorted;
    return sorted.filter((u) =>
      (u.name || "").toLowerCase().includes(s) ||
      (u.last_name || "").toLowerCase().includes(s) ||
      (u.email || "").toLowerCase().includes(s) ||
      (u.telegram_username || "").toLowerCase().includes(s) ||
      (u.telegram_id ? String(u.telegram_id) : "").includes(s) ||
      (u.role_name || "").toLowerCase().includes(s)
    );
  }, [students, search]);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-6xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Students in {group.name}</DialogTitle></DialogHeader>
        {(() => {
          const total = loginStats.total;
          const logged = loginStats.logged;
          const never = Math.max(0, total - logged);
          const pct = total > 0 ? Math.round((logged / total) * 100) : 0;
          const color = total === 0 ? "bg-muted" : logged === 0 ? "bg-rose-50 border-rose-200" : pct < 50 ? "bg-amber-50 border-amber-200" : "bg-emerald-50 border-emerald-200";
          return (
            <div className={`rounded border p-3 text-sm ${color}`}>
              <div>✅ Kirgan: <b>{logged}/{total}</b> ({pct}%)</div>
              <div className="text-xs text-muted-foreground mt-0.5">🚫 Hech qachon kirmagan: <b>{never}</b></div>
            </div>
          );
        })()}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setOpenAdd(true)}><UserPlus className="mr-1 h-4 w-4" />+ Yangi talaba qo'shish</Button>
          <Button variant="outline" disabled={exporting} onClick={exportCsvWithLogins}>
            <Upload className="mr-1 h-4 w-4 rotate-180" />{exporting ? "Eksport…" : "CSV (loginlar bilan)"}
          </Button>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer">
            <Checkbox checked={includeArchived} onCheckedChange={(v) => setIncludeArchived(!!v)} />
            Arxivni ham qo'shish
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2 rounded border bg-muted/30 p-2">
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) handleCsv(f); }}
          />
          <Select value={csvAcctType || "keep"} onValueChange={(v) => setCsvAcctType(v === "keep" ? "" : (v as "paid" | "provisional"))}>
            <SelectTrigger className="h-8 w-auto text-xs gap-1"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="keep">To'lov: standart</SelectItem>
              <SelectItem value="paid">✅ Hammasi To'liq</SelectItem>
              <SelectItem value="provisional">🔒 Hammasi Sinov</SelectItem>
            </SelectContent>
          </Select>
          <Button variant="outline" size="sm" disabled={importing} onClick={() => fileRef.current?.click()}>
            <Upload className="mr-1 h-4 w-4" />{importing ? "Yuklanmoqda…" : "CSV yuklash"}
          </Button>
          <span className="text-xs text-muted-foreground">
            Bitta ustun: email, @username yoki telegram_id (sarlavha ixtiyoriy)
          </span>
        </div>
        {importReport && (
          <div className="text-xs rounded border p-2 space-y-1">
            <div>✨ Yangi: <b>{importReport.created}</b> · 🔄 Mavjud (ko'chirildi): <b>{importReport.moved}</b> · ✅ Allaqachon: <b>{importReport.alreadyInGroup}</b> · ❌ Xato: <b>{importReport.errors.length}</b></div>
            {importReport.errors.length > 0 && (
              <div className="text-rose-600 break-all">{importReport.errors.slice(0, 10).join(" · ")}{importReport.errors.length > 10 ? "…" : ""}</div>
            )}
          </div>
        )}
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search…" />
        <div className="max-h-[60vh] overflow-auto border rounded">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Last name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Telegram ID</TableHead>
                <TableHead>Telegram</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Group</TableHead>
                <TableHead>Status</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? <TableRow><TableCell colSpan={9} className="text-center py-4 text-muted-foreground">Loading…</TableCell></TableRow>
              : filtered.length === 0 ? <TableRow><TableCell colSpan={9} className="text-center py-4 text-muted-foreground">No students.</TableCell></TableRow>
              : filtered.map((u) => (
                <TableRow key={u.id}>
                  <TableCell className="font-medium">{u.name || "—"}</TableCell>
                  <TableCell className="text-muted-foreground">{u.last_name || "—"}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{u.email}</TableCell>
                  <TableCell className="text-xs font-mono">{u.telegram_id ?? "—"}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{u.telegram_username ? `@${u.telegram_username}` : "—"}</TableCell>
                  <TableCell>{roleBadgeFor(u.role_name)}</TableCell>
                  <TableCell className="text-xs"><Badge variant="secondary" className="opacity-60">{group.name}</Badge></TableCell>
                  <TableCell>
                    <span className={`text-xs px-2 py-0.5 rounded-full ${u.status === "active" ? "bg-muted" : u.status === "archived" ? "bg-amber-500/10 text-amber-700 dark:text-amber-400" : "bg-destructive/10 text-destructive"}`}>
                      {u.status === "active" ? "Active" : u.status === "archived" ? "Arxiv" : "Inactive"}
                    </span>
                  </TableCell>
                  <TableCell><Button variant="ghost" size="sm" onClick={() => remove(u.id)}><Trash2 className="h-4 w-4" /></Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Close</Button></DialogFooter>
      </DialogContent>
      {openAdd && (
        <AddStudentToGroupDialog
          group={group}
          onClose={() => setOpenAdd(false)}
          onCreated={() => { setOpenAdd(false); reload(); }}
        />
      )}
    </Dialog>
  );
}

function AddStudentToGroupDialog({ group, onClose, onCreated, initialRole }: { group: Group; onClose: () => void; onCreated: () => void; initialRole?: "student" | "teacher" | "admin" }) {
  const { session } = useAuth();
  const [name, setName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState(randPassword());
  const [tgId, setTgId] = useState("");
  const [tgUser, setTgUser] = useState("");
  const [role, setRole] = useState<"student" | "teacher" | "admin">(initialRole || "student");
  const [accountType, setAccountType] = useState<"paid" | "provisional">("paid");
  const [sendInvite, setSendInvite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    setErr(null);
    const tgIdRaw = tgId.trim();
    const tgUserRaw = tgUser.trim().replace(/^@+/, "");
    const emailRaw = email.trim();
    if (!emailRaw && !tgIdRaw && !tgUserRaw) {
      setErr("Email, Telegram ID yoki Telegram username dan kamida bittasi kerak");
      return;
    }
    let tgIdNum: number | undefined;
    if (tgIdRaw) {
      const n = Number(tgIdRaw);
      if (!Number.isInteger(n) || n <= 0) { setErr("Telegram ID musbat butun son bo'lishi kerak"); return; }
      tgIdNum = n;
    }
    setBusy(true);
    try {
      // For admin role, do NOT pass target_group_id (admins not tied to group).
      // For teacher/student, pass it — backend assigns teacher_id or group_id accordingly.
      const extra: Record<string, unknown> = role === "admin" ? {} : { target_group_id: group.id, target_course_id: group.course_id ?? undefined };
      const r = await fetch(`${FN_BASE}/admin-create-students`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({
          students: [{
            name,
            last_name: lastName || undefined,
            email: emailRaw,
            password: password || undefined,
            telegram_username: tgUserRaw || undefined,
            telegram_user_id: tgIdNum,
            role,
            account_type: role === "student" ? accountType : undefined,
          }],
          send_invite: sendInvite,
          redirectTo: `${getSiteUrl()}/reset-password`,
          ...extra,
        }),
      });
      const res = await r.json();
      const result = res?.results?.[0];
      const okStatuses = ["created", "updated", "matched", "skipped_already_in_group"];
      if (result && okStatuses.includes(result.status)) {
        toast.success(role === "teacher" ? "Ustoz qo'shildi" : role === "admin" ? "Admin qo'shildi" : "Talaba qo'shildi");
        onCreated();
      } else {
        setErr(result?.error || res?.error || "Qo'shishda xatolik");
      }
    } catch (e: any) {
      setErr(e?.message || "Tarmoq xatosi");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Yangi foydalanuvchi qo'shish · {group.name}</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1.5"><Label>Ism</Label><Input value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="space-y-1.5"><Label>Familiya</Label><Input value={lastName} onChange={(e) => setLastName(e.target.value)} /></div>
          </div>
          <div className="space-y-1.5">
            <Label>Email (ixtiyoriy)</Label>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="optional" />
          </div>
          <div className="space-y-1.5">
            <Label>Parol</Label>
            <div className="flex gap-2">
              <Input value={password} onChange={(e) => setPassword(e.target.value)} />
              <Button type="button" variant="outline" size="icon" onClick={() => setPassword(randPassword())}><RefreshCw className="h-4 w-4" /></Button>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Telegram ID</Label>
            <Input value={tgId} onChange={(e) => setTgId(e.target.value.replace(/[^\d]/g, ""))} inputMode="numeric" placeholder="123456789" />
          </div>
          <div className="space-y-1.5">
            <Label>Telegram username (ixtiyoriy)</Label>
            <Input value={tgUser} onChange={(e) => setTgUser(e.target.value)} placeholder="@username" />
          </div>
          <div className="space-y-1.5">
            <Label>Rol</Label>
            <Select value={role} onValueChange={(v) => setRole(v as any)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="student">Talaba</SelectItem>
                <SelectItem value="teacher">Ustoz</SelectItem>
                <SelectItem value="admin">Admin</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {role !== "admin" && (
            <div className="space-y-1.5">
              <Label>{role === "teacher" ? "Mas'ul guruh" : "Guruh"}</Label>
              <Input value={group.name} disabled readOnly />
              {role === "teacher" && (
                <p className="text-xs text-muted-foreground">Yangi guruhga biriktirish eski guruhni o'zgartirmaydi</p>
              )}
            </div>
          )}
          {role === "student" && (
            <div className="space-y-1.5">
              <Label>To'lov holati</Label>
              <Select value={accountType} onValueChange={(v) => setAccountType(v as "paid" | "provisional")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="paid">✅ To'liq to'lagan — to'liq kirish</SelectItem>
                  <SelectItem value="provisional">🔒 Sinov (qisman to'lov) — darsliksiz</SelectItem>
                </SelectContent>
              </Select>
              {accountType === "provisional" && (
                <p className="text-xs text-amber-600 dark:text-amber-400 leading-snug">Darsliklar yopiq bo'ladi; uy vazifa, ball va statistika ishlaydi. To'liq to'lovdan keyin "To'liq"ga o'tkaziladi.</p>
              )}
            </div>
          )}
          <label className="flex items-center gap-2 text-sm cursor-pointer pt-1">
            <Checkbox checked={sendInvite} onCheckedChange={(v) => setSendInvite(!!v)} />
            Magic link yuborish
          </label>
          {err && <div className="text-sm text-destructive border border-destructive/40 rounded p-2 bg-destructive/10">{err}</div>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Bekor qilish</Button>
          <Button onClick={submit} disabled={busy}>{busy ? "Saqlanmoqda…" : "Saqlash"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
