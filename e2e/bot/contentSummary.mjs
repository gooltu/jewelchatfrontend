#!/usr/bin/env node
// One line saying which random messages a case used, for the runner's output
// and the report note of a failed case:
//
//   node e2e/bot/contentSummary.mjs <case>/content.json
//   -> content seed 123: 20 messages: 6 line, 4 lines, 3 long (2 collapsed), 1 sticker; 5 with emoji
//
// content.json is the bot server's GET /content-log for the case (see
// contentRoutes.mjs). Prints nothing when the case used no random content.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export function summarize(log) {
  const entries = log?.entries ?? [];
  if (!entries.length) return '';
  const counts = new Map();
  for (const e of entries) counts.set(e.bucket, (counts.get(e.bucket) ?? 0) + 1);
  const collapsed = entries.filter((e) => e.collapses).length;
  const emoji = entries.filter((e) => e.emoji).length;
  const parts = [...counts].map(([bucket, n]) => `${n} ${bucket}${bucket === 'long' && collapsed ? ` (${collapsed} collapsed)` : ''}`);
  return `content seed ${log.seed}: ${entries.length} message${entries.length === 1 ? '' : 's'}: ${parts.join(', ')}${emoji ? `; ${emoji} with emoji` : ''}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2];
  if (!file) {
    console.error('usage: contentSummary.mjs <content.json>');
    process.exit(2);
  }
  const line = summarize(JSON.parse(fs.readFileSync(file, 'utf8')));
  if (line) console.log(line);
}
