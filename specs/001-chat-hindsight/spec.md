# Feature Specification: Chat Hindsight Narrative Platform

**Feature Branch**: `001-chat-hindsight`  
**Created**: 2025-11-16  
**Status**: Draft  
**Input**: User description (abridged): "An npm-compatible package plus VS Code extension that ingests GitHub Copilot chat JSON, produces durable development narratives, and replaces manual dev-day summaries with smarter exports, insights, and alerts."

## User Scenarios & Testing *(mandatory)*

<!--
  IMPORTANT: User stories should be PRIORITIZED as user journeys ordered by importance.
  Each user story/journey must be INDEPENDENTLY TESTABLE - meaning if you implement just ONE of them,
  you should still have a viable MVP (Minimum Viable Product) that delivers value.
  
  Assign priorities (P1, P2, P3, etc.) to each story, where P1 is the most critical.
  Think of each story as a standalone slice of functionality that can be:
  - Developed independently
  - Tested independently
  - Deployed independently
  - Demonstrated to users independently
-->

### User Story 1 - Continuous Workspace Narrative (Priority: P1)

A staff engineer wants every Copilot chat (JSON + Markdown exports) automatically merged into a trustworthy, quote-rich daily narrative without manual prompting.

**Why this priority**: Without a reliable narrative, the team loses historical context and cannot retire `devHistory.summarizeDay`. This is the core value proposition.

**Independent Test**: Drop a raw Copilot chat JSON file such as `AI-Agent-Workspace/ChatHistory/2025/11/2025-11-16_01.json` into the workspace, let the watcher run, and confirm the tool emits the corresponding structured summary artifact (e.g., `2025-11-16_01.SUMMARY.md`), even when multiple sessions exist for the same calendar day.

**Acceptance Scenarios**:

1. **Given** fresh Copilot JSON captured by the IDE, **When** the VS Code extension or CLI agent detects a new session, **Then** it automatically ingests the JSON (not the manual Markdown export) and appends a chronological summary with references back to the source file.
2. **Given** an incomplete prior summary for `2025-11-16_01.json`, **When** new lines are appended to that JSON session, **Then** the summarizer resumes from the stored offset and updates the matching `2025-11-16_01.SUMMARY` artifact without duplicating earlier text or colliding with other same-day sessions such as `_02`.
3. **Given** multiple sessions occur on the same calendar day, **When** the watcher processes those JSON files, **Then** it emits both the individual UTC timestamp-derived artifacts (e.g., `YYYY-MM-DDTHHMMSSZ.SUMMARY.md`) and a stitched `YYYY-MM-DD.NARRATIVE.md` file that chronologically links every session for that day.

---

### User Story 2 - Proactive Insight Surfaces (Priority: P2)

A developer lead needs the tool to detect repeating failures (e.g., "uv tool install" errors) and push that context back into Copilot (diagnostics, chatParticipant interjections, or auto-inserted instructions) before the assistant repeats the mistake.

**Why this priority**: The true customer is Copilot itself—if we can keep Copilot from losing the plot after autosummarization, the human never has to re-teach the same lesson.

**Independent Test**: Rehydrate up to two sequential Copilot chat JSON histories that collectively contain three identical failed commands, let the summarizer run in watch mode, and confirm the VS Code extension automatically posts a just-in-time diagnostic plus a chatParticipant reminder the moment Copilot prepares the next attempt.

**Acceptance Scenarios**:

1. **Given** a command signature that has failed at least three times within the most recent two chat history files (typically even the same session), **When** Copilot emits a tool-call intent or new terminal command matching that signature, **Then** the extension injects contextual guidance (diagnostic toast + chatParticipant reply) referencing the prior evidence before the command executes.
2. **Given** Copilot undergoes an autosummarization reset, **When** the user resumes the conversation, **Then** the extension replays the latest critical insights (e.g., failure streaks, unresolved clarifications) so Copilot and the human regain shared context without manual rehydration.

---

### User Story 3 - Configurable Materialized Views (Priority: P3)

A product manager wants on-demand exports (instructions-ready snippets, clarifying questions, task digests) tailored to different situations.

**Why this priority**: Different audiences (Copilot, human reviewers, documentation bots) need different slices of the conversation; configurable views keep everyone aligned without rewriting the same data.

**Independent Test**: Create three configurations—(1) chronological audit, (2) alert feed, (3) instruction diffs—then trigger exports and confirm each produces the right Markdown/JSON artifact without cross-contamination.

**Acceptance Scenarios**:

1. **Given** a request for "lossless-within-reason" user prompts, **When** the PM generates the Instructions View, **Then** the export preserves verbatim prompt text plus the final Copilot responses for each selected window.
2. **Given** a sliding-window config of "2 before / target / 1 after," **When** the summarizer runs, **Then** it processes the requested span and stores the configuration metadata alongside the output for auditability.

---

### User Story 4 - Copilot Schema Intelligence (Priority: P4)

A tools engineer needs authoritative documentation of the GitHub Copilot chat JSON schema, storage locations, and known omissions versus Markdown exports so future automations stay resilient.

