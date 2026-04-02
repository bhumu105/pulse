import * as vscode from 'vscode';
import { getConfig } from './config';
import { tracker } from '../core/tracker';

export function checkAndAlert(currentCost: number): void {
  const config = getConfig();
  if (!config.alertsEnabled) return;

  const threshold = config.alertThreshold;
  if (threshold <= 0) return;

  const lastAlertAt = tracker.getLastAlertAt();
  const nextAlertLevel = Math.floor(currentCost / threshold) * threshold;

  if (nextAlertLevel > lastAlertAt && nextAlertLevel > 0) {
    tracker.setLastAlertAt(nextAlertLevel);
    const message = formatAlertMessage(nextAlertLevel);
    showCostAlert(message);
  }
}

export function formatAlertMessage(amount: number): string {
  return `\u26A1 $${amount.toFixed(2)} spent this session — Pulse`;
}

export function showCostAlert(message: string): void {
  vscode.window.showInformationMessage(message);
}
