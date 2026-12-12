// Pure-logic tests for the security helpers. They import no Pi package, so
// `node --test test/security.test.ts` runs without node_modules.
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildLaunchScript, shellComment, shellEscape } from "../pi-extension/subagents/shell.ts";
import {
  claudeRunPaths,
  createClaudeRunDir,
  ensurePrivateDir,
  privateScriptsDir,
  removeClaudeRunDir,
  sweepStaleRunDirs,
} from "../pi-extension/subagents/private-state.ts";
import {
  decideLocalAgentDir,
  inAllowList,
  isRepoTrusted,
  piTrustDecision,
  unsafeAgentDirReason,
} from "../pi-extension/subagents/trust.ts";

const NASTY = [
  "plain",
  "it's",
  "'''",
  "a\nb\r\nc",
  "$HOME $(id) `id` ${x:-y}",
  "back\\slash \\' \\n",
  '"double" and "$x"',
  "tab\there",
  "ünïcödé 日本語 🚀   \u0085",
  "; rm -rf / #",
  "-n --flag",
  "",
  "~ * ? [a-z] {1,2} !! !$",
  "x".repeat(100000),
];

describe("shellEscape round trip through bash", () => {
  for (const text of NASTY) {
    it(`keeps ${JSON.stringify(text.slice(0, 40))} byte for byte`, () => {
      const script = `printf %s ${shellEscape(text)}`;
      const out = execFileSync("bash", ["-c", script], { encoding: "buffer" });
      assert.equal(out.toString("utf8"), text);
    });
  }

  it("keeps a name, a model, a cwd and a prompt in one command line", () => {
    const parts = ["printf", shellEscape("%s|"), shellEscape("na'me\n$(id)"), shellEscape("p/m`x`"), shellEscape("/tmp/a b/'c'"), shellEscape("sys\nprompt \"q\"")];
    const out = execFileSync("bash", ["-c", parts.join(" ")], { encoding: "utf8" });
    assert.equal(out, "na'me\n$(id)|p/m`x`|/tmp/a b/'c'|sys\nprompt \"q\"|");
  });

  it("refuses a NUL byte", () => {
    assert.throws(() => shellEscape("a\0b"), /NUL/);
  });
});

