'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const repoRoot = path.resolve(__dirname, '..', '..');
const manifestDir = path.join(repoRoot, '.chat-hindsight');
const manifestPath = path.join(manifestDir, 'checksums.json');
const artifactRoot = path.join(repoRoot, process.env.CHAT_HINDSIGHT_ARTIFACT_ROOT || 'AI-Agent-Workspace/ChatHistory/derived');
const args = process.argv.slice(2);
const shouldSnapshot = args.includes('--snapshot');

function hashFile(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function collectArtifacts(dir, base = dir) {
  if (!fs.existsSync(dir)) {
    return [];
  }
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectArtifacts(fullPath, base));
      continue;
    }
    files.push(path.relative(repoRoot, fullPath));
  }
  return files.sort();
}

function ensureManifestDir() {
  if (!fs.existsSync(manifestDir)) {
    fs.mkdirSync(manifestDir, { recursive: true });
  }
}

function snapshotArtifacts() {
  const artifacts = collectArtifacts(artifactRoot);
  if (!artifacts.length) {
    console.warn(`No artifacts found under ${path.relative(repoRoot, artifactRoot)}. Nothing to snapshot.`);
    process.exit(0);
  }
  ensureManifestDir();
  const files = Object.fromEntries(
    artifacts.map((relativePath) => {
      const absolutePath = path.join(repoRoot, relativePath);
      return [relativePath, hashFile(absolutePath)];
    })
  );
  const payload = {
    artifactRoot: path.relative(repoRoot, artifactRoot),
    generatedAt: new Date().toISOString(),
    files
  };
  fs.writeFileSync(manifestPath, JSON.stringify(payload, null, 2));
  console.log(`Recorded ${artifacts.length} artifact checksums to ${path.relative(repoRoot, manifestPath)}.`);
}

function verifyArtifacts() {
  if (!fs.existsSync(manifestPath)) {
    console.warn('No checksum manifest found. Run "npm run verify:artifacts -- --snapshot" after generating artifacts.');
    process.exit(0);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  const expectedEntries = manifest.files || {};
  const missing = [];
  const mismatched = [];
  const currentArtifacts = collectArtifacts(artifactRoot);
  const currentSet = new Set(currentArtifacts);

  for (const [relativePath, expectedHash] of Object.entries(expectedEntries)) {
    const absolutePath = path.join(repoRoot, relativePath);
    if (!fs.existsSync(absolutePath)) {
      missing.push(relativePath);
      continue;
    }
    const actualHash = hashFile(absolutePath);
    if (actualHash !== expectedHash) {
      mismatched.push({ relativePath, expectedHash, actualHash });
    }
  }

  const unexpected = currentArtifacts.filter((file) => !Object.prototype.hasOwnProperty.call(expectedEntries, file));

  if (!missing.length && !mismatched.length && !unexpected.length) {
    console.log('Artifact verification succeeded. All checksums match.');
    return;
  }

  if (missing.length) {
    console.error('\nMissing artifacts:', missing.join(', '));
  }
  if (mismatched.length) {
    console.error('\nChecksum mismatches:');
    for (const mismatch of mismatched) {
      console.error(` - ${mismatch.relativePath}\n   expected: ${mismatch.expectedHash}\n   actual:   ${mismatch.actualHash}`);
    }
  }
  if (unexpected.length) {
    console.error('\nUnexpected artifacts detected:', unexpected.join(', '));
  }
  process.exit(1);
}

if (shouldSnapshot) {
  snapshotArtifacts();
} else {
  verifyArtifacts();
}
