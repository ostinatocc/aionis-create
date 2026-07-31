#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export type AionisQuickstart = "sdk" | "http" | "multi-agent" | "none";
export type AionisCreateProfile = "core" | "full-local";

export type CreateAionisOptions = {
  dir: string;
  repo: string;
  branch: string | null;
  provider: string;
  apiKey: string | null;
  quickstart: AionisQuickstart;
  profile: AionisCreateProfile;
  skipInstall: boolean;
  skipQuickstart: boolean;
  withAifs: boolean;
  withZvecAnn: boolean;
  zvecPath: string | null;
  withClaudeCode: boolean;
  claudeCodeDir: string | null;
  claudeCodeBaseUrl: string;
  claudeCodeScopeFrom: "workspace" | "git" | "cwd" | "none";
  claudeCodeMcpName: string;
  claudeCodeSkipMcp: boolean;
  verifierCommand: string | null;
  projectDir: string;
};

export type AionisVerifierOnboarding = Readonly<{
  requiredVerifierId: string;
  runtimeDir: string;
  projectDir: string;
  verifierDir: string;
  wrapperPath: string;
  definitionPath: string;
  starterPath: string;
  definitionJson: string;
}>;

const DEFAULT_REPO = "https://github.com/ostinatocc/Aionis.git";
const DEFAULT_DIR = "Aionis";
export const DEFAULT_RUNTIME_REF = "v0.4.0-rc.1";
const DEFAULT_CLAUDE_CODE_BASE_URL = "http://127.0.0.1:3101";
export const MIN_NODE_VERSION = "22.13.0";
const DEFAULT_VERIFIER_ID = "project-check";
const ZVEC_PACKAGE = "@zvec/zvec";
const ZVEC_VERSION = "0.5.0";
const ZVEC_PACKAGE_SPEC = `${ZVEC_PACKAGE}@${ZVEC_VERSION}`;
const require = createRequire(import.meta.url);

function usage(): string {
  return `Usage:
  npx @aionis/create [dir] [options]

Options:
  --dir <path>              Install directory. Defaults to ./Aionis.
  --repo <url>              Runtime git repo. Defaults to ${DEFAULT_REPO}
  --branch <name>           Git branch or tag to clone. Defaults to ${DEFAULT_RUNTIME_REF}; use main explicitly for development.
  --provider <name>         Embedding provider. Defaults to EMBEDDING_PROVIDER, a detected key, or none.
  --api-key <key>           Provider API key. Prefer env vars for shell history safety.
  --quickstart <name>       Advanced: sdk, http, multi-agent, or none. Defaults to none.
  --profile <core|full-local>
                            Install profile. Defaults to core. full-local enables AIFS guidance and Zvec ANN.
  --with-aifs               Print @aionis/aifs file-surface setup commands.
  --with-zvec-ann           Enable optional Zvec ANN candidate sidecar in Runtime .env.
  --zvec-path <path>        Optional Zvec index path. Defaults to Runtime's SQLite-derived path.
  --with-claude-code        Run Claude Code onboarding after Runtime install.
  --claude-code-dir <path>  Directory used as onboarding cwd. Defaults to current directory.
  --claude-code-base-url <url>
                            Runtime URL used by Claude Code hooks. Defaults to ${DEFAULT_CLAUDE_CODE_BASE_URL}.
  --claude-code-scope-from <workspace|git|cwd|none>
                            Scope strategy for Claude Code hooks. Defaults to workspace.
  --claude-code-mcp-name <name>
                            Claude MCP server name. Defaults to aionis-local.
  --claude-code-skip-mcp    Install hooks without running claude mcp add.
  --verify-command <command>
                            Register one real project verification command for Verified Continuity.
  --project-dir <path>      Project verified by --verify-command. Defaults to the current directory.
  --skip-install            Clone and write env, but do not run npm install.
  --skip-quickstart         Do not run the selected verification flow after install.
  -h, --help                Show help.

Common commands:
  npx @aionis/create
  npx @aionis/create .aionis-runtime --profile full-local
  npx @aionis/create .aionis-runtime --verify-command "npm test" --project-dir .
  OPENAI_API_KEY=... npx @aionis/create my-aionis --provider openai
  DASHSCOPE_API_KEY=... npx @aionis/create my-aionis --provider dashscope
  npx @aionis/create .aionis-runtime --with-claude-code --claude-code-dir .
`;
}

function readFlagValue(argv: string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (!value || value.startsWith("-")) throw new Error(`${flag} requires a value`);
  return value;
}

export function providerEnvKey(provider: string): string {
  const normalized = provider.trim().toLowerCase();
  if (normalized === "none") return "";
  if (normalized === "openai") return "OPENAI_API_KEY";
  if (normalized === "dashscope") return "DASHSCOPE_API_KEY";
  if (normalized === "minimax") return "MINIMAX_API_KEY";
  return `${normalized.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_API_KEY`;
}

export function defaultEmbeddingProvider(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.EMBEDDING_PROVIDER?.trim();
  if (explicit) return explicit;
  if (env.OPENAI_API_KEY?.trim()) return "openai";
  if (env.DASHSCOPE_API_KEY?.trim()) return "dashscope";
  if (env.MINIMAX_API_KEY?.trim()) return "minimax";
  return "none";
}

