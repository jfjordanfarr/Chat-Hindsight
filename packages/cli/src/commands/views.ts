import path from 'node:path';
import process from 'node:process';
import {
  ViewDefinitionStore,
  loadWorkspaceConfig,
  materializeView,
  openDatabase,
  type ViewFocus,
  type ViewOutputFormat,
  type WorkspaceConfig,
} from '@chat-hindsight/core';

const VIEW_FOCUS_VALUES: ViewFocus[] = ['instructions', 'alerts', 'chronology', 'research'];
const VIEW_OUTPUT_VALUES: ViewOutputFormat[] = ['markdown', 'json'];

export interface ViewsCommandOptions {
  workspaceRoot?: string;
  clock?: () => number;
}

interface ViewsCommandContext {
  workspaceRoot: string;
  config: WorkspaceConfig;
  store: ViewDefinitionStore;
  clock: () => number;
  db: Awaited<ReturnType<typeof openDatabase>>;
}

export async function viewsCommand(argv: string[] = [], options: ViewsCommandOptions = {}): Promise<void> {
  const workspaceRoot = options.workspaceRoot ?? process.cwd();
  const clock = options.clock ?? Date.now;
  const config = await loadWorkspaceConfig({ cwd: workspaceRoot });
  const db = await openDatabase({ workspaceRoot });
  const store = new ViewDefinitionStore({ db, workspaceId: config.workspaceId, workspaceRoot, config, clock });
  const context: ViewsCommandContext = { workspaceRoot, config, store, clock, db };

  try {
    await dispatch(argv, context);
  } finally {
    db.close();
  }
}

async function dispatch(args: string[], context: ViewsCommandContext): Promise<void> {
  const [subcommand, ...rest] = args;
  const command = subcommand ?? 'list';

  if (command === 'list') {
    await handleList(rest, context);
    return;
  }

  if (command === 'create') {
    await handleCreate(rest, context);
    return;
  }

  if (command === 'materialize') {
    await handleMaterialize(rest, context);
    return;
  }

  console.error(`Unknown views subcommand: ${command}`);
  printViewsHelp();
  process.exitCode = 1;
}

async function handleList(args: string[], context: ViewsCommandContext): Promise<void> {
  if (args.length > 0) {
    console.error(`Unexpected arguments: ${args.join(' ')}`);
    printViewsHelp();
    process.exitCode = 1;
    return;
  }

  context.store.syncFromConfig(context.config.views);
  const records = context.store.list();
  if (records.length === 0) {
    console.log('No view definitions found. Use "chat-hindsight views create" to add one.');
    return;
  }

  console.log(`Found ${records.length} view${records.length === 1 ? '' : 's'}:`);
  for (const record of records) {
    console.log(
      `- ${record.id} (${record.name}) [${record.focus}] radius=${record.windowRadius} format=${record.outputFormat} persist=${record.persist ? 'yes' : 'no'} dest=${record.destination}`
    );
  }
}

async function handleCreate(args: string[], context: ViewsCommandContext): Promise<void> {
  context.store.syncFromConfig(context.config.views);
  const parsed = parseArgs(args);
  if (parsed.error) {
    console.error(parsed.error);
    printViewsHelp();
    process.exitCode = 1;
    return;
  }
  if (parsed.positional.length > 0) {
    console.error(`Unexpected arguments: ${parsed.positional.join(' ')}`);
    printViewsHelp();
    process.exitCode = 1;
    return;
  }

  const providedName = getSingleOption(parsed.options, '--name');
  const providedId = getSingleOption(parsed.options, '--id');
  const name = providedName ?? providedId;
  if (!name) {
    console.error('Specify --name (or --id) for the view.');
    printViewsHelp();
    process.exitCode = 1;
    return;
  }

  const focusOption = getSingleOption(parsed.options, '--focus');
  if (!focusOption || !VIEW_FOCUS_VALUES.includes(focusOption as ViewFocus)) {
    console.error('Specify --focus with one of instructions|alerts|chronology|research.');
    printViewsHelp();
    process.exitCode = 1;
    return;
  }

  const windowRadiusRaw = getSingleOption(parsed.options, '--window-radius');
  const parsedRadius = parseInteger(windowRadiusRaw);
  if (windowRadiusRaw !== undefined && parsedRadius === undefined) {
    console.error('--window-radius must be an integer.');
    printViewsHelp();
    process.exitCode = 1;
    return;
  }
  const windowRadius = parsedRadius ?? 1;
  if (windowRadius < 0 || windowRadius > 3) {
    console.error('--window-radius must be between 0 and 3.');
    printViewsHelp();
    process.exitCode = 1;
    return;
  }

  const outputFormat = (getSingleOption(parsed.options, '--output-format') ?? 'markdown') as ViewOutputFormat;
  if (!VIEW_OUTPUT_VALUES.includes(outputFormat)) {
    console.error('Specify --output-format as markdown or json.');
    printViewsHelp();
    process.exitCode = 1;
    return;
  }

  const resolvedId = sanitizeId(providedId ?? slugify(name));
  const destination =
    getSingleOption(parsed.options, '--destination') ?? path.join(context.config.persistence.views.destination, resolvedId);
  const persistOption = getSingleOption(parsed.options, '--persist');
  const persist = parseBoolean(persistOption, context.config.persistence.views.enabled);
  if (persist === undefined) {
    console.error('--persist must be true or false when provided.');
    printViewsHelp();
    process.exitCode = 1;
    return;
  }

  const record = context.store.upsert({
    id: resolvedId,
    name,
    focus: focusOption as ViewFocus,
    windowRadius,
    outputFormat,
    destination,
    persist,
    redactRules: parsed.options['--redact'] ?? [],
  });

  console.log(`View ${record.name} (${record.id}) saved. Destination: ${record.destination}`);
}

