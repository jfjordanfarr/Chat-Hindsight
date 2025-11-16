# Data Model — Chat Hindsight Narrative Platform

This document describes the canonical data entities that will be implemented in `packages/*` and consumed by the CLI plus VS Code extension. All persisted records live in the workspace-scoped SQLite database (`.chat-hindsight/cache.db`) unless otherwise noted. Summaries and materialized views are emitted as deterministic Markdown/JSON files whose metadata is mirrored back into SQLite for auditing.

## Entity Overview

| Entity | Purpose | Primary Storage |
| ------ | ------- | --------------- |
| `CopilotSession` | Tracks each raw Copilot chat JSON file, ingestion offsets, schema version, and health status. | SQLite `sessions` table |
| `PromptTurn` | Normalized prompt/response/tool-call triples extracted from a session. | SQLite `prompt_turns` table |
| `NarrativeWindow` | Sliding-window summaries with quote excerpts and artifact pointers. | SQLite `narrative_windows` + Markdown/JSON artifacts |
| `MaterializedViewDefinition` | User-defined view configurations (window radius, filters, destination, persistence). | SQLite `view_definitions` |
| `MaterializedViewRun` | Execution log for each view invocation, including deterministic artifact hashes. | SQLite `view_runs` |
| `InsightSignal` | Repeated failure/missing context detections with lifecycle state. | SQLite `insights` + VS Code diagnostics feed |
| `SchemaSnapshot` | Versioned representation of the Copilot JSON schema. | SQLite `schema_snapshots` + `packages/schema-registry` export |
| `LLMInvocationLog` | Records prompt template, adapter, checksum, and latency for each summarization job. | SQLite `llm_invocations` |
| `RequestMetrics` | Aggregated per-request telemetry (response kinds, variables, tool usage). | SQLite `request_metrics` |

## CopilotSession

| Field | Type | Description | Validation |
| ----- | ---- | ----------- | ---------- |
| `id` | UUIDv5 | Hash of `(workspaceId, sessionPath)` | Deterministic; reject collisions. |
| `workspaceId` | TEXT | Stable identifier derived from `.git` root or config override. | Required. |
| `workspaceStorageHash` | TEXT | VS Code `workspaceStorage` hash (e.g., `3984c45b7b74260887e4410cee80dfeb`). | Detected via `%APPDATA%/.../workspace.json`. |
| `sourceSessionId` | TEXT (GUID) | Native Copilot `sessionId` (e.g., `f6618236-4d5d-4aa8-88ad-8950a6dd2c14`). | Unique per workspace. |
| `sessionTitle` | TEXT | `customTitle` from JSON (`Installing Spec Kit in a new workspace`). | Optional. |
| `initialLocation` | TEXT | Where the chat UI originated (`panel`, `editor`, etc.). | Default `panel`. |
| `responderUsername` | TEXT | Copilot persona label. | Required. |
| `path` | TEXT | Absolute path to the JSON file. | Must exist and be readable. |
| `schemaVersion` | TEXT | `major.minor.patch` from `SchemaSnapshot` (currently `3.0`). | Must reference known snapshot. |
| `requestCount` | INTEGER | Total `requests.length` (e.g., `17`). | `>=0`. |
| `responseKindCounts` | JSON | Aggregated counts per response kind (517 `thinking`, 171 `prepareToolInvocation`, etc.). | Stored as `{kind:number}` map. |
| `todoSnapshotCount` | INTEGER | Number of todo snapshots observed (e.g., `59`). | `>=0`. |
| `isImported` | BOOLEAN | Copilot flag for manually imported sessions. | Default `false`. |
| `creationDate` / `lastMessageDate` | DATETIME (epoch ms) | Source timestamps from Copilot JSON. | Required. |
| `status` | ENUM (`pending`,`ingesting`,`summarized`,`error`) | Lifecycle state. | Transitions restricted (see below). |
| `lastProcessedOffset` | INTEGER | Byte offset processed so far. | `>= 0`. |
| `checksum` | TEXT | SHA-256 of the processed byte range. | Required when `status = summarized`. |
| `pendingWindows` | INTEGER | Number of window jobs waiting. | Auto-updated. |
| `firstDetectedAt` / `updatedAt` | DATETIME | Audit timestamps. | Auto-set via triggers. |

**Relationships**
- One `CopilotSession` → many `PromptTurn` (FK `prompt_turns.session_id`).
- One `CopilotSession` → many `RequestMetrics` rows.
- One `CopilotSession` → many `NarrativeWindow` records.
- One `CopilotSession` → many `InsightSignal.evidence` references.

**State Transitions**
```
pending -> ingesting -> summarized
pending -> error (on parse failure)
ingesting -> error (LLM/IO failure)
error -> pending (after user retries)
```
Transitions enforced via SQLite CHECK constraints + application guardrails.

## PromptTurn

