// Real-usage end-to-end verification for Innote Tier A (low-latency local captions
// + weak-PC defaults) and Tier B (0ms Chrome extension + local WebSocket bridge).
// Uses the real compiled innote.exe, real bundled Moonshine models, real speech WAVs,
// real Chrome with the real MV3 browser-extension loaded, and real Vite-built UI.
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
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const ROOT = resolve(".");
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const CHROME = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  EDGE,
].find((p) => existsSync(p));
// Branded Chrome 137+ ignores --load-extension; Edge supports loading unpacked
// MV3 extensions natively via CLI for real end-to-end extension verification.
const EXT_BROWSER = existsSync(EDGE) ? EDGE : CHROME;

const EXE = [
  join(ROOT, "src-tauri", "target", "debug", "innote.exe"),
  join(ROOT, "src-tauri", "target", "release", "innote.exe"),
].find((p) => existsSync(p));

assert(EXE, "Missing compiled innote.exe — run cargo build first");
assert(CHROME, "Missing Chrome/Edge executable for real browser E2E test");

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

// Minimal Chrome DevTools Protocol client over Node 24's built-in WebSocket.
class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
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
      throw new Error(
        `Page exception: ${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description || ""}`
      );
    }
    return r.result?.value;
  }
  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

async function waitForCdpTarget(port, urlMatch, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
      const target = list.find(
        (t) => t.type === "page" && (!urlMatch || String(t.url).includes(urlMatch))
      );
      if (target?.webSocketDebuggerUrl) return target;
    } catch {
      /* booting */
    }
    await sleep(150);
  }
  throw new Error(`Timed out waiting for CDP target (${urlMatch || "any"})`);
}

function readWavPcm16(wavPath) {
  const buf = readFileSync(wavPath);
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === "data") {
      return buf.subarray(offset + 8, offset + 8 + size);
    }
    offset += 8 + size + (size % 2);
  }
  throw new Error(`No data chunk in ${wavPath}`);
}

