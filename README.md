<p align="center">
  <img src="icons/pulse.png" width="80" alt="Pulse icon" />
</p>

<h1 align="center">⚡ Pulse</h1>
<p align="center"><strong>Real-time Claude Code cost tracker for VS Code</strong></p>
<p align="center">
  Track token usage, costs, and context health while using Claude Code — all from your sidebar.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.0-blue" alt="version" />
  <img src="https://img.shields.io/badge/license-MIT-green" alt="license" />
  <img src="https://img.shields.io/badge/vscode-%5E1.85.0-blue" alt="vscode" />
</p>

---

## Screenshots

<table>
  <tr>
    <td align="center"><strong>Live Tracking</strong></td>
    <td align="center"><strong>File Warnings & Projections</strong></td>
    <td align="center"><strong>Session History</strong></td>
  </tr>
  <tr>
    <td><img src="docs/screenshot-overview.png" width="220" alt="Pulse sidebar overview" /></td>
    <td><img src="docs/screenshot-active.png" width="220" alt="Pulse with file warnings and cost projections" /></td>
    <td><img src="docs/screenshot-history.png" width="220" alt="Pulse session history and reset state" /></td>
  </tr>
  <tr>
    <td><em>Session cost, burn rate, context health at a glance</em></td>
    <td><em>⚠ expensive file warnings, 🔁 repeat reads, red/amber projections</em></td>
    <td><em>Past sessions table, model selector, reset</em></td>
  </tr>
</table>

---

## Features

### 💰 Live Cost Tracking
Real-time session cost with input/output breakdown. Color-coded: green under $0.50, amber $0.50–$2.00, red over $2.00. Updates every 500ms as Claude works.

### 📈 Burn Rate & Cost Projections
- **Tokens/min** — rolling 5-minute window of token consumption
- **Hourly cost** — extrapolated from current burn rate
- **Today's projection** — burn rate × remaining workday hours (assumes 8-hour day)
- **Monthly projection** — daily × 20 working days, color-coded: green <$10, amber $10–$50, red >$50

### 📁 File Cost Breakdown
Every file Claude reads is tracked with token count, cost, and read count.
- ⚠ **Warning icon** on files costing over $0.010 — hover for per-read cost
- 🔁 **Repeat icon** on files read more than 3 times
- **Tip** appears when expensive files are detected: _"Ask Claude to summarize expensive files instead of reading them repeatedly"_

### 🧠 Context Health
Visual progress bar showing how full the 200k context window is. Green → amber → red as it fills up.

### 🗜️ Context Compression
Summarize older conversation turns to free up context space:
1. Click **Compress Context**
2. Preview token savings and cost saved
3. Confirm to apply — older turns are replaced with a dense summary

Requires your own Anthropic API key (uses Haiku for cheap summarization). Three-tier data source: Claude session files → Pulse event log → in-memory tracker state.

### ✏️ Prompt Quality Score
Every prompt is scored 0–100 across four dimensions:
- **Clarity** — Does it have a clear task verb, domain keyword, specific identifiers?
- **Context** — Does it include code, error info, examples, background?
- **Specificity** — Does it specify format, tone, constraints?
- **Focus** — Is it one focused request or many scattered asks?

Displayed as a progress bar with labels: Excellent (80+), Good (60+), Decent (40+), Needs work (20+), Vague (<20).

### 📊 Session History
- Saves completed sessions automatically on reset or VS Code close
- Shows last 5 sessions in a compact table (date, duration, cost, top file)
- **"View all"** expands to show up to 30 sessions
- Click any row for a popover with full details (tokens, prompts, top file)
- Stored in VS Code `globalState` — persists across restarts

### 🔔 Cost Alerts
Configurable threshold alerts. When cumulative session cost crosses a threshold (default: $1.00), a VS Code notification appears. Repeats at each multiple ($1, $2, $3...).

---

## Installation

### From Source

```bash
git clone https://github.com/bhumu105/pulse.git
cd pulse
npm install
npm run compile
```

Then in VS Code:
1. Open the Extensions view
2. Click `...` → **Install from VSIX** (or press `F5` to launch Extension Development Host)

### Setup

1. Open the Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`)
2. Run **"Pulse: Install Claude Code Hooks"**
3. Start (or restart) Claude Code — Pulse begins tracking immediately

The hook installer creates a symlink at `~/.claude/pulse-hooks` → the extension's hooks directory, so hooks survive extension updates.

---

## Configuration

All settings are under `pulse.*` in VS Code settings:

| Setting | Default | Description |
|---------|---------|-------------|
| `pulse.model` | `claude-sonnet-4-5` | Claude model for cost calculation. Options: `claude-sonnet-4-5`, `claude-opus-4-5`, `claude-haiku-4-5` |
| `pulse.alertThreshold` | `1.00` | Dollar amount between cost alerts |
| `pulse.alertsEnabled` | `true` | Enable/disable cost threshold notifications |
| `pulse.anthropicApiKey` | `""` | Your Anthropic API key (only used for context compression) |
| `pulse.compressionEnabled` | `true` | Enable the Compress Context button |
| `pulse.promptScorerEnabled` | `true` | Enable prompt quality scoring in the sidebar |

---

## Architecture

```
┌─────────────────────────────────────────────────┐
│  Claude Code                                     │
│                                                   │
│  ┌──────────┐  ┌──────────┐  ┌──────────────┐   │
│  │ prompt.js │  │ tool.js  │  │session-start │   │
│  │  (hook)   │  │  (hook)  │  │   .js (hook) │   │
│  └─────┬─────┘  └─────┬────┘  └──────┬───────┘   │
│        │              │               │           │
└────────┼──────────────┼───────────────┼───────────┘
         │              │               │
         ▼              ▼               ▼
   ┌─────────────────────────────────────────┐
   │  /tmp/pulse-updates.jsonl               │
   │  (append-only event log)                │
   └─────────────────┬───────────────────────┘
                     │ poll every 500ms
                     ▼
   ┌─────────────────────────────────────────┐
   │  VS Code Extension                      │
   │                                          │
   │  PulsePanel.ts  ←→  panel.html (webview)│
   │       │                                  │
   │  tracker.ts ── pricer.ts ── scorer.ts   │
   │       │                                  │
   │  compressor.ts (Anthropic API)          │
   └─────────────────────────────────────────┘
