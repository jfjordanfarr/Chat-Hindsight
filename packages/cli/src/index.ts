#!/usr/bin/env node

import { loadWorkspaceConfig } from '@chat-hindsight/core';

export async function runCli(): Promise<void> {
  const config = await loadWorkspaceConfig();
  console.log('Chat Hindsight CLI bootstrap complete. Workspace:', config.workspaceId);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runCli().catch((error) => {
    console.error('Chat Hindsight CLI failed to start', error);
    process.exitCode = 1;
  });
}
