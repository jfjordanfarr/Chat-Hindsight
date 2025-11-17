# Implementation Plan: Chat Hindsight Narrative Platform

**Branch**: `001-chat-hindsight` | **Date**: 2025-11-16 | **Spec**: [`specs/001-chat-hindsight/spec.md`](./spec.md)
**Input**: Feature specification from `/specs/001-chat-hindsight/spec.md`

## Summary

We are building a local-first narrative system that ingests GitHub Copilot chat JSON directly from VS Code’s `%APPDATA%/Code - Insiders/User/workspaceStorage/<hash>/chatSessions` cache, mirrors each session into `AI-Agent-Workspace/ChatHistory/`, and generates deterministic summaries, schema diffs, and proactive insights. The npm package supplies shared ingestion + persistence services (Node 20 + TypeScript 5.6), while the VS Code extension layers on a watcher, diagnostics, and chatParticipant hooks. Research now includes empirical evidence from session `f6618236-4d5d-4aa8-88ad-8950a6dd2c14` (17 requests, schema version 3) to drive data-model updates, alerting logic, and documentation.

## Technical Context

**Language/Version**: TypeScript 5.6 targeting Node.js 20.x runtime (ES2022 modules).  
**Primary Dependencies**: `chokidar` (watchers), `better-sqlite3` (WAL persistence), `zod` (schema validation), `yaml` (config), VS Code chatParticipant + diagnostics APIs, `json-schema-diff` for schema churn detection.  
**Storage**: Local SQLite database per workspace (`.chat-hindsight/cache.db`), mirrored Copilot JSON under `AI-Agent-Workspace/ChatHistory/`, plus immutable schema snapshots in `packages/schema-registry`.  
**Testing**: Vitest (unit/integration), VS Code Extension Test Runner for activation + diagnostics behavior, golden-file regression tests for deterministic summaries, replay harness for load testing.  
**Target Platform**: VS Code (Windows/macOS/Linux) with a companion CLI usable in headless Windows PowerShell and cross-platform shells.  
**Project Type**: Multi-package monorepo (core library, CLI, VS Code extension, schema registry, insight engine).  
**Performance Goals**: Ingest ≥12k prompt/response pairs per hour using <2 CPU cores, incremental latency <90 s, watcher memory footprint <350 MB during replay tests, schema diffs computed within 5 s of field changes.  
**Constraints**: 100% local execution, deterministic artifact formatting, WAL-backed writes, auto-detection of cache directories, no new outbound services, readiness for VS Code autosummarization resets.  
**Scale/Scope**: Design for 8 Copilot sessions/day/workspace (≤2 MB each), retain 45 days of raw ingest metadata and 365 days of schema history, support ≥3 simultaneous materialized views.

## Constitution Check

*Phase Gate Status: PASS (pre-Phase 0)*

- **Linear, Auditable Storytelling** → Plan routes every ingest + summary through scripted tooling (watcher + CLI) and mirrors Copilot cache paths inside the repo, satisfying Principle I.
- **Copilot as Lead Developer** → Implementation centers on VS Code extension + chatParticipant hooks owned by Copilot, aligning with Principle II.
- **Proof & Reproducibility** → Vitest golden files, schema snapshots, and deterministic outputs cover Principle III.
- **Documentation as Architecture** → Spec + plan + upcoming MDMD links ensure Principle IV coverage.
- **Privacy-Respecting Local-First** → No outbound services are introduced; Ollama/VS Code providers remain optional (Principle V).

No violations detected, so the complexity tracking table remains empty.

*Post-Phase 1 Re-check (after data model + contracts + quickstart updates): PASS.* The concrete schema fields, OpenAPI additions, and research artifacts now cite real Copilot JSON evidence, satisfying the “Proof & Reproducibility” gate before moving to `/speckit.tasks`.

## Project Structure

### Documentation (this feature)

```text
specs/001-chat-hindsight/
├── plan.md              # Implementation plan (this document)
├── research.md          # Phase 0 research log
├── data-model.md        # Phase 1 entity + persistence design
├── quickstart.md        # Phase 1 workflow guide
├── contracts/
│   └── chat-hindsight.openapi.yaml  # REST surface for CLI/extension services
├── checklists/          # Derived clarifications + acceptance steps
└── tasks.md             # Generated during /speckit.tasks (Phase 2)
```

### Source Code (repository root)

```text
packages/
├── core/                # Shared ingestion, schema parsing, deterministic formatting
├── cli/                 # `chat-hindsight` CLI entrypoints + replay harness
├── vscode-extension/    # Watchers, diagnostics, chatParticipant + UI assets
├── insight-engine/      # Pattern detection (repeat failures, clarification tracking)
└── schema-registry/     # Versioned Copilot schema snapshots + diff utilities

AI-Agent-Workspace/
├── scripts/             # Disposable tooling (mirrors constitution preference)
└── tmp/                 # Empirical research outputs (e.g., copilot-session summary)

tests/
├── unit/                # Vitest suites for packages/core + insight-engine
├── integration/         # Replay + watcher simulations
└── contract/            # OpenAPI contract tests against CLI/extension services
```

**Structure Decision**: Adopt a multi-package monorepo under `packages/` to separate concerns (core parsing vs. extension UI vs. schema registry) while keeping AI-Agent-Workspace for ephemeral tooling mandated by the constitution.

## Copilot Surface Verification Strategy

- **Automated harness**: Extend our `@vscode/test-electron` runner to call `downloadAndUnzipVSCode`, then install `GitHub.copilot` + `GitHub.copilot-chat` via the returned CLI (`--install-extension … --force`). Launch tests with a sanitized `--user-data-dir` that already contains Copilot credentials so the Chat Hindsight participant can interact with the real Copilot UI. Drop the default `--disable-extensions` flag in this mode and keep fixtures under `tests/extension/copilot/**` to gate long-running runs behind `npm run test:ext:copilot`.
- **Hybrid coverage**: Keep a mock-friendly helper that invokes our chat handler directly (no Copilot) so determinism-focused unit tests can run in CI without secrets, while the Copilot-enabled harness validates diagnostics + participant streaming end-to-end on developer machines.
- **Manual fallback**: Document a short checklist in the repo (Quickstart + README) for validating diagnostics/chat output inside a standard Extension Development Host (`npm run dev:ext`) in case the automated harness fails due to model access limits. This ensures we always have a reproducible manual verification path.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| _None_ | – | – |
