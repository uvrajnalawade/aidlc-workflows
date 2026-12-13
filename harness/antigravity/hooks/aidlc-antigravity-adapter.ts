#!/usr/bin/env bun
// aidlc-antigravity-adapter.ts — Google Antigravity hook shim (AUTHORED shell
// file; the aidlc-*.ts hook bodies beside it are PACKAGED core, byte-shared
// with the Claude Code harness).
//
// Translates Antigravity camelCase hook JSON (`SessionStart`, `PreInvocation`,
// `PreToolUse`, `PostToolUse`, `Stop`) and Antigravity native tool calls
// (`run_command`, `read_file`, `write_file`, `edit_file`, `invoke_subagent`,
// `ask_question`, `find_by_name`, `grep_search`, `list_dir`) into the
// Claude-shaped stdin expected by AI-DLC's core hooks, and translates their
// responses back into Antigravity's protojson output contract.
//
// Usage: bun {{HARNESS_DIR}}/hooks/aidlc-antigravity-adapter.ts <target>

import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  activeSpace,
  decideFence,
  engineDirFor,
  enterHookWorkflow,
  errorMessage,
  recordHookDrop,
  sessionsDir,
  validSessionId,
} from "../tools/aidlc-lib.ts";
import { bunLaunchFlags } from "../tools/aidlc-runtime-paths.ts";

const HOOKS_DIR = dirname(fileURLToPath(import.meta.url));
const HARNESS_DIR = dirname(HOOKS_DIR);
const DEFAULT_PROJECT_DIR = dirname(HARNESS_DIR);
const LEDGER_TTL_MS = 2 * 60 * 60 * 1000;
const REVIEWER_DISPATCH_TTL_MS = 30 * 60 * 1000;
const REVIEW_AGENT_RE = /^aidlc-.*reviewer-agent$/;
const AMBIGUOUS_REVIEWER = "aidlc-reviewer-agent";

interface AgyToolCall {
  id?: string;
  name?: string;
  args?: Record<string, unknown>;
}

interface AgyPayload {
  hookEventName?: string;
  conversationId?: string;
  workspacePaths?: string[];
  transcriptPath?: string;
  artifactDirectoryPath?: string;
  modelName?: string;
  lastUserInput?: string;
  cwd?: string;
  invocationNum?: number;
  toolCall?: AgyToolCall;
  error?: string;
  executionNum?: number;
  terminationReason?: string;
  fullyIdle?: boolean;
  continuationActive?: boolean;
}

interface CoreResult {
  stdout: string;
  stderr: string;
  code: number;
}

interface SubagentRecord {
  agent: string;
  parent: string;
  task: string;
}

const target = process.argv[2] ?? "";
if (!target) {
  process.stdout.write("{}\n");
  process.exit(0);
}

const rawStdin = readStdinSync();
const payload = parsePayload(rawStdin);
const projectDir = resolveAgyProjectDir(payload);
const conversationId =
  validSessionId(payload.conversationId) ??
  validSessionId(process.env.ANTIGRAVITY_CONVERSATION_ID) ??
  "";
const transcriptPath =
  typeof payload.transcriptPath === "string" ? payload.transcriptPath : "";

const SESSIONS_ROOT = sessionsDir(projectDir);
const LEDGER_DIR = join(SESSIONS_ROOT, "antigravity-subagents");

const digest = (value: string): string =>
  createHash("sha256").update(value).digest("hex").slice(0, 16);

const ledgerFile = (parent: string, task: string): string =>
  join(LEDGER_DIR, `subagent-${digest(parent)}-${digest(task)}.json`);

const mainMarker = (conversation: string): string =>
  join(LEDGER_DIR, `main-${digest(conversation)}.marker`);

const stopNoteFile = (conversation: string): string =>
  join(LEDGER_DIR, `stop-note-${digest(conversation)}.json`);

function readStdinSync(): string {
  try {
    return readFileSync(0, "utf-8");
  } catch {
    return "";
  }
}

function parsePayload(raw: string): AgyPayload {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as AgyPayload)
      : {};
  } catch {
    return {};
  }
}

