import * as vscode from 'vscode';
import { PulsePanel } from './sidebar/PulsePanel';
import { installHooks } from './hooks/installer';

let panelProvider: PulsePanel | undefined;

export function activate(context: vscode.ExtensionContext): void {
  // Register sidebar webview provider
  const provider = new PulsePanel(context.extensionUri, context.globalState);
  panelProvider = provider;
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(PulsePanel.viewType, provider)
  );

  // Register commands
  context.subscriptions.push(
    vscode.commands.registerCommand('pulse.reset', () => provider.reset()),
    vscode.commands.registerCommand('pulse.compress', () => provider.compress()),
    vscode.commands.registerCommand('pulse.installHooks', () => installHooks(context.extensionPath))
  );

  // First install welcome message
  const isFirstInstall = !context.globalState.get('pulse.installed');
  if (isFirstInstall) {
    vscode.window.showInformationMessage(
      '\u26A1 Pulse installed. Run "Pulse: Install Claude Code Hooks" to start tracking.',
      'Install Hooks'
    ).then(selection => {
      if (selection === 'Install Hooks') {
        installHooks(context.extensionPath);
      }
    });
    context.globalState.update('pulse.installed', true);
  }
}

export function deactivate(): void {
  if (panelProvider) {
    panelProvider.saveSessionToHistory();
  }
}
