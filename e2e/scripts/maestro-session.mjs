#!/usr/bin/env node
// One long-lived Maestro session for a whole E2E script, instead of a fresh
// `maestro test` per flow.
//
// Every `maestro test` starts a JVM and reconnects to the device: 13–30 s on
// the Android emulator and 9–21 s on the iOS simulator before the first
// command runs, on every step. `maestro mcp` (Maestro's MCP server, stdio
// JSON-RPC) keeps its device connections open between `run` calls: after the
// first call per device, a flow starts in well under a second.
//
//   node maestro-session.mjs serve --port-file F --workdir D [--parent PID]
//     Starts `maestro mcp` and an HTTP server on 127.0.0.1 (a free port,
//     written to F). Exits when PID (the calling script) is gone.
//   node maestro-session.mjs run --port-file F --device ID --out DIR [-e K=V ...] flow.yaml
//     Runs one flow in that session and prints a short log; exit code 0/1.
//     Screenshots the flow takes (takeScreenshot) land in DIR; on a failure
//     it also saves the screen (failure.jpg) and the view hierarchy.
//
// lib-multi.sh's maestro_run wraps both (E2E_MAESTRO=cli goes back to one
// `maestro test` per flow, with Maestro's full command log).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const args = process.argv.slice(2);
const mode = args.shift();
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

if (mode === 'serve') serve();
else if (mode === 'run') runClient();
else {
  console.error('usage: maestro-session.mjs serve|run ...');
  process.exit(2);
}

