# Chat-Hindsight Development Guidelines

Auto-generated from all feature plans. Last updated: 2025-11-16

## Active Technologies
- TypeScript 5.6 targeting Node.js 20.x runtime (ES2022 modules). + `chokidar` (watchers), `better-sqlite3` (WAL persistence), `zod` (schema validation), `yaml` (config), VS Code chatParticipant + diagnostics APIs, `json-schema-diff` for schema churn detection. (001-chat-hindsight)
- Local SQLite database per workspace (`.chat-hindsight/cache.db`), mirrored Copilot JSON under `AI-Agent-Workspace/ChatHistory/`, plus immutable schema snapshots in `packages/schema-registry`. (001-chat-hindsight)

- TypeScript 5.6 targeting Node.js 20 LTS + VS Code API 1.95 + `better-sqlite3` for local metadata, `chokidar` for cache watching, `zod` for schema validation, `yaml` for config parsing, `@vscode/webview-ui-toolkit` + VS Code `chatParticipant` API, and optional `ollama` / `copilot-proxy` adapters for LLM calls (001-chat-hindsight)

## Project Structure

```text
src/
tests/
```

## Commands

npm test; npm run lint

## Code Style

TypeScript 5.6 targeting Node.js 20 LTS + VS Code API 1.95: Follow standard conventions

## Recent Changes
- 001-chat-hindsight: Added TypeScript 5.6 targeting Node.js 20.x runtime (ES2022 modules). + `chokidar` (watchers), `better-sqlite3` (WAL persistence), `zod` (schema validation), `yaml` (config), VS Code chatParticipant + diagnostics APIs, `json-schema-diff` for schema churn detection.

- 001-chat-hindsight: Added TypeScript 5.6 targeting Node.js 20 LTS + VS Code API 1.95 + `better-sqlite3` for local metadata, `chokidar` for cache watching, `zod` for schema validation, `yaml` for config parsing, `@vscode/webview-ui-toolkit` + VS Code `chatParticipant` API, and optional `ollama` / `copilot-proxy` adapters for LLM calls

<!-- MANUAL ADDITIONS START -->
<!-- MANUAL ADDITIONS END -->
