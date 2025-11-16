import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'jsonc-parser';
import { z } from 'zod';

const adapterSchema = z.enum(['ollama', 'vscode-provider']);
const focusSchema = z.enum(['instructions', 'alerts', 'chronology', 'research']);
const outputFormatSchema = z.enum(['markdown', 'json']);

const viewSchema = z.object({
  id: z.string().min(1),
  focus: focusSchema,
  windowRadius: z.number().int().min(0).max(10).default(1),
  outputFormat: outputFormatSchema.default('markdown'),
  destination: z.string().min(1),
  persist: z.boolean().default(true),
});

const persistenceTargetSchema = z.object({
  enabled: z.boolean().default(true),
  destination: z.string().min(1),
  trackInGit: z.boolean().default(false),
});

const workspaceConfigSchema = z.object({
  workspaceId: z.string().min(1, 'workspaceId is required'),
  cache: z.object({
    autoDiscover: z.boolean().default(true),
    overridePath: z.string().optional().nullable(),
    workspaceStorageHash: z.string().optional().nullable(),
    pollIntervalMs: z.number().int().positive().default(1500),
  }),
  watcher: z.object({
    maxConcurrentSessions: z.number().int().positive().default(3),
    debounceMs: z.number().int().nonnegative().default(750),
    retryBackoffMs: z.number().int().positive().default(2000),
  }),
  artifactNaming: z.object({
    sessionSummaryPattern: z.string().min(1),
    dayNarrativePattern: z.string().min(1),
  }),
  persistence: z.object({
    mirror: persistenceTargetSchema,
    sessionSummaries: persistenceTargetSchema,
    dayNarratives: persistenceTargetSchema,
    views: persistenceTargetSchema,
    insights: persistenceTargetSchema,
  }),
  llm: z.object({
    adapter: adapterSchema.default('vscode-provider'),
    provider: z.string().min(1).default('copilot'),
    model: z.string().min(1).default('default'),
    temperature: z.number().min(0).max(1).default(0.2),
  }),
  insights: z.object({
    repeatedFailure: z.object({
      occurrences: z.number().int().positive().default(3),
      windowSessions: z.number().int().positive().default(2),
    }),
  }),
  views: z.array(viewSchema).min(1),
});

export type WorkspaceConfig = z.infer<typeof workspaceConfigSchema>;

export interface LoadWorkspaceConfigOptions {
  cwd?: string;
  configPath?: string;
  env?: NodeJS.ProcessEnv;
  fileSystem?: {
    readFile(path: string, encoding: BufferEncoding): Promise<string>;
    stat(path: string): Promise<unknown>;
  };
}

const DEFAULT_CONFIG: WorkspaceConfig = {
  workspaceId: 'chat-hindsight-dev',
  cache: {
    autoDiscover: true,
    overridePath: '',
    workspaceStorageHash: '',
    pollIntervalMs: 1500,
  },
  watcher: {
    maxConcurrentSessions: 3,
    debounceMs: 750,
    retryBackoffMs: 2000,
  },
  artifactNaming: {
    sessionSummaryPattern: 'YYYY-MM-DDTHHMMSSZ.SUMMARY.md',
    dayNarrativePattern: 'YYYY-MM-DD.NARRATIVE.md',
  },
  persistence: {
    mirror: {
      enabled: true,
      destination: 'AI-Agent-Workspace/ChatHistory/raw',
      trackInGit: false,
    },
    sessionSummaries: {
      enabled: true,
      destination: 'AI-Agent-Workspace/ChatHistory/derived/summaries',
      trackInGit: false,
    },
    dayNarratives: {
      enabled: true,
      destination: 'AI-Agent-Workspace/ChatHistory/derived/narratives',
      trackInGit: false,
    },
    views: {
      enabled: true,
      destination: 'AI-Agent-Workspace/ChatHistory/derived/views',
      trackInGit: false,
    },
    insights: {
      enabled: true,
      destination: 'AI-Agent-Workspace/ChatHistory/derived/insights',
      trackInGit: false,
    },
  },
  llm: {
    adapter: 'vscode-provider',
    provider: 'copilot',
    model: 'default',
    temperature: 0.2,
  },
  insights: {
    repeatedFailure: {
      occurrences: 3,
      windowSessions: 2,
    },
  },
  views: [
    {
      id: 'instructions',
      focus: 'instructions',
      windowRadius: 1,
      outputFormat: 'markdown',
      destination: 'AI-Agent-Workspace/ChatHistory/derived/views/instructions',
      persist: true,
    },
  ],
};

const CONFIG_ENV_OVERRIDES = {
  configPath: 'CHAT_HINDSIGHT_CONFIG_PATH',
  workspaceId: 'CHAT_HINDSIGHT_WORKSPACE_ID',
  cacheOverridePath: 'CHAT_HINDSIGHT_CACHE_PATH',
  cacheHash: 'CHAT_HINDSIGHT_CACHE_HASH',
  autoDiscover: 'CHAT_HINDSIGHT_CACHE_AUTO_DISCOVER',
  persistRoot: 'CHAT_HINDSIGHT_PERSIST_ROOT',
  maxSessions: 'CHAT_HINDSIGHT_MAX_CONCURRENT_SESSIONS',
  llmAdapter: 'CHAT_HINDSIGHT_LLM_ADAPTER',
  llmModel: 'CHAT_HINDSIGHT_LLM_MODEL',
  llmProvider: 'CHAT_HINDSIGHT_LLM_PROVIDER',
  temperature: 'CHAT_HINDSIGHT_LLM_TEMPERATURE',
};

