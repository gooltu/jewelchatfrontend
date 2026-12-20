import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { AVATAR_SHAPES, crc32, makeAvatarPng } from './avatars.mjs';

/** Splits a PNG into its chunks, checking each CRC. */
function chunks(png) {
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const out = [];
  for (let at = 8; at < png.length; ) {
    const len = png.readUInt32BE(at);
    const type = png.subarray(at + 4, at + 8).toString('ascii');
    const data = png.subarray(at + 8, at + 8 + len);
    assert.equal(png.readUInt32BE(at + 8 + len), crc32(png.subarray(at + 4, at + 8 + len)), `${type} CRC`);
    out.push({ type, data });
    at += 12 + len;
  }
  return out;
}

test('makes a valid RGB PNG of the asked size', () => {
  const png = makeAvatarPng({ seed: 1, size: 64, noise: 8 });
  const parts = chunks(png);
  assert.deepEqual(parts.map((c) => c.type), ['IHDR', 'IDAT', 'IEND']);
  const ihdr = parts[0].data;
  assert.equal(ihdr.readUInt32BE(0), 64);
  assert.equal(ihdr.readUInt32BE(4), 64);
  assert.equal(ihdr[8], 8);
  assert.equal(ihdr[9], 2);
  assert.equal(inflateSync(parts[1].data).length, 64 * (64 * 3 + 1));
});

test('is deterministic per seed and differs between seeds', () => {
  assert.ok(makeAvatarPng({ seed: 5, size: 32 }).equals(makeAvatarPng({ seed: 5, size: 32 })));
  assert.ok(!makeAvatarPng({ seed: 5, size: 32 }).equals(makeAvatarPng({ seed: 6, size: 32 })));
});

test('shapes span small to large files', () => {
  const sizes = AVATAR_SHAPES.map((shape) => makeAvatarPng({ seed: 9, ...shape }).length);
  assert.ok(sizes[0] < 20_000, `small: ${sizes[0]}`);
  assert.ok(sizes[2] > 500_000 && sizes[2] < 1_200_000, `large: ${sizes[2]}`);
  assert.ok(sizes[0] < sizes[1] && sizes[1] < sizes[2], sizes.join(' < '));
});
