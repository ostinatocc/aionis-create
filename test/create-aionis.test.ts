import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import {
  DEFAULT_RUNTIME_REF,
  MIN_NODE_VERSION,
  assertRuntimeAgentSessionAvailable,
  createAgentSessionStarterCommand,
  createClaudeCodeInstallCommand,
  createCompletionMessage,
  createInstallPlan,
  createRuntimeCloneArgs,
  createVerifierOnboarding,
  createZvecRepairCleanupCommand,
  createZvecRepairInstallCommand,
  defaultEmbeddingProvider,
  isCliEntrypoint,
  parseCreateAionisArgs,
  providerEnvKey,
  quickstartRunEnv,
  quickstartRequiresEmbeddingKey,
  quickstartScriptName,
  writeRuntimeEnv,
} from "../src/index.ts";

test("@aionis/create parses defaults for the one-command installer", () => {
  const options = parseCreateAionisArgs([], {});
  assert.equal(DEFAULT_RUNTIME_REF, "v0.4.0-rc.1");
  assert.equal(MIN_NODE_VERSION, "22.13.0");
  assert.equal(options.dir, "Aionis");
  assert.equal(options.repo, "https://github.com/ostinatocc/Aionis.git");
  assert.equal(options.branch, DEFAULT_RUNTIME_REF);
  assert.doesNotMatch(DEFAULT_RUNTIME_REF, /^(main|master|latest|HEAD)$/i);
  assert.equal(options.provider, "none");
  assert.equal(options.quickstart, "none");
  assert.equal(options.profile, "core");
  assert.equal(options.skipInstall, false);
  assert.equal(options.skipQuickstart, false);
  assert.equal(options.withAifs, false);
  assert.equal(options.withZvecAnn, false);
  assert.equal(options.zvecPath, null);
  assert.equal(options.withClaudeCode, false);
  assert.equal(options.claudeCodeDir, null);
  assert.equal(options.claudeCodeBaseUrl, "http://127.0.0.1:3101");
  assert.equal(options.claudeCodeScopeFrom, "workspace");
  assert.equal(options.claudeCodeMcpName, "aionis-local");
  assert.equal(options.claudeCodeSkipMcp, false);
  assert.equal(options.verifierCommand, null);
  assert.equal(options.projectDir, process.cwd());
  assert.deepEqual(createRuntimeCloneArgs(options, "/tmp/Aionis"), [
    "clone",
    "--depth",
    "1",
    "--branch",
    DEFAULT_RUNTIME_REF,
    "https://github.com/ostinatocc/Aionis.git",
    "/tmp/Aionis",
  ]);
});

test("@aionis/create full-local profile composes existing local integration flags", () => {
  const options = parseCreateAionisArgs([".aionis-runtime", "--profile", "full-local"]);

  assert.equal(options.dir, ".aionis-runtime");
  assert.equal(options.profile, "full-local");
  assert.equal(options.withAifs, true);
  assert.equal(options.withZvecAnn, true);
  assert.equal(options.withClaudeCode, false);
  assert.deepEqual(createInstallPlan(options), [
    `clone https://github.com/ostinatocc/Aionis.git @ ${DEFAULT_RUNTIME_REF} -> .aionis-runtime`,
    "npm install",
    "npm run -s build",
    "skip project verifier registration",
    "print AIFS file-surface setup commands",
    "install and verify Zvec ANN sidecar",
    "skip verification flow",
    `skip Claude Code hooks`,
  ]);
  assert.throws(() => parseCreateAionisArgs(["--profile", "everything"]), /Unsupported install profile/);
});

