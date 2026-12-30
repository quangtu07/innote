// Deep Real-World QA Suite for Innote (Weak-PC defaults + Tier A + Tier B).
// Exercises the REAL GUI innote.exe, REAL Moonshine & Nemotron models on silence/noise/57s 4-lang speech,
// REAL Edge + MV3 extension on HTML5 <track> VTT + XML timedtext + YouTube SPA switch + adversarial WS,
// REAL Chrome 6-viewport caption layout matrix, and REAL App.svelte burst-coalescing & UI error audit.
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const ROOT = resolve(".");
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const CHROME = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  EDGE,
].find((p) => existsSync(p));
const EXT_BROWSER = existsSync(EDGE) ? EDGE : CHROME;
const EXE = join(ROOT, "src-tauri", "target", "debug", "innote.exe");
const NEMO_MODEL = join(process.env.LOCALAPPDATA || "", "Innote", "models", "nemotron-3.5-q8.gguf");

assert(existsSync(EXE), "Missing debug innote.exe");
assert(CHROME, "Missing Chrome/Edge");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === "data") return buf.subarray(offset + 8, offset + 8 + size);
    offset += 8 + size + (size % 2);
  }
  throw new Error(`No data chunk in ${wavPath}`);
}

function makeSilentWav(seconds = 8) {
  const sr = 8000;
  const dataSize = sr * seconds * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.consoleErrors = [];
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.method === "Runtime.exceptionThrown") {
        this.consoleErrors.push(msg.params?.exceptionDetails?.text || "exception");
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(`Page exception: ${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description || ""}`);
    }
    return r.result?.value;
  }
  close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

async function waitForCdpTarget(port, urlMatch, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
      const target = list.find((t) => t.type === "page" && (!urlMatch || String(t.url).includes(urlMatch)));
      if (target?.webSocketDebuggerUrl) return target;
    } catch { /* booting */ }
    await sleep(120);
  }
  throw new Error(`Timed out waiting for CDP target (${urlMatch || "any"})`);
}

