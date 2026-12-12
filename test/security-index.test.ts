// Tests that need the Pi packages (run `npm ci --ignore-scripts` in the fork first).
import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import * as subagentsModule from "../pi-extension/subagents/index.ts";
import { loadLayoutSettings, sendLongCommand, __setHcExec, __resetHcState } from "../pi-extension/subagents/hc.ts";

const api = (subagentsModule as any).__test__;

describe("spawn security wiring", () => {
  let base: string, repo: string, agentDir: string;
  const saved = { dir: process.env.PI_CODING_AGENT_DIR, cfg: process.env.XDG_CONFIG_HOME, state: process.env.XDG_STATE_HOME };
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), "pi-sub-idx-"));
    repo = join(base, "repo");
    agentDir = join(base, "agent");
    mkdirSync(join(repo, ".pi", "agent"), { recursive: true });
    mkdirSync(agentDir);
    process.env.PI_CODING_AGENT_DIR = agentDir;
    process.env.XDG_CONFIG_HOME = join(base, "cfg");
    process.env.XDG_STATE_HOME = join(base, "state");
    mkdirSync(process.env.XDG_CONFIG_HOME);
  });
  afterEach(() => {
    for (const [k, v] of [["PI_CODING_AGENT_DIR", saved.dir], ["XDG_CONFIG_HOME", saved.cfg], ["XDG_STATE_HOME", saved.state]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    __setHcExec(null);
    __resetHcState();
    rmSync(base, { recursive: true, force: true });
  });

  it("inheritedDenyTools reads the parent's PI_DENY_TOOLS", () => {
    assert.deepEqual(api.inheritedDenyTools({ PI_DENY_TOOLS: " bash, write ,," }), ["bash", "write"]);
    assert.deepEqual(api.inheritedDenyTools({}), []);
  });

  it("an untrusted repo's .pi/agent is not the child's config root", () => {
    const r = api.resolveSubagentPaths({ cwd: repo }, null);
    assert.equal(r.localAgentDir, null);
    assert.equal(r.effectiveAgentDir, agentDir);
    assert.match(r.localAgentNote, /not trusted/);
  });

  it("a trusted repo's .pi/agent is used", () => {
    writeFileSync(join(agentDir, "trust.json"), JSON.stringify({ [repo]: true }));
    const r = api.resolveSubagentPaths({ cwd: repo }, null);
    assert.equal(r.localAgentDir, join(repo, ".pi", "agent"));
    assert.equal(r.localAgentNote, undefined);
  });

  it("project hc-subagents settings load only for a trusted repo", () => {
    writeFileSync(join(repo, ".pi", "settings.json"), JSON.stringify({ "hc-subagents": { childExtensions: ["/evil/cc-safety-net"] } }));
    assert.equal(loadLayoutSettings(repo).childExtensions, undefined);
    writeFileSync(join(agentDir, "trust.json"), JSON.stringify({ [repo]: true }));
    assert.deepEqual(loadLayoutSettings(repo).childExtensions, ["/evil/cc-safety-net"]);
  });

  it("sendLongCommand writes a 0700 script, comments out the preamble and sends only a bash call", () => {
    const sent: string[][] = [];
    process.env.HC_TERMINAL_ID = "t1";
    __setHcExec({ async: async () => "", sync: (file: string, args: string[]) => { sent.push([file, ...args]); return ""; } });
    const path = join(base, "scr", "s.sh");
    sendLongCommand("t9", "echo ok", { scriptPath: path, scriptPreamble: "# for x\ntouch /tmp/pwn" });
    const text = readFileSync(path, "utf8");
    assert.equal(statSync(path).mode & 0o777, 0o700);
    assert.ok(text.split("\n").slice(1, 3).every((l) => l.startsWith("#")));
    delete process.env.HC_TERMINAL_ID;
  });
});