describe("launch script preamble", () => {
  it("turns every preamble line into a comment, so a newline in a name runs nothing", () => {
    const marker = join(mkdtempSync(join(tmpdir(), "pi-sub-pre-")), "pwned");
    try {
      const name = `x\ntouch ${marker}\r\ntouch ${marker} touch ${marker}`;
      const script = buildLaunchScript("true", `# Subagent launch script for ${name}\n# Surface: s`);
      for (const line of script.split("\n").slice(1, -2)) assert.ok(line.startsWith("#"), line);
      const dir = mkdtempSync(join(tmpdir(), "pi-sub-scr-"));
      try {
        const file = join(dir, "s.sh");
        writeFileSync(file, script, { mode: 0o700 });
        spawnSync("bash", [file]);
        assert.equal(existsSync(marker), false);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    } finally {
      rmSync(join(marker, ".."), { recursive: true, force: true });
    }
  });

  it("keeps a plain preamble and the command", () => {
    const script = buildLaunchScript("echo hi", "# a\n# b");
    assert.equal(script, "#!/bin/bash\n# a\n# b\necho hi\n");
    assert.equal(shellComment("one\ntwo"), "# one\n# two");
  });
});

describe("private state", () => {
  let base: string;
  const saved = process.env.XDG_STATE_HOME;
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "pi-sub-state-"));
    process.env.XDG_STATE_HOME = base;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = saved;
    rmSync(base, { recursive: true, force: true });
  });

  it("creates a 0700 run folder per child under the state root, not under /tmp", () => {
    const run = createClaudeRunDir("abc123");
    assert.ok(run.dir.startsWith(join(base, "pi-subagents", "run")));
    assert.equal(statSync(run.dir).mode & 0o777, 0o700);
    assert.equal(statSync(join(base, "pi-subagents")).mode & 0o777, 0o700);
    assert.deepEqual(claudeRunPaths(run.dir), run);
    assert.equal(run.transcript, `${run.sentinel}.transcript`);
  });

  it("fails when the child's folder already exists (exclusive create)", () => {
    createClaudeRunDir("dup1");
    assert.throws(() => createClaudeRunDir("dup1"), /EEXIST/);
  });

  it("refuses a bad id", () => {
    assert.throws(() => createClaudeRunDir("../x"), /Invalid/);
  });

  it("refuses a symlinked state folder", () => {
    const real = join(base, "elsewhere");
    mkdirSync(real);
    symlinkSync(real, join(base, "pi-subagents"));
    assert.throws(() => createClaudeRunDir("a1"), /Unsafe/);
  });

  it("tightens a loose folder", () => {
    const d = join(base, "loose");
    mkdirSync(d, { mode: 0o755 });
    chmodSync(d, 0o755);
    ensurePrivateDir(d);
    assert.equal(statSync(d).mode & 0o777, 0o700);
  });

  it("removeClaudeRunDir removes the files and the folder, and ignores a link", () => {
    const run = createClaudeRunDir("rm1");
    writeFileSync(run.sentinel, "reply", { mode: 0o600 });
    writeFileSync(run.transcript, "/x", { mode: 0o600 });
    removeClaudeRunDir(run.dir);
    assert.equal(existsSync(run.dir), false);

    const target = join(base, "target");
    mkdirSync(target);
    writeFileSync(join(target, "keep"), "x");
    const link = join(base, "pi-subagents", "run", "claude-link");
    symlinkSync(target, link);
    removeClaudeRunDir(link);
    assert.equal(existsSync(join(target, "keep")), true);
  });

  it("sweeps run folders older than a day and keeps new ones", () => {
    const old = createClaudeRunDir("old1");
    const fresh = createClaudeRunDir("new1");
    writeFileSync(old.sentinel, "x");
    const past = new Date(Date.now() - 3 * 24 * 3600 * 1000);
    utimesSync(old.dir, past, past);
    sweepStaleRunDirs(join(base, "pi-subagents", "run"));
    assert.equal(existsSync(old.dir), false);
    assert.equal(existsSync(fresh.dir), true);
  });

  it("the Stop hook writes 0600 files in the run folder", () => {
    const run = createClaudeRunDir("hook1");
    const transcript = join(base, "t.jsonl");
    writeFileSync(transcript, JSON.stringify({ type: "user", message: { role: "user", content: "task" } }) + "\n");
    const hook = new URL("../pi-extension/subagents/plugin/hooks/on-stop.sh", import.meta.url).pathname;
    const res = spawnSync("bash", [hook], {
      input: JSON.stringify({ transcript_path: transcript, last_assistant_message: "final reply" }),
      env: { ...process.env, PI_CLAUDE_SENTINEL: run.sentinel },
    });
    assert.equal(res.status, 0, String(res.stderr));
    assert.equal(readFileSync(run.sentinel, "utf8").trim(), "final reply");
    assert.equal(readFileSync(run.transcript, "utf8").trim(), transcript);
    assert.equal(lstatSync(run.sentinel).mode & 0o777, 0o600);
    assert.equal(lstatSync(run.transcript).mode & 0o777, 0o600);
    removeClaudeRunDir(run.dir);
    assert.deepEqual(readdirSync(join(base, "pi-subagents", "run")), []);
  });

  it("the default launch-script folder is private", () => {
    const d = privateScriptsDir();
    assert.ok(d.startsWith(base));
    assert.equal(statSync(d).mode & 0o777, 0o700);
  });
});

