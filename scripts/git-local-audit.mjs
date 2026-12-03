#!/usr/bin/env node
// What on THIS machine is not on GitHub?  `npm run git:audit`  (add `-- --prune` to delete what is provably safe)
//
// Why (2026-12-03): a local branch held 3 commits that existed nowhere else, hidden among ~80 stale branches and 21
// leftover worktrees — squash merges make every merged branch LOOK unpushed, so the real one was invisible.
//
// Reports, per local branch: commits on no remote branch. A branch whose PR was squash-MERGED (gh) is "merged" even
// though its commits are not on any remote. Also: uncommitted changes in every worktree, and stashes.
// --prune deletes ONLY branches that are fully on a remote or whose PR merged, and are not checked out anywhere.
// Exit code 1 when something exists only here (so a hook or CI can flag it).
import { execFileSync } from "node:child_process";

const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
const gh = (...a) => { try { return execFileSync("gh", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
const prune = process.argv.includes("--prune");

git("fetch", "--quiet", "--prune", "origin");
const checkedOut = new Set(
  git("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("branch ")).map((l) => l.slice(7).replace("refs/heads/", "")),
);
// one gh call for every merged PR head
const mergedRaw = gh("pr", "list", "--state", "merged", "--limit", "1000", "--json", "headRefName", "-q", ".[].headRefName");
const merged = new Set((mergedRaw || "").split("\n").filter(Boolean));

const onlyHere = [], safe = [];
for (const b of git("for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").filter(Boolean)) {
  if (b === "main") continue;
  const n = Number(git("rev-list", "--count", b, "--not", "--remotes"));
  if (n === 0) safe.push([b, "on GitHub"]);
  else if (merged.has(b)) safe.push([b, "PR merged"]);
  else onlyHere.push([b, n, git("log", "-1", "--format=%cs %s", b).slice(0, 90)]);
}

const dirty = [];
for (const w of git("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9))) {
  let st = "";
  try { st = git("-C", w, "status", "--porcelain"); } catch { continue; }
  const lines = st.split("\n").filter((l) => l && !/deno\.lock$/.test(l));
  if (lines.length) dirty.push([w, lines.length]);
}
const stashes = git("stash", "list").split("\n").filter(Boolean);

console.log(`Local-only branches (commits on no remote, PR not merged): ${onlyHere.length}`);
for (const [b, n, s] of onlyHere) console.log(`  ! ${b} — ${n} commit(s), last: ${s}`);
console.log(`Worktrees with uncommitted changes: ${dirty.length}`);
for (const [w, n] of dirty) console.log(`  ! ${w} — ${n} file(s)`);
console.log(`Stashes: ${stashes.length}`);
for (const s of stashes) console.log(`  ! ${s}`);
if (mergedRaw === null) console.log("(gh unavailable: squash-merged branches are reported as local-only)");
console.log(`Branches safe to delete (on GitHub or PR merged): ${safe.length}${prune ? "" : "  — run with --prune to delete"}`);

if (prune) {
  for (const [b, why] of safe) {
    if (checkedOut.has(b)) { console.log(`  keep ${b} (checked out)`); continue; }
    git("branch", "-D", b);
    console.log(`  deleted ${b} (${why})`);
  }
}
process.exit(onlyHere.length || dirty.length || stashes.length ? 1 : 0);
