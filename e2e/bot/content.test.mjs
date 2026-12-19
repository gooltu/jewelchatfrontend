// node --test e2e/bot/content.test.mjs   (plain Node test runner; no app code involved)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generate,
  generateMany,
  hasMarker,
  markerIndex,
  markerPattern,
  markerAnywhere,
  makeMarker,
  parseSeed,
  resolveSizes,
  TEXT_BUCKETS,
  MEDIA_KINDS,
  COLLAPSE_CHARS,
  COLLAPSE_LINES,
} from './content.mjs';

const MEDIA = {
  sticker: [{ fullUri: 'https://example.test/s1.gif', previewUri: 'https://example.test/s1.webp' }],
  gif: [{ fullUri: 'https://example.test/g1.gif', previewUri: 'https://example.test/g1.webp' }],
};

/** Maestro's (Java) regexes are close enough to JS for these patterns once the
 * inline flag group is turned into a JS flag. */
function maestroMatches(pattern, text) {
  const m = /^\(\?([a-z]+)\)/.exec(pattern);
  const flags = m ? m[1] : '';
  const src = m ? pattern.slice(m[0].length) : pattern;
  return new RegExp(`^(?:${src})$`, flags.replace(/[^is]/g, '')).test(text);
}

test('same seed + label + index gives the same message, whatever the run id', () => {
  for (let i = 1; i <= 50; i += 1) {
    const a = generate({ seed: 42, label: 'Burst', runId: '111', index: i, media: MEDIA });
    const b = generate({ seed: 42, label: 'Burst', runId: '999', index: i, media: MEDIA });
    assert.equal(a.bucket, b.bucket);
    assert.equal(a.text.replace('111', '999'), b.text);
  }
});

test('a different seed gives different content', () => {
  const a = generateMany({ seed: 1, label: 'X', runId: '1', count: 20 }).map((m) => m.text).join('|');
  const b = generateMany({ seed: 2, label: 'X', runId: '1', count: 20 }).map((m) => m.text).join('|');
  assert.notEqual(a, b);
});

test('every bucket and kind is reachable', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 400; seed += 1) seen.add(generate({ seed, label: 'R', runId: '1', index: 1, media: MEDIA }).bucket);
  assert.deepEqual([...seen].sort(), [...TEXT_BUCKETS, ...MEDIA_KINDS].sort());
  const mixed = Array.from({ length: 400 }, (_, s) => generate({ seed: s, label: 'R', runId: '1', index: 1 }));
  assert.ok(mixed.some((m) => m.emoji && m.bucket !== 'emoji'), 'emoji mixed into text');
  assert.ok(mixed.some((m) => m.collapses), 'some collapse behind Show more');
});

test('every text message starts with its marker, followed by a non-digit', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    for (const typed of [false, true]) {
      const m = generate({ seed, label: 'Pick', runId: '1734', index: 1, typed });
      assert.ok(m.text.startsWith(`${m.marker} `) || m.text.startsWith(`${m.marker}\n`), m.text.slice(0, 30));
      assert.ok(maestroMatches(m.pattern, m.text), `pattern ${m.pattern} vs ${m.text.slice(0, 40)}`);
      assert.ok(maestroMatches(m.anywhere, `You: ${m.text}`));
      assert.ok(hasMarker(m.text, m.marker));
      assert.equal(markerIndex(m.text, 'Pick', '1734'), 1);
    }
  }
});

test('media messages carry the app placeholder body and a URL', () => {
  const all = Array.from({ length: 300 }, (_, s) => generate({ seed: s, label: 'M', runId: '1', index: 2, media: MEDIA }));
  const st = all.find((m) => m.kind === 'sticker');
  const gif = all.find((m) => m.kind === 'gif');
  assert.equal(st.text, 'Sticker');
  assert.equal(st.media.msgtype, 1);
  assert.equal(gif.text, 'GIF');
  assert.equal(gif.media.msgtype, 2);
  assert.equal(st.marker, 'M 1-2');
  // No media without a URL list, nor for typed text.
  for (let s = 0; s < 300; s += 1) {
    assert.equal(generate({ seed: s, label: 'M', runId: '1', index: 2 }).kind, 'text');
    assert.equal(generate({ seed: s, label: 'M', runId: '1', index: 2, media: MEDIA, typed: true }).kind, 'text');
  }
});

test('markers 1 and 10 never match each other', () => {
  const one = makeMarker('Burst', '5', 1);
  const ten = generate({ seed: 3, label: 'Burst', runId: '5', index: 10 });
  assert.ok(!maestroMatches(markerPattern(one), ten.text));
  assert.ok(!maestroMatches(markerAnywhere(one), ten.text));
  assert.ok(!hasMarker(ten.text, one));
  assert.equal(markerIndex(ten.text, 'Burst', '5'), 10);
});

test('typed text is printable ASCII on one line', () => {
  for (let seed = 1; seed <= 500; seed += 1) {
    const m = generate({ seed, label: 'Typed', runId: '1', index: 1, typed: true, sizes: 'all' });
    assert.match(m.text, /^[\x20-\x7e]+$/);
    assert.ok(!/ {2}/.test(m.text), 'no double space (iOS turns it into ". ")');
    assert.ok(m.length < 1000);
  }
});

test('sizes restrict the buckets; fit never collapses', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const m = generate({ seed, label: 'F', runId: '1', index: 1, sizes: 'fit', media: MEDIA });
    assert.ok(['word', 'line', 'lines', 'emoji', 'sticker', 'gif'].includes(m.bucket), m.bucket);
    assert.ok(!m.collapses);
    assert.ok(m.lines <= 1 && m.length <= 320);
  }
  assert.deepEqual(resolveSizes('compact,long'), ['word', 'line', 'emoji', 'long']);
  assert.throws(() => resolveSizes('huge'));
});

test('long messages pass the collapse threshold', () => {
  for (let seed = 1; seed <= 100; seed += 1) {
    for (const typed of [false, true]) {
      const m = generate({ seed, label: 'L', runId: '1', index: 1, sizes: 'long', typed });
      assert.ok(m.length > COLLAPSE_CHARS || m.lines > COLLAPSE_LINES, `${m.length}ch`);
      assert.ok(m.collapses);
    }
  }
});

test('generateMany: indexes, and the tail uses its own sizes without media', () => {
  const msgs = generateMany({ seed: 9, label: 'B', runId: '7', count: 20, tailCount: 3, tailSizes: 'compact', tailMedia: false, media: MEDIA });
  assert.deepEqual(msgs.map((m) => markerIndex(m.marker + ' ', 'B', '7')), Array.from({ length: 20 }, (_, i) => i + 1));
  for (const m of msgs.slice(17)) assert.ok(['word', 'line', 'emoji'].includes(m.bucket));
});

test('seed parsing', () => {
  assert.equal(parseSeed(''), null);
  assert.equal(parseSeed(undefined), null);
  assert.equal(parseSeed('1234'), 1234);
  assert.equal(typeof parseSeed('failure-on-tuesday'), 'number');
  assert.throws(() => makeMarker('Bad (label)', '1', 1));
});

test('contentSummary: one line per case, empty when no content', async () => {
  const { summarize } = await import('./contentSummary.mjs');
  assert.equal(summarize({ seed: 1, entries: [] }), '');
  const entries = generateMany({ seed: 5, label: 'S', runId: '1', count: 30, media: MEDIA }).map((m) => ({ ...m }));
  const line = summarize({ seed: 5, entries });
  assert.match(line, /^content seed 5: 30 messages: /);
});