function resolveAgyProjectDir(input: AgyPayload): string {
  const argIdx = process.argv.indexOf("--project-dir");
  if (argIdx !== -1 && process.argv[argIdx + 1]) {
    return resolve(process.argv[argIdx + 1]);
  }
  if (Array.isArray(input.workspacePaths)) {
    const first = input.workspacePaths.find(
      (entry) => typeof entry === "string" && entry.trim().length > 0,
    );
    if (first) return resolve(first);
  }
  if (typeof input.cwd === "string" && input.cwd.trim().length > 0) {
    const candidate = resolve(input.cwd);
    if (basename(candidate) === ".agents") return dirname(candidate);
    if (existsSync(join(candidate, ".agents")) || existsSync(join(candidate, "aidlc"))) {
      return candidate;
    }
  }
  return DEFAULT_PROJECT_DIR;
}

function touchMarker(path: string): void {
  const now = new Date();
  try {
    utimesSync(path, now, now);
  } catch {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "", "utf-8");
  }
}

function removeFile(path: string): void {
  try {
    rmSync(path, { force: true });
  } catch {
    // Best-effort cleanup; stale entries expire via TTL.
  }
}

function registerMain(): void {
  if (!conversationId) return;
  try {
    touchMarker(mainMarker(conversationId));
  } catch {
    // Best-effort.
  }
}

function isKnownMain(conversation: string): boolean {
  if (!conversation) return false;
  try {
    const marker = mainMarker(conversation);
    if (!statSync(marker).isFile()) return false;
    touchMarker(marker);
    return true;
  } catch {
    return false;
  }
}

function readSpawnRecord(path: string): SubagentRecord | null {
  try {
    if (Date.now() - statSync(path).mtimeMs > LEDGER_TTL_MS) {
      removeFile(path);
      return null;
    }
    const parsed = JSON.parse(readFileSync(path, "utf-8")) as Partial<SubagentRecord>;
    if (!parsed.agent || !parsed.parent || !parsed.task) return null;
    return parsed as SubagentRecord;
  } catch {
    return null;
  }
}

function ledgerFiles(): string[] {
  try {
    return readdirSync(LEDGER_DIR)
      .filter((name) => name.startsWith("subagent-") && name.endsWith(".json"))
      .map((name) => join(LEDGER_DIR, name));
  } catch {
    return [];
  }
}

function activeReviewerDispatch(): string | null {
  try {
    const space = activeSpace(projectDir);
    const intentsDir = join(projectDir, "aidlc", "spaces", space, "intents");
    const activePointer = join(intentsDir, "active-intent");
    const activeIntent = readFileSync(activePointer, "utf-8").trim();
    if (!activeIntent || activeIntent.includes("/") || activeIntent.includes("\\")) return null;
    const dispatch = join(engineDirFor(join(intentsDir, activeIntent)), "reviewer-dispatch.json");
    const st = statSync(dispatch);
    return st.isFile() && Date.now() - st.mtimeMs <= REVIEWER_DISPATCH_TTL_MS ? dispatch : null;
  } catch {
    return null;
  }
}

function recordSpawn(agent: string): void {
  if (!conversationId || !agent) return;
  const taskId = payload.toolCall?.id || randomUUID();
  registerMain();
  const targetPath = ledgerFile(conversationId, taskId);
  const tmpPath = `${targetPath}.${process.pid}.tmp`;
  const rec: SubagentRecord = { agent, parent: conversationId, task: taskId };
  try {
    mkdirSync(LEDGER_DIR, { recursive: true });
    writeFileSync(tmpPath, JSON.stringify(rec), "utf-8");
    renameSync(tmpPath, targetPath);
    runCore("aidlc-log-subagent.ts", JSON.stringify({
      hook_event_name: "SubagentStart",
      agent_type: agent,
      ...(conversationId ? { session_id: conversationId } : {}),
    }));
  } catch {
    removeFile(tmpPath);
  }
}

function clearSpawnByTask(taskId: string): void {
  if (!conversationId) return;
  if (taskId) {
    removeFile(ledgerFile(conversationId, taskId));
    return;
  }
  for (const path of ledgerFiles()) {
    const rec = readSpawnRecord(path);
    if (rec?.parent === conversationId) removeFile(path);
  }
}

