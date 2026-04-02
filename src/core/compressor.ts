import * as https from 'https';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { getConfig } from '../utils/config';
import { log } from '../utils/logger';
import { estimateTokens } from './tokenizer';
import { calculateCost } from './pricer';
import { tracker } from './tracker';

export interface CompressionPreview {
  turnCount: number;
  tokensBefore: number;
  tokensAfter: number;
  tokensSaved: number;
  costSaved: number;
  summary: string;
}


const COMPRESSION_SYSTEM_PROMPT = `You are a conversation summarizer. Summarize this Claude Code conversation segment preserving:
- All technical decisions made
- File names and function names mentioned
- Unresolved errors or bugs
- Explicit user preferences stated
- Current task context

Output as dense bullet points. Be comprehensive but concise.`;

export function findSessionPath(): string | null {
  const claudeDir = path.join(os.homedir(), '.claude', 'projects');
  if (!fs.existsSync(claudeDir)) {
    log(`[Pulse] findSessionPath: ~/.claude/projects does not exist`);
    return null;
  }

  let newestPath: string | null = null;
  let newestMtime = 0;
  let filesScanned = 0;

  function walkDir(dir: string): void {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walkDir(fullPath);
        } else if (entry.name.endsWith('.jsonl')) {
          filesScanned++;
          const stat = fs.statSync(fullPath);
          if (stat.mtimeMs > newestMtime) {
            newestPath = fullPath;
            newestMtime = stat.mtimeMs;
          }
        }
      }
    } catch {
      // permission errors, skip
    }
  }

  walkDir(claudeDir);
  if (newestPath) {
    log(`[Pulse] findSessionPath: found ${newestPath} (scanned ${filesScanned} .jsonl files)`);
  } else {
    log(`[Pulse] findSessionPath: no .jsonl files found in ${claudeDir} (scanned ${filesScanned})`);
  }
  return newestPath;
}

export function readOldTurns(sessionPath: string): Array<{ role: string; content: string }> {
  const raw = fs.readFileSync(sessionPath, 'utf8');
  const lines = raw.trim().split('\n');
  const turns: Array<{ role: string; content: string }> = [];

  log(`[Pulse] readOldTurns: reading ${sessionPath} (${lines.length} lines)`);

  for (const line of lines) {
    try {
      const parsed = JSON.parse(line);
      if (parsed.role && parsed.content) {
        const content = typeof parsed.content === 'string'
          ? parsed.content
          : JSON.stringify(parsed.content);
        turns.push({ role: parsed.role, content });
      }
    } catch {
      // skip malformed lines
    }
  }

  log(`[Pulse] readOldTurns: parsed ${turns.length} turns from ${lines.length} lines`);
  return turns;
}

/**
 * Fallback: build conversation turns from the Pulse JSONL update log.
 * Each prompt event becomes a "user" turn; tool events are skipped.
 */
export function readTurnsFromPulseLog(): Array<{ role: string; content: string }> {
  const logPath = '/tmp/pulse-updates.jsonl';
  if (!fs.existsSync(logPath)) {
    log('[Pulse] readTurnsFromPulseLog: /tmp/pulse-updates.jsonl does not exist');
    return [];
  }

  const raw = fs.readFileSync(logPath, 'utf8');
  const lines = raw.trim().split('\n');
  const turns: Array<{ role: string; content: string }> = [];

  for (const line of lines) {
    try {
      const parsed = JSON.parse(line);
      if (parsed.type === 'prompt' && parsed.tokens > 0) {
        // Reconstruct a user turn from the prompt event
        turns.push({ role: 'user', content: `[prompt: ${parsed.tokens} tokens, score: ${parsed.score?.cueScore ?? '?'}]` });
      } else if (parsed.type === 'tool' && parsed.toolName) {
        turns.push({ role: 'assistant', content: `[tool: ${parsed.toolName}${parsed.filePath ? ' on ' + parsed.filePath : ''}, ${parsed.outputTokens ?? 0} output tokens]` });
      }
    } catch {
      // skip malformed lines
    }
  }

  log(`[Pulse] readTurnsFromPulseLog: built ${turns.length} turns from pulse log (${lines.length} lines)`);
  return turns;
}

/**
 * Last-resort fallback: build synthetic turns from the tracker's in-memory state.
 * Works even when hooks never fired and the JSONL is empty.
 */
