import path from 'node:path';
import * as vscode from 'vscode';
import type {
  InsightEvidence,
  InsightRecord,
  InsightSeverity,
} from '@chat-hindsight/core';

const severityMap: Record<InsightSeverity, vscode.DiagnosticSeverity> = {
  info: vscode.DiagnosticSeverity.Information,
  warning: vscode.DiagnosticSeverity.Warning,
  error: vscode.DiagnosticSeverity.Error,
};

export class InsightDiagnosticsProvider implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection('chat-hindsight-insights');
  private readonly targetUri: vscode.Uri;

  constructor(workspaceRoot: string) {
    this.targetUri = vscode.Uri.file(
      path.join(workspaceRoot, '.chat-hindsight', 'insights.virtual.md')
    );
  }

  publish(records: InsightRecord[]): void {
    const diagnostics = records.map((record) => this.createDiagnostic(record));
    this.collection.set(this.targetUri, diagnostics);
  }

  clear(): void {
    this.collection.clear();
  }

  dispose(): void {
    this.collection.dispose();
  }

  private createDiagnostic(record: InsightRecord): vscode.Diagnostic {
    const summary = this.renderMessage(record);
    const diagnostic = new vscode.Diagnostic(
      new vscode.Range(new vscode.Position(0, 0), new vscode.Position(0, 0)),
      summary,
      severityMap[record.severity] ?? vscode.DiagnosticSeverity.Warning
    );
    diagnostic.source = 'Chat Hindsight';
    diagnostic.code = record.signature;
    diagnostic.relatedInformation = record.evidence.map((evidence: InsightEvidence, index: number) => {
      const relatedUri = this.targetUri.with({ fragment: `${record.signature}-${index}` });
      const message = `Observed in session ${evidence.sessionId} (turn ${evidence.turnIndex})`;
      return new vscode.DiagnosticRelatedInformation(
        new vscode.Location(relatedUri, new vscode.Position(0, 0)),
        message
      );
    });
    return diagnostic;
  }

  private renderMessage(record: InsightRecord): string {
    const occurrences = record.evidence.length;
    const command = record.evidence[0]?.commandText ?? record.signature;
    return `Repeated failure: ${command} (seen ${occurrences} time${occurrences === 1 ? '' : 's'})`;
  }
}
