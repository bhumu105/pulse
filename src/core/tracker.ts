import { calculateCost } from './pricer';
import { getConfig } from '../utils/config';
import { log } from '../utils/logger';

export interface FileEntry {
  tokens: number;
  cost: number;
  reads: number;
}

export interface SessionStats {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCost: number;
  burnRate: number;
  filesRead: Map<string, FileEntry>;
  sessionStart: Date;
  lastPromptScore: number | null;
  promptCount: number;
  toolUseCount: number;
}

export interface SessionHistoryEntry {
  date: string;
  duration: number; // minutes
  totalTokens: number;
  totalCost: number;
  topFile: string;
  promptCount: number;
}

interface TimestampedTokens {
  tokens: number;
  time: number;
}

export class SessionTracker {
  private totalInputTokens = 0;
  private totalOutputTokens = 0;
  private totalCost = 0;
  private filesRead = new Map<string, FileEntry>();
  private sessionStart = new Date();
  private lastPromptScore: number | null = null;
  private promptCount = 0;
  private toolUseCount = 0;
  private recentTokenEvents: TimestampedTokens[] = [];
  private lastAlertAt = 0;

  addInputTokens(tokens: number, source?: string): void {
    const model = getConfig().model;
    this.totalInputTokens += tokens;
    const cost = calculateCost(tokens, model, 'input');
    this.totalCost += cost;

    if (source) {
      this.addFileRead(source, tokens);
    }

    this.recentTokenEvents.push({ tokens, time: Date.now() });
    this.pruneOldEvents();
  }

  addOutputTokens(tokens: number): void {
    const model = getConfig().model;
    this.totalOutputTokens += tokens;
    const cost = calculateCost(tokens, model, 'output');
    this.totalCost += cost;

    this.recentTokenEvents.push({ tokens, time: Date.now() });
    this.pruneOldEvents();
  }

  addFileRead(filePath: string, tokens: number): void {
    const model = getConfig().model;
    const existing = this.filesRead.get(filePath);
    const cost = calculateCost(tokens, model, 'input');
    if (existing) {
      existing.tokens += tokens;
      existing.cost += cost;
      existing.reads += 1;
      if (existing.reads === 3) {
        log(`[Pulse] Warning: ${filePath} has been read 3 times this session (${existing.tokens} tokens, $${existing.cost.toFixed(4)})`);
      }
    } else {
      this.filesRead.set(filePath, { tokens, cost, reads: 1 });
    }
  }

  getExpensiveFiles(threshold: number): Array<{ path: string } & FileEntry> {
    return Array.from(this.filesRead.entries())
      .filter(([, entry]) => entry.cost > threshold)
      .map(([p, entry]) => ({ path: p, ...entry }));
  }

  getDailyProjection(): number {
    const burnRate = this.getBurnRate(); // tokens per minute
    if (burnRate === 0) return 0;
    const now = new Date();
    const hoursLeft = Math.max(0, 17 - now.getHours() + (now.getMinutes() > 0 ? -1 : 0)); // assume workday ends at 5pm
    const remainingMinutes = Math.max(hoursLeft * 60, 0);
    const model = getConfig().model;
    const projectedTokens = burnRate * remainingMinutes;
    return this.totalCost + calculateCost(projectedTokens, model, 'input');
  }

  getMonthlyProjection(): number {
    return this.getDailyProjection() * 20;
  }

  buildHistoryEntry(): SessionHistoryEntry {
    const durationMs = Date.now() - this.sessionStart.getTime();
    const topFiles = this.getTopFiles(1);
    return {
      date: this.sessionStart.toISOString(),
      duration: Math.round(durationMs / 60000),
      totalTokens: this.totalInputTokens + this.totalOutputTokens,
      totalCost: this.totalCost,
      topFile: topFiles.length > 0 ? topFiles[0].path : '',
      promptCount: this.promptCount,
    };
  }

  setLastPromptScore(score: number): void {
    log(`[Pulse] tracker.setLastPromptScore(${score})`);
    this.lastPromptScore = score;
  }

  incrementPromptCount(): void {
    this.promptCount++;
  }

  incrementToolUseCount(): void {
    this.toolUseCount++;
  }

  getStats(): SessionStats {
    return {
      totalInputTokens: this.totalInputTokens,
      totalOutputTokens: this.totalOutputTokens,
      totalCost: this.totalCost,
      burnRate: this.getBurnRate(),
      filesRead: new Map(this.filesRead),
      sessionStart: this.sessionStart,
      lastPromptScore: this.lastPromptScore,
      promptCount: this.promptCount,
      toolUseCount: this.toolUseCount,
    };
  }

  getBurnRate(): number {
    this.pruneOldEvents();
    if (this.recentTokenEvents.length === 0) return 0;

    const totalTokens = this.recentTokenEvents.reduce((sum, e) => sum + e.tokens, 0);
    const now = Date.now();
    const oldest = this.recentTokenEvents[0].time;
    const elapsedMinutes = Math.max((now - oldest) / 60000, 1);

    return Math.round(totalTokens / elapsedMinutes);
  }

  getContextFillPercent(): number {
    const maxContext = 200_000;
    const totalTokens = this.totalInputTokens + this.totalOutputTokens;
    return Math.min(Math.round((totalTokens / maxContext) * 100), 100);
  }

  getTopFiles(limit: number): Array<{ path: string } & FileEntry> {
    return Array.from(this.filesRead.entries())
      .map(([path, entry]) => ({ path, ...entry }))
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, limit);
  }

  getLastAlertAt(): number {
    return this.lastAlertAt;
  }

  setLastAlertAt(value: number): void {
    this.lastAlertAt = value;
  }

  reset(): void {
    log('[Pulse] tracker.reset() — clearing all state');
    this.totalInputTokens = 0;
    this.totalOutputTokens = 0;
    this.totalCost = 0;
    this.filesRead = new Map<string, FileEntry>();
    this.sessionStart = new Date();
    this.lastPromptScore = null;
    this.promptCount = 0;
    this.toolUseCount = 0;
    this.recentTokenEvents = [];
    this.lastAlertAt = 0;
  }

  private pruneOldEvents(): void {
    const fiveMinutesAgo = Date.now() - 5 * 60 * 1000;
    this.recentTokenEvents = this.recentTokenEvents.filter(e => e.time > fiveMinutesAgo);
  }
}

export const tracker = new SessionTracker();
