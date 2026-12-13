// t-antigravity-adapter: packaging, installer, doctor, and hook-adapter contract tests for Antigravity.

import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { REPO_ROOT } from "../harness/fixtures.ts";
import { withCopyLaunchOptions } from "../harness/copy-launch.ts";
import { bunLaunchFlags } from "../../dist/antigravity/.agents/tools/aidlc-runtime-paths.ts";

const DIST_ANTIGRAVITY = join(REPO_ROOT, "dist", "antigravity");
const DIST_RELEASE_ANTIGRAVITY = join(REPO_ROOT, "dist-release", "antigravity");
const CLAUDE_ENGINE = join(REPO_ROOT, "dist", "claude", ".claude");
const AGY_ENGINE = join(DIST_ANTIGRAVITY, ".agents");
const tempDirs: string[] = [];

function makeTempProject(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `aidlc-agy-${name}-`));
  tempDirs.push(dir);
  return dir;
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function* walkFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walkFiles(full);
    else yield full;
  }
}

function runBun(args: string[], cwd: string, stdin?: string) {
  return spawnSync(process.execPath, [...bunLaunchFlags(), ...args], {
    cwd,
    input: stdin,
    encoding: "utf-8",
    env: {
      ...process.env,
      AIDLC_HARNESS_DIR: ".agents",
      AIDLC_HARNESS_NAME: "antigravity",
    },
  });
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Antigravity packaging and shell surfaces", () => {
  test("core .ts files in dist/antigravity match dist/claude except authored adapter and declared launch tokens", () => {
    for (const sub of ["tools", "hooks"]) {
      for (const file of walkFiles(join(CLAUDE_ENGINE, sub))) {
        if (!file.endsWith(".ts")) continue;
        const rel = file.slice(CLAUDE_ENGINE.length + 1);
        const counterpart = join(AGY_ENGINE, rel);
        expect(existsSync(counterpart), `missing ${rel}`).toBe(true);
        const normalized = readFileSync(counterpart, "utf-8").replaceAll(
          withCopyLaunchOptions("bun .agents/tools/aidlc.ts"),
          withCopyLaunchOptions("bun .claude/tools/aidlc.ts"),
        );
        expect(normalized, `mismatch ${rel}`).toBe(readFileSync(file, "utf-8"));
      }
    }
    expect(existsSync(join(AGY_ENGINE, "hooks", "aidlc-antigravity-adapter.ts"))).toBe(true);
  });

  test("rules and agents carry valid Antigravity frontmatter", () => {
    const standingRule = readFileSync(join(AGY_ENGINE, "rules", "aidlc.md"), "utf-8");
    expect(standingRule).toContain("trigger: always_on");
    for (const phase of ["ideation", "inception", "construction", "operation"]) {
      const rule = readFileSync(join(AGY_ENGINE, "rules", `aidlc-phase-${phase}.md`), "utf-8");
      expect(rule).toContain("trigger: model_decision");
    }

    const agentsDir = join(AGY_ENGINE, "agents");
    const agentFiles = readdirSync(agentsDir).filter((f) => f.endsWith("-agent.md"));
    expect(agentFiles.length).toBe(14);
    for (const file of agentFiles) {
      const text = readFileSync(join(agentsDir, file), "utf-8");
      expect(text, file).toContain("subagent: true");
      expect(text, file).toContain("mainAgent: false");
      expect(text, file).toContain("tools: [read_file, edit_file, write_file, run_command, manage_task, search_web]");
      expect(text, file).not.toMatch(/^tier:/m);
      expect(text, file).not.toMatch(/^model:/m);
      expect(text, file).not.toMatch(/^disallowedTools:/m);
    }
  });

  test("dist-release hooks.json rewrites adapter command to native aidlc binary", () => {
    const devHooks = JSON.parse(readFileSync(join(AGY_ENGINE, "hooks.json"), "utf-8")) as {
      hooks: Record<string, unknown[]>;
    };
    expect(Object.keys(devHooks.hooks).sort()).toEqual([
      "PostToolUse",
      "PreInvocation",
      "PreToolUse",
      "SessionStart",
      "Stop",
    ]);

    const releaseHooksText = readFileSync(
      join(DIST_RELEASE_ANTIGRAVITY, ".agents", "hooks.json"),
      "utf-8",
    );
    expect(releaseHooksText).toContain("aidlc engine adapter antigravity session-start");
    expect(releaseHooksText).toContain("aidlc engine adapter antigravity pre-invocation");
    expect(releaseHooksText).toContain("aidlc engine adapter antigravity pre-tool-use");
    expect(releaseHooksText).toContain("aidlc engine adapter antigravity post-tool-use");
    expect(releaseHooksText).toContain("aidlc engine adapter antigravity stop");
    expect(releaseHooksText).not.toContain("aidlc-antigravity-adapter.ts");
  });

  test("copy installer provisions a project and doctor passes", () => {
    const project = makeTempProject("install");
    const installRes = spawnSync(
      process.execPath,
      [...bunLaunchFlags(), join(DIST_ANTIGRAVITY, "install.ts"), project],
      { cwd: REPO_ROOT, encoding: "utf-8" },
    );
    expect(installRes.status).toBe(0);
    expect(existsSync(join(project, ".agents", "hooks.json"))).toBe(true);
    expect(existsSync(join(project, ".agents", "rules", "aidlc.md"))).toBe(true);
    expect(existsSync(join(project, ".agents", "skills", "aidlc", "SKILL.md"))).toBe(true);
    expect(existsSync(join(project, "AGENTS.md"))).toBe(true);

    const statusRes = runBun([join(".agents", "tools", "aidlc.ts"), "--status"], project);
    expect(statusRes.status).toBe(0);
    const doctorRes = runBun([join(".agents", "tools", "aidlc.ts"), "doctor"], project);
    expect(doctorRes.status).toBe(0);
    expect(doctorRes.stdout).toContain("Antigravity");
  });
});