```

### Hook System

Pulse uses Claude Code's [hooks](https://docs.anthropic.com/en/docs/claude-code/hooks) to intercept three events:

| Hook | Event | What it captures |
|------|-------|-----------------|
| `prompt.js` | `UserPromptSubmit` | Prompt text, estimated tokens, quality score (0–100) |
| `tool.js` | `PostToolUse` | Tool name, input/output tokens, file path (if applicable) |
| `session-start.js` | `SessionStart` | New session signal → triggers tracker reset |

Each hook appends a JSON line to `/tmp/pulse-updates.jsonl`. The extension reads new lines from the file using a byte-offset cursor (no re-reading old data).

### Data Flow

1. **Hooks** fire inside Claude Code → append JSONL events
2. **PulsePanel** polls the file every 500ms, reads new bytes from cursor position
3. **SessionTracker** accumulates tokens, costs, file reads, burn rate
4. **Webview** receives stats via `postMessage` and renders the sidebar
5. **Compressor** (on demand) reads conversation data and calls Anthropic API for summarization

### Pricing

Token costs are calculated per-model using Anthropic's published rates:

| Model | Input (per 1M) | Output (per 1M) |
|-------|----------------|------------------|
| Claude Sonnet 4.5 | $3.00 | $15.00 |
| Claude Opus 4.5 | $15.00 | $75.00 |
| Claude Haiku 4.5 | $0.80 | $4.00 |

---

## Project Structure

```
pulse/
├── src/
│   ├── extension.ts          # Extension entry point, command registration
│   ├── core/
│   │   ├── tracker.ts        # Session state: tokens, costs, files, burn rate, history
│   │   ├── pricer.ts         # Per-model token cost calculation
│   │   ├── scorer.ts         # Rule-based prompt quality scorer (4 dimensions)
│   │   ├── compressor.ts     # Context compression via Anthropic API
│   │   └── tokenizer.ts      # Token count estimation (length / 4 heuristic)
│   ├── sidebar/
│   │   ├── PulsePanel.ts     # WebviewViewProvider — file watcher, message handler
│   │   └── panel.html        # Sidebar UI — all HTML/CSS/JS in one file
│   ├── hooks/
│   │   ├── installer.ts      # Installs hooks into ~/.claude/settings.json
│   │   ├── prompt.js         # UserPromptSubmit hook (runs in Claude Code)
│   │   ├── tool.js           # PostToolUse hook (runs in Claude Code)
│   │   └── session-start.js  # SessionStart hook (runs in Claude Code)
│   └── utils/
│       ├── config.ts         # VS Code settings wrapper
│       ├── logger.ts         # Toggleable debug logger (Output channel)
│       └── notifications.ts  # Cost threshold alert logic
├── icons/
│   └── pulse.png             # Extension icon (yellow bolt)
├── docs/
│   ├── screenshot-active.png
│   ├── screenshot-history.png
│   └── screenshot-overview.png
├── package.json
├── tsconfig.json
├── LICENSE                   # MIT
├── CHANGELOG.md
└── .vscodeignore
```

---

## Commands

| Command | Description |
|---------|-------------|
| `Pulse: Install Claude Code Hooks` | Sets up hooks in `~/.claude/settings.json` |
| `Pulse: Reset Session` | Saves current session to history and clears all counters |
| `Pulse: Compress Context` | Opens compression preview → applies summarization |

---

## Privacy

- **All data stays on your machine.** Token counts, costs, and file reads are tracked entirely locally.
- **No telemetry.** Pulse does not phone home, collect analytics, or send data to any server.
- **Compression is opt-in.** The only network call is context compression, which sends conversation segments to the Anthropic API using *your own API key*. This is triggered manually and requires explicit confirmation.
- **Hook data is ephemeral.** The `/tmp/pulse-updates.jsonl` file is cleared on system restart.

---

## FAQ

**Does Pulse send my data anywhere?**
No. Everything is local. The only exception is optional context compression, which uses your Anthropic API key to call Claude Haiku.

**Does Pulse slow down Claude Code?**
No. Hooks are lightweight Node.js scripts that run in under 10ms. The extension polls a local file every 500ms with negligible CPU overhead.

**How accurate are the token estimates?**
Pulse uses a `length / 4` heuristic. This is approximate (~80% accurate for English text) but consistent enough for relative cost tracking and session-over-session comparison.

**What happens if I change models mid-session?**
Cost calculations update immediately. Historical tokens are not recalculated — only new events use the new model's pricing.

**Where is session history stored?**
In VS Code's `globalState` (persists across restarts). Up to 30 sessions are kept. Reset the extension or clear VS Code storage to wipe history.

---

## License

[MIT](LICENSE) — Nikolas Horvat