export function quickstartScriptName(quickstart: AionisQuickstart): string | null {
  if (quickstart === "none") return null;
  return `runtime:quickstart:${quickstart}`;
}

export function quickstartRequiresEmbeddingKey(quickstart: AionisQuickstart): boolean {
  return quickstart !== "none";
}

function parseQuickstart(value: string): AionisQuickstart {
  if (
    value === "sdk"
    || value === "http"
    || value === "multi-agent"
    || value === "none"
  ) return value;
  throw new Error(`Unsupported quickstart "${value}". Use sdk, http, multi-agent, or none.`);
}

function parseCreateProfile(value: string): AionisCreateProfile {
  if (value === "core" || value === "full-local") return value;
  throw new Error(`Unsupported install profile "${value}". Use core or full-local.`);
}

function parseClaudeCodeScopeFrom(value: string): CreateAionisOptions["claudeCodeScopeFrom"] {
  if (value === "workspace" || value === "git" || value === "cwd" || value === "none") return value;
  throw new Error(`Unsupported Claude Code scope source "${value}". Use workspace, git, cwd, or none.`);
}

export function parseCreateAionisArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): CreateAionisOptions {
  let dir = DEFAULT_DIR;
  let repo = DEFAULT_REPO;
  let branch: string | null = DEFAULT_RUNTIME_REF;
  let provider = defaultEmbeddingProvider(env);
  let apiKey: string | null = null;
  let quickstart: AionisQuickstart = "none";
  let profile: AionisCreateProfile = "core";
  let skipInstall = false;
  let skipQuickstart = false;
  let withAifs = false;
  let withZvecAnn = false;
  let zvecPath: string | null = null;
  let withClaudeCode = false;
  let claudeCodeDir: string | null = null;
  let claudeCodeBaseUrl = env.AIONIS_CLAUDE_CODE_BASE_URL?.trim() || DEFAULT_CLAUDE_CODE_BASE_URL;
  let claudeCodeScopeFrom: CreateAionisOptions["claudeCodeScopeFrom"] = parseClaudeCodeScopeFrom(
    env.AIONIS_CLAUDE_CODE_SCOPE_FROM?.trim() || "workspace",
  );
  let claudeCodeMcpName = env.AIONIS_CLAUDE_CODE_MCP_NAME?.trim() || "aionis-local";
  let claudeCodeSkipMcp = false;
  let verifierCommand: string | null = null;
  let projectDir = env.AIONIS_PROJECT_DIR?.trim() || process.cwd();
  let positionalDirSet = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      process.stdout.write(usage());
      process.exit(0);
    }
    if (arg === "--dir") {
      dir = readFlagValue(argv, i, arg);
      i += 1;
      continue;
    }
    if (arg === "--repo") {
      repo = readFlagValue(argv, i, arg);
      i += 1;
      continue;
    }
    if (arg === "--branch") {
      branch = readFlagValue(argv, i, arg);
      i += 1;
      continue;
    }
    if (arg === "--provider") {
      provider = readFlagValue(argv, i, arg);
      i += 1;
      continue;
    }
    if (arg === "--api-key") {
      apiKey = readFlagValue(argv, i, arg);
      i += 1;
      continue;
    }
    if (arg === "--quickstart") {
      quickstart = parseQuickstart(readFlagValue(argv, i, arg));
      i += 1;
      continue;
    }
    if (arg === "--profile") {
      profile = parseCreateProfile(readFlagValue(argv, i, arg));
      i += 1;
      continue;
    }
    if (arg === "--with-aifs") {
      withAifs = true;
      continue;
    }
    if (arg === "--with-zvec-ann") {
      withZvecAnn = true;
      continue;
    }
    if (arg === "--zvec-path") {
      zvecPath = readFlagValue(argv, i, arg);
      withZvecAnn = true;
      i += 1;
      continue;
    }
    if (arg === "--with-claude-code") {
      withClaudeCode = true;
      continue;
    }
    if (arg === "--claude-code-dir") {
      claudeCodeDir = readFlagValue(argv, i, arg);
      i += 1;
      continue;
    }
    if (arg === "--claude-code-base-url") {
      claudeCodeBaseUrl = readFlagValue(argv, i, arg);
      i += 1;
      continue;
    }
    if (arg === "--claude-code-scope-from") {
      claudeCodeScopeFrom = parseClaudeCodeScopeFrom(readFlagValue(argv, i, arg));
      i += 1;
      continue;
    }
    if (arg === "--claude-code-mcp-name") {
      claudeCodeMcpName = readFlagValue(argv, i, arg);
      i += 1;
      continue;
    }
    if (arg === "--claude-code-skip-mcp") {
      claudeCodeSkipMcp = true;
      continue;
    }
    if (arg === "--verify-command") {
      verifierCommand = readFlagValue(argv, i, arg).trim();
      i += 1;
      continue;
    }
    if (arg === "--project-dir") {
      projectDir = readFlagValue(argv, i, arg);
      i += 1;
      continue;
    }
    if (arg === "--skip-install") {
      skipInstall = true;
      continue;
    }
    if (arg === "--skip-quickstart") {
      skipQuickstart = true;
      continue;
    }
    if (arg.startsWith("-")) throw new Error(`Unknown option "${arg}"`);
    if (positionalDirSet) throw new Error(`Unexpected positional argument "${arg}"`);
    dir = arg;
    positionalDirSet = true;
  }

  if (profile === "full-local") {
    withAifs = true;
    withZvecAnn = true;
  }

  return {
    dir,
    repo,
    branch,
    provider,
    apiKey,
    quickstart,
    profile,
    skipInstall,
    skipQuickstart,
    withAifs,
    withZvecAnn,
    zvecPath,
    withClaudeCode,
    claudeCodeDir,
    claudeCodeBaseUrl,
    claudeCodeScopeFrom,
    claudeCodeMcpName,
    claudeCodeSkipMcp,
    verifierCommand,
    projectDir,
  };
}

