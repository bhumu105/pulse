import * as vscode from 'vscode';

const DEBUG = false;

let _channel: vscode.OutputChannel | undefined;

function getChannel(): vscode.OutputChannel {
  if (!_channel) {
    _channel = vscode.window.createOutputChannel('Pulse');
  }
  return _channel;
}

export function log(message: string): void {
  if (!DEBUG) return;
  getChannel().appendLine(`[${new Date().toISOString()}] ${message}`);
}
