# Tasks: Chat Hindsight Narrative Platform

**Input**: Design documents from `/specs/001-chat-hindsight/`
**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Establish the monorepo scaffolding, tooling, and developer configuration required by all later phases.

- [X] T001 Define npm workspaces, scripts (`dev:cli`, `dev:ext`, `test:*`) and engines in `package.json`.
- [X] T002 [P] Configure shared TypeScript + testing tooling by creating `tsconfig.base.json` and `vitest.config.ts` aligned with Node 20 ES2022 targets.
- [X] T003 [P] Seed developer presets by adding `.vscode/extensions.json` and `templates/chat-hindsight.config.jsonc` so quickstart instructions map to real files.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core infrastructure that MUST exist before any user story work (ingestion, persistence, or services) can begin.

- [X] T004 Implement configuration loader + validator in `packages/core/src/config/workspaceConfig.ts` (JSONC + env overrides).
- [X] T005 [P] Implement Copilot cache discovery + workspaceStorage hash resolver in `packages/core/src/copilot/workspaceStorageResolver.ts` (auto-detect + override support).
- [X] T006 Create the initial SQLite migration in `packages/core/src/persistence/migrations/001_init.ts` covering all tables from data-model.md (sessions, prompt_turns, request_metrics, narrative_windows, view_definitions, view_runs, insights, schema_snapshots, llm_invocations).
- [X] T007 [P] Add `packages/core/src/persistence/database.ts` plus repository helpers (`repositories/sessionRepository.ts`, `repositories/viewRepository.ts`) with WAL connections and checksum guards.
- [X] T008 [P] Build `packages/core/src/ingest/fileMirror.ts` to copy `chatSessions/*.json` into `AI-Agent-Workspace/ChatHistory/` with deterministic naming.
- [X] T009 Stand up the local HTTP host in `packages/core/src/server/httpServer.ts` exposing health probes and wiring for future `/v1/*` routes.

**Checkpoint**: Foundation ready—CLI, extension, and schema work can now depend on stable config + persistence APIs.

---

## Phase 3: User Story 1 – Continuous Workspace Narrative (Priority: P1)

**Goal**: Automate ingestion of Copilot chat JSON into trustworthy, quote-rich daily narratives.

**Independent Test**: Drop a raw JSON session (e.g., `AI-Agent-Workspace/ChatHistory/2025/11/2025-11-16_01.json`) and verify `2025-11-16_01.SUMMARY.md` is emitted with correct quotes and references even when `_02` sessions exist.

### Tests for User Story 1

- [X] T010 [P] [US1] Create fixture-driven integration test `tests/integration/ingest/copilot-session-ingest.spec.ts` exercising multi-session ingestion + resume offsets.

### Implementation for User Story 1

- [X] T011 [P] [US1] Implement Copilot JSON parser + zod validators in `packages/core/src/ingest/copilotSessionParser.ts` (supports version 3 schema).
- [X] T012 [P] [US1] Build sliding-window planner + narrative modeler in `packages/core/src/summary/windowPlanner.ts` (configurable before/after spans).
- [X] T013 [US1] Implement deterministic artifact writer in `packages/core/src/summary/narrativeWriter.ts` to emit `*.SUMMARY.md` plus metadata footers.
- [ ] T014 [US1] Add CLI watcher command in `packages/cli/src/commands/ingestWatch.ts` (chokidar + resume offsets + logging hooks).
- [ ] T015 [US1] Implement VS Code watcher controller in `packages/vscode-extension/src/watcher/ingestController.ts` that mirrors the CLI behavior and streams status to the UI.
- [ ] T016 [US1] Expose `/v1/sessions` and `/v1/sessions/{sessionId}/windows` routes in `packages/core/src/server/routes/sessionsRoutes.ts` backing the OpenAPI contract.

**Checkpoint**: Narrative automation works end-to-end (CLI + extension) and produces deterministic summaries per session.

---

## Phase 4: User Story 2 – Proactive Insight Surfaces (Priority: P2)

**Goal**: Detect repeated failures or missing context and push that intelligence back into Copilot via diagnostics + chatParticipant.

**Independent Test**: Replay a session containing three identical failures and confirm the extension emits a diagnostic plus chatParticipant reminder before the fourth attempt.

### Tests for User Story 2

- [ ] T017 [P] [US2] Build replay harness test `tests/replay/insights/repeated-failure.spec.ts` using recorded command failures to validate alert timing.

### Implementation for User Story 2

- [ ] T018 [P] [US2] Extend ingestion to capture per-request telemetry in `packages/core/src/telemetry/requestMetricsRecorder.ts` and persist into `request_metrics`.
- [ ] T019 [US2] Implement insight detectors in `packages/insight-engine/src/patterns/repeatedFailureDetector.ts` (signatures, streak tracking, resolution rules).
- [ ] T020 [US2] Implement diagnostics publisher in `packages/vscode-extension/src/insights/diagnosticsProvider.ts` mapping InsightSignals to VS Code problems.
- [ ] T021 [US2] Implement chatParticipant hook in `packages/vscode-extension/src/insights/chatParticipantHook.ts` to inject reminders referencing prior failures.
- [ ] T022 [US2] Expose `/v1/insights` and `/v1/insights/{insightId}/acknowledge` routes in `packages/core/src/server/routes/insightsRoutes.ts`.
- [ ] T023 [US2] Add CLI surface in `packages/cli/src/commands/insights.ts` for listing, acknowledging, and resolving InsightSignals.

