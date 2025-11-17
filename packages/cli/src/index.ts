#!/usr/bin/env node

import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { ingestWatchCommand } from './commands/ingestWatch.js';
import { insightsCommand } from './commands/insights.js';
import { viewsCommand } from './commands/views.js';
import { liveReportCommand } from './commands/liveReport.js';

export async function runCli(argv = process.argv.slice(2)): Promise<void> {
  const [command, ...rest] = argv;

  if (command === 'ingest') {
    const [subcommand] = rest;
    if (subcommand === 'watch' || !subcommand) {
      await ingestWatchCommand();
      return;
    }
  }

  if (command === 'insights') {
    await insightsCommand(rest);
    return;
  }

  if (command === 'views') {
    await viewsCommand(rest);
    return;
  }

  if (command === 'live-report') {
    await liveReportCommand(rest);
    return;
  }

  printHelp();
  process.exitCode = 1;
}

function printHelp() {
  console.log('Chat Hindsight CLI');
  console.log('Usage:');
  console.log('  chat-hindsight ingest watch   # Watch Copilot chatSessions and ingest automatically');
  console.log('  chat-hindsight insights ...   # List or update insight signals');
  console.log('  chat-hindsight views ...      # Manage and materialize custom views');
  console.log('  chat-hindsight live-report    # Generate a live Copilot intelligence report');
}

const modulePath = fileURLToPath(import.meta.url);
const invokedDirectly = process.argv.slice(1).some((arg) => {
  try {
    return path.resolve(arg) === modulePath;
  } catch {
    return false;
  }
});

if (invokedDirectly) {
  runCli().catch((error) => {
    console.error('Chat Hindsight CLI failed to start', error);
    process.exitCode = 1;
  });
}
