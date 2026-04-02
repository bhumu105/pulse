#!/usr/bin/env node
'use strict';

// ─── Self-contained hook for PostToolUse ────────────────
// Reads stdin JSON, estimates tokens, extracts file path, writes /tmp/pulse-update.json
// Zero dependencies — all logic is inline.

var input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', function (chunk) { input += chunk; });
process.stdin.on('end', function () {
  try {
    var data = JSON.parse(input);
    var toolName = data.tool_name || 'unknown';
    var toolInput = data.tool_input || {};
    var toolResponse = data.tool_result || data.tool_response || '';
    var sessionId = data.session_id || 'unknown';

    // ─── Inline token estimation ──────────────────────
    function estimateTokens(text) {
      if (!text) return 0;
      return Math.ceil(String(text).length / 4);
    }

    // ─── Extract file path from tool input ────────────
    var filePath = null;
    var fileTools = ['Read', 'Write', 'Edit', 'Glob', 'Grep'];
    if (fileTools.indexOf(toolName) !== -1) {
      filePath = toolInput.file_path || toolInput.path || toolInput.filePath || null;
    }

    // ─── Estimate tokens from content ─────────────────
    var inputText = JSON.stringify(toolInput);
    var outputText = typeof toolResponse === 'string' ? toolResponse : JSON.stringify(toolResponse);
    var inputTokens = estimateTokens(inputText);
    var outputTokens = estimateTokens(outputText);

    // ─── Write update ─────────────────────────────────
    var fs = require('fs');
    var update = JSON.stringify({
      type: 'tool',
      tokens: inputTokens + outputTokens,
      inputTokens: inputTokens,
      outputTokens: outputTokens,
      toolName: toolName,
      filePath: filePath,
      sessionId: sessionId,
      timestamp: new Date().toISOString()
    });

    fs.appendFileSync('/tmp/pulse-updates.jsonl', update + '\n');
    process.exit(0);
  } catch (e) {
    process.exit(0);
  }
});
