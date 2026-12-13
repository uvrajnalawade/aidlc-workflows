import type { HarnessManifest } from "../../scripts/manifest-types.ts";
import onboardingFills from "./onboarding.fills.ts";

const manifest: HarnessManifest = {
  name: "antigravity",
  productName: "Antigravity",
  choiceName: "Antigravity",
  configNextStep:
    "run `agy` (or open the workspace in Antigravity), then `/aidlc --doctor`",
  hostShell: { env: ["ANTIGRAVITY_CONVERSATION_ID"] },
  harnessDir: ".agents",
  orchestratorSkillPath: ".agents/skills/aidlc/SKILL.md",
  tierFlavor: "antigravity",
  rulesRename: null,

  rootIntegrations: [
    {
      path: ".gitattributes",
      policy: "managed-block",
      marker: "gitattributes",
      shared: "union",
    },
    {
      path: ".gitignore",
      policy: "managed-block",
      marker: "gitignore",
      shared: "union",
    },
    {
      path: "AGENTS.md",
      policy: "managed-block",
      marker: "agents",
      shared: "identical",
    },
    {
      path: "install.ts",
      policy: "whole-file",
      shared: "identical",
    },
  ],

  coreDirs: [
    { src: "tools", dst: "tools" },
    { src: "aidlc-common", dst: "aidlc-common" },
    { src: "knowledge", dst: "knowledge" },
    { src: "sensors", dst: "sensors" },
    { src: "scopes", dst: "scopes" },
    { src: "agents", dst: "agents" },
    { src: "hooks", dst: "hooks" },
    { src: "skills/aidlc-session-cost", dst: "skills/aidlc-session-cost" },
    { src: "skills/aidlc-replay", dst: "skills/aidlc-replay" },
    { src: "skills/aidlc-outcomes-pack", dst: "skills/aidlc-outcomes-pack" },
    { src: "skills/aidlc-issue-report", dst: "skills/aidlc-issue-report" },
    { src: "skills/aidlc-knowledge", dst: "skills/aidlc-knowledge" },
  ],

  harnessFiles: [
    { src: "skills/aidlc/SKILL.md", dst: "skills/aidlc/SKILL.md" },
    {
      src: "skills/aidlc/question-rendering.md",
      dst: "skills/aidlc/question-rendering.md",
    },
    { src: "skills/aidlc/composer.md", dst: "skills/aidlc/composer.md" },
    { src: "skills/aidlc/tables.md", dst: "skills/aidlc/tables.md" },
    { src: "skills/aidlc-status/SKILL.md", dst: "skills/aidlc-status/SKILL.md" },
    { src: "skills/aidlc-jump/SKILL.md", dst: "skills/aidlc-jump/SKILL.md" },
    { src: "skills/aidlc-scope/SKILL.md", dst: "skills/aidlc-scope/SKILL.md" },
    {
      src: "hooks/aidlc-antigravity-adapter.ts",
      dst: "hooks/aidlc-antigravity-adapter.ts",
    },
    { src: "hooks.json", dst: "hooks.json" },
    { src: "rules-aidlc.md", dst: "rules/aidlc.md" },
    {
      src: "rules-aidlc-phase-ideation.md",
      dst: "rules/aidlc-phase-ideation.md",
    },
    {
      src: "rules-aidlc-phase-inception.md",
      dst: "rules/aidlc-phase-inception.md",
    },
    {
      src: "rules-aidlc-phase-construction.md",
      dst: "rules/aidlc-phase-construction.md",
    },
    {
      src: "rules-aidlc-phase-operation.md",
      dst: "rules/aidlc-phase-operation.md",
    },
    { src: "dot-gitignore", dst: ".gitignore", projectRoot: true },
    { src: "install.ts", dst: "install.ts", projectRoot: true },
  ],

  onboarding: {
    dst: "AGENTS.md",
    projectRoot: true,
    harnessDst: "rules/aidlc-onboarding.md",
    fills: onboardingFills,
  },

  emit: null,

  plugin: {
    manifestDir: ".antigravity-plugin",
    marketplaceDir: ".antigravity-plugin",
    kind: "store",
  },
};

export default manifest;
