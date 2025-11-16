# Research Log — Chat Hindsight Narrative Platform

_All questions originate from the `/speckit.plan` Phase 0 checklist. Each entry captures the final decision, rationale, and alternatives that were weighed before locking scope._

## 1. Throughput & Latency Targets for Summaries
- **Decision**: Optimize the pipeline to process **12k prompt/response pairs per hour (~200/min)** with <2 CPU cores and keep per-update latency under **90 seconds** for incremental runs.
- **Rationale**: Typical Copilot sessions in this workspace span 200–800 turns; doubling that for safety still fits comfortably within 12k pairs/hour. Bounding incremental latency below 90 seconds keeps the watcher responsive without starving the LLM adapter.
- **Alternatives Considered**:
  - *50k pairs/hour*: unnecessary for present repo size and would force aggressive parallelization that risks non-determinism.
  - *Ad-hoc/no target*: rejected because SC-001/SC-004 require measurable SLA-style guarantees.

## 2. Scale & Retention Expectations
- **Decision**: Design for **8 active sessions/day/workspace**, each up to **2 MB**, retain **45 days** of raw ingestion metadata in SQLite, and **365 days** of schema diffs/history artifacts.
- **Rationale**: The user typically runs 1–3 long Copilot sessions per day; planning for 8 sessions leaves headroom for spikes and multi-contributor repos. Keeping schema diffs for a year protects against Copilot format changes without ballooning storage.
- **Alternatives Considered**:
  - *Unlimited retention*: risks ballooning caches on small SSDs.
  - *7-day retention*: too short to observe regressions across release cycles.

## 3. Load-Testing Strategy for Long-Running Watchers
- **Decision**: Build a replay utility (`chat-hindsight ingest --replay <fixture>`) that streams large synthetic chats while Vitest monitors memory (<350 MB) and confirms deterministic outputs via golden files.
- **Rationale**: Replay tests let us stress chokidar + SQLite without waiting for organic data, and we can re-run them in CI to guard against regressions.
- **Alternatives Considered**:
  - *Manual VS Code clicking*: non-repeatable and violates the reproducibility principle.
  - *Generic file copy loops*: would not exercise the summarization engine or insight detection.

## 4. Discovering Copilot JSON Caches & Schema Diffing
- **Decision**: Auto-detect caches with the following precedence, then fall back to user overrides:  
  - Windows: `%APPDATA%/Code/User/globalStorage/github.copilot-chat/history-v2`  
  - macOS: `~/Library/Application Support/Code/User/globalStorage/github.copilot-chat/history-v2`  
  - Linux: `~/.config/Code/User/globalStorage/github.copilot-chat/history-v2`  
  Parse each session into a normalized `CopilotChatRecord` via `zod`, persist field hashes, and diff schema versions with `json-schema-diff` inside `packages/schema-registry`.
- **Rationale**: These paths mirror GitHub’s current storage; hashing + schema diffs give early warning when upstream fields change.
- **Alternatives Considered**:
  - *Manual path configuration only*: too error-prone and slows onboarding.
  - *Rely solely on Markdown exports*: misses lossless prompt text, violating FR-004/FR-005.

## 5. File-Watching Best Practices (chokidar)
- **Decision**: Use `chokidar` with `awaitWriteFinish` (2 s stability window), `ignored` glob support to skip `.SUMMARY.*`, and per-workspace watcher instances capped via `usePolling` fallback for network drives.
- **Rationale**: Prevents duplicate summaries while still reacting fast; isolating watchers per workspace protects multi-repo environments.
- **Alternatives Considered**:
  - *Node fs.watch*: inconsistent across platforms and lacks write-finish debouncing.
  - *Polling-only mode*: wastes CPU on SSD-based workflows.

## 6. Local Metadata Persistence (better-sqlite3)
- **Decision**: Maintain a single shared `better-sqlite3` connection per workspace running in WAL mode, store summaries + insights in normalized tables keyed by session hash, and wrap ingest batches in transactions for atomic updates.
- **Rationale**: WAL mode handles concurrent reads from CLI + extension; transactions keep deterministic ordering and enable verifiable checkpoints.
- **Alternatives Considered**:
  - *Plain JSON metadata files*: fragile under concurrent writes and harder to query.
  - *Full client/server DB (Postgres)*: violates local-first constraint and adds ops overhead.

## 7. VS Code chatParticipant & Insight Delivery
- **Decision**: Register a chat participant plus diagnostics provider that listens for Copilot tool-call intents; when an insight is flagged, emit (a) a diagnostic tied to the terminal buffer and (b) a `chatParticipant` response referencing the relevant summary slice.
- **Rationale**: Keeps Copilot aligned (primary customer) while still surfacing inline hints to the user. The approach also works in environments without chatParticipant by falling back to VS Code notifications.
- **Alternatives Considered**:
  - *Human-only popups*: fails the “Copilot-first” mission.
  - *Diagnostics only*: loses opportunity to rehydrate Copilot directly.

