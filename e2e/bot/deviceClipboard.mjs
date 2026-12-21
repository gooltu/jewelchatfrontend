// Puts text on a test device's own clipboard, so a flow can paste it instead
// of typing it (e2e/maestro/subflows/paste-text.yaml). Maestro's `pasteText`
// can't do this: it just types the text it was given with `setClipboard`.
//
// - Android emulator (`emulator-<port>`): the emulator's gRPC control server
//   (EmulatorController.setClipboard, the call Android Studio's clipboard
//   sharing uses). Its port and token are in the emulator's
//   avd/running/pid_*.ini. Spoken over Node's http2, so no gRPC dependency.
// - iOS simulator (a UDID): `xcrun simctl pbcopy`, with a UTF-8 locale (without
//   one it reads stdin as MacRoman and garbles "é" and emoji).
// - Anything else (a physical phone): { ok: false }, and the flow types.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http2 from 'node:http2';
import { spawn } from 'node:child_process';

const RUNNING_DIRS = [
  path.join(os.homedir(), 'Library/Caches/TemporaryItems/avd/running'), // macOS
  path.join(process.env.XDG_RUNTIME_DIR || '/nonexistent', 'avd/running'), // Linux
  path.join(os.tmpdir(), 'avd/running'),
];

function emulatorGrpc(consolePort) {
  for (const dir of RUNNING_DIRS) {
    let files;
    try {
      files = fs.readdirSync(dir).filter((f) => /^pid_\d+\.ini$/.test(f));
    } catch {
      continue;
    }
    for (const f of files) {
      const ini = Object.fromEntries(
        fs
          .readFileSync(path.join(dir, f), 'utf8')
          .split('\n')
          .map((l) => l.match(/^([^=]+)=(.*)$/))
          .filter(Boolean)
          .map((m) => [m[1].trim(), m[2].trim()]),
      );
      if (ini['port.serial'] === String(consolePort) && ini['grpc.port']) {
        return { port: ini['grpc.port'], token: ini['grpc.token'] };
      }
    }
  }
  return null;
}

function varint(n) {
  const out = [];
  while (n > 127) {
    out.push((n & 127) | 128);
    n >>>= 7;
  }
  out.push(n);
  return Buffer.from(out);
}

function grpcSetClipboard({ port, token }, text) {
  // ClipData { string text = 1; } in a gRPC frame (no compression, 4-byte length).
  const utf8 = Buffer.from(text, 'utf8');
  const msg = Buffer.concat([Buffer.from([0x0a]), varint(utf8.length), utf8]);
  const frame = Buffer.concat([Buffer.from([0, 0, 0, 0, 0]), msg]);
  frame.writeUInt32BE(msg.length, 1);
  return new Promise((resolve, reject) => {
    const client = http2.connect(`http://127.0.0.1:${port}`);
    client.on('error', reject);
    const headers = {
      ':method': 'POST',
      ':path': '/android.emulation.control.EmulatorController/setClipboard',
      'content-type': 'application/grpc',
      te: 'trailers',
    };
    if (token) headers.authorization = `Bearer ${token}`;
    const req = client.request(headers);
    let status = null;
    let message = '';
    const take = (h) => {
      if (h['grpc-status'] !== undefined) {
        status = String(h['grpc-status']);
        message = h['grpc-message'] || '';
      }
    };
    req.on('response', take);
    req.on('trailers', take);
    req.on('data', () => {});
    req.on('error', reject);
    req.on('end', () => {
      client.close();
      status === '0' ? resolve() : reject(new Error(`emulator setClipboard: grpc-status ${status} ${message}`));
    });
    req.setTimeout(5000, () => req.close(http2.constants.NGHTTP2_CANCEL));
    req.end(frame);
  });
}

function simctlPbcopy(udid, text) {
  return new Promise((resolve, reject) => {
    const p = spawn('xcrun', ['simctl', 'pbcopy', udid], {
      env: { ...process.env, LC_ALL: 'en_US.UTF-8', LANG: 'en_US.UTF-8' },
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`simctl pbcopy exited ${code}: ${err.trim()}`))));
    p.stdin.end(text, 'utf8');
  });
}

/** -> { ok: true, via } once the device's clipboard holds `text`, or { ok: false, reason }. */
export async function setDeviceClipboard(device, text) {
  const emu = /^emulator-(\d+)$/.exec(device || '');
  if (emu) {
    const grpc = emulatorGrpc(emu[1]);
    if (!grpc) return { ok: false, reason: `no gRPC port found for ${device}` };
    await grpcSetClipboard(grpc, text);
    return { ok: true, via: 'emulator-grpc' };
  }
  if (/^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i.test(device || '')) {
    try {
      await simctlPbcopy(device, text);
      return { ok: true, via: 'simctl' };
    } catch (e) {
      return { ok: false, reason: e.message }; // a physical iPhone's UDID, say
    }
  }
  return { ok: false, reason: `can't set the clipboard of ${device || '(no device)'}` };
}