function activeSubagent(): string {
  if (!conversationId || isKnownMain(conversationId)) return "";
  const live: Array<{ path: string; record: SubagentRecord }> = [];
  let unreadable = false;
  for (const path of ledgerFiles()) {
    const record = readSpawnRecord(path);
    if (record) live.push({ path, record });
    else unreadable = true;
  }
  const reviewerDispatch = activeReviewerDispatch();
  if (live.length === 0) {
    return reviewerDispatch !== null || unreadable ? AMBIGUOUS_REVIEWER : "";
  }
  if (live.some(({ record }) => record.parent === conversationId)) return "";
  const agents = new Set(live.map(({ record }) => record.agent));
  const reviewers = [...agents].filter((agent) => REVIEW_AGENT_RE.test(agent));
  if (reviewerDispatch !== null && reviewers.length === 0) return AMBIGUOUS_REVIEWER;
  if (agents.size !== 1) {
    return reviewers.length === 1 ? reviewers[0] : AMBIGUOUS_REVIEWER;
  }
  return live[0].record.agent;
}

function armStopNote(reason: string): void {
  if (!conversationId || !reason) return;
  try {
    mkdirSync(LEDGER_DIR, { recursive: true });
    writeFileSync(stopNoteFile(conversationId), JSON.stringify({ reason, at: Date.now() }), "utf-8");
  } catch {
    // Best-effort.
  }
}

function consumeMatchingStopNote(promptText: string): boolean {
  if (!conversationId || !promptText.trim()) return false;
  const path = stopNoteFile(conversationId);
  try {
    if (!existsSync(path)) return false;
    const raw = JSON.parse(readFileSync(path, "utf-8")) as { reason?: string; at?: number };
    removeFile(path);
    if (typeof raw.at === "number" && Date.now() - raw.at > 5 * 60 * 1000) return false;
    return typeof raw.reason === "string" && raw.reason.trim() === promptText.trim();
  } catch {
    removeFile(path);
    return false;
  }
}

function runCore(hookFile: string, stdin: string, extraEnv: Record<string, string> = {}): CoreResult {
  const executable = process.env.AIDLC_COMPILED_EXECUTABLE;
  const hook = hookFile.replace(/^aidlc-|\.ts$/g, "");
  const authorityToken = hook === "record-human-turn" ? randomUUID() : "";
  const command = executable
    ? authorityToken
      ? [executable, "--internal-aidlc-record-human-turn", join(HOOKS_DIR, hookFile)]
      : [executable, "engine", "hook", hook]
    : authorityToken
      ? [
          process.execPath,
          ...bunLaunchFlags(),
          join(HOOKS_DIR, "..", "tools", "aidlc.ts"),
          "--internal-aidlc-record-human-turn",
          join(HOOKS_DIR, hookFile),
        ]
      : [process.execPath, ...bunLaunchFlags(), join(HOOKS_DIR, hookFile)];
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...extraEnv,
    ...(authorityToken ? { AIDLC_INTERNAL_HUMAN_TURN_TOKEN: authorityToken } : {}),
  };
  const r = Bun.spawnSync(command, {
    stdin: Buffer.from(stdin, "utf-8"),
    stdout: "pipe",
    stderr: "pipe",
    cwd: projectDir,
    env,
  });
  const stderr = r.stderr?.toString() ?? "";
  const code = r.exitCode ?? 0;
  if (code !== 0 && code !== 2) {
    try {
      recordHookDrop(projectDir, hook, `exit=${code} ${stderr}`.trim(), conversationId || undefined);
    } catch {
      // Telemetry failures never fail hooks.
    }
  }
  return { stdout: r.stdout?.toString() ?? "", stderr, code };
}

