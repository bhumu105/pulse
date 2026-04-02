import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { tracker, SessionHistoryEntry } from '../core/tracker';
import { calculateCost, formatCost, formatTokens } from '../core/pricer';
import { getConfig } from '../utils/config';
import { checkAndAlert } from '../utils/notifications';
import { log } from '../utils/logger';
import { previewCompression, applyCompression, findSessionPath } from '../core/compressor';

const UPDATE_FILE = '/tmp/pulse-updates.jsonl';

const MAX_HISTORY = 30;
const HISTORY_KEY = 'pulse.sessionHistory';

export class PulsePanel implements vscode.WebviewViewProvider {
  public static readonly viewType = 'pulse.sidebar';
  private _view?: vscode.WebviewView;
  private _watchInterval?: ReturnType<typeof setInterval>;
  private _filePosition = 0;
  private _globalState: vscode.Memento;

  constructor(private readonly _extensionUri: vscode.Uri, globalState: vscode.Memento) {
    this._globalState = globalState;
  }

  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ): void {
    this._view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this._extensionUri],
    };

    webviewView.webview.html = this._getHtmlForWebview();

    // Handle messages from webview
    webviewView.webview.onDidReceiveMessage(msg => {
      switch (msg.command) {
        case 'compress':
          this.compress();
          break;
        case 'reset':
          this.reset();
          break;
        case 'changeModel':
          if (msg.model) {
            vscode.workspace.getConfiguration('pulse').update('model', msg.model, true);
          }
          break;
        case 'getHistory':
          this._sendHistory();
          break;
      }
    });

    // Start polling /tmp/pulse-update.json
    this._startWatching();

    webviewView.onDidDispose(() => {
      this._stopWatching();
    });
  }

  private _startWatching(): void {
    // Poll every 500ms — more reliable than fs.watch on /tmp
    this._watchInterval = setInterval(() => {
      this._checkForUpdate();
    }, 500);
  }

  private _stopWatching(): void {
    if (this._watchInterval) {
      clearInterval(this._watchInterval);
      this._watchInterval = undefined;
    }
  }

  private _checkForUpdate(): void {
    try {
      const stat = fs.statSync(UPDATE_FILE);
      if (stat.size > this._filePosition) {
        this._readNewLines();
      }
    } catch {
      // File doesn't exist yet, that's fine
    }
  }

  private _readNewLines(): void {
    try {
      const fd = fs.openSync(UPDATE_FILE, 'r');
      const stat = fs.fstatSync(fd);
      const bytesToRead = stat.size - this._filePosition;
      if (bytesToRead <= 0) {
        fs.closeSync(fd);
        return;
      }

      const buffer = Buffer.alloc(bytesToRead);
      fs.readSync(fd, buffer, 0, bytesToRead, this._filePosition);
      fs.closeSync(fd);
      this._filePosition = stat.size;

      const chunk = buffer.toString('utf8');
      const lines = chunk.split('\n').filter(l => l.trim().length > 0);

      log(`[Pulse] Read ${lines.length} new lines from JSONL`);

      let updated = false;
      for (const line of lines) {
        try {
          const update = JSON.parse(line);
          log(`[Pulse] Processing event: ${update.type} ${JSON.stringify(update).slice(0, 200)}`);
          this._processUpdate(update);
          updated = true;
        } catch {
          // Skip malformed lines
        }
      }

      if (updated) {
        this._sendStatsUpdate();

        // Check cost alerts
        const stats = tracker.getStats();
        checkAndAlert(stats.totalCost);
      }
    } catch {
      // File may be mid-write, ignore
    }
  }

  private _processUpdate(update: { type: string; [key: string]: unknown }): void {
    switch (update.type) {
      case 'session-start':
        log('[Pulse] Session start — resetting tracker');
        tracker.reset();
        this._sendStatsUpdate();
        break;

      case 'prompt': {
        const tokens = (update.tokens as number) || 0;
        tracker.addInputTokens(tokens);
        tracker.incrementPromptCount();
        const score = update.score as { cueScore?: number } | undefined;
        if (score && typeof score.cueScore === 'number') {
          log(`[Pulse] Setting prompt score: ${score.cueScore}`);
          tracker.setLastPromptScore(score.cueScore);
        }
        break;
      }

      case 'tool': {
        const inputTokens = (update.inputTokens as number) || 0;
        const outputTokens = (update.outputTokens as number) || 0;
        const filePath = (update.filePath as string) || undefined;
        tracker.addInputTokens(inputTokens, filePath);
        tracker.addOutputTokens(outputTokens);
        tracker.incrementToolUseCount();
        if (filePath) {
          tracker.addFileRead(filePath, outputTokens);
        }
        break;
      }
    }
  }

  private _sendStatsUpdate(): void {
    if (!this._view) return;

    const stats = tracker.getStats();
    const config = getConfig();
    log(`[Pulse] _sendStatsUpdate — lastPromptScore: ${stats.lastPromptScore}, promptCount: ${stats.promptCount}, filesRead: ${stats.filesRead.size}`);

    const topFiles = tracker.getTopFiles(10).map(f => ({
      path: f.path,
      tokens: f.tokens,
      cost: f.cost,
      reads: f.reads,
    }));

    const inputCost = calculateCost(stats.totalInputTokens, config.model, 'input');
    const outputCost = calculateCost(stats.totalOutputTokens, config.model, 'output');

    this._view.webview.postMessage({
      type: 'update',
      stats: {
        totalInputTokens: stats.totalInputTokens,
        totalOutputTokens: stats.totalOutputTokens,
        totalCost: stats.totalCost,
        inputCost,
        outputCost,
        burnRate: stats.burnRate,
        topFiles,
        contextFillPercent: tracker.getContextFillPercent(),
        lastPromptScore: stats.lastPromptScore,
        promptCount: stats.promptCount,
        toolUseCount: stats.toolUseCount,
        dailyProjection: tracker.getDailyProjection(),
        monthlyProjection: tracker.getMonthlyProjection(),
        model: config.model,
      },
    });

    // Mirror stats to JSONL so compressor has data even when hooks aren't firing
    this._appendSnapshotToLog(stats);
  }

  private _appendSnapshotToLog(stats: import('../core/tracker').SessionStats): void {
    try {
      const topFiles = Array.from(stats.filesRead.entries()).map(([p, e]) => ({
        path: p, tokens: e.tokens, cost: e.cost, reads: e.reads,
      }));
      const line = JSON.stringify({
        type: 'stats-snapshot',
        totalInputTokens: stats.totalInputTokens,
        totalOutputTokens: stats.totalOutputTokens,
        totalCost: stats.totalCost,
        promptCount: stats.promptCount,
        toolUseCount: stats.toolUseCount,
        topFiles,
        timestamp: new Date().toISOString(),
      }) + '\n';
      fs.appendFileSync(UPDATE_FILE, line);
      // Advance cursor past our own write so the watcher doesn't re-read it
      try {
        const stat = fs.statSync(UPDATE_FILE);
        this._filePosition = stat.size;
      } catch { /* ignore */ }
    } catch { /* ignore */ }
  }

  private _getHtmlForWebview(): string {
    const htmlPath = path.join(this._extensionUri.fsPath, 'src', 'sidebar', 'panel.html');
    try {
      return fs.readFileSync(htmlPath, 'utf8');
    } catch {
      // Fallback: try from out directory or return minimal HTML
      const outPath = path.join(this._extensionUri.fsPath, 'out', 'sidebar', 'panel.html');
      try {
        return fs.readFileSync(outPath, 'utf8');
      } catch {
        return `<!DOCTYPE html><html><body><p>Pulse panel failed to load.</p></body></html>`;
      }
    }
  }

  public saveSessionToHistory(): void {
    const stats = tracker.getStats();
    if (stats.totalInputTokens === 0 && stats.totalOutputTokens === 0) return;

    const entry = tracker.buildHistoryEntry();
    const history = this._globalState.get<SessionHistoryEntry[]>(HISTORY_KEY, []);
    history.push(entry);
    if (history.length > MAX_HISTORY) {
      history.splice(0, history.length - MAX_HISTORY);
    }
    this._globalState.update(HISTORY_KEY, history);
  }

  private _sendHistory(): void {
    if (!this._view) return;
    const history = this._globalState.get<SessionHistoryEntry[]>(HISTORY_KEY, []);
    this._view.webview.postMessage({ type: 'history', sessions: history });
  }

  public reset(): void {
    this.saveSessionToHistory();
    tracker.reset();
    this._sendStatsUpdate();
    this._sendHistory();
    vscode.window.showInformationMessage('Pulse: Session reset');
  }

  public async compress(): Promise<void> {
    const config = getConfig();

    if (!config.compressionEnabled) {
      vscode.window.showWarningMessage('Pulse: Context compression is disabled in settings.');
      return;
    }

    if (!config.anthropicApiKey) {
      vscode.window.showWarningMessage(
        'Pulse: Set your Anthropic API key in settings to use context compression.',
        'Open Settings'
      ).then(choice => {
        if (choice === 'Open Settings') {
          vscode.commands.executeCommand('workbench.action.openSettings', 'pulse.anthropicApiKey');
        }
      });
      return;
    }

    try {
      const preview = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'Pulse: Analyzing context...' },
        () => previewCompression(config.anthropicApiKey, config.model)
      );

      const choice = await vscode.window.showInformationMessage(
        `Compress ${preview.turnCount} turns? Save ~${formatTokens(preview.tokensSaved)} tokens (${formatCost(preview.costSaved)})`,
        'Compress',
        'Cancel'
      );

      if (choice === 'Compress') {
        const sessionPath = findSessionPath();
        if (sessionPath) {
          await applyCompression(preview.summary, sessionPath);
          vscode.window.showInformationMessage(
            `Pulse: Compressed! Saved ~${formatTokens(preview.tokensSaved)} tokens.`
          );
        }
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      vscode.window.showErrorMessage(`Pulse compression failed: ${message}`);
    }
  }

  dispose(): void {
    this._stopWatching();
  }
}