| Field | Type | Description | Validation |
| ----- | ---- | ----------- | ---------- |
| `id` | UUIDv5 | Derived from `(sessionId, turnIndex)`. | Deterministic. |
| `sessionId` | UUIDv5 | FK to `CopilotSession`. | Required. |
| `turnIndex` | INTEGER | Sequential index starting at 0. | Unique per session. |
| `role` | ENUM (`user`,`copilot`,`tool`) | Actor for the text. | Required. |
| `text` | TEXT | Raw prompt or reply text. | Stored verbatim; sanitized at render time. |
| `toolCalls` | JSON | Structured metadata for tool call invocations. | Must validate against `schema-registry`. |
| `gitContext` | JSON | Optional commit/branch references captured during the turn. | Validated by `zod` schema. |
| `messagePartKinds` | JSON | Array of `message.parts[*].kind` (e.g., `text`, `dynamic`, `agent`). | Derived during ingest for analytics. |
| `variableKinds` | JSON | Array of `variableData.variables[*].kind` (e.g., `file`, `promptFile`). | Optional. |
| `timestamp` | DATETIME | Copilot-provided timestamp or file fallback. | Required. |

**Relationships**
- Many `PromptTurn` per session.
- `NarrativeWindow` references contiguous `PromptTurn` ranges.
- `RequestMetrics` references the same `turnIndex` values for telemetry alignment.

## NarrativeWindow

| Field | Type | Description | Validation |
| ----- | ---- | ----------- | ---------- |
| `id` | UUIDv5 | Derived from `(sessionId, windowStart, windowEnd, viewId)`. | Deterministic. |
| `sessionId` | UUIDv5 | FK to `CopilotSession`. | Required. |
| `viewId` | UUIDv5 | FK to `MaterializedViewDefinition`. | Required. |
| `windowStart`/`windowEnd` | INTEGER | Inclusive turn indices covered by the summary. | `windowStart <= windowEnd`. |
| `summaryMarkdown` | TEXT | Lossless-within-reason narration (stored as Markdown). | Must include quote anchors for each user prompt. |
| `quotes` | JSON | Array of `{role,text,lineRange}` referencing `PromptTurn` entries. | Non-empty. |
| `artifactPath` | TEXT | Relative path to the Markdown/JSON artifact. | Must exist post-write. |
| `checksum` | TEXT | SHA-256 of concatenated `PromptTurn` hashes. | Required for determinism. |
| `createdAt` | DATETIME | When the window was first emitted. | Required. |

**Constraints**
- Unique index on `(sessionId, viewId, windowStart, windowEnd)` prevents duplicates.
- On update the checksum must change if summary text changes; enforced via trigger comparing old/new values.

## MaterializedViewDefinition

| Field | Type | Description | Validation |
| ----- | ---- | ----------- | ---------- |
| `id` | UUIDv5 | Derived from `(workspaceId, name)` | Deterministic. |
| `name` | TEXT | Human-friendly label. | Unique per workspace. |
| `windowRadius` | INTEGER | Number of turns before/after the focal pair. | `0-3` default `1`. |
| `focus` | ENUM (`instructions`,`alerts`,`chronology`,`research`) | Determines template + filters. | Required. |
| `outputFormat` | ENUM (`markdown`,`json`) | Rendering target. | Required. |
| `destination` | TEXT | Workspace-relative or absolute path. | Must respect user persistence config. |
| `persist` | BOOLEAN | Whether artifacts are written to disk. | Default `true`. |
| `redactRules` | JSON | Array of selectors/globs to omit. | Validated via schema. |
| `createdAt`/`updatedAt` | DATETIME | Audit fields. | Auto-set. |

**Relationships**
- One view definition → many `NarrativeWindow` records (per session) and many `MaterializedViewRun` logs.

## MaterializedViewRun

| Field | Type | Description | Validation |
| ----- | ---- | ----------- | ---------- |
| `id` | UUID | Generated per run. | Required. |
| `viewId` | UUIDv5 | FK to `MaterializedViewDefinition`. | Required. |
| `sessionIds` | JSON | Ordered array of sessions summarized. | Non-empty. |
| `artifactPath` | TEXT | Written artifact path (if persisted). | Optional when `persist = false`.
| `status` | ENUM (`pending`,`running`,`succeeded`,`failed`) | Execution status. | Default `pending`. |
| `durationMs` | INTEGER | Execution time. | `>=0`. |
| `checksum` | TEXT | Hash of concatenated window checksums. | Required when `status = succeeded`. |
| `createdAt` | DATETIME | Run start time. | Required. |

## InsightSignal