function mapToolCall(call: AgyToolCall | undefined): {
  toolName: string;
  toolInput: Record<string, unknown>;
} {
  const name = call?.name ?? "";
  const args = call?.args && typeof call.args === "object" ? call.args : {};
  switch (name) {
    case "run_command":
      return {
        toolName: "Bash",
        toolInput: { command: String(args.CommandLine ?? args.command ?? "") },
      };
    case "read_file":
    case "view_file":
      return {
        toolName: "Read",
        toolInput: { file_path: String(args.Path ?? args.AbsolutePath ?? args.path ?? "") },
      };
    case "write_file":
    case "write_to_file":
      return {
        toolName: "Write",
        toolInput: {
          file_path: String(args.Path ?? args.TargetFile ?? args.path ?? ""),
          content: String(args.Content ?? args.CodeContent ?? args.content ?? ""),
        },
      };
    case "edit_file":
    case "replace_file_content":
    case "multi_replace_file_content":
      return {
        toolName: "Edit",
        toolInput: {
          file_path: String(args.Path ?? args.TargetFile ?? args.path ?? ""),
          ...(typeof args.Replacement === "string" ? { new_string: args.Replacement } : {}),
          ...(typeof args.Target === "string" ? { old_string: args.Target } : {}),
        },
      };
    case "invoke_subagent":
    case "spawn_agent":
      return {
        toolName: "Task",
        toolInput: {
          subagent_type: String(args.TypeName ?? args.subagent_type ?? ""),
          prompt: String(args.Prompt ?? args.prompt ?? ""),
          description: String(args.Role ?? args.description ?? ""),
        },
      };
    case "ask_question":
      return { toolName: "AskUserQuestion", toolInput: args };
    case "find_by_name":
      return {
        toolName: "Glob",
        toolInput: {
          path: String(args.SearchDirectory ?? args.path ?? ""),
          pattern: String(args.Pattern ?? ""),
        },
      };
    case "grep_search":
      return {
        toolName: "Grep",
        toolInput: {
          path: String(args.SearchPath ?? args.path ?? ""),
          pattern: String(args.Query ?? ""),
        },
      };
    case "list_dir":
      return {
        toolName: "LS",
        toolInput: { path: String(args.DirectoryPath ?? args.path ?? "") },
      };
    default:
      return { toolName: name, toolInput: args };
  }
}

function extractContextMessage(stdout: string): string {
  const trimmed = stdout.trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed) as {
      systemMessage?: string;
      hookSpecificOutput?: { additionalContext?: string };
    };
    const parts = [
      typeof parsed.systemMessage === "string" ? parsed.systemMessage.trim() : "",
      typeof parsed.hookSpecificOutput?.additionalContext === "string"
        ? parsed.hookSpecificOutput.additionalContext.trim()
        : "",
    ].filter(Boolean);
    return parts.join("\n\n");
  } catch {
    return trimmed;
  }
}

function writeJson(value: Record<string, unknown>): never {
  process.stdout.write(`${JSON.stringify(value)}\n`);
  process.exit(0);
}

function injectStepsEnvelope(messages: readonly string[]): Record<string, unknown> {
  const filtered = messages.map((msg) => msg.trim()).filter(Boolean);
  if (filtered.length === 0) return {};
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: filtered.join("\n\n"),
        },
      },
    ],
  };
}

function effectiveCwd(): string {
  const candidate = payload.cwd;
  if (typeof candidate === "string" && candidate.trim().length > 0) {
    const resolved = isAbsolute(candidate) ? candidate : resolve(projectDir, candidate);
    if (basename(resolved) !== ".agents") return resolved;
  }
  return projectDir;
}

function protectedPathViolation(toolName: string, toolInput: Record<string, unknown>, agent: string): string | null {
  if (!agent) return null;
  const targets = new Set<string>();
  const pathVal = toolInput.file_path ?? toolInput.path;
  if (typeof pathVal === "string" && pathVal.trim()) {
    targets.add(resolve(effectiveCwd(), pathVal));
  }
  const dispatch = activeReviewerDispatch();
  const protectedRoots = [LEDGER_DIR, ...(dispatch ? [dispatch] : [])].map((entry) =>
    resolve(entry).toLowerCase(),
  );
  if (toolName === "Write" || toolName === "Edit") {
    for (const candidate of targets) {
      const normalized = candidate.toLowerCase();
      if (protectedRoots.some((root) => normalized === root || normalized.startsWith(`${root}\\`) || normalized.startsWith(`${root}/`))) {
        return "Subagents cannot modify AI-DLC hook enforcement or dispatch state files.";
      }
    }
  }
  if (toolName === "Bash") {
    const cmd = String(toolInput.command ?? "");
    if (cmd.includes("antigravity-subagents") || cmd.includes("reviewer-dispatch.json")) {
      return "Subagents cannot modify AI-DLC hook enforcement or dispatch state files.";
    }
  }
  return null;
}