// ---- server ----------------------------------------------------------------
function serve() {
  const portFile = opt('port-file');
  const workdir = path.resolve(opt('workdir'));
  const parent = Number(opt('parent') || 0);
  fs.mkdirSync(workdir, { recursive: true });
  const STEP_TIMEOUT_MS = Number(process.env.E2E_STEP_TIMEOUT_S || 900) * 1000;
  const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);

  let mcp = null; // { proc, pending: Map<id, {resolve, reject}>, nextId, ready }

  function startMcp() {
    const proc = spawn('maestro', ['mcp', '--no-viewer', `--working-dir=${workdir}`], {
      cwd: workdir,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true, // own process group, so stop() takes the JVM with it
      env: { ...process.env, MAESTRO_CLI_NO_ANALYTICS: '1', MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: 'true' },
    });
    const m = { proc, pending: new Map(), nextId: 1 };
    let buf = '';
    proc.stdout.on('data', (d) => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('{')) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        const p = m.pending.get(msg.id);
        if (p) { m.pending.delete(msg.id); p.resolve(msg); }
      }
    });
    proc.stderr.on('data', (d) => process.stdout.write(`[mcp] ${d}`));
    proc.on('exit', (code, sig) => {
      log(`maestro mcp exited (${code ?? sig})`);
      for (const p of m.pending.values()) p.reject(new Error(`maestro mcp exited (${code ?? sig})`));
      m.pending.clear();
      if (mcp === m) mcp = null;
    });
    m.send = (method, params, notify = false) => {
      const msg = { jsonrpc: '2.0', method, ...(params ? { params } : {}) };
      if (notify) { proc.stdin.write(JSON.stringify(msg) + '\n'); return Promise.resolve(); }
      const id = m.nextId++;
      msg.id = id;
      return new Promise((resolve, reject) => {
        m.pending.set(id, { resolve, reject });
        proc.stdin.write(JSON.stringify(msg) + '\n');
      });
    };
    m.ready = (async () => {
      await m.send('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'jewelchat-e2e', version: '1' } });
      await m.send('notifications/initialized', null, true);
    })();
    mcp = m;
    log(`maestro mcp started (pid ${proc.pid})`);
    return m;
  }

  function stopMcp() {
    if (!mcp) return;
    const pid = mcp.proc.pid;
    mcp = null;
    try { process.kill(-pid, 'SIGKILL'); } catch {}
  }

  async function tool(name, argsObj, timeoutMs) {
    const m = mcp || startMcp();
    await m.ready;
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer from maestro in ${timeoutMs / 1000}s`)), timeoutMs);
    });
    try {
      const res = await Promise.race([m.send('tools/call', { name, arguments: argsObj }), timeout]);
      return res;
    } catch (e) {
      stopMcp(); // stuck or dead: the next call starts a fresh one
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  const textOf = (res) => (res?.result?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  const isConnectionError = (s) => /UNAVAILABLE|Connection refused|ConnectException|io exception|Unable to connect|not connected|no device/i.test(s || '');

  const pngs = () => fs.readdirSync(workdir).filter((f) => /\.(png|jpe?g)$/i.test(f));

  async function runFlow({ device, flow, env, outDir }) {
    fs.mkdirSync(outDir, { recursive: true });
    for (const f of pngs()) fs.rmSync(path.join(workdir, f), { force: true });
    const started = Date.now();
    let attempt = 0;
    let parsed, raw, error;
    for (;;) {
      attempt++;
      error = undefined; parsed = undefined; raw = '';
      try {
        const res = await tool('run', { device_id: device, files: [flow], env }, STEP_TIMEOUT_MS);
        raw = textOf(res);
        try { parsed = JSON.parse(raw); } catch { parsed = undefined; }
        if (res.error) error = res.error.message || JSON.stringify(res.error);
        else if (!parsed?.success) error = parsed?.results?.map((r) => r.error).filter(Boolean).join('; ') || raw || 'flow failed';
      } catch (e) {
        error = e.message;
      }
      // A dropped device connection fails before the flow's first command:
      // reconnect and run it once more. Anything else is a real failure.
      if (error && attempt === 1 && isConnectionError(error) && Date.now() - started < 60_000) {
        log(`connection error on ${device}, restarting maestro mcp: ${error}`);
        stopMcp();
        continue;
      }
      break;
    }
    for (const f of pngs()) fs.renameSync(path.join(workdir, f), path.join(outDir, f));
    if (error) {
      try {
        const shot = await tool('take_screenshot', { device_id: device }, 60_000);
        const img = (shot?.result?.content || []).find((c) => c.type === 'image');
        if (img) fs.writeFileSync(path.join(outDir, 'failure.jpg'), Buffer.from(img.data, 'base64'));
      } catch (e) { log(`failure screenshot: ${e.message}`); }
      try {
        const h = await tool('inspect_screen', { device_id: device }, 60_000);
        fs.writeFileSync(path.join(outDir, 'failure-hierarchy.txt'), textOf(h));
      } catch (e) { log(`failure hierarchy: ${e.message}`); }
    }
    return { ok: !error, error, seconds: (Date.now() - started) / 1000, attempts: attempt, result: parsed ?? raw };
  }

  // One flow at a time: a script drives its devices in order.
  let chain = Promise.resolve();
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/run') { res.writeHead(404).end(); return; }
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      let job;
      try { job = JSON.parse(body); } catch { res.writeHead(400).end('bad json'); return; }
      chain = chain.then(async () => {
        log(`run ${path.basename(job.flow)} on ${job.device}`);
        const out = await runFlow(job).catch((e) => ({ ok: false, error: e.message, seconds: 0 }));
        log(`  ${out.ok ? 'ok' : 'FAILED'} in ${out.seconds.toFixed(1)}s${out.error ? `: ${out.error}` : ''}`);
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
      });
    });
  });
  // Requests can legitimately take many minutes.
  server.requestTimeout = 0;
  server.headersTimeout = 0;
  server.listen(0, '127.0.0.1', () => {
    fs.writeFileSync(portFile, String(server.address().port));
    log(`listening on ${server.address().port}`);
  });

  const shutdown = () => { stopMcp(); try { fs.rmSync(portFile, { force: true }); } catch {} process.exit(0); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  if (parent) {
    setInterval(() => {
      try { process.kill(parent, 0); } catch { log(`parent ${parent} gone`); shutdown(); }
    }, 2000).unref();
  }
}

// ---- client ------------------------------------------------------------------
function runClient() {
  const portFile = opt('port-file');
  const device = opt('device');
  const outDir = path.resolve(opt('out'));
  const env = {};
  let flow;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--port-file' || a === '--device' || a === '--out') { i++; continue; }
    if (a === '-e') { const kv = args[++i]; const eq = kv.indexOf('='); env[kv.slice(0, eq)] = kv.slice(eq + 1); continue; }
    flow = path.resolve(a);
  }
  const port = Number(fs.readFileSync(portFile, 'utf8'));
  const body = JSON.stringify({ device, flow, env, outDir });
  console.log(`flow: ${flow}\ndevice: ${device}\nenv: ${JSON.stringify(env)}`);
  const req = http.request({ host: '127.0.0.1', port, path: '/run', method: 'POST', headers: { 'content-type': 'application/json' }, timeout: 0 }, (res) => {
    let s = '';
    res.on('data', (d) => (s += d));
    res.on('end', () => {
      let out;
      try { out = JSON.parse(s); } catch { console.log(`FAILED: bad answer from maestro-session: ${s}`); process.exit(1); }
      // The error line comes first: run-platform.sh notes the first FAILED line.
      if (out.error) console.log(`FAILED: ${out.error}`);
      console.log(`${out.ok ? 'passed' : 'failed'} in ${out.seconds.toFixed(1)}s${out.attempts > 1 ? ' (after a reconnect)' : ''}`);
      console.log(`result: ${typeof out.result === 'string' ? out.result : JSON.stringify(out.result)}`);
      process.exit(out.ok ? 0 : 1);
    });
  });
  req.on('error', (e) => { console.log(`FAILED: maestro-session not reachable: ${e.message}`); process.exit(1); });
  req.end(body);
}