test("@aionis/create selects embedding provider from explicit env or available keys", () => {
  assert.equal(defaultEmbeddingProvider({}), "none");
  assert.equal(defaultEmbeddingProvider({ EMBEDDING_PROVIDER: "minimax" }), "minimax");
  assert.equal(defaultEmbeddingProvider({ EMBEDDING_PROVIDER: "dashscope" }), "dashscope");
  assert.equal(defaultEmbeddingProvider({ OPENAI_API_KEY: "sk-test" }), "openai");
  assert.equal(defaultEmbeddingProvider({ DASHSCOPE_API_KEY: "sk-test" }), "dashscope");
  assert.equal(defaultEmbeddingProvider({ MINIMAX_API_KEY: "sk-test" }), "minimax");
  assert.equal(defaultEmbeddingProvider({
    OPENAI_API_KEY: "sk-openai",
    DASHSCOPE_API_KEY: "sk-dashscope",
    MINIMAX_API_KEY: "sk-minimax",
  }), "openai");
  assert.equal(parseCreateAionisArgs(["--provider", "openai"], {}).provider, "openai");
  assert.equal(parseCreateAionisArgs(["--provider", "dashscope"], {}).provider, "dashscope");
});

test("@aionis/create parses explicit Runtime, SDK, and quickstart options", () => {
  const options = parseCreateAionisArgs([
    "my-aionis",
    "--repo",
    "https://example.test/Aionis.git",
    "--branch",
    "main",
    "--provider",
    "openai",
    "--api-key",
    "sk-test",
    "--quickstart",
    "http",
    "--with-aifs",
    "--with-zvec-ann",
    "--zvec-path",
    ".aionis/zvec-ann",
    "--skip-install",
  ]);
  assert.equal(options.dir, "my-aionis");
  assert.equal(options.repo, "https://example.test/Aionis.git");
  assert.equal(options.branch, "main");
  assert.deepEqual(createRuntimeCloneArgs(options, "/tmp/custom-aionis"), [
    "clone",
    "--depth",
    "1",
    "--branch",
    "main",
    "https://example.test/Aionis.git",
    "/tmp/custom-aionis",
  ]);
  assert.equal(options.provider, "openai");
  assert.equal(options.apiKey, "sk-test");
  assert.equal(options.quickstart, "http");
  assert.equal(options.withAifs, true);
  assert.equal(options.withZvecAnn, true);
  assert.equal(options.zvecPath, ".aionis/zvec-ann");
  assert.equal(options.skipInstall, true);
});

test("@aionis/create parses Claude Code lifecycle integration options", () => {
  const options = parseCreateAionisArgs([
    "my-aionis",
    "--with-claude-code",
    "--claude-code-dir",
    "../checkout-service",
    "--claude-code-base-url",
    "http://127.0.0.1:3101",
    "--claude-code-scope-from",
    "git",
    "--claude-code-mcp-name",
    "aionis-dev",
    "--claude-code-skip-mcp",
  ]);

  assert.equal(options.withClaudeCode, true);
  assert.equal(options.claudeCodeDir, "../checkout-service");
  assert.equal(options.claudeCodeBaseUrl, "http://127.0.0.1:3101");
  assert.equal(options.claudeCodeScopeFrom, "git");
  assert.equal(options.claudeCodeMcpName, "aionis-dev");
  assert.equal(options.claudeCodeSkipMcp, true);
  assert.throws(() => parseCreateAionisArgs(["--claude-code-scope-from", "bad"]), /Unsupported Claude Code scope source/);
});

test("@aionis/create exposes stable provider and quickstart mappings", () => {
  assert.equal(providerEnvKey("minimax"), "MINIMAX_API_KEY");
  assert.equal(providerEnvKey("openai"), "OPENAI_API_KEY");
  assert.equal(providerEnvKey("dashscope"), "DASHSCOPE_API_KEY");
  assert.equal(providerEnvKey("none"), "");
  assert.equal(providerEnvKey("custom provider"), "CUSTOM_PROVIDER_API_KEY");
  assert.equal(quickstartScriptName("sdk"), "runtime:quickstart:sdk");
  assert.equal(quickstartScriptName("http"), "runtime:quickstart:http");
  assert.equal(quickstartScriptName("multi-agent"), "runtime:quickstart:multi-agent");
  assert.equal(quickstartScriptName("none"), null);
  assert.equal(quickstartRequiresEmbeddingKey("sdk"), true);
  assert.equal(quickstartRequiresEmbeddingKey("none"), false);
});

