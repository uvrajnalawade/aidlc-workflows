// harness/antigravity/onboarding.fills.ts — Antigravity's onboarding-doc fills.
// The packager fills core/templates/onboarding-harness.md into
// dist/antigravity/.agents/rules/aidlc-onboarding.md and keeps the root AGENTS.md neutral.

import type { OnboardingFills } from "../../scripts/onboarding.ts";

const fills: OnboardingFills = {
  invoke: "/aidlc",
  slots: {
    title_block: `# AI-DLC on Antigravity

This project uses AI-DLC (AI-Driven Development Life Cycle) under the Google
Antigravity (\`agy\`) harness. Invoke the orchestrator skill with \`/aidlc\` followed
by a scope or project description (in \`agy\` chat or \`agy -p "/aidlc ..."\`). The
ordered steps, approval gates, written record, and checks behind them are
identical to every other AI-DLC install; only the harness shell around them
differs. Run \`/aidlc --status\` (or \`/aidlc-status\`) for progress,
\`/aidlc --help\` for usage, \`/aidlc intent\` to list intents, \`/aidlc --doctor\`
to validate setup, and \`/aidlc --stage <slug>\` / \`--phase <name>\` /
\`--depth <level>\` / \`--test-strategy <level>\` / \`--review <class>\` for the
usual overrides (or \`/aidlc-jump\` and \`/aidlc-scope\`). Run \`/aidlc compose
"<task>"\` to get a plan tailored to that task (up front, from a scan report via
\`--report <path>\`, or mid-workflow to re-shape pending stages — every proposal
stops at an approve/edit/reject gate).

Show AI-DLC's questions and choices with their meaning unchanged, in the
person's language; Plan Approval's choice labels stay exactly as AI-DLC gives
them. When it has you wait for the person's answer or stop, say
so in your own words. Do not name, link, or quote SKILL.md or any other AI-DLC
instruction file on your own, and do not tell them a skill or rule requires
it: they started AI-DLC to be asked. When they ask about one, answer them. The
work's own files, such as a plan to approve, and a file AI-DLC asks the person
to change, such as where a setting is locked, are still named by path.`,

    prereq_bullets: `- **Antigravity (\`agy\`)**: Start interactive or headless sessions with \`agy\` in your bash terminal inside the project directory (or open the workspace in Antigravity). Check CLI availability with \`agy --version\`.
- **bun**: Required for CLI tools and hook scripts (state management, audit logging, jump orchestration). Install via \`curl -fsSL https://bun.sh/install | bash\`. On Windows: \`npm install -g bun\` or \`powershell -c "irm bun.sh/install.ps1 | iex"\`. When Antigravity hooks fire in the project shell, \`bun --version\` working on PATH is enough; if dock-launched GUI sessions miss PATH, run \`bun .agents/tools/aidlc.ts doctor\` in a terminal to see what PATH entry to add.
- **Model provider**: Antigravity manages authentication and model selection through your connected Antigravity session/account. Agent roles in \`.agents/agents/\` intentionally omit model pins so every specialist inherits your active Antigravity session model. Run \`/aidlc config providers\` to inspect session provider notes.
- **MCP servers (optional)**: Configure external MCP servers in your Antigravity MCP config; AI-DLC workflows never depend on a specific external MCP server and never block when optional credentials are absent.`,

    prereq_bullets_tail: `- **Permissions & Sandbox**: Antigravity prompts or applies your configured terminal sandbox policy when \`run_command\` runs AI-DLC tools. On Windows bash terminals (Git Bash) or sandboxed runs, allow the AI-DLC CLI commands when prompted so state transitions, tests, and worktrees execute cleanly.
- **Shortcuts**: Aside from \`/aidlc\`, Antigravity installs native shortcut skills \`/aidlc-status\`, \`/aidlc-jump\`, and \`/aidlc-scope\`.`,

    agents_note: `On Antigravity all 14 expert roles live under \`.agents/agents/aidlc-*-agent.md\` with \`subagent: true\`, \`mainAgent: false\`, and explicit tool allowlists (\`read_file\`, \`edit_file\`, \`write_file\`, \`run_command\`, \`manage_task\`, \`search_web\`). Delegated stages, reviewer passes, and composer runs invoke them with \`invoke_subagent\`.`,

    structure_extra: `- \`.agents/rules/aidlc.md\` & \`.agents/rules/aidlc-phase-*.md\` — standing (` + "`trigger: always_on`" + `) and phase (` + "`trigger: model_decision`" + `) rules pointing to \`aidlc/.aidlc-engine/active-memory/\`.
- \`.agents/hooks.json\` — Antigravity camelCase hook wiring (` + "`SessionStart`" + `, ` + "`PreInvocation`" + `, ` + "`PreToolUse`" + `, ` + "`PostToolUse`" + `, ` + "`Stop`" + `) backed by \`.agents/hooks/aidlc-antigravity-adapter.ts\`.`,

    sections_before_resumption: `## What's different on this harness

This is the same AI-DLC core that ships to every harness, rendered onto Google Antigravity (\`.agents/\`):

- **Rules**: Antigravity discovers plain \`.md\` files under \`.agents/rules/\` with \`trigger: always_on\` (\`aidlc.md\`) and \`trigger: model_decision\` (\`aidlc-phase-*.md\`), synced from \`aidlc/.aidlc-engine/active-memory/\` (copied by the engine from \`aidlc/spaces/<active-space>/memory/\`). Always edit your method under \`aidlc/spaces/<active-space>/memory/\`, never under \`.agents/\`.
- **Gates**: Multiple-choice gates use \`ask_question\` when interactive UI selection fits, and fall back cleanly to numbered prose in terminal/headless (\`agy -p\`) runs. Gate semantics live in the engine either way.
- **Hooks**: Antigravity runs hooks from \`.agents/hooks.json\` with working directory inside \`.agents/\`; \`aidlc-antigravity-adapter.ts\` translates Antigravity camelCase events (\`SessionStart\`, \`PreInvocation\`, \`PreToolUse\`, \`PostToolUse\`, \`Stop\`) and tool calls (\`run_command\`, \`read_file\`, \`write_file\`, \`edit_file\`, \`invoke_subagent\`, \`ask_question\`) into core engine checks.
- **Subagents & Swarm**: Delegations launch \`.agents/agents/aidlc-*-agent.md\` via \`invoke_subagent\` (reactively notified on completion; no polling loops). Swarm mode spawns one \`aidlc-developer-agent\` worker per unit worktree (` + "`AIDLC_USE_SWARM`" + ` notes native subagent delegation).
- **Session binding**: Antigravity injects \`ANTIGRAVITY_CONVERSATION_ID\` into shell sessions so AI-DLC CLI calls stay bound to the active conversation automatically.
`,
  },
};

export default fills;
