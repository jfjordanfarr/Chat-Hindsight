#!/usr/bin/env node

import process from 'node:process';
import { ingestWatchCommand } from './commands/ingestWatch.js';

export async function runCli(argv = process.argv.slice(2)): Promise<void> {
  const [command, subcommand] = argv;

  if (command === 'ingest' && (subcommand === 'watch' || !subcommand)) {
    await ingestWatchCommand();
    return;
  }

  printHelp();
  process.exitCode = 1;
}

function printHelp() {
  console.log('Chat Hindsight CLI');
  console.log('Usage:');
  console.log('  chat-hindsight ingest watch   # Watch Copilot chatSessions and ingest automatically');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runCli().catch((error) => {
    console.error('Chat Hindsight CLI failed to start', error);
    process.exitCode = 1;
  });
}