| Field | Type | Description | Validation |
| ----- | ---- | ----------- | ---------- |
| `id` | UUIDv5 | Derived from `(workspaceId, insightType, signature)` | Deterministic. |
| `type` | ENUM (`repeated-command-failure`,`missing-clarification`,`schema-regression`,`custom`) | Insight category. | Required. |
| `signature` | TEXT | Hash of the pattern (e.g., command string). | Required. |
| `state` | ENUM (`new`,`acknowledged`,`resolved`) | Lifecycle state. | Must follow state machine below. |
| `severity` | ENUM (`info`,`warning`,`error`) | Display hint severity. | Required. |
| `evidence` | JSON | Array of `{sessionId, windowId, turnIndices}`. | At least one entry. |
| `recommendations` | JSON | String array of suggested actions. | Optional. |
| `lastTriggeredAt` | DATETIME | Last time pattern was observed. | Required. |
| `acknowledgedAt` / `resolvedAt` | DATETIME | Optional timestamps per state change. | Auto-populated.

**State Machine**
```
new -> acknowledged -> resolved
new -> resolved (auto when pattern cleared twice in a row)
acknowledged -> new (if failure recurs)
```

**Relationships**
- Insights reference many `NarrativeWindow` entries (evidence) and surface diagnostics in the extension.

## SchemaSnapshot

| Field | Type | Description | Validation |
| ----- | ---- | ----------- | ---------- |
| `version` | TEXT | Semantic version derived from detected fields (e.g., `2025.11.0`). | Unique primary key. |
| `detectedAt` | DATETIME | Timestamp of detection. | Required. |
| `fields` | JSON | Canonical description of fields + types. | Validated via `zod`.
| `diffFrom` | TEXT | Prior version reference. | Nullable but must exist when not null. |
| `breakingChanges` | JSON | Array describing removed/changed fields. | Optional.

## LLMInvocationLog

| Field | Type | Description | Validation |
| ----- | ---- | ----------- | ---------- |
| `id` | UUID | Unique invocation identifier. | Required. |
| `modelAdapter` | ENUM (`ollama`,`vscode-provider`) | Adapter used. | Required. |
| `modelName` | TEXT | User-selected model identifier. | Required. |
| `promptChecksum` | TEXT | SHA-256 of rendered prompt. | Required. |
| `responseChecksum` | TEXT | SHA-256 of response text. | Required when invocation succeeds. |
| `durationMs` | INTEGER | End-to-end latency. | `>=0`. |
| `tokenEstimate` | INTEGER | Estimated token count for cost reporting. | Optional. |
| `status` | ENUM (`succeeded`,`failed`) | Invocation outcome. | Required. |
| `createdAt` | DATETIME | Timestamp. | Required.

## RequestMetrics

| Field | Type | Description | Validation |
| ----- | ---- | ----------- | ---------- |
| `id` | UUIDv5 | Derived from `(sessionId, requestId)` | Deterministic. |
| `sessionId` | UUIDv5 | FK to `CopilotSession`. | Required. |
| `requestId` | TEXT | Copilot request identifier (`request_ca206250-...`). | Unique per session. |
| `turnIndex` | INTEGER | Matches the owning `PromptTurn`. | Required. |
| `responseKindCounts` | JSON | Map of `response.kind` → count (see research §11). | Non-empty. |
| `firstResponseKeys` | JSON | Key arrays captured from the first occurrence of each kind. | Optional for diffing. |
| `messagePartKeys` | JSON | Field names present on the first message part (e.g., `range`, `editorRange`, `text`). | Required. |
| `messagePartKinds` | JSON | Distilled set of part kinds for the request. | Required. |
| `variableKinds` | JSON | Distilled set of variable kinds (`directory`,`file`,`promptFile`,`promptText`). | Optional when empty. |
| `toolNames` | JSON | Unique list of tools referenced via `prepareToolInvocation`. | Optional. |
| `todoSnapshotCount` | INTEGER | Number of todo snapshots captured after this request. | Default `0`. |
| `createdAt` | DATETIME | Time of ingestion. | Required. |

**Relationships**
- FK to `CopilotSession` with `ON DELETE RESTRICT`.
- Shares `turnIndex` with `PromptTurn` for joins used by insight detectors.

**Usage**
- Powers proactive diagnostics (detect long `thinking` streaks, repeated `undoStop` sequences) and schema diffing alerts when new response kinds appear in the wild.

## Validation & Referential Integrity Rules

1. **Foreign Keys**: All child tables enforce FK constraints with `ON DELETE CASCADE` disabled—sessions cannot be deleted while dependent rows exist to preserve auditability.
2. **Checksums**: Every table containing textual artifacts stores SHA-256 hashes; the CLI exposes `chat-hindsight verify` to recompute and compare.
3. **Deterministic IDs**: UUIDv5 namespaces are derived from the workspace ID, guaranteeing identical IDs across CLI + extension runs.
4. **Configurable Persistence**: Artifact paths stored in `NarrativeWindow` and `MaterializedViewRun` must pass through the persistence policy engine to ensure they respect user opt-in/out choices.
5. **Redaction Enforcement**: Before storing `summaryMarkdown`, redact rules from the owning `MaterializedViewDefinition` are applied; violations raise errors so sensitive data never leaks into disk artifacts inadvertently.
