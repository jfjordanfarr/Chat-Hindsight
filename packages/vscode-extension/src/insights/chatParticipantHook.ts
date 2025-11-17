import * as vscode from 'vscode';
import type Database from 'better-sqlite3';
import { InsightRepository, type InsightRecord } from '@chat-hindsight/core';

export interface ChatParticipantHookOptions {
  db: Database.Database;
  workspaceId: string;
}

export class ChatParticipantHook implements vscode.Disposable {
  private readonly participant: vscode.ChatParticipant;
  private readonly insights: InsightRepository;

  constructor(private readonly options: ChatParticipantHookOptions) {
    this.insights = new InsightRepository(options.db);
    const handler: vscode.ChatRequestHandler = async (_request, _context, stream, token) => {
      if (token.isCancellationRequested) {
        return;
      }
      const insights = this.fetchActiveInsights();
      if (insights.length === 0) {
        stream.markdown('No repeated failures detected in the last two chat histories.');
        return;
      }
      stream.markdown(this.renderResponse(insights));
    };

    this.participant = vscode.chat.createChatParticipant('chat-hindsight', handler);
  }

  dispose(): void {
    this.participant.dispose();
  }

  private fetchActiveInsights(): InsightRecord[] {
    return this.insights
      .listByWorkspace(this.options.workspaceId)
      .filter((record) => record.type === 'repeatedFailure' && record.state !== 'resolved');
  }

  private renderResponse(records: InsightRecord[]): string {
    const lines = records.map((record: InsightRecord) => {
      const occurrences = record.evidence.length;
      const command = record.evidence[0]?.commandText ?? record.signature;
      return `- **${command}** · seen ${occurrences} time${occurrences === 1 ? '' : 's'} · latest session ${record.evidence.at(-1)?.sessionId}`;
    });
    return ['### Chat Hindsight Insights', ...lines].join('\n');
  }
}