async function handleMaterialize(args: string[], context: ViewsCommandContext): Promise<void> {
  context.store.syncFromConfig(context.config.views);
  const parsed = parseArgs(args);
  if (parsed.error) {
    console.error(parsed.error);
    printViewsHelp();
    process.exitCode = 1;
    return;
  }

  if (parsed.positional.length === 0) {
    console.error('Specify a view id to materialize.');
    printViewsHelp();
    process.exitCode = 1;
    return;
  }

  if (parsed.positional.length > 1) {
    console.error(`Unexpected arguments: ${parsed.positional.slice(1).join(' ')}`);
    printViewsHelp();
    process.exitCode = 1;
    return;
  }

  const viewId = parsed.positional[0];
  const sessionsValue = getSingleOption(parsed.options, '--sessions');
  const sessionIds = sessionsValue ? sessionsValue.split(',').map((value) => value.trim()).filter(Boolean) : undefined;

  try {
    const result = await materializeView({
      db: context.db,
      workspaceRoot: context.workspaceRoot,
      config: context.config,
      viewId,
      sessionIds,
      clock: context.clock,
    });

    console.log(
      `Materialized ${result.viewId}: ${result.windowCount} window${result.windowCount === 1 ? '' : 's'} across ${result.sessionCount} session${
        result.sessionCount === 1 ? '' : 's'
      }`
    );
    if (result.persisted && result.artifactPath) {
      console.log(`Artifact: ${result.artifactPath}`);
    } else {
      console.log('Artifact persistence disabled for this view.');
    }
  } catch (error) {
    console.error(`Failed to materialize view ${viewId}: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}

function parseArgs(args: string[]) {
  const positional: string[] = [];
  const options: Record<string, string[]> = {};

  for (let index = 0; index < args.length; index++) {
    const token = args[index];
    if (!token.startsWith('--')) {
      positional.push(token);
      continue;
    }

    const next = args[index + 1];
    if (!next || next.startsWith('--')) {
      return { positional, options, error: `${token} requires a value` } as const;
    }

    options[token] = options[token] ?? [];
    options[token].push(next);
    index++;
  }

  return { positional, options } as const;
}

function getSingleOption(collection: Record<string, string[]>, key: string): string | undefined {
  const values = collection[key];
  if (!values || values.length === 0) return undefined;
  return values[0];
}

function parseInteger(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) {
    return undefined;
  }
  return parsed;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean | undefined {
  if (value === undefined) {
    return fallback;
  }
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return undefined;
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
    .replace(/-{2,}/g, '-');
}

function sanitizeId(id: string): string {
  const normalized = id.trim();
  return normalized.length > 0 ? normalized : 'view';
}

function printViewsHelp(): void {
  console.log('Usage: chat-hindsight views <subcommand>');
  console.log('  list                                List existing view definitions');
  console.log('  create --name <name> --focus <f>    Create or update a view');
  console.log('  materialize <id> [--sessions ids]   Materialize a view');
}