function denyReasonFromResult(result: CoreResult, fallback: string): string {
  const stderr = result.stderr.trim();
  if (stderr) return stderr;
  const stdout = result.stdout.trim();
  if (stdout) {
    try {
      const parsed = JSON.parse(stdout) as {
        reason?: string;
        hookSpecificOutput?: { permissionDecisionReason?: string };
      };
      return parsed.hookSpecificOutput?.permissionDecisionReason ?? parsed.reason ?? stdout;
    } catch {
      return stdout;
    }
  }
  return fallback;
}

function delegateChecksStandAside(): boolean {
  const workflow = enterHookWorkflow(projectDir, conversationId || undefined);
  try {
    return (["reviewer-scope", "state-transition"] as const).every(
      (fence) => decideFence(projectDir, fence).decision === "stand-aside",
    );
  } catch {
    return false;
  } finally {
    workflow.restore();
  }
}

try {
  switch (target) {
    case "session-start": {
      registerMain();
      const res = runCore(
        "aidlc-session-start.ts",
        JSON.stringify({
          hook_event_name: "SessionStart",
          cwd: projectDir,
          ...(conversationId ? { session_id: conversationId } : {}),
          ...(transcriptPath ? { transcript_path: transcriptPath } : {}),
        }),
      );
      writeJson(injectStepsEnvelope([extractContextMessage(res.stdout)]));
      break;
    }

    case "pre-invocation": {
      const invocationNum = typeof payload.invocationNum === "number" ? payload.invocationNum : 0;
      if (invocationNum !== 0) writeJson({});
      if (activeSubagent()) writeJson({});
      registerMain();
      const userPrompt = typeof payload.lastUserInput === "string" ? payload.lastUserInput : "";
      if (consumeMatchingStopNote(userPrompt)) {
        writeJson({});
      }
      const turnRes = runCore(
        "aidlc-record-human-turn.ts",
        JSON.stringify({
          hook_event_name: "UserPromptSubmit",
          prompt: userPrompt,
          cwd: projectDir,
          ...(conversationId ? { session_id: conversationId } : {}),
          ...(transcriptPath ? { transcript_path: transcriptPath } : {}),
        }),
      );
      const rebindRes = runCore(
        "aidlc-session-start.ts",
        JSON.stringify({
          hook_event_name: "SessionStart",
          cwd: projectDir,
          ...(conversationId ? { session_id: conversationId } : {}),
        }),
        { AIDLC_SESSION_REBIND_CHECK: "1" },
      );
      writeJson(
        injectStepsEnvelope([
          extractContextMessage(turnRes.stdout),
          extractContextMessage(rebindRes.stdout),
        ]),
      );
      break;
    }

    case "pre-tool-use": {
      const { toolName, toolInput } = mapToolCall(payload.toolCall);
      if (!toolName) writeJson({ decision: "allow" });
      const agent = activeSubagent();
      const standAside = agent ? delegateChecksStandAside() : false;
      const effectiveAgent = agent && !(agent === AMBIGUOUS_REVIEWER && standAside) ? agent : "";

      const protectedViolation = protectedPathViolation(toolName, toolInput, agent);
      if (protectedViolation) {
        writeJson({ decision: "deny", reason: protectedViolation });
      }

      const hookInput = JSON.stringify({
        hook_event_name: "PreToolUse",
        tool_name: toolName,
        tool_input: toolInput,
        cwd: effectiveCwd(),
        ...(conversationId ? { session_id: conversationId } : {}),
        ...(effectiveAgent && effectiveAgent !== AMBIGUOUS_REVIEWER
          ? { agent_type: effectiveAgent }
          : {}),
      });

      const guards: string[] = [];
      if (["Write", "Edit", "Bash", "Task"].includes(toolName)) {
        guards.push("aidlc-plan-approval-guard.ts");
      }
      if (toolName === "Bash") {
        guards.push("aidlc-state-transition-guard.ts");
      }
      if (["Bash", "Write", "Edit"].includes(toolName)) {
        guards.push("aidlc-review-freeze.ts");
      }
      if (effectiveAgent) {
        guards.push("aidlc-reviewer-scope.ts");
      }
      if (toolName === "Task") {
        guards.push("aidlc-deliver-stage-rules.ts");
      }

      for (const guard of guards) {
        const res = runCore(guard, hookInput);
        if (res.code === 2) {
          writeJson({
            decision: "deny",
            reason: denyReasonFromResult(res, `${guard} blocked ${toolName}`),
          });
        }
      }

      if (toolName === "Task") {
        const subagentType = String(toolInput.subagent_type ?? "");
        if (subagentType) recordSpawn(subagentType);
      }

      writeJson({ decision: "allow" });
      break;
    }

    case "post-tool-use": {
      const { toolName, toolInput } = mapToolCall(payload.toolCall);
      const hasError = typeof payload.error === "string" && payload.error.trim().length > 0;
      if (toolName === "Task") {
        if (hasError) clearSpawnByTask(payload.toolCall?.id ?? "");
        writeJson({});
      }
      if (hasError) writeJson({});

      const hookInput = JSON.stringify({
        hook_event_name: "PostToolUse",
        tool_name: toolName,
        tool_input: toolInput,
        cwd: effectiveCwd(),
        ...(conversationId ? { session_id: conversationId } : {}),
        ...(transcriptPath ? { transcript_path: transcriptPath } : {}),
      });

      if (toolName === "Write" || toolName === "Edit") {
        runCore("aidlc-write-audit-log.ts", hookInput);
        runCore("aidlc-run-sensors.ts", hookInput);
      } else if (toolName === "Bash") {
        runCore("aidlc-rebuild-stage-graph.ts", hookInput);
      } else if (toolName === "AskUserQuestion") {
        runCore("aidlc-record-human-turn.ts", hookInput);
      }
      writeJson({});
      break;
    }

    case "stop": {
      const agent = activeSubagent();
      if (agent && !isKnownMain(conversationId)) {
        if (agent !== AMBIGUOUS_REVIEWER) {
          runCore("aidlc-log-subagent.ts", JSON.stringify({
            hook_event_name: "SubagentStop",
            agent_type: agent,
            ...(conversationId ? { session_id: conversationId } : {}),
          }));
        }
        writeJson({});
      }
      const res = runCore(
        "aidlc-continue-workflow.ts",
        JSON.stringify({
          hook_event_name: "Stop",
          stop_hook_active: Boolean(payload.continuationActive),
          cwd: projectDir,
          ...(conversationId ? { session_id: conversationId } : {}),
          ...(transcriptPath ? { transcript_path: transcriptPath } : {}),
        }),
      );
      const trimmed = res.stdout.trim();
      if (trimmed) {
        try {
          const parsed = JSON.parse(trimmed) as { decision?: string; reason?: string };
          if (parsed.decision === "block" && typeof parsed.reason === "string" && parsed.reason.trim()) {
            armStopNote(parsed.reason);
            writeJson({ decision: "continue", reason: parsed.reason });
          }
        } catch {
          // Allow stop on unparseable output.
        }
      }
      writeJson({});
      break;
    }

    case "validate-state": {
      const res = runCore("aidlc-validate-state.ts", rawStdin || "{}");
      if (res.stdout) process.stdout.write(res.stdout);
      if (res.stderr) process.stderr.write(res.stderr);
      process.exit(res.code);
      break;
    }

    case "plan-approval-guard": {
      const mapped = payload.toolCall ? mapToolCall(payload.toolCall) : { toolName: "Task", toolInput: {} };
      const res = runCore(
        "aidlc-plan-approval-guard.ts",
        JSON.stringify({
          hook_event_name: "PreToolUse",
          tool_name: mapped.toolName,
          tool_input: mapped.toolInput,
          cwd: projectDir,
          ...(conversationId ? { session_id: conversationId } : {}),
        }),
      );
      if (res.code === 2) {
        writeJson({
          decision: "deny",
          reason: denyReasonFromResult(res, "plan-approval-guard blocked"),
        });
      }
      writeJson({ decision: "allow" });
      break;
    }

    default:
      writeJson({});
  }
} catch (error) {
  try {
    recordHookDrop(projectDir, `antigravity-adapter:${target}`, errorMessage(error), conversationId || undefined);
  } catch {
    // Fail open if adapter itself hits an unexpected error.
  }
  writeJson({});
}
