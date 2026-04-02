#!/usr/bin/env node
'use strict';

// ─── Self-contained hook for session start ──────────────
// Writes session-start event to /tmp/pulse-update.json
// Zero dependencies.

var input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', function (chunk) { input += chunk; });
process.stdin.on('end', function () {
  try {
    var data = JSON.parse(input);
    var sessionId = data.session_id || 'unknown';

    var fs = require('fs');
    var update = JSON.stringify({
      type: 'session-start',
      sessionId: sessionId,
      timestamp: new Date().toISOString()
    });

    fs.appendFileSync('/tmp/pulse-updates.jsonl', update + '\n');
    process.exit(0);
  } catch (e) {
    process.exit(0);
  }
});