**Checkpoint**: Copilot receives proactive alerts before repeating mistakes, and insights are queryable via CLI + API.

---

## Phase 5: User Story 3 – Configurable Materialized Views (Priority: P3)

**Goal**: Provide on-demand exports (instructions feed, alert digest, chronology) tailored to different audiences.

**Independent Test**: Define three view configs (chronology, alert feed, instruction diffs) and verify each emits distinct Markdown/JSON artifacts without cross-contamination.

### Tests for User Story 3

- [ ] T024 [P] [US3] Add integration test `tests/integration/views/materialized-views.spec.ts` covering the three reference configurations.

### Implementation for User Story 3

- [ ] T025 [P] [US3] Implement view definition store + validation in `packages/core/src/views/viewDefinitionStore.ts` (CRUD + persistence policies).
- [ ] T026 [US3] Build materializer pipeline in `packages/core/src/views/materializeView.ts` (invokes sliding windows + redaction rules).
- [ ] T027 [US3] Implement CLI command `packages/cli/src/commands/views.ts` supporting list/create/materialize workflows.
- [ ] T028 [US3] Add VS Code command `packages/vscode-extension/src/commands/materializeView.ts` (Quick Pick + progress UI).
- [ ] T029 [US3] Implement `/v1/views` and `/v1/views/{viewId}/materialize` routes in `packages/core/src/server/routes/viewsRoutes.ts`.

**Checkpoint**: Multiple view definitions can be configured, materialized, and audited independently.

---

## Phase 6: User Story 4 – Copilot Schema Intelligence (Priority: P4)

**Goal**: Maintain authoritative schema documentation, detect upstream changes, and expose diffs.

**Independent Test**: Run the schema discovery command on the local cache, persist a versioned snapshot, then introduce a modified fixture and confirm the diff + docs update automatically.

### Tests for User Story 4

- [ ] T030 [P] [US4] Add unit test `tests/unit/schema/schema-registry.spec.ts` validating snapshot creation + diff detection using the captured session JSON.

### Implementation for User Story 4

- [ ] T031 [P] [US4] Implement schema collector + snapshot persister in `packages/schema-registry/src/collector.ts` (hashing, field lists, diff metadata).
- [ ] T032 [US4] Implement CLI command `packages/cli/src/commands/schemaDiff.ts` to run detection and print summaries.
- [ ] T033 [US4] Expose `/v1/schema-snapshots` and `/v1/schema-snapshots/{version}` routes in `packages/core/src/server/routes/schemaRoutes.ts` per OpenAPI spec.
- [ ] T034 [US4] Generate documentation + changelog in `packages/schema-registry/docs/schema-v3.md` linking to detected versions and missing Markdown export fields.

**Checkpoint**: Schema changes are detected, diffed, documented, and consumable through CLI + API.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Hardening, documentation, and verification tasks spanning all stories.

- [ ] T035 [P] Update `specs/001-chat-hindsight/quickstart.md` and `.mdmd/` references with finalized commands + artifact names.
- [ ] T036 [P] Add OpenAPI-backed contract tests in `tests/contract/api-contract.spec.ts` covering `/v1/sessions`, `/v1/views`, `/v1/insights`, and `/v1/schema-snapshots`.
- [ ] T037 Run `AI-Agent-Workspace/scripts/validate-quickstart.ps1` (or equivalent npm script) to confirm the documented workflow succeeds end-to-end.
- [ ] T038 [P] Perform performance + determinism verification (`npm run test:replay`, `npm run verify:artifacts`) and capture results in `AI-Agent-Workspace/tmp/validation-log.md`.

---

## Dependencies & Execution Order

1. **Phase 1 → Phase 2**: Setup must complete before foundational work can start.
2. **Phase 2 → User Stories**: All user stories depend on the shared config, persistence, and HTTP host from Phase 2.
3. **User Stories Priority**: Execute in priority order (US1 → US2 → US3 → US4) unless staffing allows parallel work after Phase 2.
4. **Phase 7**: Begins only after desired user stories are feature-complete.

Graph (simplified): `Setup → Foundational → {US1, US2, US3, US4 in priority order} → Polish`.

## Parallel Execution Examples

- **US1**: T011 (parser) and T012 (window planner) can proceed in parallel once T010 is in progress; T014 (CLI) and T015 (extension) can run concurrently after T013 lands.
- **US2**: T018 (telemetry recorder) and T019 (detector logic) can run simultaneously; T020 (diagnostics) and T021 (chatParticipant) can be developed in parallel after insights API wiring (T022) exists.
- **US3**: T025 (definition store) and T024 (integration tests scaffolding) can start together; T027 (CLI) and T028 (extension) can proceed in parallel once T026 is stable.
- **US4**: T031 (collector) and T030 (unit test fixture) can run concurrently; T032 (CLI) and T033 (HTTP routes) can proceed in parallel after collector output format stabilizes.

## Implementation Strategy

1. **MVP (US1)**: Complete Phases 1–3 to ship the continuous narrative watcher/CLI, validate independent tests, and verify deterministic artifacts.
2. **Incremental Delivery**: Layer on US2 insights, US3 materialized views, and US4 schema intelligence sequentially, validating each story’s tests and API routes before proceeding.
3. **Parallel Staffing**: After Phase 2, dedicate separate streams to different user stories while sharing the foundational repositories + server infrastructure; sync through the contract tests in Phase 7.
4. **Quality Gates**: Each story reaches a checkpoint when its tests pass (T010, T017, T024, T030) and its API/CLI/extension touchpoints are wired; run replay + contract suites before declaring the feature complete.