function run(command: string, args: string[], cwd: string | null, env: NodeJS.ProcessEnv = process.env): void {
  const result = spawnSync(command, args, {
    cwd: cwd ?? undefined,
    env,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status ?? "unknown"}`);
  }
}

function ensureCommand(command: string): void {
  const result = spawnSync(command, ["--version"], { stdio: "ignore" });
  if (result.error || result.status !== 0) throw new Error(`Required command not found: ${command}`);
}

function compareNodeVersion(actual: string, minimum: string): number {
  const parse = (value: string) => value.split(".").map((part) => Number.parseInt(part, 10));
  const a = parse(actual);
  const b = parse(minimum);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const left = Number.isFinite(a[i]) ? a[i] : 0;
    const right = Number.isFinite(b[i]) ? b[i] : 0;
    if (left !== right) return left > right ? 1 : -1;
  }
  return 0;
}

function hasNodeSqliteSupport(): boolean {
  try {
    const mod = require("node:sqlite") as { DatabaseSync?: unknown };
    return typeof mod.DatabaseSync === "function";
  } catch {
    return false;
  }
}

function ensureNodeVersion(): void {
  if (compareNodeVersion(process.versions.node, MIN_NODE_VERSION) < 0) {
    throw new Error(`Aionis Lite requires Node >= ${MIN_NODE_VERSION}. Current Node is ${process.versions.node}.`);
  }
  if (!hasNodeSqliteSupport()) {
    throw new Error(`Aionis Lite requires Node >= ${MIN_NODE_VERSION} with the built-in node:sqlite module.`);
  }
}

function nonEmptyDirectory(dir: string): boolean {
  return fs.existsSync(dir) && fs.readdirSync(dir).length > 0;
}

function upsertEncodedEnvLine(source: string, key: string, encodedValue: string): string {
  const lines = source.split(/\r?\n/);
  let replaced = false;
  const next = lines.map((line) => {
    if (line.startsWith(`${key}=`) || line.startsWith(`export ${key}=`)) {
      replaced = true;
      return `${key}=${encodedValue}`;
    }
    return line;
  });
  if (!replaced) next.push(`${key}=${encodedValue}`);
  return next.join(os.EOL).replace(/\n{3,}$/g, `${os.EOL}${os.EOL}`);
}

function upsertEnvLine(source: string, key: string, value: string): string {
  return upsertEncodedEnvLine(source, key, JSON.stringify(value));
}

function upsertJsonEnvLine(source: string, key: string, value: string): string {
  const normalizedJson = JSON.stringify(JSON.parse(value)).replaceAll("'", "\\u0027");
  return upsertEncodedEnvLine(source, key, `'${normalizedJson}'`);
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function pathIsWithin(root: string, candidate: string): boolean {
  const fromRoot = path.relative(root, candidate);
  return fromRoot === "" || (
    fromRoot !== ".."
    && !fromRoot.startsWith(`..${path.sep}`)
    && !path.isAbsolute(fromRoot)
  );
}

function existingDirectory(input: string, label: string): string {
  let resolved: string;
  try {
    resolved = fs.realpathSync(path.resolve(input));
  } catch {
    throw new Error(`${label} does not exist: ${path.resolve(input)}`);
  }
  if (!fs.statSync(resolved).isDirectory()) {
    throw new Error(`${label} is not a directory: ${resolved}`);
  }
  return resolved;
}

export function assertRuntimeAgentSessionAvailable(targetDir: string): void {
  const sdkPath = path.join(path.resolve(targetDir), "src", "sdk.ts");
  let source: string;
  try {
    source = fs.readFileSync(sdkPath, "utf8");
  } catch {
    throw new Error(`Selected Runtime does not expose its canonical SDK source: ${sdkPath}`);
  }
  if (
    !/\breadonly\s+agentSession\s*:/u.test(source)
    || !/this\.agentSession\s*=\s*new\s+AionisAgentSessionClient\b/u.test(source)
  ) {
    throw new Error([
      "Selected Runtime ref does not contain the Verified Continuity AgentSession contract.",
      "Choose a Runtime ref that includes AgentSession before using --verify-command.",
    ].join(os.EOL));
  }
}

function verifierStoreRoot(targetDir: string, projectDir: string): string {
  const candidates = [
    path.join(targetDir, ".aionis-verifiers"),
    path.join(os.homedir(), ".aionis", "verifiers"),
    path.join(path.dirname(projectDir), ".aionis-verifiers"),
  ].map((candidate) => path.resolve(candidate));
  const selected = candidates.find((candidate) => !pathIsWithin(projectDir, candidate));
  if (!selected) {
    throw new Error("Cannot place the Runtime-owned verifier outside the Agent project. Use a narrower --project-dir.");
  }
  return selected;
}

function writeExactFile(file: string, source: string, mode: number): void {
  if (fs.existsSync(file)) {
    const existing = fs.readFileSync(file, "utf8");
    if (existing !== source) {
      throw new Error(`Refusing to overwrite a different verifier artifact: ${file}`);
    }
  } else {
    fs.writeFileSync(file, source, { encoding: "utf8", mode });
  }
  fs.chmodSync(file, mode);
}

function verifierWrapperSource(command: string, commandPath: string): string {
  return `#!/usr/bin/env node
import { spawnSync } from "node:child_process";

const subjectRoot = process.env.AIONIS_VERIFIER_SUBJECT_ROOT;
if (!subjectRoot) {
  process.stderr.write("Aionis Runtime did not provide a verifier subject root.\\n");
  process.exit(125);
}

const command = ${JSON.stringify(command)};
const configuredPath = ${JSON.stringify(commandPath)};
const shell = process.platform === "win32"
  ? (process.env.ComSpec || "C:\\\\Windows\\\\System32\\\\cmd.exe")
  : "/bin/sh";
const shellArgs = process.platform === "win32"
  ? ["/d", "/s", "/c", command]
  : ["-lc", command];
const result = spawnSync(shell, shellArgs, {
  cwd: subjectRoot,
  env: {
    ...process.env,
    PATH: configuredPath,
    AIONIS_PROJECT_ROOT: subjectRoot,
  },
  stdio: ["ignore", "inherit", "inherit"],
});

if (result.error || result.status === null) {
  process.stderr.write(\`Verifier command could not complete: \${result.error?.message || result.signal || "unknown error"}\\n\`);
  process.exit(125);
}
process.exit(result.status);
`;
}

function agentSessionStarterSource(input: {
  runtimeBaseUrl: string;
  sdkModuleUrl: string;
  projectDir: string;
  requiredVerifierId: string;
  projectDigest: string;
}): string {
  return `#!/usr/bin/env node
import { createHash, randomUUID } from "node:crypto";
import { createAionisClient } from ${JSON.stringify(input.sdkModuleUrl)};

const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const runId = randomUUID();
const workspaceRoot = ${JSON.stringify(input.projectDir)};
const requiredVerifierId = ${JSON.stringify(input.requiredVerifierId)};
const sourceTask = process.argv.slice(2).join(" ").trim()
  || "Continue this project from its Runtime-owned current state and finish only when the registered project verifier passes.";
const client = createAionisClient({
  baseUrl: process.env.AIONIS_URL || ${JSON.stringify(input.runtimeBaseUrl)},
  apiKey: process.env.AIONIS_API_KEY,
  tenant_id: "local",
  scope: ${JSON.stringify(`project:${input.projectDigest.slice(0, 20)}`)},
});
if (!client.agentSession || typeof client.agentSession.begin !== "function") {
  throw new Error("Installed Runtime SDK does not expose AgentSession; select a Runtime ref containing Verified Continuity.");
}

const session = await client.agentSession.begin({
  operation_id: \`begin:\${runId}\`,
  session_key: \`verified-continuity:\${runId}\`,
  continuation_id: randomUUID(),
  holder_id: "generated-agent-session-starter",
  task_envelope_v1: {
    contract_version: "host_task_envelope_v1",
    host_task_id: runId,
    collector_id: "aionis-generated-agent-session-starter",
    collector_version: "1",
    task_family: "verified-continuity",
    task_signature: \`project-verification:\${sha256(sourceTask)}\`,
    repository_signature: \`workspace:\${sha256(workspaceRoot)}\`,
    source_task_sha256: sha256(sourceTask),
    source_event_sha256: sha256(\`task:\${sourceTask}\`),
    created_at: new Date().toISOString(),
  },
  source_task: sourceTask,
  run_id: runId,
  model_id: process.env.AIONIS_AGENT_MODEL || "external-agent",
  model_config: { integration: "generated-agent-session-starter" },
  budget: { max_steps: 100, max_tokens: 100_000 },
  workspace_root: workspaceRoot,
  subject_state_spec_v2: {
    contract_version: "workspace_subject_state_spec_v2",
    additional_state_roots: [],
  },
  required_verifier_id: requiredVerifierId,
});

const turn = await session.turn({
  operation_id: \`turn:\${runId}\`,
  observation: "AgentSession started from the current Runtime-owned project state.",
  authority: { kind: "host_declared", actor_id: "generated-agent-session-starter" },
  evidence_kind: "prompt",
  evidence: sourceTask,
  guide: {
    query_text: "Continue from the exact current execution state and treat history only as supporting evidence.",
    consumer_agent_id: "generated-agent-session-starter",
    context_char_budget: 8_000,
  },
});
const candidateVerification = await session.runVerifier({
  operation_id: \`verify-candidate:\${runId}\`,
});
const finish = await session.finish({
  verifier_operation_id: \`verify-final:\${runId}\`,
  close_operation_id: \`close:\${runId}\`,
  termination: "completed",
});

const candidateOutcome = candidateVerification
  && typeof candidateVerification === "object"
  && "outcome" in candidateVerification
  && candidateVerification.outcome
  && typeof candidateVerification.outcome === "object"
    ? candidateVerification.outcome
    : null;
const continuation = finish.continuation === null
  ? null
  : {
    reason: finish.continuation.reason,
    current_state_snapshot_id: finish.continuation.current_state_snapshot_id,
    verifier_receipt_id: finish.continuation.verifier_receipt_id,
    recovery_status: finish.continuation.recovery?.status || null,
    restored_snapshot_id: finish.continuation.recovery?.restored_snapshot_id || null,
  };
process.stdout.write(\`${"${JSON.stringify({"}
  contract_version: "aionis_generated_agent_session_result_v1",
  required_verifier_id: requiredVerifierId,
  episode_id: session.episodeId,
  current_state_snapshot_id: session.currentStateSnapshotId,
  agent_prompt: turn.context.agent_prompt,
  candidate_verifier_status: candidateOutcome?.status || "unknown",
  candidate_verifier_receipt_id: candidateOutcome?.verifier_receipt_id || null,
  finish_status: finish.status,
  finish_verifier_status: finish.verifier_status,
  continuation,
}, null, 2)}\\n\`);
process.exitCode = finish.status === "completed" ? 0 : 2;
`;
}

export function createVerifierOnboarding(
  targetDir: string,
  options: CreateAionisOptions,
  baseEnv: NodeJS.ProcessEnv = process.env,
): AionisVerifierOnboarding | null {
  const command = options.verifierCommand?.trim();
  if (!command) return null;
  const projectDir = existingDirectory(options.projectDir, "Verifier project directory");
  const projectDigest = sha256(projectDir);
  const commandPath = baseEnv.PATH?.trim() || "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";
  const configurationDigest = sha256(JSON.stringify({
    contract: "aionis_verifier_onboarding_v1",
    command,
    command_path: commandPath,
    project_sha256: projectDigest,
    node: process.execPath,
  }));
  const verifierDir = path.join(
    verifierStoreRoot(path.resolve(targetDir), projectDir),
    `${DEFAULT_VERIFIER_ID}-${projectDigest.slice(0, 12)}`,
    configurationDigest,
  );
  fs.mkdirSync(verifierDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(verifierDir, 0o700);

  const wrapperPath = path.join(verifierDir, "verify-project.mjs");
  const definitionPath = path.join(verifierDir, "verifier-definition.json");
  const starterPath = path.join(verifierDir, "agent-session.mjs");
  writeExactFile(wrapperPath, verifierWrapperSource(command, commandPath), 0o500);

  const definition = {
    verifier_id: DEFAULT_VERIFIER_ID,
    verifier_kind: "independent_executable",
    verifier_version: `project-command-v1-${configurationDigest.slice(0, 12)}`,
    verifier_issuer_id: "@aionis/create",
    reward_role: "primary",
    verifier_material_paths: [wrapperPath],
    readonly_inputs: [],
    scratch_overlays: [],
    runner_config: {
      executable: process.execPath,
      argv: [wrapperPath],
      cwd: verifierDir,
      environment: {},
      infrastructure_exit_codes: [125, 126, 127],
      timeout_ms: 600_000,
      terminate_grace_ms: 2_000,
      max_stdout_bytes: 1_048_576,
      max_stderr_bytes: 1_048_576,
    },
  };
  const definitionSource = `${JSON.stringify(definition, null, 2)}${os.EOL}`;
  writeExactFile(definitionPath, definitionSource, 0o400);
  writeExactFile(starterPath, agentSessionStarterSource({
    runtimeBaseUrl: options.withClaudeCode
      ? options.claudeCodeBaseUrl
      : "http://127.0.0.1:3001",
    sdkModuleUrl: pathToFileURL(path.join(path.resolve(targetDir), "src", "sdk.ts")).href,
    projectDir,
    requiredVerifierId: DEFAULT_VERIFIER_ID,
    projectDigest,
  }), 0o500);

  return Object.freeze({
    requiredVerifierId: DEFAULT_VERIFIER_ID,
    runtimeDir: path.resolve(targetDir),
    projectDir,
    verifierDir,
    wrapperPath,
    definitionPath,
    starterPath,
    definitionJson: JSON.stringify([definition]),
  });
}

export function createAgentSessionStarterCommand(
  onboarding: AionisVerifierOnboarding,
): { command: string; args: string[]; cwd: string } {
  return {
    command: "npm",
    args: ["exec", "--", "tsx", onboarding.starterPath],
    cwd: onboarding.runtimeDir,
  };
}

function localPortFromUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") return null;
    if (url.port) return url.port;
    if (url.protocol === "http:") return "80";
    if (url.protocol === "https:") return "443";
    return null;
  } catch {
    return null;
  }
}

export function writeRuntimeEnv(
  targetDir: string,
  options: CreateAionisOptions,
  verifierOnboarding: AionisVerifierOnboarding | null = null,
): {
  providerKey: string;
  apiKey: string | null;
  embeddingProvider: string;
} {
  const envPath = path.join(targetDir, ".env");
  const examplePath = path.join(targetDir, ".env.example");
  let source = "";
  if (fs.existsSync(envPath)) {
    source = fs.readFileSync(envPath, "utf8");
  } else if (fs.existsSync(examplePath)) {
    source = fs.readFileSync(examplePath, "utf8");
  }

  const providerKey = providerEnvKey(options.provider);
  const apiKey = providerKey ? options.apiKey ?? process.env[providerKey]?.trim() ?? null : null;
  source = upsertEnvLine(source, "EMBEDDING_PROVIDER", options.provider);
  if (options.withClaudeCode) {
    const port = localPortFromUrl(options.claudeCodeBaseUrl);
    if (port) source = upsertEnvLine(source, "PORT", port);
  }
  if (options.withZvecAnn) {
    source = upsertEnvLine(source, "RECALL_ANN_PROVIDER", "zvec");
    source = upsertEnvLine(source, "RECALL_ANN_REBUILD_ON_START", "true");
    if (options.zvecPath?.trim()) source = upsertEnvLine(source, "RECALL_ZVEC_PATH", options.zvecPath.trim());
  }
  if (verifierOnboarding) {
    source = upsertEnvLine(source, "RUNTIME_VERIFIER_EXECUTION_ENABLED", "true");
    source = upsertJsonEnvLine(
      source,
      "AIONIS_EPISODE_VERIFIERS_JSON",
      verifierOnboarding.definitionJson,
    );
  }
  if (apiKey) source = upsertEnvLine(source, providerKey, apiKey);
  fs.writeFileSync(envPath, source.endsWith(os.EOL) ? source : `${source}${os.EOL}`);
  fs.chmodSync(envPath, 0o600);
  return { providerKey, apiKey, embeddingProvider: options.provider };
}

export function quickstartRunEnv(
  options: CreateAionisOptions,
  targetDir: string,
  providerKey: string,
  apiKey: string | null,
  baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    EMBEDDING_PROVIDER: options.provider,
  };
  if (apiKey) env[providerKey] = apiKey;
  return env;
}

export function createInstallPlan(options: CreateAionisOptions): string[] {
  const quickstart = quickstartScriptName(options.quickstart);
  return [
    `clone ${options.repo}${options.branch ? ` @ ${options.branch}` : ""} -> ${options.dir}`,
    options.skipInstall ? "skip npm install" : "npm install",
    options.skipInstall ? "skip Runtime build" : "npm run -s build",
    options.verifierCommand
      ? `register real project verifier and AgentSession starter for ${path.resolve(options.projectDir)}`
      : "skip project verifier registration",
    options.withAifs
      ? "print AIFS file-surface setup commands"
      : "skip AIFS file surface",
    options.withZvecAnn
      ? `install and verify Zvec ANN sidecar${options.zvecPath ? ` at ${options.zvecPath}` : ""}`
      : "skip Zvec ANN sidecar",
    options.skipQuickstart || !quickstart ? "skip verification flow" : `npm run -s ${quickstart}`,
    options.withClaudeCode
      ? `install Claude Code hooks in ${options.claudeCodeDir ?? process.cwd()} -> ${options.claudeCodeBaseUrl}`
      : "skip Claude Code hooks",
  ];
}

export function createRuntimeCloneArgs(options: CreateAionisOptions, targetDir: string): string[] {
  const cloneArgs = ["clone", "--depth", "1"];
  if (options.branch) cloneArgs.push("--branch", options.branch);
  cloneArgs.push(options.repo, targetDir);
  return cloneArgs;
}

export function createClaudeCodeInstallCommand(options: CreateAionisOptions, cwd = process.cwd()): {
  command: string;
  args: string[];
  cwd: string;
} {
  const targetCwd = path.resolve(cwd, options.claudeCodeDir ?? ".");
  const args = [
    "exec",
    "--yes",
    "--package",
    "@aionis/claude-code@latest",
    "--",
    "aionis-claude-code",
    "install",
    "--base-url",
    options.claudeCodeBaseUrl,
    "--scope-from",
    options.claudeCodeScopeFrom,
    "--mcp-name",
    options.claudeCodeMcpName,
  ];
  if (options.claudeCodeSkipMcp) args.push("--skip-mcp");
  return { command: "npm", args, cwd: targetCwd };
}

export function createCompletionMessage(input: {
  targetDir: string;
  providerKey: string;
  apiKey: string | null;
  quickstartScript: string | null;
  withAifs?: boolean;
  runtimeBaseUrl?: string;
  quickstartRequiresEmbeddingKey?: boolean;
  embeddingProvider?: string;
  withZvecAnn?: boolean;
  zvecPath?: string | null;
  verifierOnboarding?: AionisVerifierOnboarding | null;
}): string {
  const runtimeBaseUrl = input.runtimeBaseUrl ?? "http://127.0.0.1:3001";
  const aifsLines = input.withAifs
    ? [
      "AIFS package: @aionis/aifs",
      "AIFS file surface from an agent project:",
      `  npx @aionis/aifs@latest init --base-url ${runtimeBaseUrl} --scope my-project`,
      `  npx @aionis/aifs@latest doctor --base-url ${runtimeBaseUrl} --scope my-project`,
      `  npx @aionis/aifs@latest refresh --base-url ${runtimeBaseUrl} --scope my-project`,
    ]
    : ["AIFS package: @aionis/aifs"];
  const runtimeLines = [
    `Runtime directory: ${input.targetDir}`,
    `Start Runtime: cd ${input.targetDir} && npm run -s lite:start`,
    `Health check: curl ${runtimeBaseUrl}/health`,
    "Agent integration:",
    `  SDK / HTTP base URL: ${runtimeBaseUrl}`,
    `  SDK: createAionisClient({ baseUrl: "${runtimeBaseUrl}" }).agentSession.begin(...)`,
    "  HTTP: POST /v1/observe | /v1/guide | /v1/feedback | /v1/rehydrate | /v1/forget",
    `  MCP: npx @aionis/mcp@latest --base-url ${runtimeBaseUrl} --scope-from workspace`,
    `  AIFS: npx @aionis/aifs@latest refresh --base-url ${runtimeBaseUrl} --scope my-project`,
  ];
  const verifierLines = input.verifierOnboarding
    ? [
      "Verified Continuity verifier: enabled",
      `  required_verifier_id: ${input.verifierOnboarding.requiredVerifierId}`,
      `  Project: ${input.verifierOnboarding.projectDir}`,
      `  Immutable definition: ${input.verifierOnboarding.definitionPath}`,
      `  AgentSession starter: ${input.verifierOnboarding.starterPath}`,
      `  Run after Runtime starts: cd ${input.verifierOnboarding.runtimeDir} && npm exec -- tsx ${JSON.stringify(input.verifierOnboarding.starterPath)} "Describe the current task"`,
    ]
    : [];
  if (!input.apiKey) {
    const quickstartNeedsKey = input.quickstartRequiresEmbeddingKey ?? true;
    const noKeyRuntimeReady = input.embeddingProvider === "none";
    const lines = [
      "",
      noKeyRuntimeReady
        ? "Aionis is installed."
        : quickstartNeedsKey
        ? "Aionis is installed. Add your embedding key before using stored-memory recall."
        : "Aionis is installed.",
      ...runtimeLines,
      ...verifierLines,
      noKeyRuntimeReady
        ? "Stored-memory semantic recall: set EMBEDDING_PROVIDER=openai|dashscope|minimax plus the matching API key in .env."
        : `Required key for stored-memory recall: ${input.providerKey}`,
      noKeyRuntimeReady
        ? `Config file: ${path.join(input.targetDir, ".env")}`
        : `Set it in: ${path.join(input.targetDir, ".env")}`,
      ...(noKeyRuntimeReady ? [] : [
        `Set: ${input.providerKey}="your-key"`,
      ]),
      "SDK package: @aionis/sdk",
      "MCP package: @aionis/mcp",
      "Claude Code hooks package: @aionis/claude-code",
      ...(input.withZvecAnn ? zvecCompletionLines(input.targetDir, input.zvecPath) : []),
      ...aifsLines,
    ];
    if (input.quickstartScript && quickstartNeedsKey) {
      lines.push(
        noKeyRuntimeReady
          ? `Selected verification flow was not run. Configure semantic recall first, then run: npm run -s ${input.quickstartScript}`
          : `Selected verification flow was not run. Set the key first, then run: npm run -s ${input.quickstartScript}`,
      );
    }
    return `${lines.join(os.EOL)}${os.EOL}`;
  }

  return `${[
    "",
    "Aionis is ready.",
    ...runtimeLines,
    ...verifierLines,
    "SDK package: @aionis/sdk",
    "MCP package: @aionis/mcp",
    "Claude Code hooks package: @aionis/claude-code",
    ...(input.withZvecAnn ? zvecCompletionLines(input.targetDir, input.zvecPath) : []),
    ...aifsLines,
  ].join(os.EOL)}${os.EOL}`;
}

function zvecCompletionLines(targetDir: string, zvecPath: string | null | undefined): string[] {
  return [
    "Zvec ANN sidecar: enabled for candidate generation; SQLite remains the Runtime fact source.",
    zvecPath?.trim()
      ? `Zvec index path: ${zvecPath.trim()}`
      : "Zvec index path: Runtime default",
    `Zvec doctor: cd ${targetDir} && npm run -s recall:ann:scale`,
  ];
}

export function createZvecRepairInstallCommand(): {
  command: string;
  args: string[];
} {
  return {
    command: "npm",
    args: ["install", "--save", ZVEC_PACKAGE_SPEC],
  };
}

export function createZvecRepairCleanupCommand(): {
  command: string;
  args: string[];
} {
  return {
    command: "npm",
    args: ["uninstall", ZVEC_PACKAGE],
  };
}

function checkZvecAvailable(targetDir: string): { ok: boolean; detail: string } {
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", `await import(${JSON.stringify(ZVEC_PACKAGE)});`],
    {
      cwd: targetDir,
      stdio: "pipe",
      encoding: "utf8",
    },
  );
  return {
    ok: result.status === 0,
    detail: (result.stderr || result.stdout || result.error?.message || "").trim(),
  };
}

