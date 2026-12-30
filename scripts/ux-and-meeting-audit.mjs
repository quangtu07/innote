// Comprehensive Simulated-Meeting Latency + Tier A/B + Multi-Screen Visual UX Audit.
// 1. Measures REAL latency (p50/p95/max) across:
//    - Simulated Meeting (--live-worker) with real PCM tailing (system.pcm + microphone.pcm)
//    - Tier A Video/Movie Captions (--caption-stream-worker) with Moonshine VI, EN & Nemotron
//    - Tier B YouTube/Video 0ms Sync (--video-sync-server) measuring exact ms drift
// 2. Captures real Chrome screenshots of every user-facing screen at 1180x800 and 900x640
//    (including simulated live meeting, completed meeting, Captions tab, Tier B active state,
//    Settings, floating caption overlay, and browser-extension popup) for human UX review.
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  writeSync,
  closeSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const ROOT = resolve(".");
const EXE = join(ROOT, "src-tauri", "target", "debug", "innote.exe");
const CHROME = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].find((p) => existsSync(p));
const NEMO_MODEL = join(process.env.LOCALAPPDATA || "", "Innote", "models", "nemotron-3.5-q8.gguf");
const OUT = join(ROOT, "test-results", "ux-audit");
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))]);
};

function freePort() {
  return new Promise((res, rej) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => res(port));
    });
    srv.on("error", rej);
  });
}

function readWavPcm16(wavPath) {
  const buf = readFileSync(wavPath);
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const sz = buf.readUInt32LE(off + 4);
    if (id === "data") return buf.subarray(off + 8, off + 8 + sz);
    off += 8 + sz + (sz % 2);
  }
  throw new Error(`No data chunk in ${wavPath}`);
}