export function readTurnsFromTrackerMemory(): Array<{ role: string; content: string }> {
  const stats = tracker.getStats();
  if (stats.totalInputTokens === 0 && stats.totalOutputTokens === 0) {
    log('[Pulse] readTurnsFromTrackerMemory: tracker has no data');
    return [];
  }

  const filesInfo = Array.from(stats.filesRead.entries())
    .map(([p, e]) => `  ${p}: ${e.tokens} tokens, ${e.reads} reads`)
    .join('\n');

  const contextBlock = [
    `Session started: ${stats.sessionStart.toISOString()}`,
    `Total input tokens: ${stats.totalInputTokens}`,
    `Total output tokens: ${stats.totalOutputTokens}`,
    `Total cost: $${stats.totalCost.toFixed(4)}`,
    `Prompts: ${stats.promptCount}, Tool uses: ${stats.toolUseCount}`,
    filesInfo ? `Files read:\n${filesInfo}` : '',
  ].filter(Boolean).join('\n');

  const turns = [
    { role: 'user', content: contextBlock },
    { role: 'assistant', content: `[Session activity: ${stats.promptCount} prompts, ${stats.toolUseCount} tool calls, ${stats.totalInputTokens + stats.totalOutputTokens} total tokens]` },
  ];

  log(`[Pulse] readTurnsFromTrackerMemory: built ${turns.length} synthetic turns (${stats.totalInputTokens + stats.totalOutputTokens} total tokens in tracker)`);
  return turns;
}

function callAnthropicAPI(apiKey: string, messages: Array<{ role: string; content: string }>): Promise<string> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 2048,
      system: COMPRESSION_SYSTEM_PROMPT,
      messages,
    });

    const options = {
      hostname: 'api.anthropic.com',
      path: '/v1/messages',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Length': Buffer.byteLength(body),
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.content && parsed.content[0] && parsed.content[0].text) {
            resolve(parsed.content[0].text);
          } else if (parsed.error) {
            reject(new Error(parsed.error.message || 'API error'));
          } else {
            reject(new Error('Unexpected API response'));
          }
        } catch (e) {
          reject(e);
        }
      });
    });

    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

export async function previewCompression(apiKey: string, model: string): Promise<CompressionPreview> {
  let sessionPath = findSessionPath();
  let turns: Array<{ role: string; content: string }> = [];
  let usingFallback = false;

  if (sessionPath) {
    turns = readOldTurns(sessionPath);
  }

  if (!turns || turns.length === 0) {
    log('[Pulse] previewCompression: no session file turns, falling back to pulse log');
    turns = readTurnsFromPulseLog();
    usingFallback = true;
  }

  if (turns.length === 0) {
    log('[Pulse] previewCompression: pulse log empty, falling back to tracker memory');
    turns = readTurnsFromTrackerMemory();
    usingFallback = true;
  }

  if (turns.length === 0) {
    throw new Error('No conversation data found (checked session files, /tmp/pulse-updates.jsonl, and tracker memory)');
  }

  // Take the older half of turns for compression
  const midpoint = Math.max(Math.floor(turns.length / 2), 1);
  const oldTurns = turns.slice(0, midpoint);
  const conversationText = oldTurns.map(t => `${t.role}: ${t.content}`).join('\n\n');
  const tokensBefore = estimateTokens(conversationText);

  log(`[Pulse] previewCompression: ${turns.length} turns, ${tokensBefore} tokens in older half, fallback=${usingFallback}`);

  // Allow compression if either: at least 1 turn OR at least 500 tokens
  const hasEnoughTurns = turns.length >= 1;
  const hasEnoughTokens = tokensBefore >= 500;
  if (!hasEnoughTurns && !hasEnoughTokens) {
    throw new Error('Not enough conversation to compress (need at least 1 turn or 500 tokens)');
  }

  const summary = await callAnthropicAPI(apiKey, [
    { role: 'user', content: `Summarize this conversation:\n\n${conversationText}` },
  ]);

  const tokensAfter = estimateTokens(summary);
  const tokensSaved = tokensBefore - tokensAfter;
  const costSaved = calculateCost(tokensSaved, model, 'input');

  return {
    turnCount: oldTurns.length,
    tokensBefore,
    tokensAfter,
    tokensSaved,
    costSaved,
    summary,
  };
}

export async function applyCompression(summary: string, sessionPath: string): Promise<void> {
  const raw = fs.readFileSync(sessionPath, 'utf8');
  const lines = raw.trim().split('\n');
  const midpoint = Math.floor(lines.length / 2);
  const keptLines = lines.slice(midpoint);

  const summaryLine = JSON.stringify({
    role: 'assistant',
    content: `[Compressed context]\n${summary}`,
  });

  const newContent = [summaryLine, ...keptLines].join('\n') + '\n';
  fs.writeFileSync(sessionPath, newContent, 'utf8');
}