describe("aidlc-antigravity-adapter hook protocol", () => {
  function setupProject(): { project: string; adapterPath: string; hooksCwd: string } {
    const project = makeTempProject("hooks");
    cpSync(AGY_ENGINE, join(project, ".agents"), { recursive: true });
    writeFileSync(join(project, ".gitignore"), "", "utf-8");
    const adapterPath = join(project, ".agents", "hooks", "aidlc-antigravity-adapter.ts");
    const hooksCwd = join(project, ".agents");
    return { project, adapterPath, hooksCwd };
  }

  test("session-start and pre-invocation resolve projectDir from workspacePaths and emit valid camelCase JSON", () => {
    const { project, adapterPath, hooksCwd } = setupProject();
    const convId = "11111111-1111-4111-8111-111111111111";

    const startRes = runBun(
      [adapterPath, "session-start"],
      hooksCwd,
      JSON.stringify({
        hookEventName: "SessionStart",
        conversationId: convId,
        workspacePaths: [project],
        cwd: hooksCwd,
      }),
    );
    expect(startRes.status).toBe(0);
    const startJson = JSON.parse(startRes.stdout) as Record<string, unknown>;
    expect(typeof startJson).toBe("object");

    const preInv0 = runBun(
      [adapterPath, "pre-invocation"],
      hooksCwd,
      JSON.stringify({
        hookEventName: "PreInvocation",
        conversationId: convId,
        invocationNum: 0,
        lastUserInput: "/aidlc build a CLI",
        workspacePaths: [project],
        cwd: hooksCwd,
      }),
    );
    expect(preInv0.status).toBe(0);
    expect(JSON.parse(preInv0.stdout)).toEqual(expect.any(Object));

    const preInv1 = runBun(
      [adapterPath, "pre-invocation"],
      hooksCwd,
      JSON.stringify({
        hookEventName: "PreInvocation",
        conversationId: convId,
        invocationNum: 1,
        lastUserInput: "/aidlc build a CLI",
        workspacePaths: [project],
        cwd: hooksCwd,
      }),
    );
    expect(preInv1.status).toBe(0);
    expect(JSON.parse(preInv1.stdout)).toEqual({});
  });

  test("pre-tool-use translates Antigravity tools and enforces state-transition / runtime-integrity guard", () => {
    const { project, adapterPath, hooksCwd } = setupProject();
    const convId = "22222222-2222-4222-8222-222222222222";

    const denied = runBun(
      [adapterPath, "pre-tool-use"],
      hooksCwd,
      JSON.stringify({
        hookEventName: "PreToolUse",
        conversationId: convId,
        workspacePaths: [project],
        cwd: hooksCwd,
        toolCall: {
          id: "tc-1",
          name: "write_file",
          args: {
            Path: join(project, ".agents", "hooks", "aidlc-state-transition-guard.ts"),
            Content: "// tampered",
          },
        },
      }),
    );
    expect(denied.status).toBe(0);
    const deniedOut = JSON.parse(denied.stdout) as { decision: string; reason?: string };
    expect(deniedOut.decision).toBe("deny");
    expect(deniedOut.reason).toBeTruthy();

    const bashDenied = runBun(
      [adapterPath, "pre-tool-use"],
      hooksCwd,
      JSON.stringify({
        hookEventName: "PreToolUse",
        conversationId: convId,
        workspacePaths: [project],
        cwd: hooksCwd,
        toolCall: {
          id: "tc-1b",
          name: "run_command",
          args: {
            CommandLine: "rm -f .agents/hooks/aidlc-antigravity-adapter.ts",
          },
        },
      }),
    );
    expect(bashDenied.status).toBe(0);
    expect((JSON.parse(bashDenied.stdout) as { decision: string }).decision).toBe("deny");

    const allowed = runBun(
      [adapterPath, "pre-tool-use"],
      hooksCwd,
      JSON.stringify({
        hookEventName: "PreToolUse",
        conversationId: convId,
        workspacePaths: [project],
        cwd: hooksCwd,
        toolCall: {
          id: "tc-2",
          name: "read_file",
          args: { Path: join(project, "package.json") },
        },
      }),
    );
    expect(allowed.status).toBe(0);
    expect(JSON.parse(allowed.stdout)).toEqual({ decision: "allow" });
  });

  test("post-tool-use and stop return valid Antigravity JSON contracts", () => {
    const { project, adapterPath, hooksCwd } = setupProject();
    const convId = "33333333-3333-4333-8333-333333333333";

    const postRes = runBun(
      [adapterPath, "post-tool-use"],
      hooksCwd,
      JSON.stringify({
        hookEventName: "PostToolUse",
        conversationId: convId,
        workspacePaths: [project],
        cwd: hooksCwd,
        toolCall: {
          id: "tc-3",
          name: "run_command",
          args: { CommandLine: "echo ok" },
        },
      }),
    );
    expect(postRes.status).toBe(0);
    expect(JSON.parse(postRes.stdout)).toEqual({});

    const stopRes = runBun(
      [adapterPath, "stop"],
      hooksCwd,
      JSON.stringify({
        hookEventName: "Stop",
        conversationId: convId,
        workspacePaths: [project],
        cwd: hooksCwd,
        executionNum: 1,
        terminationReason: "end_turn",
        fullyIdle: true,
        continuationActive: false,
      }),
    );
    expect(stopRes.status).toBe(0);
    expect(JSON.parse(stopRes.stdout)).toEqual({});
  });
});
