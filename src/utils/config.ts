import * as vscode from 'vscode';

export function getConfig() {
  const config = vscode.workspace.getConfiguration('pulse');
  return {
    model: config.get<string>('model', 'claude-sonnet-4-5'),
    alertThreshold: config.get<number>('alertThreshold', 1.00),
    alertsEnabled: config.get<boolean>('alertsEnabled', true),
    anthropicApiKey: config.get<string>('anthropicApiKey', ''),
    compressionEnabled: config.get<boolean>('compressionEnabled', true),
    promptScorerEnabled: config.get<boolean>('promptScorerEnabled', true),
  };
}