test("@aionis/create writes no-key Runtime env with embedding provider none", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aionis-create-env-none-"));
  fs.writeFileSync(path.join(dir, ".env.example"), [
    "AIONIS_EDITION=lite",
    "# EMBEDDING_PROVIDER=openai",
    "",
  ].join(os.EOL));

  const result = writeRuntimeEnv(dir, parseCreateAionisArgs([], {}));
  const env = fs.readFileSync(path.join(dir, ".env"), "utf8");
  const mode = fs.statSync(path.join(dir, ".env")).mode & 0o777;

  assert.equal(result.embeddingProvider, "none");
  assert.equal(result.providerKey, "");
  assert.equal(result.apiKey, null);
  assert.match(env, /EMBEDDING_PROVIDER="none"/);
  assert.doesNotMatch(env, /OPENAI_API_KEY=/);
  assert.doesNotMatch(env, /MINIMAX_API_KEY=/);
  assert.equal(mode, 0o600);
});

test("@aionis/create writes OpenAI env when an OpenAI key is available", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aionis-create-env-openai-"));
  fs.writeFileSync(path.join(dir, ".env.example"), "EMBEDDING_PROVIDER=none\n");
  const previous = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "sk-openai";
  try {
    const result = writeRuntimeEnv(dir, parseCreateAionisArgs([], process.env));
    const env = fs.readFileSync(path.join(dir, ".env"), "utf8");

    assert.equal(result.embeddingProvider, "openai");
    assert.equal(result.providerKey, "OPENAI_API_KEY");
    assert.equal(result.apiKey, "sk-openai");
    assert.match(env, /EMBEDDING_PROVIDER="openai"/);
    assert.match(env, /OPENAI_API_KEY="sk-openai"/);
  } finally {
    if (previous === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = previous;
    }
  }
});

test("@aionis/create writes MiniMax env when explicitly selected with a key", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aionis-create-env-minimax-"));
  fs.writeFileSync(path.join(dir, ".env.example"), "EMBEDDING_PROVIDER=none\n");

  const result = writeRuntimeEnv(dir, parseCreateAionisArgs([
    "--provider",
    "minimax",
    "--api-key",
    "sk-minimax",
  ], {}));
  const env = fs.readFileSync(path.join(dir, ".env"), "utf8");

  assert.equal(result.embeddingProvider, "minimax");
  assert.equal(result.providerKey, "MINIMAX_API_KEY");
  assert.equal(result.apiKey, "sk-minimax");
  assert.match(env, /EMBEDDING_PROVIDER="minimax"/);
  assert.match(env, /MINIMAX_API_KEY="sk-minimax"/);
});

test("@aionis/create writes DashScope env when explicitly selected with a key", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aionis-create-env-dashscope-"));
  fs.writeFileSync(path.join(dir, ".env.example"), "EMBEDDING_PROVIDER=none\n");

  const result = writeRuntimeEnv(dir, parseCreateAionisArgs([
    "--provider",
    "dashscope",
    "--api-key",
    "sk-dashscope",
  ], {}));
  const env = fs.readFileSync(path.join(dir, ".env"), "utf8");

  assert.equal(result.embeddingProvider, "dashscope");
  assert.equal(result.providerKey, "DASHSCOPE_API_KEY");
  assert.equal(result.apiKey, "sk-dashscope");
  assert.match(env, /EMBEDDING_PROVIDER="dashscope"/);
  assert.match(env, /DASHSCOPE_API_KEY="sk-dashscope"/);
});

test("@aionis/create writes optional Zvec ANN env when requested", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aionis-create-env-zvec-"));
  fs.writeFileSync(path.join(dir, ".env.example"), [
    "EMBEDDING_PROVIDER=none",
    "RECALL_ANN_PROVIDER=off",
    "RECALL_ANN_REBUILD_ON_START=false",
    "",
  ].join(os.EOL));

  writeRuntimeEnv(dir, parseCreateAionisArgs([
    "--with-zvec-ann",
    "--zvec-path",
    ".aionis/zvec-ann",
  ], {}));
  const env = fs.readFileSync(path.join(dir, ".env"), "utf8");

  assert.match(env, /RECALL_ANN_PROVIDER="zvec"/);
  assert.match(env, /RECALL_ANN_REBUILD_ON_START="true"/);
  assert.match(env, /RECALL_ZVEC_PATH="\.aionis\/zvec-ann"/);
});

