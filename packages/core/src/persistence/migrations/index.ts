import { migration001 } from './001_init.js';
import type { Migration } from './types.js';

export const migrations: Migration[] = [migration001];

export type { Migration } from './types.js';
