#!/usr/bin/env node
'use strict';

// ─── Self-contained hook for UserPromptSubmit ───────────
// Reads stdin JSON, estimates tokens, scores prompt, writes /tmp/pulse-update.json
// Zero dependencies — all logic is inline.

var input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', function (chunk) { input += chunk; });
process.stdin.on('end', function () {
  try {
    var data = JSON.parse(input);
    var prompt = (data.prompt || data.content || '').toString();
    var sessionId = data.session_id || 'unknown';

    // ─── Inline token estimation ──────────────────────
    function estimateTokens(text) {
      if (!text) return 0;
      return Math.ceil(text.length / 4);
    }

    // ─── Inline scorer (ported from Cue) ──────────────

    function wordCount(text) {
      return text.trim().split(/\s+/).filter(Boolean).length;
    }

    function hasCodeBlock(text) {
      return /```[\s\S]*?```/.test(text) || /`[^`]+`/.test(text);
    }

    function countQuestionMarks(text) {
      return (text.match(/\?/g) || []).length;
    }

    var TASK_VERBS = [
      'fix', 'write', 'create', 'build', 'explain', 'debug', 'refactor',
      'implement', 'design', 'optimize', 'convert', 'translate', 'summarize',
      'analyze', 'review', 'compare', 'generate', 'update', 'add', 'remove',
      'delete', 'modify', 'change', 'improve', 'rewrite', 'test', 'deploy',
      'configure', 'set up', 'install', 'migrate', 'parse', 'extract',
      'calculate', 'compute', 'sort', 'filter', 'validate', 'check',
      'list', 'find', 'search', 'replace', 'merge', 'split', 'format',
      'define', 'describe', 'outline', 'draft', 'edit', 'proofread',
      'help me', 'show me', 'tell me', 'give me', 'make', 'how to',
      'how do i', 'how can i', 'what is', 'why does', 'why is'
    ];

    var DOMAIN_KEYWORDS = [
      'javascript', 'python', 'typescript', 'java', 'rust', 'go', 'ruby',
      'php', 'swift', 'kotlin', 'html', 'css', 'sql', 'react', 'vue',
      'angular', 'node', 'express', 'django', 'flask', 'spring', 'rails',
      'api', 'database', 'server', 'frontend', 'backend', 'function',
      'class', 'component', 'module', 'package', 'library', 'framework',
      'algorithm', 'data structure', 'regex', 'authentication', 'jwt',
      'oauth', 'docker', 'kubernetes', 'aws', 'gcp', 'azure', 'linux',
      'git', 'ci/cd', 'pipeline', 'webhook', 'endpoint', 'route',
      'middleware', 'controller', 'model', 'view', 'template', 'schema',
      'migration', 'query', 'index', 'cache', 'queue', 'worker',
      'essay', 'article', 'blog', 'email', 'letter', 'report', 'proposal',
      'presentation', 'resume', 'cover letter', 'script', 'poem', 'story',
      'code', 'program', 'app', 'application', 'website', 'page'
    ];

    var FOCUS_VERBS = [
      'fix', 'write', 'create', 'build', 'explain', 'debug', 'refactor',
      'implement', 'design', 'optimize', 'convert', 'translate', 'summarize',
      'analyze', 'review', 'compare', 'generate', 'update', 'add', 'remove',
      'delete', 'modify', 'change', 'improve', 'rewrite', 'test', 'deploy',
      'configure', 'install', 'migrate', 'parse', 'extract', 'calculate',
      'compute', 'sort', 'filter', 'validate', 'check', 'list', 'find',
      'search', 'replace', 'merge', 'split', 'format', 'define', 'describe',
      'outline', 'draft', 'edit', 'proofread', 'make', 'show', 'tell',
      'give', 'help'
    ];

    function scoreClarity(text) {
      var lower = text.toLowerCase();
      var words = wordCount(text);
      var score = 0;
      if (words <= 1) return 0;

      if (TASK_VERBS.some(function (v) { return lower.indexOf(v) !== -1; })) score += 1;
      if (DOMAIN_KEYWORDS.some(function (k) { return lower.indexOf(k) !== -1; })) score += 1;

      var hasId =
        /[a-zA-Z_]\w*\(\)/.test(text) ||
        /[a-zA-Z_]\w*\.[a-zA-Z_]\w*/.test(text) ||
        /\b\w+\.(js|ts|py|rb|go|rs|java|cpp|c|html|css|json|yaml|yml|toml|md|txt|sql|sh)\b/.test(lower) ||
        /\b(error|errno|code|status)\s*[:=]?\s*\d+/i.test(text) ||
        /\b[A-Z][a-z]+[A-Z]\w*/.test(text) ||
        /\b[A-Z]{2,}\b/.test(text);
      if (hasId) score += 1;

      var hasFail =
        /returns?\s+(wrong|incorrect|null|none|undefined|empty|false|0|error|nothing)/i.test(text) ||
        /returns?\s+\d{3}\b/.test(text) ||
        /\b[45]\d{2}\b/.test(text) ||
        /throws?\s+/i.test(text) ||
        /fails?\s+(to|when|with|on)/i.test(text) ||
        /doesn'?t\s+(work|return|compile|run|build|load|render|display|show|update)/i.test(text) ||
        /instead\s+of/i.test(text) ||
        /expected\s+.+\s+but\s+(got|received|returns)/i.test(text) ||
        /should\s+(return|be|output|display|show|produce|give)/i.test(text) ||
        /getting\s+(an?\s+)?error/i.test(text) ||
        /\b(on valid|on correct|when valid|when correct|even when|even though)\b/i.test(text) ||
        /broken|bug|issue|problem|crash/i.test(lower);
      if (hasFail) score += 1;

      var hasSupport =
        hasCodeBlock(text) ||
        /^[\s]*[\[{]/.test(text) ||
        /\b(here'?s?\s+(the|my)|attached|below|above|following)\b/i.test(text) ||
        /^(import|from|const|let|var|function|class|def|public|private)\s/m.test(text);
      if (hasSupport) score += 1;

      return Math.min(score, 5);
    }

    function scoreContext(text) {
      var lower = text.toLowerCase();
      var words = wordCount(text);
      var score = 0;
      if (words <= 3) return 0;

      var hasCode =
        hasCodeBlock(text) ||
        /^(import|from|const|let|var|function|class|def |public |private |protected |\s*if\s*\(|\s*for\s*\(|\s*while\s*\(|return\s)/m.test(text) ||
        /[{};]\s*$/.test(text) ||
        /=>\s*[{(]/.test(text);
      if (hasCode) score += 1;

      var hasErr =
        /error[:\s]/i.test(text) ||
        /exception/i.test(text) ||
        /traceback/i.test(lower) ||
        /stack\s*trace/i.test(text) ||
        /at\s+\w+\s+\(.+:\d+:\d+\)/.test(text) ||
        /File ".+", line \d+/.test(text) ||
        /\d{3}\s+(error|not found|unauthorized|forbidden|internal server)/i.test(text);
      if (hasErr) score += 1;

      var hasEx =
        /input[:\s]/i.test(text) ||
        /output[:\s]/i.test(text) ||
        /example[:\s]/i.test(text) ||
        /expected[:\s]/i.test(text) ||
        /result[:\s]/i.test(text) ||
        /returns?\s+/i.test(text) ||
        /given\s+/i.test(text) ||
        /when\s+I\s+(pass|give|send|provide|enter|type|input|run|call)/i.test(text) ||
        /should\s+(return|output|give|produce|result|be)/i.test(text);
      if (hasEx) score += 1;

      var hasBg =
        /I('m| am)\s+(using|running|working|building|trying|developing)/i.test(text) ||
        /version\s*[\d.]/i.test(text) ||
        /running\s+(on|in)\s/i.test(text) ||
        /environment/i.test(text) ||
        /OS|operating system|windows|mac|linux|ubuntu/i.test(text) ||
        /node\s*v?\d|python\s*\d|npm\s|pip\s|yarn\s/i.test(text) ||
        /project|codebase|repo|repository/i.test(lower) ||
        words >= 30;
      if (hasBg) score += 1;

      var hasTried =
        /I('ve| have)\s+(tried|attempted|tested|checked|looked|searched|debugged)/i.test(text) ||
        /already\s+(tried|done|checked|tested|attempted)/i.test(text) ||
        /so far/i.test(text) ||
        /what I('ve| have) done/i.test(text) ||
        /didn'?t\s+(work|help|fix|solve)/i.test(text) ||
        /still\s+(get|getting|see|seeing|have|having)/i.test(text);
      if (hasTried) score += 1;

      return Math.min(score, 5);
    }

    function scoreSpecificity(text) {
      var lower = text.toLowerCase();
      var words = wordCount(text);
      var score = 0;
      if (words <= 2) return 0;
      if (words >= 4) score += 1;

      var hasFormat =
        /\d+\s*(words?|lines?|sentences?|paragraphs?|pages?|characters?|tokens?|items?|steps?|points?|bullets?|examples?)/i.test(text) ||
        /\b(short|brief|concise|detailed|comprehensive|long|one-liner|single|summary|list|table|json|csv|markdown|bullet|numbered|outline)\b/i.test(lower) ||
        /\b(format|structure|template|layout|organize|arranged?)\b/i.test(lower);
      if (hasFormat) score += 1;

      var hasTone =
        /\b(for|aimed at|targeting|audience)\s+(beginners?|experts?|developers?|students?|children|kids|adults?|managers?|executives?|non-technical|technical|general|professionals?|seniors?|juniors?|team|clients?|customers?|users?|readers?)\b/i.test(text) ||
        /\b(tone|style|voice|register)\b/i.test(lower) ||
        /\b(formal|informal|casual|professional|conversational|friendly|technical|simple|plain|academic|humorous|serious|sarcastic|enthusiastic)\b/i.test(lower) ||
        /\b(ELI5|like I'?m?\s*\d|layman|plain english|non-technical)\b/i.test(text);
      if (hasTone) score += 1;

      var hasConst =
        /\b(don'?t|do not|avoid|without|exclude|skip|no |never|must|should|always|only|at least|at most|maximum|minimum|between|limit|restrict)\b/i.test(text) ||
        /\b(using|use|with|in)\s+(only|just|exclusively)\b/i.test(lower) ||
        /\b(prefer|prioritize|focus on|emphasize|include|make sure|ensure)\b/i.test(lower) ||
        /\bv?\d+\.\d+/i.test(text) ||
        /\b(expected|should)\s*:\s*/i.test(text);
      if (hasConst) score += 1;

      var cc = 0;
      if (hasFormat) cc++;
      if (hasTone) cc++;
      if (hasConst) cc++;
      if (/\b(end with|start with|begin with|conclude with|open with)\b/i.test(lower)) cc++;
      if (/\b(step by step|step-by-step|numbered|in order)\b/i.test(lower)) cc++;
      if (/\b(pros and cons|advantages|disadvantages|comparison|trade-?offs?)\b/i.test(lower)) cc++;
      if (cc >= 3) score += 1;

      return Math.min(score, 5);
    }

    function countDistinctRequests(text) {
      var lower = text.toLowerCase();
      var segments = lower.split(/[.!?;\n]+|\s*,\s+|\s+and\s+|\s+then\s+|\s+also\s+|\s+plus\s+|\s+but\s+/);
      var count = 0;
      segments.forEach(function (seg) {
        seg = seg.trim();
        if (seg.length === 0) return;
        var hasVerb = FOCUS_VERBS.some(function (v) {
          var idx = seg.indexOf(v);
          if (idx === -1) return false;
          var before = idx === 0 || /[\s"'(]/.test(seg[idx - 1]);
          var after = (idx + v.length) >= seg.length || /[\s"',.;:!?)]/.test(seg[idx + v.length]);
          return before && after;
        });
        if (hasVerb) count++;
      });
      return count;
    }

    function scoreFocus(text) {
      var words = wordCount(text);
      if (words <= 1) return 5;
      var requests = countDistinctRequests(text);
      var questions = countQuestionMarks(text);
      var taskCount = Math.max(requests, questions);
      if (taskCount <= 1) return 5;
      if (taskCount === 2) return 3;
      if (taskCount === 3) return 1;
      return 0;
    }

    function scoreRuleBased(text) {
      if (!text || text.trim().length === 0) {
        return { clarity: 0, context: 0, specificity: 0, focus: 0, total: 0, cueScore: 0 };
      }
      var t = text.trim();
      var clarity = scoreClarity(t);
      var context = scoreContext(t);
      var specificity = scoreSpecificity(t);
      var focus = scoreFocus(t);
      var total = clarity + context + specificity + focus;
      var cueScore = Math.round((total / 20) * 100);
      return { clarity: clarity, context: context, specificity: specificity, focus: focus, total: total, cueScore: cueScore };
    }

    // ─── Session detection ────────────────────────────
    var fs = require('fs');
    var SESSION_FILE = '/tmp/pulse-session-id.txt';
    var lastSessionId = '';
    try { lastSessionId = fs.readFileSync(SESSION_FILE, 'utf8').trim(); } catch (e) { /* first run */ }

    if (sessionId !== lastSessionId) {
      fs.writeFileSync(SESSION_FILE, sessionId);
      var startUpdate = JSON.stringify({
        type: 'session-start',
        sessionId: sessionId,
        timestamp: new Date().toISOString()
      });
      fs.appendFileSync('/tmp/pulse-updates.jsonl', startUpdate + '\n');
    }

    // ─── Write prompt update ──────────────────────────
    var tokens = estimateTokens(prompt);
    var score = scoreRuleBased(prompt);

    var update = JSON.stringify({
      type: 'prompt',
      tokens: tokens,
      score: score,
      sessionId: sessionId,
      timestamp: new Date().toISOString()
    });

    fs.appendFileSync('/tmp/pulse-updates.jsonl', update + '\n');
    process.exit(0);
  } catch (e) {
    process.exit(0);
  }
});