test("@aionis/create turns an explicit project command into a real Runtime-owned verifier and AgentSession starter", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aionis-create-verifier-"));
  const projectDir = path.join(root, "project");
  const targetDir = path.join(root, "runtime");
  fs.mkdirSync(projectDir);
  fs.mkdirSync(targetDir);
  fs.writeFileSync(path.join(targetDir, ".env.example"), [
    "EMBEDDING_PROVIDER=none",
    "RUNTIME_VERIFIER_EXECUTION_ENABLED=false",
    "",
  ].join(os.EOL));
  fs.writeFileSync(path.join(projectDir, "state.txt"), "pass\n", "utf8");
  fs.writeFileSync(path.join(projectDir, "verify.mjs"), [
    'import fs from "node:fs";',
    'process.exit(fs.readFileSync("state.txt", "utf8") === "pass\\n" ? 0 : 1);',
    "",
  ].join(os.EOL));

  try {
    const options = parseCreateAionisArgs([
      targetDir,
      "--provider",
      "none",
      "--verify-command",
      `${JSON.stringify(process.execPath)} verify.mjs`,
      "--project-dir",
      projectDir,
    ], {});
    const onboarding = createVerifierOnboarding(targetDir, options, {
      PATH: process.env.PATH,
    });
    assert.ok(onboarding);
    assert.equal(onboarding.requiredVerifierId, "project-check");
    assert.equal(path.relative(projectDir, onboarding.wrapperPath).startsWith(".."), true);
    assert.equal(fs.statSync(onboarding.wrapperPath).mode & 0o777, 0o500);
    assert.equal(fs.statSync(onboarding.definitionPath).mode & 0o777, 0o400);
    assert.match(fs.readFileSync(onboarding.starterPath, "utf8"), /required_verifier_id: requiredVerifierId/);
    assert.match(fs.readFileSync(onboarding.starterPath, "utf8"), /src\/sdk\.ts/);
    assert.equal(spawnSync(process.execPath, ["--check", onboarding.starterPath]).status, 0);

    const pass = spawnSync(process.execPath, [onboarding.wrapperPath], {
      env: { AIONIS_VERIFIER_SUBJECT_ROOT: projectDir },
    });
    assert.equal(pass.status, 0);
    fs.writeFileSync(path.join(projectDir, "state.txt"), "fail\n", "utf8");
    const fail = spawnSync(process.execPath, [onboarding.wrapperPath], {
      env: { AIONIS_VERIFIER_SUBJECT_ROOT: projectDir },
    });
    assert.equal(fail.status, 1);

    writeRuntimeEnv(targetDir, options, onboarding);
    const env = fs.readFileSync(path.join(targetDir, ".env"), "utf8");
    assert.match(env, /RUNTIME_VERIFIER_EXECUTION_ENABLED="true"/);
    assert.match(env, /AIONIS_EPISODE_VERIFIERS_JSON=/);
    assert.deepEqual(createAgentSessionStarterCommand(onboarding), {
      command: "npm",
      args: ["exec", "--", "tsx", onboarding.starterPath],
      cwd: onboarding.runtimeDir,
    });

    const message = createCompletionMessage({
      targetDir,
      providerKey: "",
      apiKey: null,
      embeddingProvider: "none",
      quickstartScript: null,
      verifierOnboarding: onboarding,
    });
    assert.match(message, /Verified Continuity verifier: enabled/);
    assert.match(message, /required_verifier_id: project-check/);
    assert.match(message, /AgentSession starter:/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("@aionis/create rejects a Runtime ref that cannot run the generated AgentSession starter", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aionis-create-runtime-contract-"));
  const sdkDir = path.join(root, "src");
  fs.mkdirSync(sdkDir);
  try {
    fs.writeFileSync(path.join(sdkDir, "sdk.ts"), "export const createAionisClient = () => ({});\n", "utf8");
    assert.throws(
      () => assertRuntimeAgentSessionAvailable(root),
      /does not contain the Verified Continuity AgentSession contract/,
    );
    fs.writeFileSync(path.join(sdkDir, "sdk.ts"), [
      "class AionisAgentSessionClient {}",
      "class Client {",
      "  readonly agentSession: AionisAgentSessionClient;",
      "  constructor() { this.agentSession = new AionisAgentSessionClient(this); }",
      "}",
      "",
    ].join(os.EOL), "utf8");
    assert.doesNotThrow(() => assertRuntimeAgentSessionAvailable(root));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("@aionis/create aligns local Runtime port with Claude Code base URL", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aionis-create-env-claude-code-"));
  fs.writeFileSync(path.join(dir, ".env.example"), [
    "PORT=3001",
    "EMBEDDING_PROVIDER=none",
    "",
  ].join(os.EOL));

  writeRuntimeEnv(dir, parseCreateAionisArgs([
    "--with-claude-code",
    "--claude-code-base-url",
    "http://127.0.0.1:3101",
  ], {}));
  const env = fs.readFileSync(path.join(dir, ".env"), "utf8");

  assert.match(env, /PORT="3101"/);
  assert.match(env, /EMBEDDING_PROVIDER="none"/);
});

test("@aionis/create does not rewrite Runtime port for remote Claude Code endpoints", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aionis-create-env-claude-code-remote-"));
  fs.writeFileSync(path.join(dir, ".env.example"), [
    "PORT=3001",
    "EMBEDDING_PROVIDER=none",
    "",
  ].join(os.EOL));

  writeRuntimeEnv(dir, parseCreateAionisArgs([
    "--with-claude-code",
    "--claude-code-base-url",
    "https://aionis.example.test",
  ], {}));
  const env = fs.readFileSync(path.join(dir, ".env"), "utf8");

  assert.match(env, /PORT=3001/);
  assert.doesNotMatch(env, /PORT="443"/);
});

test("@aionis/create install plan includes Runtime install, Runtime build, and selected verification flow", () => {
  const plan = createInstallPlan(parseCreateAionisArgs(["--quickstart", "multi-agent"]));
  assert.deepEqual(plan, [
    `clone https://github.com/ostinatocc/Aionis.git @ ${DEFAULT_RUNTIME_REF} -> Aionis`,
    "npm install",
    "npm run -s build",
    "skip project verifier registration",
    "skip AIFS file surface",
    "skip Zvec ANN sidecar",
    "npm run -s runtime:quickstart:multi-agent",
    `skip Claude Code hooks`,
  ]);
  assert.throws(() => parseCreateAionisArgs(["--quickstart", "bad"]), /Unsupported quickstart/);
});

test("@aionis/create default install plan installs without running an optional verification flow", () => {
  const plan = createInstallPlan(parseCreateAionisArgs([]));
  assert.deepEqual(plan, [
    `clone https://github.com/ostinatocc/Aionis.git @ ${DEFAULT_RUNTIME_REF} -> Aionis`,
    "npm install",
    "npm run -s build",
    "skip project verifier registration",
    "skip AIFS file surface",
    "skip Zvec ANN sidecar",
    "skip verification flow",
    `skip Claude Code hooks`,
  ]);
});

test("@aionis/create verification flow env keeps provider settings", () => {
  const targetDir = path.join(os.tmpdir(), "aionis-create-output");
  const env = quickstartRunEnv(
    parseCreateAionisArgs(["--provider", "openai", "--quickstart", "sdk"], {}),
    targetDir,
    "OPENAI_API_KEY",
    "sk-test",
    {},
  );

  assert.equal(env.EMBEDDING_PROVIDER, "openai");
  assert.equal(env.OPENAI_API_KEY, "sk-test");
});

test("@aionis/create install plan can include AIFS", () => {
  const plan = createInstallPlan(parseCreateAionisArgs(["--with-aifs", "--skip-quickstart"]));
  assert.deepEqual(plan, [
    `clone https://github.com/ostinatocc/Aionis.git @ ${DEFAULT_RUNTIME_REF} -> Aionis`,
    "npm install",
    "npm run -s build",
    "skip project verifier registration",
    "print AIFS file-surface setup commands",
    "skip Zvec ANN sidecar",
    "skip verification flow",
    `skip Claude Code hooks`,
  ]);
});

test("@aionis/create install plan treats Zvec as an installed and verified optional sidecar", () => {
  const plan = createInstallPlan(parseCreateAionisArgs([
    "--with-zvec-ann",
    "--zvec-path",
    ".aionis/zvec-ann",
    "--skip-quickstart",
  ]));

  assert.deepEqual(plan, [
    `clone https://github.com/ostinatocc/Aionis.git @ ${DEFAULT_RUNTIME_REF} -> Aionis`,
    "npm install",
    "npm run -s build",
    "skip project verifier registration",
    "skip AIFS file surface",
    "install and verify Zvec ANN sidecar at .aionis/zvec-ann",
    "skip verification flow",
    `skip Claude Code hooks`,
  ]);
});

test("@aionis/create uses an explicit Zvec repair install command after optional dependency misses", () => {
  assert.deepEqual(createZvecRepairCleanupCommand(), {
    command: "npm",
    args: ["uninstall", "@zvec/zvec"],
  });
  assert.deepEqual(createZvecRepairInstallCommand(), {
    command: "npm",
    args: ["install", "--save", "@zvec/zvec@0.5.0"],
  });
});

test("@aionis/create plans and builds Claude Code lifecycle hook command", () => {
  const options = parseCreateAionisArgs([
    "runtime",
    "--with-claude-code",
    "--claude-code-dir",
    "agent-project",
    "--claude-code-base-url",
    "http://127.0.0.1:3101",
    "--claude-code-scope-from",
    "workspace",
    "--claude-code-mcp-name",
    "aionis-local",
    "--claude-code-skip-mcp",
  ]);
  const plan = createInstallPlan(options);
  assert.equal(plan.at(-1), `install Claude Code hooks in agent-project -> http://127.0.0.1:3101`);

  const command = createClaudeCodeInstallCommand(options, "/tmp/workspace");
  assert.equal(command.command, "npm");
  assert.deepEqual(command.args, [
    "exec",
    "--yes",
    "--package",
    "@aionis/claude-code@latest",
    "--",
    "aionis-claude-code",
    "install",
    "--base-url",
    "http://127.0.0.1:3101",
    "--scope-from",
    "workspace",
    "--mcp-name",
    "aionis-local",
    "--skip-mcp",
  ]);
  assert.equal(command.cwd, path.join("/tmp/workspace", "agent-project"));
});

test("@aionis/create completion message blocks misleading ready state without an embedding key", () => {
  const message = createCompletionMessage({
    targetDir: "/tmp/Aionis",
    providerKey: "OPENAI_API_KEY",
    apiKey: null,
    quickstartScript: "runtime:quickstart:sdk",
    quickstartRequiresEmbeddingKey: true,
  });

  assert.match(message, /Aionis is installed/);
  assert.match(message, /Add your embedding key before using stored-memory recall/);
  assert.match(message, /Required key for stored-memory recall: OPENAI_API_KEY/);
  assert.match(message, /Health check: curl http:\/\/127\.0\.0\.1:3001\/health/);
  assert.match(message, /SDK: createAionisClient.+agentSession\.begin/);
  assert.match(
    message,
    /HTTP: POST \/v1\/observe \| \/v1\/guide \| \/v1\/feedback \| \/v1\/rehydrate \| \/v1\/forget/,
  );
  assert.doesNotMatch(message, /\/v1\/measure/);
  assert.match(message, /Selected verification flow was not run. Set the key first, then run: npm run -s runtime:quickstart:sdk/);
  assert.doesNotMatch(message, /Aionis is ready/);
  assert.match(message, /AIFS package: @aionis\/aifs/);
});

test("@aionis/create completion message supports no-key install with AIFS guidance", () => {
  const message = createCompletionMessage({
    targetDir: "/tmp/Aionis",
    providerKey: "",
    apiKey: null,
    embeddingProvider: "none",
    quickstartScript: null,
    withAifs: true,
    runtimeBaseUrl: "http://127.0.0.1:3101",
    quickstartRequiresEmbeddingKey: false,
  });

  assert.match(message, /Aionis is installed/);
  assert.match(message, /Start Runtime: cd \/tmp\/Aionis && npm run -s lite:start/);
  assert.match(message, /Stored-memory semantic recall: set EMBEDDING_PROVIDER=openai\|dashscope\|minimax/);
  assert.match(message, /AIFS file surface from an agent project/);
  assert.match(message, /npx @aionis\/aifs@latest doctor --base-url http:\/\/127\.0\.0\.1:3101 --scope my-project/);
  assert.doesNotMatch(message, /--base-url http:\/\/127\.0\.0\.1:3001/);
});

test("@aionis/create completion message keeps selected recall quickstart gated in no-key mode", () => {
  const message = createCompletionMessage({
    targetDir: "/tmp/Aionis",
    providerKey: "",
    apiKey: null,
    embeddingProvider: "none",
    quickstartScript: "runtime:quickstart:sdk",
    quickstartRequiresEmbeddingKey: true,
  });

  assert.match(message, /Aionis is installed/);
  assert.match(message, /Stored-memory semantic recall: set EMBEDDING_PROVIDER=openai\|dashscope\|minimax/);
  assert.match(message, /Selected verification flow was not run. Configure semantic recall first, then run: npm run -s runtime:quickstart:sdk/);
});

test("@aionis/create completion message includes Zvec doctor when enabled", () => {
  const message = createCompletionMessage({
    targetDir: "/tmp/Aionis",
    providerKey: "",
    apiKey: null,
    embeddingProvider: "none",
    quickstartScript: null,
    withZvecAnn: true,
    zvecPath: ".aionis/zvec-ann",
  });

  assert.match(message, /Zvec ANN sidecar: enabled/);
  assert.match(message, /SQLite remains the Runtime fact source/);
  assert.match(message, /Zvec index path: \.aionis\/zvec-ann/);
  assert.match(message, /Zvec doctor: cd \/tmp\/Aionis && npm run -s recall:ann:scale/);
});

test("@aionis/create completion message keeps the ready state when a key is configured", () => {
  const message = createCompletionMessage({
    targetDir: "/tmp/Aionis",
    providerKey: "OPENAI_API_KEY",
    apiKey: "sk-test",
    quickstartScript: null,
  });

  assert.match(message, /Aionis is ready/);
  assert.match(message, /Start Runtime: cd \/tmp\/Aionis && npm run -s lite:start/);
  assert.match(message, /Claude Code hooks package: @aionis\/claude-code/);
  assert.doesNotMatch(message, /Set your embedding key/);
});

test("@aionis/create completion message respects skipped quickstart", () => {
  const message = createCompletionMessage({
    targetDir: "/tmp/Aionis",
    providerKey: "OPENAI_API_KEY",
    apiKey: null,
    quickstartScript: null,
  });

  assert.match(message, /Add your embedding key before using stored-memory recall/);
  assert.doesNotMatch(message, /Selected verification flow was not run/);
});

test("@aionis/create recognizes npm bin symlink as the CLI entrypoint", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aionis-create-entrypoint-"));
  const target = path.join(dir, "index.js");
  const symlink = path.join(dir, "create-aionis");
  fs.writeFileSync(target, "");
  fs.symlinkSync(target, symlink);

  assert.equal(isCliEntrypoint(symlink, pathToFileURL(target).href), true);
  assert.equal(isCliEntrypoint(undefined, pathToFileURL(target).href), false);
});
