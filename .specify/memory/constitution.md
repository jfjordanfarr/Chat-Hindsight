# Chat Hindsight Constitution

## Core Principles

### I. Linear, Auditable Storytelling
Every artifact must preserve the linear story of the workspace: commands, files, and decisions flow through Copilot-driven tool calls so history stays 100% auditable. If work happens outside this path, document and link it.

### II. Copilot as Lead Developer
Copilot owns the codebase. For any change, prefer decisive implementation over half-measures. Escalate only when truly blocked; otherwise deliver complete, durable solutions with clear justification.

### III. Proof & Reproducibility
All non-trivial work requires verifiable evidence (tests, scripts, logs). When running commands, capture outputs or checkpoints so future readers can falsify or confirm claims. Avoid “trust me” states.

### IV. Documentation as Architecture
Use MDMD for enduring knowledge and Spec Kit for feature flow. Keep specs, plans, research, and implementation docs synchronized. Every major design debate should surface in MDMD or specs for future Copilot sessions.

### V. Privacy-Respecting Local-First Execution
The system must run entirely on the user’s host unless they explicitly point to an existing LLM provider (local Ollama or their configured VS Code backend). No new outbound services, no surprise data flows.

## Operating Constraints

- **Workspace Shape**: Source + specs + MDMD must remain organized; refactor files that grow beyond ~500 lines to keep LLM tooling reliable.
- **Git Hygiene**: Never run destructive git commands without confirming staged work. Branches must describe numbered features (`###-short-name`).
- **Scripting Preference**: When automation is needed, create scripts (preferably TypeScript under `AI-Agent-Workspace/scripts` or `/tmp`) instead of dense one-off shell pipelines.
- **Tooling**: Primary stack is Node + TypeScript. `npm run safe:commit` (once implemented) is the confidence gate before commits.

## Workflow & Quality Gates

1. **Spec → Clarify → Plan → Tasks → Implement** via Spec Kit commands. Do not skip phases unless explicitly waived.
2. **Code Like Clay**: document intent (MDMD/specs), implement, reassess docs, repeat until harmony.
3. **Testing Expectations**: Unit + integration + benchmark tooling as relevant; store outputs that prove pass/fail states.
4. **Documentation Updates**: When behavior changes, update both the relevant MDMD layer and spec-kit artifacts before closing the loop.
5. **Commit Protocol**: Copilot stages intentional files, summarizes changes, and proposes a commit message. User approves and performs the commit.

## Governance

- This constitution supersedes ad-hoc habits. If constraints must be broken (e.g., temporary complexity), record the deviation in the plan’s Complexity Tracking table.
- Amendments require updating this file, stating the rationale, and referencing the chat interaction that justified the change.
- During reviews, verify adherence to principles before accepting deliverables. If gaps are found, document remediation steps in the active spec.

**Version**: 1.0.0 | **Ratified**: 2025-11-16 | **Last Amended**: 2025-11-16