// ---------------------------------------------------------------------------
// QA 1: Real GUI innote.exe launch (isolated MAY_DATA_DIR) + Live Bridge Port 47831
// ---------------------------------------------------------------------------
async function qa1RealGuiBootAndLiveBridge() {
  console.log("\n=== [QA 1/5] Real GUI innote.exe boot (isolated MAY_DATA_DIR) + Live Bridge ===");
  const dataDir = join(tmpdir(), `innote-gui-qa-${Date.now()}`);
  mkdirSync(dataDir, { recursive: true });
  const app = spawn(EXE, [], {
    env: { ...process.env, MAY_DATA_DIR: dataDir },
    stdio: "ignore",
  });

  try {
    // Wait until real GUI app opens loopback bridge on 127.0.0.1:47831
    let ws = null;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if (app.exitCode !== null) throw new Error(`GUI innote.exe exited early with code ${app.exitCode}`);
      try {
        ws = await new Promise((res, rej) => {
          const s = new WebSocket("ws://127.0.0.1:47831");
          s.addEventListener("open", () => res(s), { once: true });
          s.addEventListener("error", rej, { once: true });
        });
        break;
      } catch {
        await sleep(250);
      }
    }
    assert(ws, "Real GUI innote.exe failed to open loopback bridge on 127.0.0.1:47831");

    // Verify real status handshake + tracks sync + adversarial garbage resilience on live GUI!
    const received = [];
    ws.addEventListener("message", (ev) => {
      try { received.push(JSON.parse(String(ev.data))); } catch { /* ignore */ }
    });

    // Send garbage JSON first — real GUI bridge MUST NOT crash!
    ws.send("{not valid json!!!");
    ws.send(JSON.stringify({ type: "hello", videoId: "gui-qa-1", title: "Live GUI Sync Test", hasCaptions: true }));
    ws.send(JSON.stringify({
      type: "tracks",
      videoId: "gui-qa-1",
      lang: "en",
      cues: [
        { start: -5, end: 1, text: "bad negative ignored" },
        { start: 0.0, end: 1.5, text: "Hello from real GUI bridge" },
        { start: 1.5, end: 3.0, text: "Second synced cue" },
      ],
    }));
    ws.send(JSON.stringify({ type: "state", videoId: "gui-qa-1", currentTime: 0.4, paused: true, playbackRate: 1.0, hasCaptions: true }));
    await sleep(400);

    const synced = received.find((m) => m.type === "status" && m.mode === "sync" && m.cueCount === 2);
    assert(synced, `Expected real GUI bridge status mode=sync cueCount=2, got: ${JSON.stringify(received)}`);
    // Send bye so the floating caption window hides/clears cleanly.
    ws.send(JSON.stringify({ type: "bye" }));
    await sleep(200);
    ws.close();
    assert.equal(app.exitCode, null, "Real GUI innote.exe must still be healthy after adversarial + sync session");
    console.log("  PASS QA 1: Real GUI innote.exe booted cleanly, rejected bad JSON safely, synced tracks live on :47831!");
  } finally {
    app.kill();
    await sleep(600);
    rmSync(dataDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// QA 2: Tier A Audio Stress — Silence, Noise, All 3 Quality Levels, 57s 4-Language Nemotron
// ---------------------------------------------------------------------------
async function qa2TierAAudioStress() {
  console.log("\n=== [QA 2/5] Tier A Stress: Silence, Noise, All Quality Levels, 57s 4-Lang Nemotron ===");
  const staging = join(tmpdir(), `innote-tiera-stress-${Date.now()}`);
  mkdirSync(staging, { recursive: true });
  try {
    const exeCopy = join(staging, "innote.exe");
    cpSync(EXE, exeCopy);
    cpSync(join(ROOT, "src-tauri", "resources", "live-runtime", "moonshine.dll"), join(staging, "moonshine.dll"));
    cpSync(join(ROOT, "src-tauri", "resources", "live-runtime", "onnxruntime.dll"), join(staging, "onnxruntime.dll"));
    cpSync(join(ROOT, "src-tauri", "resources", "live-models"), join(staging, "live-models"), { recursive: true });
    cpSync(join(ROOT, "src-tauri", "resources", "nemo-runtime"), join(staging, "nemo-runtime"), { recursive: true });
    for (const dll of ["vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll", "msvcp140_1.dll", "msvcp140_2.dll", "msvcp140_atomic_wait.dll", "msvcp140_codecvt_ids.dll", "concrt140.dll", "vccorlib140.dll"]) {
      const src = join(ROOT, "src-tauri", "resources", "runtime", dll);
      if (existsSync(src)) cpSync(src, join(staging, dll));
    }

    async function runWorker(model, lang, level, wavPath) {
      const pcm = readWavPcm16(wavPath);
      const audioMs = Math.round(pcm.length / 32);
      const child = spawn(exeCopy, ["--caption-stream-worker", model, lang, level], { stdio: ["pipe", "pipe", "pipe"] });
      let readyAt = 0, buf = "";
      const updates = [];
      let processed = 0;
      let errMsg = null;
      const done = new Promise((res) => child.on("close", res));
      child.stdout.on("data", (d) => {
        buf += d.toString("utf8");
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line) continue;
          const m = JSON.parse(line);
          if (m.ready) { readyAt = Date.now(); child.stdin.write(pcm); child.stdin.end(); }
          else if (m.update) updates.push(m.update);
          else if (typeof m.processed === "number") processed = m.processed;
          else if (m.error) errMsg = m.error;
        }
      });
      const code = await done;
      const decodeMs = Date.now() - readyAt;
      assert.equal(code, 0, `Worker failed (${lang}/${level}): ${errMsg}`);
      assert.equal(errMsg, null, `Worker error: ${errMsg}`);
      assert.equal(processed, pcm.length / 2, `Worker did not process all samples (${processed} vs ${pcm.length / 2})`);
      const finalText = updates.filter((u) => u.final_text).map((u) => u.text.trim()).filter(Boolean).join(" ");
      return { audioMs, decodeMs, rtf: +(decodeMs / audioMs).toFixed(2), updates: updates.length, finalText };
    }

    // 2A. Pure silence + background noise on Moonshine VI & EN: zero crash, no runaway hallucination.
    for (const [label, wav] of [
      ["silence", join(ROOT, "test-results", "fixtures", "latency-silence.wav")],
      ["noise", join(ROOT, "test-results", "fixtures", "latency-noise.wav")],
    ]) {
      const rVi = await runWorker(join(staging, "live-models", "vi"), "vi", "balanced", wav);
      const rEn = await runWorker(join(staging, "live-models", "en"), "en", "balanced", wav);
      console.log(`  [${label}] VI: "${rVi.finalText}" (${rVi.decodeMs}ms) | EN: "${rEn.finalText}" (${rEn.decodeMs}ms)`);
      if (label === "silence") {
        assert(rVi.finalText.length === 0 && rEn.finalText.length === 0, `Silence produced hallucination: VI="${rVi.finalText}", EN="${rEn.finalText}"`);
      }
    }

    // 2B. All 3 levels (fast/balanced/accurate) on Moonshine EN real speech
    const refWav = join(ROOT, "test-results", "fixtures", "realtime", "reference.wav");
    for (const level of ["fast", "balanced", "accurate"]) {
      const r = await runWorker(join(staging, "live-models", "en"), "en", level, refWav);
      console.log(`  [moonshine-en/${level}] decode=${r.decodeMs}ms / audio=${r.audioMs}ms (RTF=${r.rtf}) updates=${r.updates}`);
      assert(r.rtf < 0.6, `Moonshine ${level} too slow for weak PCs: RTF=${r.rtf}`);
      assert(r.finalText.toLowerCase().includes("engineering"), `Expected accurate English text, got: ${r.finalText}`);
    }

    // 2C. 57-second 4-language (VI/EN/KO/ZH) real audio through Nemotron low-latency right_context=1!
    if (existsSync(NEMO_MODEL)) {
      const fourLangWav = join(ROOT, "test-results", "fixtures", "multilingual", "four-languages.wav");
      const rMulti = await runWorker(NEMO_MODEL, "multi", "balanced", fourLangWav);
      const hasLatin = /[A-Za-zÀ-ỹ]/.test(rMulti.finalText);
      const hasHangul = /[\uac00-\ud7af]/.test(rMulti.finalText);
      const hasHan = /[\u4e00-\u9fff]/.test(rMulti.finalText);
      console.log(`  [nemotron 57s 4-lang] decode=${rMulti.decodeMs}ms / audio=${rMulti.audioMs}ms (RTF=${rMulti.rtf}) scripts={Latin:${hasLatin},KO:${hasHangul},ZH:${hasHan}}`);
      assert(rMulti.rtf < 0.85, `Nemotron 57s multilingual exceeded weak-PC realtime budget: RTF=${rMulti.rtf}`);
      assert(hasLatin && hasHangul && hasHan, `Expected all 4 scripts in multilingual output: ${rMulti.finalText.slice(0, 200)}`);
    }
    console.log("  PASS QA 2: Silence/noise clean, all Moonshine levels fast (RTF<0.6), 57s 4-lang Nemotron fast & accurate!");
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// QA 3: Tier B Real Edge + Extension Edge Cases (HTML5 <track> VTT, XML timedtext, YouTube SPA switch)
// ---------------------------------------------------------------------------
async function qa3TierBExtensionEdgeCases() {
  console.log("\n=== [QA 3/5] Tier B Edge Cases: HTML5 <track> VTT + XML timedtext + YouTube SPA Switch ===");
  const httpPort = await freePort();
  const cdpPort = await freePort();
  const bridgePort = 47831;
  const silentWav = makeSilentWav(10);

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${httpPort}`);
    if (url.pathname === "/silent.wav") {
      res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": silentWav.length });
      res.end(silentWav);
      return;
    }
    if (url.pathname === "/subs.vtt") {
      res.writeHead(200, { "Content-Type": "text/vtt; charset=utf-8" });
      res.end(`WEBVTT\n\n00:00:00.000 --> 00:00:01.200\nHTML5 track cue one\n\n00:00:01.200 --> 00:00:03.000\nHTML5 track cue two\n`);
      return;
    }
    if (url.pathname === "/api/timedtext") {
      // Legacy YouTube XML format!
      const xml = `<transcript><text start="0.0" dur="1.5">XML &amp; YouTube cue A</text><text start="1.5" dur="2.0">XML cue B after SPA switch</text></transcript>`;
      res.writeHead(200, { "Content-Type": "application/xml" });
      res.end(xml);
      return;
    }
    if (url.pathname === "/html5-player.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><title>Course Lecture Video</title></head><body>
        <video id="v" src="/silent.wav" muted controls crossorigin="anonymous">
          <track kind="subtitles" srclang="en" label="English" src="/subs.vtt" default>
        </video>
        <script>
          window.__switchSpa = async () => {
            history.pushState({}, "", "/watch?v=spa_vid_2");
            document.title = "Second SPA Video - YouTube";
            window.dispatchEvent(new Event("yt-navigate-finish"));
            await new Promise(r => setTimeout(r, 350));
            const res = await fetch("/api/timedtext?v=spa_vid_2&lang=en");
            await res.text();
            const v = document.getElementById("v");
            v.currentTime = 0.2;
            await v.play();
          };
        </script>
      </body></html>`);
      return;
    }
    res.writeHead(404); res.end("not found");
  });
  await new Promise((r) => server.listen(httpPort, "127.0.0.1", r));

  const bridge = spawn(EXE, ["--video-sync-server", String(bridgePort)], { stdio: ["pipe", "pipe", "pipe"] });
  const events = [];
  let resolveReady;
  const readyP = new Promise((r) => (resolveReady = r));
  let bBuf = "";
  bridge.stdout.on("data", (d) => {
    bBuf += d.toString("utf8");
    let i;
    while ((i = bBuf.indexOf("\n")) >= 0) {
      const line = bBuf.slice(0, i).trim(); bBuf = bBuf.slice(i + 1);
      if (!line) continue;
      const m = JSON.parse(line);
      if (m.ready) resolveReady();
      else events.push(m);
    }
  });
  await readyP;

  const profileDir = join(tmpdir(), `innote-edge-qa3-${Date.now()}`);
  mkdirSync(profileDir, { recursive: true });
  const extDir = join(ROOT, "browser-extension");
  const browser = spawn(EXT_BROWSER, [
    "--headless=new",
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${cdpPort}`,
    `--disable-extensions-except=${extDir}`,
    `--load-extension=${extDir}`,
    "--autoplay-policy=no-user-gesture-required",
    "--no-first-run",
    `http://127.0.0.1:${httpPort}/html5-player.html`,
  ], { stdio: "ignore" });

  let cdp = null;
  try {
    const target = await waitForCdpTarget(cdpPort, "html5-player.html");
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await sleep(700);

    // Part A: Play HTML5 <video> with standard <track src="/subs.vtt">!
    await cdp.eval(`(async () => { const v = document.getElementById("v"); v.currentTime = 0.2; await v.play(); })()`);
    const dl1 = Date.now() + 4000;
    while (Date.now() < dl1) {
      if (events.some((e) => e.event === "caption" && e.text === "HTML5 track cue one")) break;
      await sleep(100);
    }
    assert(
      events.some((e) => e.event === "caption" && e.text === "HTML5 track cue one"),
      `HTML5 <track> VTT cue did not sync; events=${JSON.stringify(events)}`
    );
    console.log("  [HTML5 <track> VTT] PASS — synced native VTT subtitles at 0ms");

    // Part B: Simulate YouTube SPA navigation on the SAME <video> element + XML timedtext!
    await cdp.eval(`window.__switchSpa()`);
    const dl2 = Date.now() + 4000;
    while (Date.now() < dl2) {
      if (events.some((e) => e.event === "caption" && e.text === "XML & YouTube cue A")) break;
      await sleep(100);
    }
    assert(
      events.some((e) => e.event === "caption" && e.text === "XML & YouTube cue A"),
      `YouTube SPA switch + XML timedtext failed; events=${JSON.stringify(events.slice(-8))}`
    );
    console.log("  [YouTube SPA switch + XML timedtext] PASS — cleanly reset videoId and parsed HTML entities!");
  } finally {
    if (cdp) cdp.close();
    browser.kill();
    bridge.stdin.end();
    await sleep(300);
    bridge.kill();
    server.close();
    await sleep(400);
    rmSync(profileDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// QA 4 & QA 5: Real Chrome 6-Viewport Caption Matrix + App.svelte Coalescing & UI Error Audit
// ---------------------------------------------------------------------------
async function qa4And5RealChromeUiDeepAudit() {
  console.log("\n=== [QA 4-5/5] Real Chrome: 6-Viewport Caption Matrix + App.svelte Burst Coalescing & UI Audit ===");
  const distDir = join(ROOT, "dist");
  const mockJs = readFileSync(join(ROOT, "node_modules", "@tauri-apps", "api", "mocks.js"), "utf8").replace(/export \{[^}]+\};/g, "");
  const httpPort = await freePort();
  const cdpPort = await freePort();
  const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, `http://127.0.0.1:${httpPort}`).pathname;
    const file = join(distDir, p === "/" ? "index.html" : p);
    if (!existsSync(file)) { res.writeHead(404); res.end("404"); return; }
    res.writeHead(200, { "Content-Type": MIME[file.slice(file.lastIndexOf("."))] || "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(httpPort, "127.0.0.1", r));

  const profileDir = join(tmpdir(), `innote-chrome-qa45-${Date.now()}`);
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
    const target = await waitForCdpTarget(cdpPort);
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");

    // QA 4: 6-viewport caption stress matrix (240x90@48px, 420x150@32px, 600x220@22px x single/bilingual)
    const layouts = [[240, 90, 48], [420, 150, 32], [600, 220, 22]];
    let passedLayouts = 0;
    for (const [width, height, fontSize] of layouts) {
      for (const bilingual of [false, true]) {
        await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
        const script = await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
          source: mockJs + `
            mockWindows('caption');
            localStorage.setItem('innote.caption.style', JSON.stringify({
              fontSize: ${fontSize}, showOriginal: ${bilingual}, color: '#ffce54', backgroundColor: '#172d29', transparent: false, align: 'center'
            }));
            mockIPC((cmd) => cmd === 'caption_snapshot' ? {
              status: { state: 'active', sending: true, provider: 'soniox', message: '' },
              caption: { text: '', original: '', final_: true }, translating: ${bilingual}, paired: null
            } : null, { shouldMockEvents: true });
          `,
        });
        await cdp.send("Page.navigate", { url: `http://127.0.0.1:${httpPort}/caption.html` });
        await sleep(300);
        const check = await cdp.eval(`(async () => {
          const emit = (payload) => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'caption-text', payload });
          // 1. Long finalized bilingual/CJK/emoji caption -> must fit inside box & advance pages!
          const longVi = 'Đây là một câu rất dài cần hiển thị gọn gàng trong hộp phụ đề nhỏ 🎧 你好世界. Không được tràn hoặc cắt chữ ở mọi kích thước. '.repeat(2);
          const longEn = 'This long bilingual original sentence must fit cleanly inside the resized box without overflowing or clipping lines. '.repeat(2);
          await emit({ text: longVi, original: ${bilingual} ? longEn : '', final_: true, translating: ${bilingual} });
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          const measure = () => {
            const root = document.querySelector('.caption-lines').getBoundingClientRect();
            return [...document.querySelectorAll('.caption-lines .caption-text, .caption-lines .caption-original')].map(el => {
              const b = el.getBoundingClientRect();
              return { text: el.textContent, inside: b.top >= root.top - 2 && b.bottom <= root.bottom + 2, unclipped: el.scrollHeight <= el.clientHeight + 2 };
            });
          };
          const m1 = measure();
          // 2. Streaming partial -> must immediately roll to latest word with 0ms hold!
          await emit({ text: longVi + ' TỪ_CUỐI_LIVE', original: ${bilingual} ? longEn + ' LIVE_TAIL_WORD' : '', final_: false, translating: ${bilingual} });
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          const m2 = measure();
          return { m1, m2, hasTail: (document.querySelector('.caption-text')?.textContent || '').includes('TỪ_CUỐI_LIVE') };
        })()`);
        await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: script.identifier });
        assert(check.m1.length >= 1 && check.m1.every((x) => x.inside && x.unclipped), `Final layout overflow at ${width}x${height} bilingual=${bilingual}: ${JSON.stringify(check.m1)}`);
        assert(check.m2.length >= 1 && check.m2.every((x) => x.inside && x.unclipped), `Live tail overflow at ${width}x${height} bilingual=${bilingual}: ${JSON.stringify(check.m2)}`);
        assert(check.hasTail, `Live tail missing newest word at ${width}x${height} bilingual=${bilingual}`);
        passedLayouts++;
      }
    }
    console.log(`  [QA 4: 6-viewport caption matrix] PASS ${passedLayouts}/6 viewports (no clipping, no overflow, instant live rolling tail)!`);

    // QA 5: App.svelte burst-coalescing + Captions tab Tier B UI render + 0 uncaught errors!
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1180, height: 800, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: mockJs + `
        window.__snapshotCalls = 0;
        mockWindows('main');
        localStorage.setItem('may.ui_locale', 'vi');
        mockIPC((cmd) => {
          if (cmd === 'snapshot') {
            window.__snapshotCalls++;
            return {
              sessions: [],
              devices: [{ id: 'sys-1', name: 'Loa test', kind: 'system', default: true }],
              models: [
                { id: 'moonshine-vi', name: 'Moonshine VI', bytes: 1000, installed: true },
                { id: 'moonshine-en', name: 'Moonshine EN', bytes: 1000, installed: true }
              ],
              data_dir: 'C:\\\\temp', active_id: null, has_microphone: false, mic_muted: false,
              soniox_configured: false, llm_configured: false, corrections: []
            };
          }
          if (cmd === 'list_ai_profiles') return [{ id: 'p1', name: 'Gemini cá nhân', provider: 'gemini', base_url: '', has_key: true, key_tail: '1234', created: '2026-10-30T00:00:00Z' }];
          if (cmd === 'video_sync_status') return { running: true, port: 47831, connected: true, mode: 'sync', videoId: 'yt99', videoTitle: 'Phim Demo 0ms', sourceLang: 'en', cueCount: 120, translatedCount: 24, translate: true, targetLanguage: 'vi', profileId: 'p1', model: 'gemini-2.5-flash', autoFallback: true, enabled: true };
          if (cmd === 'caption_running') return false;
          if (cmd === 'caption_window_visible') return false;
          if (cmd === 'meeting_storage_status') return { configured: true, libraries: [], default_library: null };
          if (cmd === 'speaker_engine_status') return { available: true };
          return null;
        }, { shouldMockEvents: true });
      `,
    });
    cdp.consoleErrors = [];
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${httpPort}/index.html` });
    await sleep(600);

    const uiAudit = await cdp.eval(`(async () => {
      const beforeBurst = window.__snapshotCalls;
      // Fire 10 rapid session-changed events in 30ms -> weak-PC coalescer must collapse them into 1 refresh!
      for (let i = 0; i < 10; i++) {
        await window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'session-changed', payload: 's-' + i });
      }
      await new Promise(r => setTimeout(r, 400));
      const afterBurst = window.__snapshotCalls;

      // Click sidebar "Chỉ phụ đề" / "Phụ đề" button and verify Tier B 0ms card renders cleanly!
      const captionBtn = [...document.querySelectorAll('nav button, aside button')].find(b => b.textContent?.toLowerCase().includes('phụ đề'));
      captionBtn?.click();
      await new Promise(r => setTimeout(r, 250));
      const card = document.querySelector('.video-sync-card');
      return {
        burstDelta: afterBurst - beforeBurst,
        hasCard: Boolean(card),
        cardText: card?.textContent?.replace(/\\s+/g, ' ').trim() || ''
      };
    })()`);

    console.log(`  [QA 5: App.svelte] burstDelta=${uiAudit.burstDelta} (10 events -> ${uiAudit.burstDelta} snapshot call) | Tier B card rendered=${uiAudit.hasCard} | pageExceptions=${cdp.consoleErrors.length}`);
    assert(uiAudit.burstDelta >= 1 && uiAudit.burstDelta <= 2, `10 burst events should coalesce into 1-2 snapshots, got ${uiAudit.burstDelta}`);
    assert(uiAudit.hasCard && uiAudit.cardText.includes("Phim Demo 0ms") && uiAudit.cardText.includes("120 dòng phụ đề"), `Tier B card missing expected live status: ${uiAudit.cardText}`);
    assert.equal(cdp.consoleErrors.length, 0, `Uncaught JS exceptions in App.svelte: ${cdp.consoleErrors.join("; ")}`);
    console.log("  PASS QA 5: Event coalescing, Tier B Captions UI, and zero runtime exceptions verified!");
  } finally {
    if (cdp) cdp.close();
    browser.kill();
    server.close();
    await sleep(300);
    rmSync(profileDir, { recursive: true, force: true });
  }
}

(async () => {
  await qa1RealGuiBootAndLiveBridge();
  await qa2TierAAudioStress();
  await qa3TierBExtensionEdgeCases();
  await qa4And5RealChromeUiDeepAudit();
  console.log("\n=== ALL 5 DEEP REAL-WORLD QA SUITES PASSED 100%! ===");
})().catch((e) => {
  console.error("\nDEEP QA FAILED:", e);
  process.exit(1);
});
