import { createHash } from 'node:crypto';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { z } from 'zod';
import type { WorkspaceConfig } from '../config/workspaceConfig.js';
import {
  ViewRepository,
  type ViewDefinitionRecord,
  type ViewFocus,
  type ViewOutputFormat,
} from '../repositories/viewRepository.js';

const WINDOW_RADIUS_MAX = 3;
const VIEW_FOCUS_VALUES = ['instructions', 'alerts', 'chronology', 'research'] as const;
const VIEW_OUTPUT_VALUES = ['markdown', 'json'] as const;

const upsertInputSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(1, 'name is required'),
  focus: z.enum(VIEW_FOCUS_VALUES),
  windowRadius: z.number().int().min(0).max(WINDOW_RADIUS_MAX).default(1),
  outputFormat: z.enum(VIEW_OUTPUT_VALUES).default('markdown'),
  destination: z.string().optional(),
  persist: z.boolean().optional(),
  redactRules: z.array(z.string().min(1)).optional(),
});

export interface ViewDefinitionStoreOptions {
  db: Database.Database;
  workspaceId: string;
  workspaceRoot: string;
  config: WorkspaceConfig;
  clock?: () => number;
}

export type UpsertViewDefinitionInput = z.infer<typeof upsertInputSchema>;

export class ViewDefinitionStore {
  private readonly repo: ViewRepository;
  private readonly workspaceId: string;
  private readonly workspaceRoot: string;
  private readonly config: WorkspaceConfig;
  private readonly clock: () => number;

  constructor(options: ViewDefinitionStoreOptions) {
    this.repo = new ViewRepository(options.db);
    this.workspaceId = options.workspaceId;
    this.workspaceRoot = options.workspaceRoot;
    this.config = options.config;
    this.clock = options.clock ?? Date.now;
  }

  list(): ViewDefinitionRecord[] {
    return this.repo.listDefinitions(this.workspaceId);
  }

  get(id: string): ViewDefinitionRecord | undefined {
    const record = this.repo.getDefinition(id);
    if (!record) return undefined;
    return record.workspaceId === this.workspaceId ? record : undefined;
  }

  upsert(input: UpsertViewDefinitionInput): ViewDefinitionRecord {
    const parsed = upsertInputSchema.parse(input);
    const id = parsed.id ?? buildViewId(this.workspaceId, parsed.name);
    const existing = this.get(id);
    if (existing && existing.workspaceId !== this.workspaceId) {
      throw new Error(`View ${id} does not belong to workspace ${this.workspaceId}`);
    }

    const now = this.clock();
    const destination = this.normalizeDestination(parsed.destination ?? existing?.destination);
    const requestedPersist = parsed.persist ?? existing?.persist ?? this.config.persistence.views.enabled;
    const persist = this.resolvePersist(requestedPersist);
    const record: ViewDefinitionRecord = {
      id,
      workspaceId: this.workspaceId,
      name: parsed.name,
      focus: parsed.focus,
      windowRadius: clampWindowRadius(parsed.windowRadius ?? existing?.windowRadius ?? 1),
      outputFormat: parsed.outputFormat,
      destination,
      persist,
      redactRules: parsed.redactRules ?? existing?.redactRules ?? [],
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    this.repo.upsertDefinition(record);
    return record;
  }

  delete(id: string): void {
    const record = this.get(id);
    if (!record) {
      return;
    }
    this.repo.deleteDefinition(record.id);
  }

  syncFromConfig(configViews: WorkspaceConfig['views']): ViewDefinitionRecord[] {
    return configViews.map((view) =>
      this.upsert({
        id: view.id,
        name: view.id,
        focus: view.focus,
        windowRadius: view.windowRadius,
        outputFormat: view.outputFormat,
        destination: view.destination,
        persist: view.persist,
        redactRules: [],
      })
    );
  }

  private normalizeDestination(candidate?: string): string {
    const viewPersistence = this.config.persistence.views;
    const fallback = candidate ?? viewPersistence.destination;
    if (!fallback) {
      throw new Error('View persistence destination is not configured.');
    }
    const resolved = path.isAbsolute(fallback)
      ? path.normalize(fallback)
      : path.normalize(path.join(this.workspaceRoot, fallback));
    const workspaceRoot = path.normalize(this.workspaceRoot);
    const relative = path.relative(workspaceRoot, resolved);
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
      return normalizeForStore(relative);
    }
    return normalizeForStore(resolved);
  }

  private resolvePersist(requested: boolean): boolean {
    const globalEnabled = this.config.persistence.views.enabled;
    if (requested && !globalEnabled) {
      throw new Error('View persistence is disabled in workspace configuration.');
    }
    return requested && globalEnabled;
  }
}

function clampWindowRadius(value: number): number {
  if (value < 0) return 0;
  if (value > WINDOW_RADIUS_MAX) return WINDOW_RADIUS_MAX;
  return value;
}

function buildViewId(workspaceId: string, name: string): string {
  return createHash('sha1').update(`${workspaceId}:view:${name.toLowerCase()}`).digest('hex');
}

function normalizeForStore(target: string): string {
  return target.replace(/\\/g, '/');
}
