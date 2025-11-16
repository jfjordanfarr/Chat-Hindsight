# Quickstart — Chat Hindsight Narrative Platform

Follow these steps to dogfood the pipeline locally before publishing the VS Code extension.

## 1. Prerequisites
- **Node.js 20 LTS** with npm workspaces enabled.
- **VS Code 1.95+** plus GitHub Copilot Chat (for comparison data) and the VS Code CLI (`code`).
- **SQLite 3** (bundled with Node binaries; ensure `better-sqlite3` can build).
- **LLM provider**: either a local Ollama runtime with an installed summarization model (e.g., `llama3.1:8b`) or VS Code’s configured provider (Copilot, Azure OpenAI, etc.).
- **Copilot chat cache access**: confirm `%APPDATA%/Code/User/globalStorage/github.copilot-chat/history-v2` (platform equivalent) exists.

## 2. Install & Bootstrap
```powershell
# from repo root
git checkout 001-chat-hindsight
npm install
npm run build:packages   # builds shared packages once
```
This installs the workspace dependencies and compiles shared TypeScript packages (`packages/*`).

## 3. Harvest Real Copilot Session Evidence
1. Locate the VS Code `workspaceStorage` hash for this repo:
   ```powershell
   Select-String -Path "$env:APPDATA/Code - Insiders/User/workspaceStorage/*/workspace.json" -Pattern 'Chat-Hindsight'
   ```
   The output reveals the matching folder (currently `3984c45b7b74260887e4410cee80dfeb`) whose `workspace.json` contains `"folder": "file:///d%3A/Projects/Chat-Hindsight"`.
2. Copy a real session (e.g., `chatSessions/f6618236-4d5d-4aa8-88ad-8950a6dd2c14.json`, 17 requests) into the repo for analysis:
   ```powershell
   Copy-Item "$env:APPDATA/Code - Insiders/User/workspaceStorage/3984c45b7b74260887e4410cee80dfeb/chatSessions/f6618236-4d5d-4aa8-88ad-8950a6dd2c14.json" `
             "AI-Agent-Workspace/tmp/copilot-session-2025-11-16_01.json"
   ```
3. Run the analyzer script to summarize schema v3 fields, response kinds, tool usage, and todo snapshots:
   ```powershell
   node AI-Agent-Workspace/tmp/analyzeCopilotSession.js AI-Agent-Workspace/tmp/copilot-session-2025-11-16_01.json
   ```
   The script emits `copilot-session-summary.json`, confirming counts such as 517 `thinking` events, 171 `prepareToolInvocation`, and 59 todo snapshots. Keep this file in source control to ground future schema diffs.

## 4. Configure Persistence & LLM
1. Copy the sample config: `cp templates/chat-hindsight.config.jsonc chat-hindsight.config.jsonc`.
2. Edit the following keys:
   - `workspaceId`: stable slug for audits.
   - `cache.autoDiscover`: leave `true` unless your Copilot cache lives elsewhere.
   - `llm.adapter`: choose `"ollama"` or `"vscode-provider"`.
   - `views`: define the default `instructions`, `alerts`, and `chronology` materialized views with destination paths.
3. (Optional) Update `.gitignore` per the config’s `persist` settings.

## 5. Run the CLI Watcher
```powershell
npm run dev:cli  # wraps apps/cli/src/index.ts
```
- Watches the hashed `workspaceStorage/.../chatSessions` directory discovered above, writes SQLite metadata (including `responseKindCounts`, `workspaceStorageHash`, and per-request telemetry) to `.chat-hindsight/cache.db`, and emits deterministic artifacts under `AI-Agent-Workspace/ChatHistory/derived/` by default.
- Use `CTRL+C` to stop. Logs include insight detections and schema diffs.

## 6. Launch the VS Code Extension in Dev Mode
```powershell
npm run dev:ext  # spawns the extension host with --extensionDevelopmentPath
```
Inside the Extension Development Host:
- The watcher registers diagnostics + chatParticipant hooks.
- Run `Chat Hindsight: Materialize View…` from the command palette to trigger exports on demand.

## 7. Verify Deterministic Outputs
```powershell
npm run verify:artifacts  # runs CLI to recompute checksums for latest outputs
```
This command compares stored SHA-256 hashes against the files on disk; failures indicate manual edits or corruption.

## 8. Run Tests (including replay load test)
```powershell
npm run test            # unit/integration via Vitest
npm run test:replay     # streams fixtures through chokidar + LLM adapters
npm run test:extension  # @vscode/test-electron suite
```
Ensure the replay test keeps memory below 350 MB and produces byte-identical artifacts between runs.

## 9. Typical Workflow Loop
1. Keep the CLI watcher running in a background terminal (or rely on the extension watcher).
2. Work through Copilot chats as usual; summaries + insights update automatically.
3. Use the Quick Actions panel in the extension to acknowledge or resolve insights.
4. When starting a new dev day, open the generated chronology view to rehydrate context instead of `devHistory.summarizeDay`.

You’re now ready to proceed to `/speckit.tasks` once implementation planning is reviewed and approved.
