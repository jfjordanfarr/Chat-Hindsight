# User Intent Census – Chat Hindsight

Tracking the explicit guidance provided by `jfjordanfarr` for this workspace. Each entry references the raw Copilot chat export so future sessions can rehydrate intent when autosummarization trims context.

## 2025-11-16 (Dev Day 1)
- `2025-11-16_01.md:L339-L355` — Insisted the summarizer scenario reflect reality: emit per-session `YYYY-MM-DD_##.SUMMARY.md` files, derive them from the raw Copilot JSON (not manual CopyAll/Paste Markdown), and treat `AI-Agent-Workspace/ChatHistory/**` as tooling-owned outputs rather than prerequisites.
- `2025-11-16_01.md:L492-L526` — Directed that persistence be user-controlled and privacy-safe: operators must choose which raw JSON/materialized artifacts exist, where they live, and which ones get versioned, while the product stays entirely local (no new auth flows or outbound services beyond local Ollama or the user’s VS Code provider).
- `2025-11-16_01.md:L570-L608` — Mandated that we ship both an always-on VS Code watcher and a CLI mode (dogfooding requires the CLI before an extension can be published) and that every generated artifact remains lossless-within-reason yet deterministic to avoid merge collisions.
- `2025-11-16_01.md:L794-L875` — After reviewing plan outputs, ordered genuine research using our own Copilot JSON: re-read the full chat export, inspect the actual schema, and feed those findings back into `research.md`, `data-model.md`, `plan.md`, `quickstart.md`, `requirements.md`, `spec.md`, and `chat-hindsight.openapi.yaml`.
- `2025-11-16_01.md:L1129-L1213` — Clarified deliverables: emit both per-session summaries and stitched `YYYY-MM-DD.NARRATIVE.md` files, surface insights once a failure appears ≥3 times across at most two chats, and prefer UTC timestamp-based filenames over GUIDs to keep histories deterministic and chronologically ordered.
- `2025-11-16_01.md:L2471-L2488` — Before T014–T016, pressed for a DRY ingest design where CLI and VS Code watchers share a single engine so debounce/resume/error handling lives in one place and each surface is only a thin shim.
- `2025-11-16_01.md:L2490-L2545` — Reiterated the commit ritual: inspect diffs, ensure `git add -A` only stages intentional files, and craft a substantive message that captures the full scaffold + ingest work before proceeding.
- `2025-11-16_01.md:L3196-L3332` — Flagged the difficulty of testing chatParticipant insights with Copilot disabled and demanded a researched verification strategy (install Copilot into test hosts, reuse sanitized profiles, and document manual fallbacks).
- `2025-11-16_01.md:L3395-L3408` — Asked for ongoing task-checklist updates plus preparation of a future `npm run safe:commit` pipeline so commits only land when the repo is fully validated.

## 2025-11-17 (Dev Day 2)
- `2025-11-17_01.md:L1207-L1260` — Required a full context rehydrate before choosing between “commit now” vs “continue building,” and explicitly steered us toward continuing until views typing, extension automation, and tests were truly green.
- `2025-11-17_01.md:L1372-L1385` — Corrected assumptions about transcript sources: commanded us to consume the authoritative Copilot JSON (even cloning the Copilot Chat extension if needed) rather than relying on manual Markdown exports.
- `2025-11-17_01.md:L1539-L1596` — Directed us to locate the active VS Code Insiders workspace hash, verify an ingest watcher actually exists, and build automation that tails `%APPDATA%/.../chatSessions` to generate live intelligence artifacts.
- `2025-11-17_01.md:L1618-L1628` — Clarified that running the ingest watcher during development is mandatory for spec compliance; treat the task as part of the normal dev loop, not an optional extra.
- `2025-11-17_01.md:L1786-L1955` — Demanded iterative manual inspections of summaries/live reports and rigorous proofs for command counts, explicitly calling for evidence that observed successes and failures match the raw chat history.
- `2025-11-17_01.md:L2006-L2060` — Reiterated the expectation to demonstrate statistically trustworthy command metrics, focusing on proving accuracy for total, successful, and failed command counts.
- `2025-11-17_01.md:L2245-L2295` — After reviewing discrepancies, ordered us to harvest “Ran terminal command:” strings from assistant responses, update telemetry/ingest accordingly, and keep dogfooding until counts aligned with screenshots.
- `2025-11-17_01.md:L2530-L2570` — Once live telemetry matched expectations, instructed us to reach a clean checkpoint by ignoring raw chat dumps, rerunning builds/tsc/vitest, validating docs, and preparing the commit bundle.
- `2025-11-17_02.md:L153-L210` — Highlighted the CopyAll/Paste transcript pipeline’s blind spots around command outcomes and asked for durable, repeatable telemetry so chat artifacts convey success vs failure without manual guesswork.
- `2025-11-17_02.md:L577-L586` — Directed fixture mining toward the freshest Copilot sessions (Nov 2025) to avoid schema drift, treating older chats as suspect until validation catches up.
- `2025-11-17_02.md:L651-L656` — Requested expanded testing with newly mined fixtures (manual interrupt, HTML vitest output, compiler failures, SQLite errors, etc.) so telemetry heuristics are continuously validated against real-world scenarios.
- `2025-11-17_02.md:L1020-L1024` — Reminded us that CopyAll/Paste transcripts should remain untouched; if autosummarization causes drift, regenerate from the source instead of hand-editing the Markdown exports.
- `2025-11-17_02.md:L1182-L1194` — Reaffirmed the commit ritual of staging a coherent change set—including CopyAll/Paste transcripts—to preserve the public audit trail whenever a development chunk lands.
