import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as vscode from 'vscode';

const SETTINGS_PATH = path.join(os.homedir(), '.claude', 'settings.json');

interface HookEntry {
  type: string;
  command: string;
}

interface HookGroup {
  matcher?: string;
  hooks: HookEntry[];
}

interface ClaudeSettings {
  hooks?: Record<string, HookGroup[]>;
  [key: string]: unknown;
}

function isPulseHook(group: HookGroup): boolean {
  return group.hooks?.some(h => h.command?.includes('pulse')) || false;
}

export function installHooks(extensionPath: string): void {
  try {
    // Ensure .claude directory exists
    const claudeDir = path.join(os.homedir(), '.claude');
    if (!fs.existsSync(claudeDir)) {
      fs.mkdirSync(claudeDir, { recursive: true });
    }

    // Read existing settings
    let settings: ClaudeSettings = {};
    if (fs.existsSync(SETTINGS_PATH)) {
      const raw = fs.readFileSync(SETTINGS_PATH, 'utf8');
      settings = JSON.parse(raw);
    }

    if (!settings.hooks) {
      settings.hooks = {};
    }

    // Create a stable symlink at ~/.claude/pulse-hooks -> current extension hooks dir
    // This survives extension updates since the symlink is refreshed on each activation
    const actualHooksDir = path.join(extensionPath, 'out', 'hooks');
    const stableHooksDir = path.join(claudeDir, 'pulse-hooks');
    try {
      if (fs.existsSync(stableHooksDir)) {
        fs.unlinkSync(stableHooksDir);
      }
      fs.symlinkSync(actualHooksDir, stableHooksDir);
    } catch {
      // Fall back to direct path if symlink fails
    }
    const hooksDir = fs.existsSync(stableHooksDir) ? stableHooksDir : actualHooksDir;

    // Remove any existing Pulse hooks
    if (settings.hooks.UserPromptSubmit) {
      settings.hooks.UserPromptSubmit = settings.hooks.UserPromptSubmit.filter(g => !isPulseHook(g));
    }
    if (settings.hooks.PostToolUse) {
      settings.hooks.PostToolUse = settings.hooks.PostToolUse.filter(g => !isPulseHook(g));
    }

    // Initialize arrays if needed
    if (!settings.hooks.UserPromptSubmit) {
      settings.hooks.UserPromptSubmit = [];
    }
    if (!settings.hooks.PostToolUse) {
      settings.hooks.PostToolUse = [];
    }

    // Add Pulse hooks using stable symlink path
    settings.hooks.UserPromptSubmit.push({
      hooks: [{
        type: 'command',
        command: `node "${path.join(hooksDir, 'prompt.js')}"`,
      }],
    });

    settings.hooks.PostToolUse.push({
      hooks: [{
        type: 'command',
        command: `node "${path.join(hooksDir, 'tool.js')}"`,
      }],
    });

    // Write back
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf8');

    vscode.window.showInformationMessage(
      'Pulse: Claude Code hooks installed successfully! Restart Claude Code to activate.'
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    vscode.window.showErrorMessage(`Pulse: Failed to install hooks — ${message}`);
  }
}

export function uninstallHooks(): void {
  try {
    if (!fs.existsSync(SETTINGS_PATH)) return;

    const raw = fs.readFileSync(SETTINGS_PATH, 'utf8');
    const settings: ClaudeSettings = JSON.parse(raw);

    if (!settings.hooks) return;

    if (settings.hooks.UserPromptSubmit) {
      settings.hooks.UserPromptSubmit = settings.hooks.UserPromptSubmit.filter(g => !isPulseHook(g));
    }
    if (settings.hooks.PostToolUse) {
      settings.hooks.PostToolUse = settings.hooks.PostToolUse.filter(g => !isPulseHook(g));
    }

    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf8');

    vscode.window.showInformationMessage('Pulse: Claude Code hooks removed.');
  } catch {
    // Silent failure on uninstall
  }
}
