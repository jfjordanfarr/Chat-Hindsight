import process from 'node:process';
import {
  InsightRepository,
  type InsightRecord,
  type InsightState,
  loadWorkspaceConfig,
  openDatabase,
} from '@chat-hindsight/core';

const FILTERABLE_STATES: InsightState[] = ['new', 'acknowledged', 'resolved'];
const TRANSITION_STATES: Extract<InsightState, 'acknowledged' | 'resolved'>[] = ['acknowledged', 'resolved'];

type TransitionState = (typeof TRANSITION_STATES)[number];

export interface InsightsCommandOptions {
  workspaceRoot?: string;
  clock?: () => number;
}

interface CommandContext {
  repository: InsightRepository;
  workspaceId: string;
  clock: () => number;
}

export async function insightsCommand(argv: string[] = [], options: InsightsCommandOptions = {}): Promise<void> {
  const workspaceRoot = options.workspaceRoot ?? process.cwd();
  const clock = options.clock ?? Date.now;
  const config = await loadWorkspaceConfig({ cwd: workspaceRoot });
  const db = await openDatabase({ workspaceRoot });
  const repository = new InsightRepository(db);

  try {
    await dispatch(argv, { repository, workspaceId: config.workspaceId, clock });
  } finally {
    db.close();
  }
}

async function dispatch(args: string[], context: CommandContext): Promise<void> {
  const [subcommand, ...rest] = args;
  if (!subcommand || subcommand === 'list') {
    await handleList(rest, context);
    return;
  }

  if (subcommand === 'ack') {
    await handleTransition(rest, context, 'acknowledged');
    return;
  }

  if (subcommand === 'resolve') {
    await handleTransition(rest, context, 'resolved');
    return;
  }

  console.error(`Unknown insights subcommand: ${subcommand}`);
  printInsightsHelp();
  process.exitCode = 1;
}

async function handleList(args: string[], context: CommandContext): Promise<void> {
  const { value: requestedState, remaining, error } = consumeOption(args, '--state');
  if (error) {
    console.error(error);
    printInsightsHelp();
    process.exitCode = 1;
    return;
  }

  if (remaining.length > 0) {
    console.error(`Unexpected arguments: ${remaining.join(' ')}`);
    printInsightsHelp();
    process.exitCode = 1;
    return;
  }

  const stateFilter = parseState(requestedState, FILTERABLE_STATES);
  if (requestedState && !stateFilter) {
    console.error(`Invalid state value: ${requestedState}`);
    printInsightsHelp();
    process.exitCode = 1;
    return;
  }

  const records = context.repository.listByWorkspace(context.workspaceId);
  const filtered = stateFilter ? records.filter((record) => record.state === stateFilter) : records;
  renderInsightList(filtered);
}

async function handleTransition(args: string[], context: CommandContext, transition: TransitionState): Promise<void> {
  if (args.length === 0) {
    console.error('Specify an insight id.');
    printInsightsHelp();
    process.exitCode = 1;
    return;
  }

  const [insightId, ...rest] = args;
  const { value: note, remaining, error } = consumeOption(rest, '--note');
  if (error) {
    console.error(error);
    printInsightsHelp();
    process.exitCode = 1;
    return;
  }

  if (remaining.length > 0) {
    console.error(`Unexpected arguments: ${remaining.join(' ')}`);
    printInsightsHelp();
    process.exitCode = 1;
    return;
  }

  const record = context.repository.getById(insightId);
  if (!record || record.workspaceId !== context.workspaceId) {
    console.error(`Insight ${insightId} was not found for this workspace.`);
    process.exitCode = 1;
    return;
  }

  const now = context.clock();
  const timestamps =
    transition === 'acknowledged'
      ? { acknowledgedAt: now, resolvedAt: undefined }
      : { acknowledgedAt: record.acknowledgedAt ?? now, resolvedAt: now };

  context.repository.updateState(record.id, transition, timestamps);
  console.log(`Insight ${record.id} marked as ${transition}.`);
  if (note) {
    console.log(`Note: ${note}`);
  }
}

function renderInsightList(records: InsightRecord[]): void {
  if (records.length === 0) {
    console.log('No insights found.');
    return;
  }

  console.log(`Found ${records.length} insight${records.length === 1 ? '' : 's'}:`);
  for (const record of records) {
    const occurrences = record.evidence.length;
    const command = record.evidence[0]?.commandText ?? record.signature;
    const lastSeen = new Date(record.lastTriggeredAt).toISOString();
    console.log(`- ${record.id} [${record.state}] ${command} · ${occurrences} hit${occurrences === 1 ? '' : 's'} · last ${lastSeen}`);
  }
}

function consumeOption(args: string[], flag: string) {
  const remaining = [...args];
  const index = remaining.indexOf(flag);
  if (index === -1) {
    return { remaining } as const;
  }
  if (index === remaining.length - 1) {
    return { remaining, error: `${flag} requires a value` } as const;
  }
  const value = remaining[index + 1];
  remaining.splice(index, 2);
  return { value, remaining } as const;
}

function parseState(value: string | undefined, allowed: InsightState[]): InsightState | undefined {
  if (!value) return undefined;
  return allowed.includes(value as InsightState) ? (value as InsightState) : undefined;
}

function printInsightsHelp(): void {
  console.log('Usage: chat-hindsight insights <subcommand>');
  console.log('  list [--state <state>]        List insights (state = new|acknowledged|resolved)');
  console.log('  ack <id> [--note <text>]      Mark an insight as acknowledged');
  console.log('  resolve <id> [--note <text>]  Mark an insight as resolved');
}
