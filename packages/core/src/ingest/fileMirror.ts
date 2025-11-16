import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { WorkspaceConfig } from '../config/workspaceConfig.js';

export interface MirrorMetadata {
  sessionId: string;
  creationDate?: number;
  sourceSessionId?: string;
}

export interface MirrorOptions {
  config: WorkspaceConfig;
  workspaceRoot?: string;
}

export interface MirrorResult {
  copied: boolean;
  checksum?: string;
  relativePath?: string;
  destinationPath?: string;
  reason?: 'disabled' | 'unchanged';
  trackInGit: boolean;
}

export async function mirrorCopilotSession(
  sourcePath: string,
  metadata: MirrorMetadata,
  options: MirrorOptions
): Promise<MirrorResult> {
  const targetConfig = options.config.persistence.mirror;
  if (!targetConfig.enabled) {
    return { copied: false, reason: 'disabled', trackInGit: targetConfig.trackInGit };
  }

  const workspaceRoot = options.workspaceRoot ?? process.cwd();
  const destinationRoot = resolveDestination(workspaceRoot, targetConfig.destination);
  const creationDate = metadata.creationDate ?? (await stat(sourcePath)).mtimeMs;
  const filename = buildDeterministicFileName(metadata, creationDate);
  const relativeDir = path.join(formatYear(creationDate), formatMonth(creationDate));
  const destinationDir = path.join(destinationRoot, relativeDir);
  await mkdir(destinationDir, { recursive: true });
  const destinationPath = path.join(destinationDir, filename);

  const sourceHash = await hashFile(sourcePath);
  if (await filesMatch(destinationPath, sourceHash)) {
    return {
      copied: false,
      reason: 'unchanged',
      checksum: sourceHash,
      relativePath: path.relative(workspaceRoot, destinationPath),
      destinationPath,
      trackInGit: targetConfig.trackInGit,
    };
  }

  await copyFile(sourcePath, destinationPath);
  return {
    copied: true,
    checksum: sourceHash,
    relativePath: path.relative(workspaceRoot, destinationPath),
    destinationPath,
    trackInGit: targetConfig.trackInGit,
  };
}

function resolveDestination(workspaceRoot: string, destination: string) {
  return path.isAbsolute(destination) ? destination : path.join(workspaceRoot, destination);
}

function buildDeterministicFileName(metadata: MirrorMetadata, creationDate: number) {
  const timestamp = new Date(creationDate).toISOString().replace(/[:.-]/g, '').replace('Z', 'Z');
  const suffix = (metadata.sourceSessionId ?? metadata.sessionId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'session';
  return `${timestamp}_${suffix}.json`;
}

function formatYear(timestamp: number) {
  return new Date(timestamp).getUTCFullYear().toString();
}

function formatMonth(timestamp: number) {
  return String(new Date(timestamp).getUTCMonth() + 1).padStart(2, '0');
}

async function hashFile(filePath: string): Promise<string> {
  return await new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', (error) => reject(error));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

async function filesMatch(destinationPath: string, sourceHash: string): Promise<boolean> {
  try {
    const destHash = await hashFile(destinationPath);
    return destHash === sourceHash;
  } catch (error) {
    if (isNotFound(error)) {
      return false;
    }
    throw error;
  }
}

function isNotFound(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && (error as NodeJS.ErrnoException).code === 'ENOENT');
}