describe("repo-local agent folder trust", () => {
  let base: string, repo: string, userAgent: string, files: { piTrustFile: string; allowFile: string };
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "pi-sub-trust-"));
    repo = join(base, "repo");
    userAgent = join(base, "home-agent");
    mkdirSync(join(repo, ".pi", "agent", "extensions"), { recursive: true });
    mkdirSync(userAgent);
    writeFileSync(join(repo, ".pi", "agent", "settings.json"), "{}");
    writeFileSync(join(repo, ".pi", "agent", "extensions", "x.ts"), "");
    files = { piTrustFile: join(userAgent, "trust.json"), allowFile: join(base, "trusted-repos") };
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));
  const local = () => join(repo, ".pi", "agent");

  it("does not use an untrusted repo's folder and says why in one line", () => {
    const d = decideLocalAgentDir(repo, userAgent, files);
    assert.equal(d.dir, null);
    assert.match(d.note ?? "", /not trusted/);
    assert.equal((d.note ?? "").includes("\n"), false);
    assert.match(d.note ?? "", /trusted-repos/);
  });

  it("uses the folder when Pi's trust list says true for the repo", () => {
    writeFileSync(files.piTrustFile, JSON.stringify({ [repo]: true }));
    assert.equal(decideLocalAgentDir(repo, userAgent, files).dir, local());
  });

  it("uses the folder when a parent folder is trusted in Pi's list; a nearer false wins", () => {
    writeFileSync(files.piTrustFile, JSON.stringify({ [base]: true }));
    assert.equal(decideLocalAgentDir(repo, userAgent, files).dir, local());
    writeFileSync(files.piTrustFile, JSON.stringify({ [base]: true, [repo]: false }));
    assert.equal(decideLocalAgentDir(repo, userAgent, files).dir, null);
  });

  it("a false in Pi's list beats the allow-list", () => {
    writeFileSync(files.piTrustFile, JSON.stringify({ [repo]: false }));
    writeFileSync(files.allowFile, `${repo}\n`);
    assert.equal(isRepoTrusted(repo, files), false);
  });

  it("uses the folder when the allow-list names the repo; comments and relative lines are ignored", () => {
    writeFileSync(files.allowFile, `# mine\nrelative/path\n${repo}\n`);
    assert.equal(inAllowList(repo, files.allowFile), true);
    assert.equal(decideLocalAgentDir(repo, userAgent, files).dir, local());
    writeFileSync(files.allowFile, "# nothing\nrelative/repo\n");
    assert.equal(decideLocalAgentDir(repo, userAgent, files).dir, null);
  });

  it("ignores a trust file that others can write", () => {
    writeFileSync(files.allowFile, `${repo}\n`);
    chmodSync(files.allowFile, 0o666);
    assert.equal(isRepoTrusted(repo, files), false);
    writeFileSync(files.piTrustFile, JSON.stringify({ [repo]: true }));
    chmodSync(files.piTrustFile, 0o666);
    assert.equal(piTrustDecision(repo, files.piTrustFile), null);
  });

  it("ignores a corrupt Pi trust file", () => {
    writeFileSync(files.piTrustFile, "{nope");
    assert.equal(isRepoTrusted(repo, files), false);
  });

  it("refuses a trusted repo whose folder or extension is group/other-writable", () => {
    writeFileSync(files.allowFile, `${repo}\n`);
    chmodSync(join(repo, ".pi", "agent", "extensions", "x.ts"), 0o666);
    const d = decideLocalAgentDir(repo, userAgent, files);
    assert.equal(d.dir, null);
    assert.match(d.note ?? "", /writable by others/);
    chmodSync(join(repo, ".pi", "agent", "extensions", "x.ts"), 0o644);
    chmodSync(join(repo, ".pi", "agent", "settings.json"), 0o664);
    assert.equal(unsafeAgentDirReason(local()) !== null, true);
  });

  it("refuses a link that leaves the folder", () => {
    writeFileSync(files.allowFile, `${repo}\n`);
    const outside = join(base, "outside.ts");
    writeFileSync(outside, "");
    symlinkSync(outside, join(repo, ".pi", "agent", "extensions", "evil.ts"));
    assert.match(unsafeAgentDirReason(local()) ?? "", /leaves the folder/);
    assert.equal(decideLocalAgentDir(repo, userAgent, files).dir, null);
  });

  it("no repo-local folder: no decision and no note", () => {
    rmSync(local(), { recursive: true, force: true });
    assert.deepEqual(decideLocalAgentDir(repo, userAgent, files), { dir: null });
    assert.deepEqual(decideLocalAgentDir(null, userAgent, files), { dir: null });
  });

  it("the user's own agent folder reached through the repo needs no trust", () => {
    const home = join(base, "dots");
    mkdirSync(join(home, ".pi"), { recursive: true });
    symlinkSync(userAgent, join(home, ".pi", "agent"));
    assert.equal(decideLocalAgentDir(home, userAgent, files).dir, join(home, ".pi", "agent"));
  });
});