**Why this priority**: Without schema literacy, the npm package and VS Code extension cannot reliably parse data or detect when GitHub changes formats.

**Independent Test**: Run the schema discovery command against a local Copilot cache, produce versioned schema docs, and validate that downstream parsers update automatically when new keys appear.

**Acceptance Scenarios**:

1. **Given** a new Copilot desktop release that adds metadata fields, **When** the researcher runs the schema diff tool, **Then** the docs/JSON schema files update and notify downstream automation owners within the same working session.
2. **Given** missing data in the Markdown export that still exists in JSON (e.g., raw user prompt text), **When** the engineer compares both sources, **Then** the gap is recorded and exposed to materialized views so the team knows which artifacts remain lossy.

---

[Add more user stories as needed, each with an assigned priority]

### Edge Cases

- Chat histories exceeding local storage quotas must still stream into summaries without locking VS Code (process in chunks and throttle file writes).
- Workspaces without Git history (e.g., scratch directories) still need narratives, so the tool must degrade gracefully while flagging missing commit references.
- If Copilot JSON caching is disabled or cleared, the system must clearly communicate that only Markdown exports are available and mark summaries as partially trusted.
- When multiple workspaces share the same Copilot cache, the tool must avoid cross-project leakage by scoping ingestion via workspace identifiers.
- Alerts should suppress themselves when the underlying issue is resolved (e.g., command succeeds twice consecutively) to avoid alert fatigue.

## Requirements *(mandatory)*

<!--
  ACTION REQUIRED: The content in this section represents placeholders.
  Fill them out with the right functional requirements.
-->

### Functional Requirements

- **FR-001**: The tool MUST locate and ingest all GitHub Copilot chat JSON artifacts relevant to the active workspace by auto-detecting the default OS-specific cache directories and honoring user-specified overrides when the cache is stored elsewhere.
- **FR-002**: It MUST detect new or updated chat files within 5 minutes and append summaries without duplicating previously processed line ranges.
- **FR-003**: It MUST maintain a sliding-window summarization engine where the window radius (e.g., 1–3 prompt/response pairs before/after) is configurable per view.
- **FR-004**: It MUST produce auditable Markdown summaries that cite line ranges, include direct quotes for user prompts, and cross-link to the underlying raw Copilot JSON (plus any mirrored workspace path, e.g., `AI-Agent-Workspace/ChatHistory/`, when present); this includes both per-session artifacts named with human-readable UTC timestamps (e.g., `YYYY-MM-DDTHHMMSSZ.SUMMARY.md`) **and** a canonical per-day narrative (`YYYY-MM-DD.NARRATIVE.md`) that stitches all sessions together for that calendar day.
- **FR-005**: It MUST track differences between JSON data and Markdown exports, flagging fields that are lost in the manual copy/paste workflow.
- **FR-006**: It MUST catalog the Copilot chat JSON schema (field names, data types, nesting, version indicators) and persist version history so breaking changes are visible.
- **FR-007**: It MUST allow users to define and manage multiple materialized view definitions (e.g., "Instructions Feed," "Alert Digest," "Research Notes") with independent destination paths and retention policies.
- **FR-008**: It MUST detect repeated failure patterns (commands, errors, unanswered clarifications) once the same signature appears at least three times across the most recent two chat history files (default window) and surface proactive alerts within the VS Code extension UI and CLI output before the failure recurs.
- **FR-009**: It MUST enable the VS Code extension to render lint-like diagnostics, chatParticipant messages, or notifications summarizing the most recent insights, referencing the underlying conversations.
- **FR-010**: It MUST expose an npm package API that other tooling can call to request summaries, schema metadata, or alerts for arbitrary time ranges.
- **FR-011**: It MUST log every generated export (timestamp, config, source hashes) so downstream audits can prove which data informed instructions or governance decisions.
- **FR-012**: It MUST ship baseline documentation and sample configurations that demonstrate replacing `devHistory.summarizeDay.prompt.md` with automated runs, using the provided 15 sister-workspace summaries as reference outputs.
- **FR-013**: It MUST let users decide which artifacts (raw mirrors, summaries, materialized views, alerts) are persisted, where they live on disk, and whether they are git-tracked or ignored, defaulting to safe local paths when unspecified.
- **FR-014**: It MUST perform ingestion, analysis, and summarization entirely on the host machine and only communicate externally through user-configured LLM providers (local Ollama or the VS Code provider already authorized by the user); no new outbound services are introduced.
- **FR-015**: It MUST provide both an always-on watcher (bundled with the VS Code extension) and a functionally equivalent CLI mode so the tooling can run headlessly for dogfooding, CI, or environments where the extension is unavailable.
- **FR-016**: It MUST emit deterministic outputs (ordering, formatting, metadata) so rerunning the watcher/CLI does not generate merge churn, while defaulting to lossless-within-reason captures (full prompts + final responses) that each view can down-scope or redact via configuration.
- **FR-013**: It MUST let users decide which artifacts (raw mirrors, summaries, materialized views, alerts) are persisted, where they live on disk, and whether they are git-tracked or ignored, defaulting to safe local paths when unspecified.