export function ensureZvecAvailable(targetDir: string): void {
  const initial = checkZvecAvailable(targetDir);
  if (initial.ok) return;

  process.stdout.write(`Zvec ANN was requested. Installing ${ZVEC_PACKAGE_SPEC} in the Runtime directory...\n`);
  const cleanup = createZvecRepairCleanupCommand();
  run(cleanup.command, cleanup.args, targetDir);
  const repair = createZvecRepairInstallCommand();
  run(repair.command, repair.args, targetDir);

  const repaired = checkZvecAvailable(targetDir);
  if (!repaired.ok) {
    const detail = repaired.detail || initial.detail;
    throw new Error([
      "Zvec ANN was requested, but @zvec/zvec is not importable from the installed Runtime after explicit install.",
      "Install support may be unavailable on this platform, or the native Zvec package did not publish a compatible artifact.",
      "Rerun without --with-zvec-ann, or install @zvec/zvec in the Runtime directory and retry.",
      detail ? `Cause: ${detail}` : "",
    ].filter(Boolean).join(os.EOL));
  }
}

export function isCliEntrypoint(argvEntry: string | undefined, moduleUrl = import.meta.url): boolean {
  if (!argvEntry) return false;
  const modulePath = fileURLToPath(moduleUrl);
  try {
    return fs.realpathSync(argvEntry) === fs.realpathSync(modulePath);
  } catch {
    return path.resolve(argvEntry) === path.resolve(modulePath);
  }
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const options = parseCreateAionisArgs(argv);
  ensureNodeVersion();
  ensureCommand("git");
  ensureCommand("npm");

  const targetDir = path.resolve(options.dir);
  if (nonEmptyDirectory(targetDir)) {
    throw new Error(`Target directory is not empty: ${targetDir}`);
  }

  process.stdout.write(`Aionis installer\n`);
  for (const step of createInstallPlan({ ...options, dir: targetDir })) {
    process.stdout.write(`- ${step}\n`);
  }

  run("git", createRuntimeCloneArgs(options, targetDir), null);

  if (options.verifierCommand) assertRuntimeAgentSessionAvailable(targetDir);
  const verifierOnboarding = createVerifierOnboarding(targetDir, options);
  const { providerKey, apiKey } = writeRuntimeEnv(
    targetDir,
    options,
    verifierOnboarding,
  );

  if (!options.skipInstall) {
    run("npm", ["install"], targetDir);
    run("npm", ["run", "-s", "build"], targetDir);
    if (options.withZvecAnn) ensureZvecAvailable(targetDir);
  }

  const quickstart = quickstartScriptName(options.quickstart);
  if (!options.skipQuickstart && quickstart) {
    const quickstartNeedsKey = quickstartRequiresEmbeddingKey(options.quickstart);
    if (!apiKey && quickstartNeedsKey) {
      process.stdout.write(createCompletionMessage({
        targetDir,
        providerKey,
        apiKey,
        embeddingProvider: options.provider,
        quickstartScript: quickstart,
        withAifs: options.withAifs,
        runtimeBaseUrl: options.withClaudeCode ? options.claudeCodeBaseUrl : undefined,
        quickstartRequiresEmbeddingKey: quickstartNeedsKey,
        withZvecAnn: options.withZvecAnn,
        zvecPath: options.zvecPath,
        verifierOnboarding,
      }));
      return;
    }
    const quickstartEnv = quickstartRunEnv(options, targetDir, providerKey, apiKey);
    run("npm", ["run", "-s", quickstart], targetDir, quickstartEnv);
  }

  if (options.withClaudeCode) {
    const hookInstall = createClaudeCodeInstallCommand(options);
    run(hookInstall.command, hookInstall.args, hookInstall.cwd);
  }

  process.stdout.write(createCompletionMessage({
    targetDir,
    providerKey,
    apiKey,
    embeddingProvider: options.provider,
    quickstartScript: options.skipQuickstart ? null : quickstart,
    withAifs: options.withAifs,
    runtimeBaseUrl: options.withClaudeCode ? options.claudeCodeBaseUrl : undefined,
    quickstartRequiresEmbeddingKey: quickstartRequiresEmbeddingKey(options.quickstart),
    withZvecAnn: options.withZvecAnn,
    zvecPath: options.zvecPath,
    verifierOnboarding,
  }));
}

if (isCliEntrypoint(process.argv[1])) {
  main().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
