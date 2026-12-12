/**
 * Private run state for sub-agents: the Claude sentinel files and the default launch-script folder.
 * Pure Node: no Pi imports.
 *
 * Root: `$XDG_STATE_HOME/pi-subagents/` or `~/.local/state/pi-subagents/`. Folders are 0700, owned by
 * this user, and never a symlink. Each Claude child gets its own new folder `run/claude-<id>/`
 * (created exclusively, so a pre-made folder or link makes the launch fail instead of being used).
 * The Stop hook writes `done` and `done.transcript` there with umask 077 (files 0600).
 */
import { chmodSync, lstatSync, mkdirSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const STALE_RUN_MS = 24 * 60 * 60 * 1000;
const ID_RE = /^[0-9A-Za-z-]+$/;
const myUid = (): number | null => (typeof process.getuid === "function" ? process.getuid() : null);

export function privateStateRoot(): string {
  const state = process.env.XDG_STATE_HOME?.trim();
  return join(state ? state : join(homedir(), ".local", "state"), "pi-subagents");
}

/** Create `dir` (and parents) when missing, then require: real folder, owned by this user, mode 0700. */
export function ensurePrivateDir(dir: string): string {
  let st = lstatSync(dir, { throwIfNoEntry: false });
  if (!st) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    st = lstatSync(dir);
  }
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`Unsafe sub-agent state folder: ${dir}`);
  const uid = myUid();
  if (uid !== null && st.uid !== uid) throw new Error(`Sub-agent state folder is not owned by this user: ${dir}`);
  if ((st.mode & 0o077) !== 0) chmodSync(dir, 0o700);
  return dir;
}

/** Folder for launch scripts when the caller gives no path. */
export function privateScriptsDir(): string {
  ensurePrivateDir(privateStateRoot());
  return ensurePrivateDir(join(privateStateRoot(), "scripts"));
}

export interface ClaudeRunPaths {
  dir: string;
  sentinel: string;
  transcript: string;
}

export function claudeRunPaths(dir: string): ClaudeRunPaths {
  const sentinel = join(dir, "done");
  return { dir, sentinel, transcript: `${sentinel}.transcript` };
}

/** Create the private folder for one Claude child. Throws when it already exists. */
export function createClaudeRunDir(id: string): ClaudeRunPaths {
  if (!ID_RE.test(id)) throw new Error(`Invalid sub-agent id: ${id}`);
  ensurePrivateDir(privateStateRoot());
  const runRoot = ensurePrivateDir(join(privateStateRoot(), "run"));
  sweepStaleRunDirs(runRoot);
  const dir = join(runRoot, `claude-${id}`);
  mkdirSync(dir, { mode: 0o700 }); // no `recursive`: EEXIST is an error
  return claudeRunPaths(dir);
}

/** Remove the files of one run folder, then the folder. Never recursive, never follows a link. Never throws. */
export function removeClaudeRunDir(dir: string): void {
  try {
    const st = lstatSync(dir, { throwIfNoEntry: false });
    if (!st || st.isSymbolicLink() || !st.isDirectory()) return;
    for (const name of readdirSync(dir)) {
      const f = join(dir, name);
      const fst = lstatSync(f, { throwIfNoEntry: false });
      if (fst && !fst.isDirectory()) unlinkSync(f);
    }
    rmdirSync(dir);
  } catch {}
}

/** Drop run folders a crashed Pi left behind for more than a day. */
export function sweepStaleRunDirs(runRoot: string, maxAgeMs = STALE_RUN_MS, now = Date.now()): void {
  try {
    for (const name of readdirSync(runRoot)) {
      if (!name.startsWith("claude-")) continue;
      const dir = join(runRoot, name);
      const st = lstatSync(dir, { throwIfNoEntry: false });
      if (st?.isDirectory() && now - st.mtimeMs > maxAgeMs) removeClaudeRunDir(dir);
    }
  } catch {}
}