### Key Entities *(include if feature involves data)*

- **CopilotChatRecord**: Raw JSON artifact from GitHub Copilot containing prompts, responses, timestamps, participant IDs, and metadata about the IDE/workspace.
- **PromptResponsePair**: The minimal unit for summarization containing the user prompt text, Copilot reply, tool calls, and verification status.
- **NarrativeSegment**: Aggregated summary output that references one or more PromptResponsePairs, stores quote snippets, git references, and processing state (e.g., "lines 1–1,200 summarized").
- **MaterializedViewDefinition**: Configuration describing desired window size, filters, destination path/format, and audience (instructions, alerts, dashboards).
- **InsightSignal**: Structured representation of detected patterns (e.g., repeated failures, missing data, overdue clarifications) with lifecycle state (new, acknowledged, resolved) and delivery channel metadata.

## Assumptions

- Copilot desktop or IDE plugins continue to store chat JSON locally so the tool can access it with user permission.
- Teams are comfortable granting the VS Code extension read-only access to `AI-Agent-Workspace/ChatHistory/` and the Copilot cache.
- Git is present for capturing commit references, but the system still needs to function (with reduced fidelity) when a repository is not initialized yet.
- Users will run the summarizer at least once per working session (manually or via automation), so near-real-time processing is acceptable.
- The tool, not the user, maintains the canonical summary/export artifacts; manual copy/paste Markdown exports become optional legacy workflows.
- No new outbound network destinations are introduced; data only leaves the host via LLM providers that the user has already configured (e.g., local Ollama or their existing VS Code-backed model).
- Per-session summary files derive their identifiers from human-readable UTC timestamps (no GUIDs) so contributors get deterministic ordering and collision-free filenames even on parallel developer machines.

## Clarifications

### Session 2025-11-16

- Q: How should the tool discover Copilot chat JSON cache locations across different environments? → A: Auto-detect the default OS-specific cache paths first, with a user-configurable override whenever the cache lives elsewhere.
- Q: Where should summaries/materialized views be persisted? → A: Let users configure both which artifacts persist and their destinations; nothing is forced into the repo, and gitignore dictates what becomes versioned.
- Q: Should processing ever leave the user’s machine? → A: No new outbound services; everything runs locally unless the user explicitly points LLM inference to an existing provider (local Ollama or their already-configured VS Code provider).
- Q: Do we need both a watcher and CLI mode? → A: Yes—run as an always-on VS Code watcher **and** expose equivalent CLI commands so we can dogfood the system (and run it headless) before publishing an extension.
- Q: How rich should the summary exports be, and how do we avoid merge noise? → A: Default to lossless-within-reason (full prompts and final responses) with per-view redaction options, and make outputs deterministic so reruns don’t cause spurious diffs in shared repos.
- Q: Do we also need per-day canonical narratives in addition to per-session summaries? → A: Yes—emit both the per-session `YYYY-MM-DDTHHMMSSZ.SUMMARY.md` artifacts and a stitched `YYYY-MM-DD.NARRATIVE.md` file so every calendar day has a single authoritative narrative replacement for `devHistory.summarizeDay`.
- Q: What evidence threshold should trigger proactive failure alerts? → A: Fire the alert once the same failure is observed three or more times across the most recent two chat history files (most streaks occur within a single file, but we still look back one additional session to be safe).
- Q: How are per-session artifact filenames derived to avoid collisions? → A: Use human-readable UTC timestamps (second precision, e.g., `YYYY-MM-DDTHHMMSSZ`) instead of GUID suffixes so ordering stays chronological and multi-contributor repos avoid filename clashes.
- Q: How can we verify Copilot-facing diagnostics and chatParticipant output when the VS Code test host disables other extensions? → A: Create a dedicated `@vscode/test-electron` runner that installs GitHub Copilot + Copilot Chat via the downloaded CLI, launches with a sanitized `--user-data-dir` containing the signed-in Copilot profile, and disables the default `--disable-extensions` flag; pair this with a mock request helper plus a manual Extension Development Host checklist so we always have both automated and human validation paths.

## Success Criteria *(mandatory)*

<!--
  ACTION REQUIRED: Define measurable success criteria.
  These must be technology-agnostic and measurable.
-->

### Measurable Outcomes

- **SC-001**: 100% of Copilot chat sessions completed within the last 7 calendar days appear in the narrative within 5 minutes of file creation, with no duplicate segments.
- **SC-002**: At least 90% of user prompts in the raw JSON have a directly quoted representation in the generated summary or a linked view.
- **SC-003**: The system surfaces repeated failure alerts before the user re-attempts the problematic command in 9 out of 10 observed cases (measured over a rolling two-week window).
- **SC-004**: At least three distinct materialized views can be generated on demand, each completing in under 30 seconds for a 10k-line chat history.
- **SC-005**: Manual dev-day summary creation time drops by ≥80% (self-reported) after piloting Chat Hindsight for one week, enabling retirement of `devHistory.summarizeDay.prompt.md`.