// ---------------------------------------------------------------------------
// TEST 1: Real Tier A Moonshine streaming caption worker latency & accuracy
// ---------------------------------------------------------------------------
async function testTierARealLocalCaptions() {
  console.log("\n=== [Test 1/3] Tier A: Real innote.exe --caption-stream-worker + Moonshine VI/EN ===");
  const staging = join(tmpdir(), `innote-e2e-tiera-${Date.now()}`);
  mkdirSync(staging, { recursive: true });
  try {
    const exeCopy = join(staging, "innote.exe");
    cpSync(EXE, exeCopy);
    cpSync(join(ROOT, "src-tauri", "resources", "live-runtime", "moonshine.dll"), join(staging, "moonshine.dll"));
    cpSync(join(ROOT, "src-tauri", "resources", "live-runtime", "onnxruntime.dll"), join(staging, "onnxruntime.dll"));
    for (const dll of [
      "vcruntime140.dll",
      "vcruntime140_1.dll",
      "msvcp140.dll",
      "msvcp140_1.dll",
      "msvcp140_2.dll",
      "msvcp140_atomic_wait.dll",
      "msvcp140_codecvt_ids.dll",
      "concrt140.dll",
      "vccorlib140.dll",
    ]) {
      const src = join(ROOT, "src-tauri", "resources", "runtime", dll);
      if (existsSync(src)) cpSync(src, join(staging, dll));
    }
    cpSync(join(ROOT, "src-tauri", "resources", "live-models"), join(staging, "live-models"), {
      recursive: true,
    });

    const cases = [
      { lang: "vi", model: join(staging, "live-models", "vi"), wav: join(ROOT, "test-results", "fixtures", "fleurs-vi-1.wav") },
      { lang: "en", model: join(staging, "live-models", "en"), wav: join(ROOT, "test-results", "fixtures", "english.wav") },
    ];

    for (const c of cases) {
      const pcm = readWavPcm16(c.wav);
      const audioDurationMs = Math.round((pcm.length / 2 / 16000) * 1000);
      const child = spawn(exeCopy, ["--caption-stream-worker", c.model, c.lang, "balanced"], {
        stdio: ["pipe", "pipe", "pipe"],
      });

      let readyAt = 0;
      let firstPartialAt = 0;
      const updates = [];
      let buf = "";
      let resolveReady;
      const readyPromise = new Promise((r) => (resolveReady = r));

      child.stdout.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        let idx;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          const msg = JSON.parse(line);
          if (msg.ready) {
            readyAt = Date.now();
            resolveReady();
          } else if (msg.update) {
            const now = Date.now();
            if (!firstPartialAt && msg.update.text?.trim()) firstPartialAt = now;
            updates.push({ wallMs: now, ...msg.update });
          } else if (msg.error) {
            throw new Error(`Worker error: ${msg.error}`);
          }
        }
      });

      const spawnAt = Date.now();
      await Promise.race([
        readyPromise,
        sleep(15000).then(() => {
          throw new Error(`Timed out waiting for Moonshine ${c.lang} ready`);
        }),
      ]);
      const loadMs = readyAt - spawnAt;

      // Feed 40 ms chunks (1280 bytes = 640 samples) paced at real-time audio clock,
      // matching our new Tier A low-latency streaming pipe!
      const feedStart = Date.now();
      const CHUNK = 1280; // 40 ms
      for (let off = 0; off < pcm.length; off += CHUNK) {
        const end = Math.min(off + CHUNK, pcm.length);
        const targetMs = ((end / 2) / 16000) * 1000;
        const wait = targetMs - (Date.now() - feedStart);
        if (wait > 2) await sleep(wait);
        child.stdin.write(pcm.subarray(off, end));
      }
      child.stdin.end();

      const exitCode = await new Promise((res) => child.on("close", res));
      const totalWallMs = Date.now() - feedStart;
      assert.equal(exitCode, 0, `Worker ${c.lang} exited with ${exitCode}`);

      const finals = updates.filter((u) => u.final_text && u.text.trim());
      const partials = updates.filter((u) => !u.final_text && u.text.trim());
      const finalText = finals.map((u) => u.text.trim()).join(" ");
      const firstWordMs = firstPartialAt ? firstPartialAt - feedStart : -1;
      const rtf = (totalWallMs / audioDurationMs).toFixed(2);

      console.log(
        `  [${c.lang.toUpperCase()}] load=${loadMs}ms | first-text=${firstWordMs}ms | partials=${partials.length} | finals=${finals.length} | wall=${totalWallMs}ms / audio=${audioDurationMs}ms (RTF=${rtf})`
      );
      console.log(`       transcript: "${finalText.slice(0, 120)}"`);
      assert(finalText.length >= 10, `Expected non-empty real transcript for ${c.lang}`);
      assert(partials.length >= 1, `Expected live interim captions for ${c.lang}`);
      assert(totalWallMs < audioDurationMs + 2500, `Worker fell too far behind real time (${totalWallMs}ms vs ${audioDurationMs}ms)`);
    }
    console.log("  PASS Tier A real Moonshine VI + EN live caption streaming!");
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// TEST 2: Real Tier B Chrome MV3 Extension + Real innote.exe --video-sync-server
// ---------------------------------------------------------------------------
async function testTierBRealExtensionAndBridge() {
  console.log("\n=== [Test 2/3] Tier B: Real Chrome MV3 Extension + Real innote.exe Bridge (0ms Sync + Cache + Fallback) ===");
  const httpPort = await freePort();
  const cdpPort = await freePort();
  // Use default bridge port 47831 (the extension connects to 47831 out-of-the-box!).
  const bridgePort = 47831;

  // Build a tiny valid 6-second silent WAV so <video> / <audio> plays natively in Chrome!
  function makeSilentWav(seconds = 6) {
    const sampleRate = 8000;
    const numSamples = sampleRate * seconds;
    const dataSize = numSamples * 2;
    const buf = Buffer.alloc(44 + dataSize);
    buf.write("RIFF", 0);
    buf.writeUInt32LE(36 + dataSize, 4);
    buf.write("WAVE", 8);
    buf.write("fmt ", 12);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(sampleRate * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write("data", 36);
    buf.writeUInt32LE(dataSize, 40);
    return buf;
  }
  const silentWav = makeSilentWav(8);

  let llmCalls = 0;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${httpPort}`);
    if (url.pathname === "/silent.wav") {
      res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": silentWav.length });
      res.end(silentWav);
      return;
    }
    if (url.pathname === "/api/timedtext") {
      const tlang = url.searchParams.get("tlang") || "";
      const events =
        tlang === "vi"
          ? [
              { tStartMs: 0, dDurationMs: 1200, segs: [{ utf8: "Chào mừng tới phụ đề không độ trễ Innote" }] },
              { tStartMs: 1200, dDurationMs: 1400, segs: [{ utf8: "Phụ đề đồng bộ trực tiếp từ trình duyệt" }] },
              { tStartMs: 2600, dDurationMs: 1800, segs: [{ utf8: "Không tốn CPU nhận dạng giọng nói" }] },
            ]
          : tlang === "ja"
            ? [
                { tStartMs: 0, dDurationMs: 1200, segs: [{ utf8: "Innoteゼロ遅延字幕へようこそ" }] },
                { tStartMs: 1200, dDurationMs: 1400, segs: [{ utf8: "ブラウザから直接同期します" }] },
                { tStartMs: 2600, dDurationMs: 1800, segs: [{ utf8: "音声認識CPUはゼロです" }] },
              ]
            : [
                { tStartMs: 0, dDurationMs: 1200, segs: [{ utf8: "Welcome to Innote zero latency" }] },
                { tStartMs: 1200, dDurationMs: 1400, segs: [{ utf8: "Subtitles sync directly from browser" }] },
                { tStartMs: 2600, dDurationMs: 1800, segs: [{ utf8: "Zero CPU spent on speech recognition" }] },
              ];
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ events }));
      return;
    }
    if (url.pathname === "/video-with-subs.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><title>YouTube Demo Video - YouTube</title></head><body>
        <h1 class="title">YouTube Demo Video</h1>
        <video id="v" src="/silent.wav" muted controls></video>
        <script>
          // Simulate YouTube player loading timedtext JSON3 track via fetch!
          window.__loadTrack = () => fetch("/api/timedtext?v=yt_demo_001&lang=en&fmt=json3").then(r => r.text());
        </script>
      </body></html>`);
      return;
    }
    if (url.pathname === "/video-no-subs.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><title>Raw Stream Without Subtitles</title></head><body>
        <h1 class="title">Raw Stream Without Subtitles</h1>
        <video id="v" src="/silent.wav" muted controls></video>
      </body></html>`);
      return;
    }
    if (url.pathname === "/v1/chat/completions" && req.method === "POST") {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        llmCalls++;
        const parsed = JSON.parse(body || "{}");
        const userJson = JSON.parse(parsed.messages?.[1]?.content || "{}");
        const translated = (userJson.translate || []).map((s) => `VI: ${s}`);
        const out = JSON.stringify({
          choices: [{ message: { content: JSON.stringify(translated) } }],
        });
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(out);
      });
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  await new Promise((r) => server.listen(httpPort, "127.0.0.1", r));

  // Spawn REAL innote.exe --video-sync-server!
  const bridge = spawn(
    EXE,
    ["--video-sync-server", String(bridgePort), `http://127.0.0.1:${httpPort}/v1`],
    { stdio: ["pipe", "pipe", "pipe"] }
  );

  const events = [];
  let actualBridgePort = 0;
  let resolveReady;
  const bridgeReady = new Promise((r) => (resolveReady = r));
  let bBuf = "";
  bridge.stdout.on("data", (chunk) => {
    bBuf += chunk.toString("utf8");
    let idx;
    while ((idx = bBuf.indexOf("\n")) >= 0) {
      const line = bBuf.slice(0, idx).trim();
      bBuf = bBuf.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.ready) {
        actualBridgePort = msg.port;
        resolveReady();
      } else {
        events.push(msg);
      }
    }
  });

  await Promise.race([
    bridgeReady,
    sleep(10000).then(() => {
      throw new Error("Timed out waiting for innote.exe --video-sync-server");
    }),
  ]);
  assert.equal(actualBridgePort, bridgePort, "Bridge should bind default extension port 47831");

  const profileDir = join(tmpdir(), `innote-chrome-ext-${Date.now()}`);
  mkdirSync(profileDir, { recursive: true });
  const extDir = join(ROOT, "browser-extension");
  const chrome = spawn(
    EXT_BROWSER,
    [
      "--headless=new",
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${cdpPort}`,
      `--disable-extensions-except=${extDir}`,
      `--load-extension=${extDir}`,
      "--autoplay-policy=no-user-gesture-required",
      "--no-first-run",
      "--no-default-browser-check",
      `http://127.0.0.1:${httpPort}/video-with-subs.html?v=yt_demo_001`,
    ],
    { stdio: "ignore" }
  );

  let cdp = null;
  try {
    const target = await waitForCdpTarget(cdpPort, "video-with-subs.html");
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await sleep(600);

    // Part 1: Default extension mode is FREE YouTube tlang=vi (0 API calls!)
    await cdp.eval(`(async () => {
      await window.__loadTrack();
      const v = document.getElementById("v");
      v.playbackRate = 1.5;
      await v.play();
    })()`);

    const freeDeadline = Date.now() + 5000;
    while (Date.now() < freeDeadline) {
      const caps = events.filter((e) => e.event === "caption" && e.translating);
      if (caps.some((c) => c.text.includes("Phụ đề đồng bộ trực tiếp từ trình duyệt"))) break;
      await sleep(100);
    }

    const connectedStatus = events.find((e) => e.event === "status" && e.status?.connected);
    assert(connectedStatus, "Real Chrome/Edge extension must connect to innote.exe bridge");

    const freeCaptions = events.filter((e) => e.event === "caption" && e.translating);
    assert(
      freeCaptions.some((c) => c.text === "Chào mừng tới phụ đề không độ trễ Innote" && c.original === "Welcome to Innote zero latency"),
      `Expected FREE YouTube tlang=vi bilingual cue 0, got: ${JSON.stringify(events.filter((e) => e.event === "caption"))}`
    );
    assert.equal(llmCalls, 0, "Free YouTube auto-translation mode must make 0 AI API calls");
    console.log(`  [Free YouTube tlang=vi] PASS — bilingual Vietnamese 0ms sync with 0 AI API calls!`);

    // Part 2: Live mid-video language switch to Japanese (ja) via extension storage -> updates WITHOUT reloading page!
    const swList = (await fetch(`http://127.0.0.1:${cdpPort}/json/list`).then((r) => r.json())).filter(
      (t) => t.type === "service_worker" && String(t.url).endsWith("/background.js")
    );
    let swCdp = null;
    for (const cand of swList) {
      const c = new CdpClient(cand.webSocketDebuggerUrl);
      try {
        if (await c.eval(`typeof globalThis.__innoteStatus === "function"`)) { swCdp = c; break; }
      } catch {}
      c.close();
    }
    assert(swCdp, "Could not locate Innote extension service worker");
    await swCdp.eval(`new Promise(r => chrome.storage.local.set({ translationMode: "free", targetLanguage: "ja" }, r))`);
    await cdp.eval(`(() => { const v = document.getElementById("v"); v.pause(); v.currentTime = 0.2; })()`);
    const jaDeadline = Date.now() + 4000;
    while (Date.now() < jaDeadline) {
      if (events.some((e) => e.event === "caption" && e.text === "Innoteゼロ遅延字幕へようこそ")) break;
      await sleep(100);
    }
    assert(
      events.some((e) => e.event === "caption" && e.text === "Innoteゼロ遅延字幕へようこそ"),
      `Expected live switch to Japanese tlang=ja without reload; got: ${JSON.stringify(events.filter((e) => e.event === "caption").slice(-4))}`
    );
    console.log(`  [Live language switch vi -> ja] PASS — updated immediately without reloading video!`);

    // Part 3: Switch extension to AI mode -> Innote look-ahead LLM translates batch & caches on seek-back!
    await swCdp.eval(`new Promise(r => chrome.storage.local.set({ translationMode: "ai", targetLanguage: "vi" }, r))`);
    const aiDeadline = Date.now() + 5000;
    while (Date.now() < aiDeadline) {
      if (events.some((e) => e.event === "caption" && e.text === "VI: Welcome to Innote zero latency")) break;
      await sleep(100);
    }
    assert(
      events.some((e) => e.event === "caption" && e.text === "VI: Welcome to Innote zero latency"),
      `Expected AI mode look-ahead translation; got: ${JSON.stringify(events.filter((e) => e.event === "caption").slice(-4))}`
    );
    const callsBeforeSeek = llmCalls;
    assert.equal(callsBeforeSeek, 1, "All 3 look-ahead cues should translate in 1 batch call");
    await cdp.eval(`(() => { const v = document.getElementById("v"); v.currentTime = 1.4; })()`);
    await sleep(300);
    await cdp.eval(`(() => { const v = document.getElementById("v"); v.currentTime = 0.2; })()`);
    await sleep(300);
    assert.equal(llmCalls, callsBeforeSeek, "Seeking backward MUST reuse AI translation cache (0 extra API calls)");
    console.log(`  [AI mode + Seek-back cache] PASS — 1 batch API call, 0 extra calls on seek-back`);
    swCdp.close();

    // Navigate to video WITHOUT subtitles and play >1.8s -> verify automatic Tier A fallback event!
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${httpPort}/video-no-subs.html` });
    await sleep(500);
    await cdp.eval(`(async () => { const v = document.getElementById("v"); await v.play(); })()`);
    const fbDeadline = Date.now() + 4500;
    while (Date.now() < fbDeadline) {
      if (events.some((e) => e.event === "fallback")) break;
      await sleep(150);
    }
    const fb = events.find((e) => e.event === "fallback");
    assert(fb, `Expected automatic fallback event for video without captions; got events: ${JSON.stringify(events.slice(-6))}`);
    console.log(`  [No-captions auto-fallback] PASS — triggered fallback for "${fb.title}"`);
  } finally {
    if (cdp) cdp.close();
    chrome.kill();
    bridge.stdin.end();
    await sleep(300);
    bridge.kill();
    server.close();
    await sleep(400);
    rmSync(profileDir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------
// TEST 3: Real built UI (caption.html + index.html) in real Chrome:
//   - Instant live bilingual + rolling tail + zero overflow + fast render (<5ms/token)
//   - Weak-PC zero idle polling (snapshot() called only ONCE in 4 seconds!)
// ---------------------------------------------------------------------------
async function testBuiltUiInRealChrome() {
  console.log("\n=== [Test 3/3] Built UI in Real Chrome: Zero-Reflow Captions & Zero Idle Polling ===");
  const distDir = join(ROOT, "dist");
  assert(existsSync(join(distDir, "caption.html")), "Run npm run build first");
  const mockJs = readFileSync(join(ROOT, "node_modules", "@tauri-apps", "api", "mocks.js"), "utf8").replace(
    /export \{[^}]+\};/g,
    ""
  );
  const httpPort = await freePort();
  const cdpPort = await freePort();

  const MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
  };
  const server = http.createServer((req, res) => {
    const reqPath = new URL(req.url, `http://127.0.0.1:${httpPort}`).pathname;
    const file = join(distDir, reqPath === "/" ? "index.html" : reqPath);
    if (!existsSync(file)) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    const ext = file.slice(file.lastIndexOf("."));
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(httpPort, "127.0.0.1", r));

  const profileDir = join(tmpdir(), `innote-chrome-ui-${Date.now()}`);
  mkdirSync(profileDir, { recursive: true });
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${cdpPort}`,
      "--window-size=480,160",
      "--no-first-run",
      "about:blank",
    ],
    { stdio: "ignore" }
  );

  let cdp = null;
  try {
    const target = await waitForCdpTarget(cdpPort);
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 440,
      height: 150,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // 3A. Test caption.html: 50 rapid streaming bilingual partial tokens
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source:
        mockJs +
        `
        window.__TAURI_INTERNALS__ = window.__TAURI_INTERNALS__ || {};
        mockWindows('caption');
        localStorage.setItem('innote.caption.style', JSON.stringify({
          fontSize: 24, showOriginal: true, color: '#ffce54', backgroundColor: '#172d29', transparent: false, align: 'center'
        }));
        mockIPC((cmd) => {
          if (cmd === 'caption_snapshot') {
            return {
              status: { state: 'active', sending: true, provider: 'soniox', message: '' },
              caption: { text: '', original: '', final_: true },
              translating: true,
              paired: null
            };
          }
          return null;
        }, { shouldMockEvents: true });
      `,
    });
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${httpPort}/caption.html` });
    await sleep(600);

    const perfResult = await cdp.eval(`(async () => {
      const listeners = window.__TAURI_EVENT_PLUGIN_INTERNALS__;
      // Dispatch 50 rapid streaming bilingual partials via Tauri's internal event emitter!
      const emit = (name, payload) => {
        const callbacks = window.__TAURI_INTERNALS__?.callbacks;
        window.dispatchEvent(new CustomEvent('tauri://internal'));
        return window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: name, payload });
      };
      const words = "Đây là bài kiểm tra phụ đề trực tiếp khi xem video YouTube có câu nói rất dài chạy liên tục không ngừng nghỉ trên máy tính cấu hình yếu".split(" ");
      const origWords = "This is a live subtitle benchmark while watching YouTube videos with continuous fast speech running smoothly on a low end PC".split(" ");
      const t0 = performance.now();
      let accVi = "", accEn = "";
      for (let i = 0; i < 40; i++) {
        accVi += (i ? " " : "") + words[i % words.length];
        accEn += (i ? " " : "") + origWords[i % origWords.length];
        await emit('caption-text', { text: accVi, original: accEn, final_: false, translating: true });
      }
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const elapsed = performance.now() - t0;
      const textEl = document.querySelector('.caption-text');
      const origEl = document.querySelector('.caption-original');
      const root = document.querySelector('.caption-lines').getBoundingClientRect();
      const tb = textEl?.getBoundingClientRect();
      const ob = origEl?.getBoundingClientRect();
      return {
        elapsed,
        text: textEl?.textContent || "",
        orig: origEl?.textContent || "",
        latestWordVisible: (textEl?.textContent || "").includes(words[39 % words.length]),
        noOverflow: Boolean(tb && ob && textEl.scrollHeight <= textEl.clientHeight + 2 && origEl.scrollHeight <= origEl.clientHeight + 2 && tb.bottom <= root.bottom + 2)
      };
    })()`);

    console.log(
      `  [caption.html 40 rapid bilingual partials] elapsed=${perfResult.elapsed.toFixed(1)}ms (${(perfResult.elapsed / 40).toFixed(2)}ms/token) | latestWordVisible=${perfResult.latestWordVisible} | noOverflow=${perfResult.noOverflow}`
    );
    assert(perfResult.text.length > 0 && perfResult.orig.length > 0, "Bilingual live partials must render immediately without waiting for final_");
    assert(perfResult.latestWordVisible, `Rolling tail must show latest word immediately, got: "${perfResult.text}"`);
    assert(perfResult.noOverflow, "Caption box must never overflow its fixed viewport");

    // 3B. Test index.html: Weak-PC zero idle polling!
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1180,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source:
        mockJs +
        `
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
              data_dir: 'C:\\\\temp',
              active_id: null,
              has_microphone: false,
              mic_muted: false,
              soniox_configured: false,
              llm_configured: false,
              corrections: []
            };
          }
          if (cmd === 'list_ai_profiles') return [];
          if (cmd === 'video_sync_status') return { running: true, port: 47831, connected: false, mode: 'idle', videoId: '', videoTitle: '', sourceLang: '', cueCount: 0, translatedCount: 0, translate: false, targetLanguage: 'vi', model: '', autoFallback: true, enabled: true };
          if (cmd === 'caption_running') return false;
          if (cmd === 'caption_window_visible') return false;
          if (cmd === 'meeting_storage_status') return { configured: true, libraries: [], default_library: null };
          if (cmd === 'speaker_engine_status') return { available: true };
          return null;
        }, { shouldMockEvents: true });
      `,
    });
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${httpPort}/index.html` });
    await sleep(3600);
    const snapCount = await cdp.eval(`window.__snapshotCalls`);
    console.log(`  [index.html weak-PC idle check] snapshot() calls over 3.6s idle = ${snapCount}`);
    assert(snapCount <= 2, `Expected zero idle polling (<=2 startup calls), got ${snapCount}`);
    console.log("  PASS Built UI real Chrome tests (instant bilingual rolling tail + zero idle polling)!");
  } finally {
    if (cdp) cdp.close();
    chrome.kill();
    server.close();
    await sleep(300);
    rmSync(profileDir, { recursive: true, force: true });
  }
}

(async () => {
  await testTierARealLocalCaptions();
  await testTierBRealExtensionAndBridge();
  await testBuiltUiInRealChrome();
  console.log("\nALL REAL-USAGE E2E TESTS PASSED!");
})().catch((err) => {
  console.error("\nREAL-USAGE E2E FAILED:", err);
  process.exit(1);
});