## 8. LLM Adapter Strategy (Ollama + VS Code Provider)
- **Decision**: Define a `ModelAdapter` interface with deterministic prompt templates, temperature capped at 0.2, and streaming disabled so outputs remain stable. Provide two adapters: `ollama` (HTTP to a user-selected local model) and `vscode-provider` (delegates to the currently authorized Copilot/VS Code backend via `chat.respond`).
- **Rationale**: This satisfies the “no new outbound services” constraint while enabling users to pick their inference stack; deterministic settings reduce merge churn.
- **Alternatives Considered**:
  - *Always rely on Copilot’s built-in summary*: loses control over determinism and sliding-window behavior.
  - *Ship with a cloud-only API key*: violates privacy/local-first requirements.

## 9. Deterministic Artifact Formatting
- **Decision**: Canonicalize all emitted summaries/materialized views by: sorting prompt-response windows by session timestamp, using stable UUIDv5 identifiers derived from `(sessionHash, windowRange)`, and attaching a metadata footer containing SHA-256 of the source JSON segments.
- **Rationale**: Guarantees re-runs produce byte-identical artifacts unless the underlying data changes, minimizing git conflicts.
- **Alternatives Considered**:
  - *Timestamp-based IDs*: change on every run and break determinism.
  - *No metadata footer*: harder to audit whether a summary is current.

## 10. Resolving workspaceStorage Hashes → Repo Paths
- **Decision**: Identify the active VS Code workspace hash by scanning `%APPDATA%/Code - Insiders/User/workspaceStorage/*/workspace.json` for the `folder` URI matching `d:/Projects/Chat-Hindsight`, then derive the co-located `chatSessions/` directory from that hash (e.g., `.../3984c45b7b74260887e4410cee80dfeb/chatSessions`).
- **Rationale**: Empirical inspection (`workspace.json` snippet captured on 2025-11-16) confirms VS Code writes the repo path into the JSON, allowing deterministic selection of the correct cache even when multiple workspaces are active.
- **Alternatives Considered**:
  - *Regex over entire `%APPDATA%` tree*: slower and brittle; hash lookup via workspace.json is constant-time once the folder is located.
  - *Hard-coded hash stored in config*: would break whenever VS Code recalculates the hash.

## 11. Copilot Chat Session Schema (Version 3 Sample)
- **Decision**: Treat Copilot chat files as **version 3** schema objects with top-level keys `{version,responderUsername,responderAvatarIconUri,initialLocation,requests,sessionId,creationDate,isImported,lastMessageDate,customTitle}` and persist the raw `sessionId` + timestamp metadata as first-class columns in SQLite.
- **Rationale**: Real session file `chatSessions/f6618236-4d5d-4aa8-88ad-8950a6dd2c14.json` (5.4 MB) shows 17 `requests`, each containing `message.parts` (kinds: `text`, `dynamic`, `agent`), `variableData.variables` with `kind ∈ {file,promptFile,promptText,directory}`, and `response[]` arrays with structured entries such as:
  - `thinking` → `{id,kind,value}` (517 occurrences)
  - `prepareToolInvocation` → `{kind,toolName}` (171 occurrences)
  - `toolInvocationSerialized` → `{toolCallId,toolId,invocationMessage,pastTenseMessage,toolSpecificData,isConfirmed,isComplete,source}` (169 occurrences)
  - `inlineReference`, `undoStop`, `codeblockUri`, `textEditGroup`, `progressTaskSerialized`
  Persisting these fields verbatim ensures we can diff schema versions and surface lossless insights (quote ranges, tool usage, todo snapshots = 59 in sample session).
- **Alternatives Considered**:
  - *Rely solely on Markdown transcript exports*: misses `response.kind` granularity and `variableData` references that drive diagnostics.
  - *Hand-authored schema description*: would risk drift; empirical parsing keeps us grounded.

## 12. Response-Kind Instrumentation & Insight Seeds
- **Decision**: During ingestion, aggregate per-request metrics (response kind counts, first message-part key sets, tool names invoked) and store them in a `request_metrics` table keyed by `requestId` (e.g., `request_ca206250-04eb-42a2-88d2-50c1a6fc3ded`).
- **Rationale**: The analyzer output (`AI-Agent-Workspace/tmp/copilot-session-summary.json`) proves this metadata is lightweight yet powerful: we can detect unusually long `thinking` streaks (up to 104 entries), identify when `dynamic` parts appear (e.g., synthesized files), and correlate `prepareToolInvocation` events with alerts before the actual tool runs.
- **Alternatives Considered**:
  - *Aggregate only at session level*: loses the per-request resolution needed for proactive diagnostics.
  - *Store entire response arrays in SQLite blobs without metrics*: pushes pattern detection to runtime and slows alerting.

## 13. npm Workspace Compatibility (Node 22.14.0)
- **Decision**: Avoid the `"workspace:*"` protocol inside workspace package manifests and instead pin intra-repo dependencies to the matching placeholder version (`"0.0.0"`). Rely on npm’s default `link-workspace-packages` behavior to symlink those dependencies during installs, then publish real semver versions later.
- **Rationale**: npm 11.4.2 + Node 22.14.0 errors with `EUNSUPPORTEDPROTOCOL` when a workspace package declares `"workspace:*"` in its own `dependencies`. Switching the spec to an explicit version allowed `npm install` to generate `package-lock.json` without downgrading Node or npm, aligning with the constitution’s preference for local determinism.
- **Alternatives Considered**:
  - *Downgrade npm/Node*: temporarily viable but brittle; we would need to juggle toolchains between repos.
  - *Use `file:../core` specifiers*: would require cleanup before publishing and obscures intent compared to matching version placeholders.