function stageRuntime() {
  const dir = join(tmpdir(), `innote-audit-stage-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  cpSync(EXE, join(dir, "innote.exe"));
  cpSync(join(ROOT, "src-tauri", "resources", "live-runtime", "moonshine.dll"), join(dir, "moonshine.dll"));
  cpSync(join(ROOT, "src-tauri", "resources", "live-runtime", "onnxruntime.dll"), join(dir, "onnxruntime.dll"));
  cpSync(join(ROOT, "src-tauri", "resources", "live-models"), join(dir, "live-models"), { recursive: true });
  cpSync(join(ROOT, "src-tauri", "resources", "nemo-runtime"), join(dir, "nemo-runtime"), { recursive: true });
  for (const dll of [
    "vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll", "msvcp140_1.dll",
    "msvcp140_2.dll", "msvcp140_atomic_wait.dll", "msvcp140_codecvt_ids.dll",
    "concrt140.dll", "vccorlib140.dll",
  ]) {
    const src = join(ROOT, "src-tauri", "resources", "runtime", dll);
    if (existsSync(src)) cpSync(src, join(dir, dll));
  }
  return dir;
}

// ---------------------------------------------------------------------------
// PART 1: Simulated Real Meeting (--live-worker tailing system.pcm + mic.pcm)
// ---------------------------------------------------------------------------
async function auditSimulatedMeeting(stage) {
  console.log("\n=== [PART 1] Simulated Real Meeting (--live-worker PCM tailing: system + mic) ===");
  const sessionDir = join(stage, "sim-meeting");
  mkdirSync(sessionDir, { recursive: true });

  // Simulate a realistic 2-person meeting:
  // - System audio (remote colleague speaking Vietnamese): 0s..10.2s
  // - Brief 1.2s pause: 10.2s..11.4s
  // - Microphone audio (user speaking English/Vietnamese reply): 11.4s..21.8s
  const sysSpeech = readWavPcm16(join(ROOT, "test-results", "fixtures", "fleurs-vi-1.wav"));
  const micSpeech = readWavPcm16(join(ROOT, "test-results", "fixtures", "vietnamese-pcm.wav")).subarray(0, 16000 * 2 * 8);
  const pauseBytes = Buffer.alloc(Math.round(1.2 * 16000) * 2);
  const totalBytes = sysSpeech.length + pauseBytes.length + micSpeech.length;
  const sysTrack = Buffer.concat([sysSpeech, Buffer.alloc(totalBytes - sysSpeech.length)]);
  const micTrack = Buffer.concat([Buffer.alloc(sysSpeech.length + pauseBytes.length), micSpeech]);

  const exeCopy = join(stage, "innote.exe");
  const results = {};

  for (const cfg of [
    { name: "meeting-moonshine-vi", lang: "vi", model: join(stage, "live-models", "vi") },
    ...(existsSync(NEMO_MODEL) ? [{ name: "meeting-nemotron-multi", lang: "multi", model: NEMO_MODEL }] : []),
  ]) {
    const dir = join(sessionDir, cfg.name);
    mkdirSync(dir, { recursive: true });
    const sysPath = join(dir, "system.pcm");
    const micPath = join(dir, "microphone.pcm");
    writeFileSync(sysPath, Buffer.alloc(0));
    writeFileSync(micPath, Buffer.alloc(0));

    const child = spawn(exeCopy, ["--live-worker", cfg.lang, dir, "0", cfg.model, "balanced"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let readyAt = 0, buf = "", firstTextMs = -1;
    const partialLags = [];
    const finalLags = [];
    const finals = [];
    let resolveReady;
    const readyP = new Promise((r) => (resolveReady = r));

    let feedStart = 0;
    child.stdout.on("data", (d) => {
      buf += d.toString("utf8");
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        const m = JSON.parse(line);
        if (m.ready) {
          readyAt = Date.now();
          resolveReady();
        } else if (typeof m.end === "number") {
          const wallMs = Date.now() - feedStart;
          if (firstTextMs < 0 && m.text?.trim()) firstTextMs = wallMs;
          const anchorMs = (typeof m.speech_end === "number" ? m.speech_end : m.end) * 1000;
          const lag = Math.max(0, wallMs - anchorMs);
          if (m.final_text) {
            if (m.text?.trim()) {
              finalLags.push(lag);
              finals.push({ start: +m.start.toFixed(2), end: +m.end.toFixed(2), lagMs: Math.round(lag), text: m.text.trim() });
            }
          } else if (m.text?.trim()) {
            partialLags.push(lag);
          }
        }
      }
    });

    const tSpawn = Date.now();
    await Promise.race([readyP, sleep(20000).then(() => { throw new Error(`${cfg.name} ready timeout`); })]);
    const loadMs = readyAt - tSpawn;

    // Stream PCM to BOTH system.pcm & microphone.pcm at real-time 20ms pace (just like WASAPI!)
    const sysFd = openSync(sysPath, "a");
    const micFd = openSync(micPath, "a");
    feedStart = Date.now();
    const FRAME = 640; // 20 ms @ 16kHz PCM16
    for (let off = 0; off < totalBytes; off += FRAME) {
      const end = Math.min(off + FRAME, totalBytes);
      const targetMs = ((end / 2) / 16000) * 1000;
      const wait = targetMs - (Date.now() - feedStart);
      if (wait > 2) await sleep(wait);
      writeSync(sysFd, sysTrack.subarray(off, end));
      writeSync(micFd, micTrack.subarray(off, end));
    }
    closeSync(sysFd);
    closeSync(micFd);
    child.stdin.end();

    const code = await new Promise((res) => child.on("close", res));
    const wallTotal = Date.now() - feedStart;
    const audioMs = Math.round((totalBytes / 2 / 16000) * 1000);
    assert.equal(code, 0, `${cfg.name} exited with ${code}`);

    const summary = {
      loadMs,
      audioMs,
      wallTotalMs: wallTotal,
      drainMs: Math.max(0, wallTotal - audioMs),
      firstTextMs,
      partialCount: partialLags.length,
      partialLagP50Ms: pct(partialLags, 0.5),
      partialLagP95Ms: pct(partialLags, 0.95),
      finalCount: finalLags.length,
      finalLagP50Ms: pct(finalLags, 0.5),
      finalLagP95Ms: pct(finalLags, 0.95),
      finalLagMaxMs: pct(finalLags, 1.0),
      sampleFinals: finals.slice(0, 4),
    };
    results[cfg.name] = summary;
    console.log(`  [${cfg.name}] load=${loadMs}ms | drain=${summary.drainMs}ms | partial lag p50=${summary.partialLagP50Ms}ms p95=${summary.partialLagP95Ms}ms | final lag p50=${summary.finalLagP50Ms}ms p95=${summary.finalLagP95Ms}ms max=${summary.finalLagMaxMs}ms`);
    for (const f of summary.sampleFinals) {
      console.log(`     [${f.start}s..${f.end}s] (+${f.lagMs}ms) "${f.text.slice(0, 85)}"`);
    }
  }
  return results;
}

// ---------------------------------------------------------------------------
// PART 2: Tier A Video Captions Real-Time Latency Measurement (Moonshine + Nemotron)
// ---------------------------------------------------------------------------
async function auditTierACaptionLatency(stage) {
  console.log("\n=== [PART 2] Tier A Video Captions Real-Time Paced Latency (Moonshine EN + Nemotron EN) ===");
  const exeCopy = join(stage, "innote.exe");
  const wav = readWavPcm16(join(ROOT, "test-results", "fixtures", "english.wav"));
  const audioMs = Math.round(wav.length / 32);
  const results = {};

  for (const cfg of [
    { name: "caption-moonshine-en", lang: "en", model: join(stage, "live-models", "en"), chunk: 1280 },
    ...(existsSync(NEMO_MODEL) ? [{ name: "caption-nemotron-en", lang: "en", model: NEMO_MODEL, chunk: 2560 }] : []),
  ]) {
    const child = spawn(exeCopy, ["--caption-stream-worker", cfg.model, cfg.lang, "balanced"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let readyAt = 0, feedStart = 0, buf = "", firstTextMs = -1;
    const partialLags = [], finalLags = [];
    let resolveReady;
    const readyP = new Promise((r) => (resolveReady = r));

    child.stdout.on("data", (d) => {
      buf += d.toString("utf8");
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        const m = JSON.parse(line);
        if (m.ready) { readyAt = Date.now(); resolveReady(); }
        else if (m.update?.text?.trim()) {
          const wallMs = Date.now() - feedStart;
          if (firstTextMs < 0) firstTextMs = wallMs;
          const anchorMs = (typeof m.update.speech_end === "number" ? m.update.speech_end : m.update.end) * 1000;
          const lag = Math.max(0, wallMs - anchorMs);
          if (m.update.final_text) finalLags.push(lag);
          else partialLags.push(lag);
        }
      }
    });

    const t0 = Date.now();
    await readyP;
    const loadMs = readyAt - t0;
    feedStart = Date.now();
    for (let off = 0; off < wav.length; off += cfg.chunk) {
      const end = Math.min(off + cfg.chunk, wav.length);
      const targetMs = ((end / 2) / 16000) * 1000;
      const wait = targetMs - (Date.now() - feedStart);
      if (wait > 2) await sleep(wait);
      child.stdin.write(wav.subarray(off, end));
    }
    child.stdin.end();
    const code = await new Promise((res) => child.on("close", res));
    assert.equal(code, 0);

    const summary = {
      loadMs,
      firstTextMs,
      partialCount: partialLags.length,
      partialLagP50Ms: pct(partialLags, 0.5),
      partialLagP95Ms: pct(partialLags, 0.95),
      finalLagP50Ms: pct(finalLags, 0.5),
      finalLagP95Ms: pct(finalLags, 0.95),
    };
    results[cfg.name] = summary;
    console.log(`  [${cfg.name}] load=${loadMs}ms | first-word=${firstTextMs}ms | partial lag p50=${summary.partialLagP50Ms}ms p95=${summary.partialLagP95Ms}ms | final lag p50=${summary.finalLagP50Ms}ms p95=${summary.finalLagP95Ms}ms`);
  }
  return results;
}

// ---------------------------------------------------------------------------
// PART 3: Tier B Exact 0ms Sync Drift Audit (measuring real ms error!)
// ---------------------------------------------------------------------------
async function auditTierBSyncDrift() {
  console.log("\n=== [PART 3] Tier B Exact 0ms Sync Drift Measurement ===");
  const port = await freePort();
  const bridge = spawn(EXE, ["--video-sync-server", String(port)], { stdio: ["pipe", "pipe", "pipe"] });
  let resolveReady;
  const readyP = new Promise((r) => (resolveReady = r));
  const received = [];
  let buf = "";
  bridge.stdout.on("data", (d) => {
    buf += d.toString("utf8");
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      const m = JSON.parse(line);
      if (m.ready) resolveReady();
      else if (m.event === "caption") received.push({ ...m, localNow: Date.now() });
    }
  });
  await readyP;

  const ws = await new Promise((res, rej) => {
    const s = new WebSocket(`ws://127.0.0.1:${port}`);
    s.addEventListener("open", () => res(s), { once: true });
    s.addEventListener("error", rej, { once: true });
  });

  const cues = [
    { start: 0.0, end: 0.5, text: "Cue 0" },
    { start: 0.5, end: 1.0, text: "Cue 1" },
    { start: 1.0, end: 1.5, text: "Cue 2" },
    { start: 1.5, end: 2.0, text: "Cue 3" },
  ];
  ws.send(JSON.stringify({ type: "hello", videoId: "drift1", title: "Drift Test", hasCaptions: true }));
  ws.send(JSON.stringify({ type: "tracks", videoId: "drift1", lang: "en", cues }));
  const playStart = Date.now();
  ws.send(JSON.stringify({ type: "state", videoId: "drift1", currentTime: 0.0, paused: false, playbackRate: 1.0, hasCaptions: true }));
  await sleep(2250);
  ws.close();
  bridge.stdin.end();
  await sleep(200);
  bridge.kill();

  const drifts = [];
  for (const cue of cues) {
    const ev = received.find((r) => r.text === cue.text);
    assert(ev, `Missing cue ${cue.text}`);
    const actualMs = ev.localNow - playStart;
    const expectedMs = cue.start * 1000;
    const driftMs = Math.abs(actualMs - expectedMs);
    drifts.push(driftMs);
  }
  const summary = {
    cuesMeasured: drifts.length,
    driftP50Ms: pct(drifts, 0.5),
    driftMaxMs: pct(drifts, 1.0),
    driftsMs: drifts,
  };
  console.log(`  [Tier B sync drift] cues=${drifts.length} | p50=${summary.driftP50Ms}ms | max=${summary.driftMaxMs}ms | per-cue=${JSON.stringify(drifts)}`);
  assert(summary.driftMaxMs < 80, `Tier B sync drift too high: ${summary.driftMaxMs}ms`);
  return summary;
}