async function pathExists(targetPath: string | undefined, fileSystem: LoadWorkspaceConfigOptions['fileSystem']) {
  if (!targetPath) return false;
  try {
    if (fileSystem?.stat) {
      await fileSystem.stat(targetPath);
    } else {
      await stat(targetPath);
    }
    return true;
  } catch (error: unknown) {
    if (typeof error === 'object' && error && 'code' in error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

function deepMerge<T>(base: T, overrides: Partial<T>): T {
  if (Array.isArray(base)) {
    return (overrides as T) ?? (base as T);
  }

  if (typeof base !== 'object' || base === null) {
    return overrides === undefined ? base : (overrides as T);
  }

  const result: Record<string, unknown> = {
    ...(base as Record<string, unknown>),
  };
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (value === undefined) continue;
    const baseValue = (base as Record<string, unknown>)[key];
    if (Array.isArray(value) || typeof value !== 'object' || value === null) {
      result[key] = value;
    } else {
      result[key] = deepMerge(baseValue as Record<string, unknown>, value as Record<string, unknown>);
    }
  }

  return result as T;
}

function applyEnvOverrides(config: WorkspaceConfig, env: NodeJS.ProcessEnv): WorkspaceConfig {
  const clone: WorkspaceConfig = JSON.parse(JSON.stringify(config));

  if (env[CONFIG_ENV_OVERRIDES.workspaceId]) {
    clone.workspaceId = env[CONFIG_ENV_OVERRIDES.workspaceId] as string;
  }
  if (env[CONFIG_ENV_OVERRIDES.cacheOverridePath]) {
    clone.cache.overridePath = env[CONFIG_ENV_OVERRIDES.cacheOverridePath];
  }
  if (env[CONFIG_ENV_OVERRIDES.cacheHash]) {
    clone.cache.workspaceStorageHash = env[CONFIG_ENV_OVERRIDES.cacheHash];
  }
  if (env[CONFIG_ENV_OVERRIDES.maxSessions]) {
    const parsed = Number(env[CONFIG_ENV_OVERRIDES.maxSessions]);
    if (!Number.isNaN(parsed) && parsed > 0) {
      clone.watcher.maxConcurrentSessions = parsed;
    }
  }
  if (env[CONFIG_ENV_OVERRIDES.autoDiscover]) {
    clone.cache.autoDiscover = env[CONFIG_ENV_OVERRIDES.autoDiscover] !== 'false';
  }
  if (env[CONFIG_ENV_OVERRIDES.persistRoot]) {
    const root = env[CONFIG_ENV_OVERRIDES.persistRoot] as string;
    clone.persistence = Object.fromEntries(
      Object.entries(clone.persistence).map(([key, value]) => [key, { ...value, destination: path.join(root, path.basename(value.destination)) }])
    ) as WorkspaceConfig['persistence'];
  }
  if (env[CONFIG_ENV_OVERRIDES.llmAdapter]) {
    const adapter = env[CONFIG_ENV_OVERRIDES.llmAdapter] as WorkspaceConfig['llm']['adapter'];
    if (adapterSchema.safeParse(adapter).success) {
      clone.llm.adapter = adapter;
    }
  }
  if (env[CONFIG_ENV_OVERRIDES.llmModel]) {
    clone.llm.model = env[CONFIG_ENV_OVERRIDES.llmModel] as string;
  }
  if (env[CONFIG_ENV_OVERRIDES.llmProvider]) {
    clone.llm.provider = env[CONFIG_ENV_OVERRIDES.llmProvider] as string;
  }
  if (env[CONFIG_ENV_OVERRIDES.temperature]) {
    const parsed = Number(env[CONFIG_ENV_OVERRIDES.temperature]);
    if (!Number.isNaN(parsed) && parsed >= 0 && parsed <= 1) {
      clone.llm.temperature = parsed;
    }
  }

  return clone;
}

export async function loadWorkspaceConfig(options: LoadWorkspaceConfigOptions = {}): Promise<WorkspaceConfig> {
  const cwd = options.cwd ?? process.cwd();
  const env = options.env ?? process.env;
  const configPath = options.configPath ?? env[CONFIG_ENV_OVERRIDES.configPath] ?? path.join(cwd, 'chat-hindsight.config.jsonc');
  const fileSystem = options.fileSystem;

  let fileConfig: unknown = {};
  if (await pathExists(configPath, fileSystem)) {
    const raw = options.fileSystem
      ? await options.fileSystem.readFile(configPath, 'utf8')
      : await readFile(configPath, 'utf8');
    const errors: import('jsonc-parser').ParseError[] = [];
    const parsed = parse(raw, errors, { allowTrailingComma: true });
    if (errors.length > 0) {
      const [{ error, offset }] = errors;
      throw new Error(`Failed to parse ${configPath}: code=${error} offset=${offset}`);
    }
    fileConfig = parsed;
  }

  const merged = deepMerge(DEFAULT_CONFIG, fileConfig as Partial<WorkspaceConfig>);
  const withEnv = applyEnvOverrides(merged, env);
  return workspaceConfigSchema.parse(withEnv);
}

export function getDefaultConfigPath(cwd = process.cwd()): string {
  return path.join(cwd, 'chat-hindsight.config.jsonc');
}

export const WORKSPACE_CONFIG_ENV = { ...CONFIG_ENV_OVERRIDES };
