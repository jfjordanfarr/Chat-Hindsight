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
