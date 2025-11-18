import { migration001 } from './001_init.js';
import { migration002 } from './002_request_metrics_failure_metadata.js';
import type { Migration } from './types.js';

export const migrations: Migration[] = [migration001, migration002];

export type { Migration } from './types.js';
