/**
 * Trust rules for repo-local Pi config (`<repo>/.pi/agent`, `<repo>/.pi/settings.json`). Pure Node: no
 * Pi imports.
 *
 * A repo-local agent folder becomes the child's config root (`PI_CODING_AGENT_DIR`), and Pi treats a
 * config root as the user's own: its extensions, settings and models run without a trust prompt. So
 * the fork uses it only when ALL hold:
 *   1. the folder, `settings.json`, `models.json`, `auth.json` and the entries of `extensions/` are owned
 *      by this user, not links that leave the folder, and not writable by group or others;
 *   2. the repo is trusted: the nearest saved decision for the folder or a parent in Pi's own
 *      `<agent dir>/trust.json` is `true` (and not `false`), OR the folder or a parent is listed in
 *      `~/.config/pi-subagents/trusted-repos` (one absolute path per line, `#` comments);
 *   3. the trust files themselves are owned by this user and not writable by group or others.
 * Otherwise the child uses the user's own agent folder, and the reason is returned as one line.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

const myUid = (): number | null => (typeof process.getuid === "function" ? process.getuid() : null);

export function trustedReposFile(): string {
  const cfg = process.env.XDG_CONFIG_HOME?.trim();
  return join(cfg ? cfg : join(homedir(), ".config"), "pi-subagents", "trusted-repos");
}

function canon(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

/** True when `st` is owned by this user and group/others cannot write it. */
function ownedAndClosed(st: { uid: number; mode: number }): boolean {
  const uid = myUid();
  if (uid !== null && st.uid !== uid) return false;
  return (st.mode & 0o022) === 0;
}

/** Read a trust file only when it is a regular file, owned by this user and not group/other-writable. */
function readTrustText(file: string): string | null {
  try {
    const st = lstatSync(file, { throwIfNoEntry: false });
    if (!st || !st.isFile() || !ownedAndClosed(st)) return null;
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function ancestors(dir: string): string[] {
  const out: string[] = [];
  let cur = canon(dir);
  for (;;) {
    out.push(cur);
    const parent = dirname(cur);
    if (parent === cur) return out;
    cur = parent;
  }
}

/** Nearest saved Pi decision for `dir` or a parent: true, false, or null when none. */
export function piTrustDecision(dir: string, trustJsonFile: string): boolean | null {
  const text = readTrustText(trustJsonFile);
  if (text === null) return null;
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const entries = new Map<string, boolean>();
  for (const [k, v] of Object.entries(data)) if (typeof v === "boolean") entries.set(canon(k), v);
  for (const a of ancestors(dir)) {
    const v = entries.get(a);
    if (v !== undefined) return v;
  }
  return null;
}

/** True when `dir` or a parent is a line of the allow-list file. */
export function inAllowList(dir: string, allowFile: string): boolean {
  const text = readTrustText(allowFile);
  if (text === null) return false;
  const listed = new Set(
    text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#") && l.startsWith("/"))
      .map(canon),
  );
  return ancestors(dir).some((a) => listed.has(a));
}

export interface TrustFiles {
  piTrustFile: string;
  allowFile: string;
}

/** Is the repo that holds `dir` trusted for repo-local Pi config? */
export function isRepoTrusted(dir: string, files: TrustFiles): boolean {
  const decision = piTrustDecision(dir, files.piTrustFile);
  if (decision === false) return false;
  if (decision === true) return true;
  return inAllowList(dir, files.allowFile);
}

/** Why a folder is unsafe as a config root, or null when it is fine. Checks the top level of the folder and of `extensions/`. */
export function unsafeAgentDirReason(agentDir: string): string | null {
  const root = canon(agentDir);
  const inside = (p: string) => p === root || p.startsWith(root + sep);
  const check = (p: string): string | null => {
    const st = lstatSync(p, { throwIfNoEntry: false });
    if (!st) return null;
    if (st.isSymbolicLink()) {
      // The mode of a link is not meaningful: the target must stay in the folder and pass the checks itself.
      if (!inside(canon(p))) return `${p} is a link that leaves the folder`;
      const target = statSync(p, { throwIfNoEntry: false });
      return target && !ownedAndClosed(target) ? `${p} is not owned by you or is writable by others` : null;
    }
    return ownedAndClosed(st) ? null : `${p} is not owned by you or is writable by others`;
  };
  try {
    const rootSt = lstatSync(agentDir);
    if (rootSt.isSymbolicLink()) return `${agentDir} is a link`;
    const own = check(agentDir);
    if (own) return own;
    for (const name of ["settings.json", "models.json", "auth.json", "extensions", "agents", "prompts", "skills"]) {
      const bad = check(join(agentDir, name));
      if (bad) return bad;
    }
    const ext = join(agentDir, "extensions");
    if (existsSync(ext) && statSync(ext).isDirectory()) {
      for (const name of readdirSync(ext)) {
        const bad = check(join(ext, name));
        if (bad) return bad;
      }
    }
  } catch (err: any) {
    return `cannot inspect ${agentDir}: ${err?.message ?? err}`;
  }
  return null;
}

export interface LocalAgentDirDecision {
  /** Folder to use as the child's config root, or null to use the user's own. */
  dir: string | null;
  /** One line to show when a repo-local folder exists but was not used. */
  note?: string;
}

/**
 * Decide whether `<cwd>/.pi/agent` may be the child's config root.
 * `userAgentDir` is the user's own folder: when the repo-local path resolves to it, it is fine.
 */
export function decideLocalAgentDir(
  cwd: string | null,
  userAgentDir: string,
  files: TrustFiles,
): LocalAgentDirDecision {
  if (!cwd) return { dir: null };
  const local = join(cwd, ".pi", "agent");
  if (!existsSync(local)) return { dir: null };
  if (canon(local) === canon(userAgentDir)) return { dir: local };
  const unsafe = unsafeAgentDirReason(local);
  if (unsafe) {
    return { dir: null, note: `Ignored ${local} as config folder (${unsafe}); child uses ${userAgentDir}.` };
  }
  if (!isRepoTrusted(cwd, files)) {
    return {
      dir: null,
      note:
        `Ignored ${local} as config folder: repo is not trusted; child uses ${userAgentDir}. ` +
        `To trust it: mkdir -p ${dirname(trustedReposFile())} && echo ${cwd} >> ${trustedReposFile()} (or trust it in Pi).`,
    };
  }
  return { dir: local };
}
