```instructions
---
applyTo: "AI-Agent-Workspace/ChatHistory/derived/live/rehydration/*.json"
---

# Autosummary Rehydration Workflow

- Always open the most recent `rehydration-*.json` first when you suspect an autosummarization event.
- Read `rehydrationPrompt.text` aloud into the next Copilot message; it is already sized to stay under autosummary budgets.
- Use `replayTimeline` to reconstruct the last few turns—quote only the entries that unblock the next action.
- Confirm command outcomes from `recentCommands`, paying attention to `statusSource`; rerun anything that is not backed by an exit code or explicit output inference.
- Treat `artifactHealth.notes` as guardrails; if they mention truncated history or unknown statuses, gather supplemental context before proceeding.
```