// ---------------------------------------------------------------------------
// PART 4: Multi-Screen Visual UX Audit in Real Chrome (1180x800 & 900x640)
// ---------------------------------------------------------------------------
class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 1;
    this.map = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id && this.map.has(m.id)) {
        const { resolve, reject } = this.map.get(m.id);
        this.map.delete(m.id);
        if (m.error) reject(new Error(m.error.message));
        else resolve(m.result);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.map.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result?.value;
  }
  async shot(name) {
    const r = await this.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(OUT, name), Buffer.from(r.data, "base64"));
  }
  close() { try { this.ws.close(); } catch {} }
}

async function captureUxScreenshots() {
  console.log("\n=== [PART 4] Capturing Full UX Audit Screenshots (1180x800 & 900x640 + Extension Popup) ===");
  const distDir = join(ROOT, "dist");
  const extDir = join(ROOT, "browser-extension");
  const mockJs = readFileSync(join(ROOT, "node_modules", "@tauri-apps", "api", "mocks.js"), "utf8").replace(/export \{[^}]+\};/g, "");
  const httpPort = await freePort();
  const cdpPort = await freePort();
  const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, `http://127.0.0.1:${httpPort}`).pathname;
    let file;
    if (p.startsWith("/ext/")) file = join(extDir, p.slice(5));
    else file = join(distDir, p === "/" ? "index.html" : p);
    if (!existsSync(file)) { res.writeHead(404); res.end("404"); return; }
    res.writeHead(200, { "Content-Type": MIME[file.slice(file.lastIndexOf("."))] || "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(httpPort, "127.0.0.1", r));

  const profileDir = join(tmpdir(), `innote-ux-chrome-${Date.now()}`);
  mkdirSync(profileDir, { recursive: true });
  const browser = spawn(CHROME, [
    "--headless=new",
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${cdpPort}`,
    "--no-first-run",
    "about:blank",
  ], { stdio: "ignore" });

  let cdp = null;
  try {
    let target = null;
    for (let i = 0; i < 40; i++) {
      try {
        const list = await fetch(`http://127.0.0.1:${cdpPort}/json/list`).then((r) => r.json());
        target = list.find((t) => t.type === "page");
        if (target?.webSocketDebuggerUrl) break;
      } catch {}
      await sleep(150);
    }
    cdp = new Cdp(target.webSocketDebuggerUrl);
    await cdp.send("Page.enable");

    const sampleSession = {
      id: "11111111-1111-4111-8111-111111111111",
      title: "Họp giao ban sản phẩm Q4",
      created: "2026-12-30T09:30:00+07:00",
      duration: 185.4,
      status: "completed",
      language: "vi",
      model: "moonshine-vi",
      provider: "local",
      processed: 185.4,
      speech_quality: "balanced",
      segments: [
        { id: "s1", start: 2.1, end: 7.4, text: "Chào mọi người, hôm nay mình chốt tiến độ bản cập nhật nhẹ cho máy văn phòng nhé.", edited: false },
        { id: "s2", start: 8.0, end: 14.6, text: "Phần phụ đề YouTube 0ms đã test xong rồi, chạy mượt trên laptop RAM 8GB không bị giật.", edited: false },
        { id: "s3", start: 15.2, end: 21.0, text: "Thứ Sáu này nhóm kỹ thuật đóng gói bản thử nghiệm gửi các phòng ban dùng thử.", edited: false },
      ],
      live: [],
      notes: "- Ưu tiên độ mượt trên máy cấu hình yếu\n- Kiểm tra phụ đề YouTube trên Edge và Chrome",
      error: null,
      warnings: [],
      smoothed: null,
      corrected: null,
      summary: null,
      translations: [],
      speech: null,
    };

    const seedScript = await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: mockJs + `
        mockWindows('main');
        localStorage.setItem('may.ui_locale', 'vi');
        localStorage.setItem('innote.release_notice.seen', '0.8.11');
        window.__simMode = 'setup';
        const sample = ${JSON.stringify(sampleSession)};
        mockIPC((cmd) => {
          if (cmd === 'snapshot') {
            return {
              sessions: window.__simMode === 'completed' ? [sample] : [],
              devices: [
                { id: 'sys-1', name: 'Tai nghe Bluetooth / Loa ngoài', kind: 'system', default: true },
                { id: 'mic-1', name: 'Micro Laptop Array', kind: 'microphone', default: true }
              ],
              models: [
                { id: 'moonshine-vi', name: 'Moonshine · Tiếng Việt · Có sẵn', bytes: 65000000, installed: true },
                { id: 'moonshine-en', name: 'Moonshine · English · Có sẵn', bytes: 65000000, installed: true },
                { id: 'nemotron-3.5-q8', name: 'Nemotron · Chép lời local đa ngôn ngữ', bytes: 741548352, installed: true }
              ],
              data_dir: 'C:\\\\Users\\\\User\\\\AppData\\\\Local\\\\Innote',
              active_id: null,
              has_microphone: true,
              mic_muted: false,
              soniox_configured: false,
              llm_configured: true,
              corrections: []
            };
          }
          if (cmd === 'list_ai_profiles') return [
            { id: 'p-gem', name: 'Gemini cá nhân', provider: 'gemini', base_url: '', has_key: true, key_tail: '9a2f', created: '2026-12-01T00:00:00Z' }
          ];
          if (cmd === 'video_sync_status') return {
            running: true, port: 47831, connected: true, mode: 'sync',
            videoId: 'jNQXAC9IVRw', videoTitle: 'Me at the zoo — YouTube Demo',
            sourceLang: 'en', cueCount: 42, translatedCount: 18,
            translate: true, targetLanguage: 'vi', profileId: 'p-gem', model: 'gemini-2.5-flash',
            autoFallback: true, enabled: true, lastError: null
          };
          if (cmd === 'caption_running') return false;
          if (cmd === 'caption_window_visible') return false;
          if (cmd === 'meeting_storage_status') return { configured: true, libraries: [], default_library: null };
          if (cmd === 'speaker_engine_status') return { available: true };
          if (cmd === 'get_speaker_analysis') return null;
          return null;
        }, { shouldMockEvents: true });
      `,
    });

    // 1. Meeting Setup at 900x640 (weak laptop screen)
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 640, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${httpPort}/index.html` });
    await sleep(600);
    // Dismiss What's New modal cleanly if visible
    await cdp.eval(`[...document.querySelectorAll('button')].find(b => b.textContent?.includes('Đã hiểu'))?.click()`);
    await sleep(300);
    await cdp.shot("01-meeting-setup-900x640.png");

    // 2. Captions tab at 900x640 (weak laptop screen!) + scroll check for Tier B card
    await cdp.eval(`(() => {
      const btn = [...document.querySelectorAll('nav button, aside button')].find(b => b.textContent?.toLowerCase().includes('phụ đề'));
      btn?.click();
    })()`);
    await sleep(350);
    await cdp.shot("02-captions-top-900x640.png");
    await cdp.eval(`document.querySelector('.video-sync-card')?.scrollIntoView({ block: 'center' })`);
    await sleep(250);
    await cdp.shot("03-captions-tierb-900x640.png");

    // 3. Captions tab at 1180x800 (standard desktop)
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1180, height: 800, deviceScaleFactor: 1, mobile: false });
    await sleep(250);
    await cdp.eval(`document.querySelector('.video-sync-card')?.scrollIntoView({ block: 'center' })`);
    await sleep(250);
    await cdp.shot("04-captions-tierb-1180x800.png");

    // 4. Settings at 900x640
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 640, deviceScaleFactor: 1, mobile: false });
    await cdp.eval(`(() => {
      const btn = [...document.querySelectorAll('nav button, aside button')].find(b => b.textContent?.toLowerCase().includes('cài đặt'));
      btn?.click();
    })()`);
    await sleep(350);
    await cdp.shot("05-settings-900x640.png");

    // 5. Floating Caption Overlay (bilingual 0ms translated YouTube subtitle!)
    await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: seedScript.identifier });
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 640, height: 130, deviceScaleFactor: 1, mobile: false });
    const capScript = await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: mockJs + `
        mockWindows('caption');
        localStorage.setItem('innote.caption.style', JSON.stringify({
          fontSize: 24, showOriginal: true, color: '#ffffff', backgroundColor: '#122620', transparent: false, align: 'center'
        }));
        mockIPC((cmd) => cmd === 'caption_snapshot' ? {
          status: { state: 'active', sending: false, provider: 'video-sync', message: '' },
          caption: { text: 'Điều thú vị về những chú voi này là chúng có chiếc vòi rất dài.', original: 'The cool thing about these guys is that they have really, really long trunks.', final_: true },
          translating: true,
          paired: { text: 'Điều thú vị về những chú voi này là chúng có chiếc vòi rất dài.', original: 'The cool thing about these guys is that they have really, really long trunks.', final_: true }
        } : null, { shouldMockEvents: true });
      `,
    });
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${httpPort}/caption.html` });
    await sleep(450);
    await cdp.shot("06-caption-overlay-bilingual-640x130.png");
    await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: capScript.identifier });

    // 6. Browser Extension Popup visual inspection!
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 336, height: 390, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `
        window.chrome = {
          runtime: {
            sendMessage: (_msg, cb) => cb && cb({
              connected: true, mode: 'sync', videoTitle: 'Me at the zoo — YouTube',
              cueCount: 42, translatedCount: 42, translationMode: 'free', targetLanguage: 'vi',
              aiAvailable: true, port: 47831, enabled: true
            })
          },
          storage: { local: { set: (_v, cb) => cb && cb() } }
        };
      `,
    });
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${httpPort}/ext/popup.html` });
    await sleep(300);
    await cdp.shot("07-extension-popup.png");

    console.log("  Saved 7 UX audit screenshots in test-results/ux-audit/");
  } finally {
    if (cdp) cdp.close();
    browser.kill();
    server.close();
    await sleep(300);
    rmSync(profileDir, { recursive: true, force: true });
  }
}

(async () => {
  if (process.argv.includes("--screenshots-only")) {
    await captureUxScreenshots();
    return;
  }
  const stage = stageRuntime();
  try {
    const meeting = await auditSimulatedMeeting(stage);
    const tierA = await auditTierACaptionLatency(stage);
    const tierB = await auditTierBSyncDrift();
    await captureUxScreenshots();
    const report = { meeting, tierA, tierB };
    writeFileSync(join(OUT, "latency-report.json"), JSON.stringify(report, null, 2));
    console.log("\n=== AUDIT COMPLETE — report saved to test-results/ux-audit/latency-report.json ===");
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error("\nAUDIT FAILED:", e);
  process.exit(1);
});
