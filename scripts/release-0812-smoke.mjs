// Release 0.8.12 Smoke Verification:
// 1. Verifies NSIS installer & store extension zip exist and bundle browser-extension/ + icons.
// 2. Verifies release innote.exe + real Edge MV3 Extension v1.2.0:
//    - Bilingual toggle (`showOriginal`) from Extension popup
//    - Netflix TTML/DFXP parser, Bilibili JSON parser, and SRT parser at 0ms
// 3. Verifies real release GUI innote.exe boots cleanly with isolated MAY_DATA_DIR & opens :47831.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import net from "node:net";
import http from "node:http";

const ROOT = resolve(".");
const REL_EXE = join(ROOT, "src-tauri", "target", "release", "innote.exe");
const SETUP_EXE = join(ROOT, "src-tauri", "target", "release", "bundle", "nsis", "Innote_0.8.12_x64-setup.exe");
const NSI = join(ROOT, "src-tauri", "target", "release", "nsis", "x64", "installer.nsi");
const EXT_ZIP = join(ROOT, "release", "innote-browser-extension-v1.2.0.zip");
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const EXT_DIR = join(ROOT, "browser-extension");

assert(existsSync(REL_EXE), "Missing release innote.exe");
assert(existsSync(SETUP_EXE), "Missing NSIS setup installer");
assert(existsSync(EXT_ZIP), "Missing store extension zip");
if (existsSync(NSI)) {
  const nsi = readFileSync(NSI, "utf8");
  assert(nsi.includes("browser-extension"), "NSIS installer missing browser-extension resource");
  assert(nsi.includes("icon128.png"), "NSIS installer missing extension icons");
  console.log("[1/3] PASS NSIS installer verified: bundles browser-extension/ + store icons!");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
    s.on("error", rej);
  });
}

(async () => {
  const bridge = spawn(REL_EXE, ["--video-sync-server", "0"], { stdio: ["pipe", "pipe", "pipe"] });
  const events = [];
  let bridgePort = 0;
  let buf = "";
  bridge.stdout.on("data", (d) => {
    buf += d.toString("utf8");
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        if (msg.ready) bridgePort = msg.port;
        else events.push(msg);
      } catch {
        /* ignore */
      }
    }
  });
  for (let i = 0; i < 40 && !bridgePort; i++) await sleep(100);
  assert(bridgePort > 0, "Release video-sync-server did not start");

  const sitePort = await freePort();
  // Generate a tiny valid 5-second silent WAV (8 kHz mono 8-bit) so native video.currentTime works across worlds.
  const wavBytes = (() => {
    const samples = 8000 * 5;
    const b = Buffer.alloc(44 + samples, 128);
    b.write("RIFF", 0); b.writeUInt32LE(36 + samples, 4); b.write("WAVEfmt ", 8);
    b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32);
    b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(samples, 40);
    return b;
  })();
  const srv = http.createServer((req, res) => {
    if (req.url === "/silence.wav") {
      res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": wavBytes.length, "Accept-Ranges": "bytes" });
      res.end(wavBytes);
      return;
    }
    if (req.url === "/netflix.ttml") {
      res.writeHead(200, { "Content-Type": "application/ttml+xml" });
      res.end(
        `<tt xmlns="http://www.w3.org/ns/ttml" ttp:tickRate="10000000"><body><div><p begin="10000000t" end="40000000t">Netflix TTML subtitle works!</p></div></body></tt>`
      );
      return;
    }
    if (req.url === "/bfs/subtitle/demo.json") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ body: [{ from: 1.0, to: 4.0, content: "Bilibili JSON subtitle works!" }] }));
      return;
    }
    if (req.url === "/movie.srt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("1\n00:00:01,000 --> 00:00:04,000\nMovie SRT subtitle works!\n");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(`<!doctype html><html><body><video id="v" src="/silence.wav" preload="auto" muted controls></video></body></html>`);
  });
  await new Promise((r) => srv.listen(sitePort, "127.0.0.1", r));

  const profile = join(tmpdir(), `innote-rel-edge-${Date.now()}`);
  const cdpPort = await freePort();
  const edge = spawn(
    EDGE,
    [
      `--user-data-dir=${profile}`,
      `--remote-debugging-port=${cdpPort}`,
      `--disable-extensions-except=${EXT_DIR}`,
      `--load-extension=${EXT_DIR}`,
      "--headless=new",
      "--no-first-run",
      "--no-default-browser-check",
      `http://127.0.0.1:${sitePort}/watch?v=reltest`,
    ],
    { stdio: "ignore" }
  );

  try {
    let pageWs = null;
    let swWs = null;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline && (!pageWs || !swWs)) {
      try {
        const list = await fetch(`http://127.0.0.1:${cdpPort}/json/list`).then((r) => r.json());
        if (!pageWs) {
          const p = list.find((t) => t.type === "page" && String(t.url).includes(`127.0.0.1:${sitePort}`));
          if (p) pageWs = p.webSocketDebuggerUrl;
        }
        if (!swWs) {
          for (const c of list.filter((t) => t.type === "service_worker" && String(t.url).endsWith("/background.js"))) {
            const ws = new WebSocket(c.webSocketDebuggerUrl);
            await new Promise((r) => ws.addEventListener("open", r, { once: true }));
            const ok = await new Promise((resolve) => {
              ws.addEventListener("message", (ev) => {
                const m = JSON.parse(String(ev.data));
                if (m.id === 1) resolve(m.result?.result?.value === true);
              });
              ws.send(
                JSON.stringify({
                  id: 1,
                  method: "Runtime.evaluate",
                  params: { expression: `typeof globalThis.__innoteStatus === "function"`, returnByValue: true },
                })
              );
            });
            ws.close();
            if (ok) {
              swWs = c.webSocketDebuggerUrl;
              break;
            }
          }
        }
      } catch {
        /* booting */
      }
      await sleep(200);
    }
    assert(pageWs && swWs, "Edge page or extension worker not ready");

    const cdpEval = async (wsUrl, expr) => {
      const ws = new WebSocket(wsUrl);
      await new Promise((r) => ws.addEventListener("open", r, { once: true }));
      const val = await new Promise((res, rej) => {
        ws.addEventListener("message", (ev) => {
          const m = JSON.parse(String(ev.data));
          if (m.id === 1) {
            if (m.result?.exceptionDetails) rej(new Error(m.result.exceptionDetails.text));
            else res(m.result?.result?.value);
          }
        });
        ws.send(
          JSON.stringify({
            id: 1,
            method: "Runtime.evaluate",
            params: { expression: expr, awaitPromise: true, returnByValue: true },
          })
        );
      });
      ws.close();
      return val;
    };

    await cdpEval(swWs, `new Promise((r) => chrome.storage.local.set({ port: ${bridgePort}, showOriginal: true }, r))`);
    await sleep(600);
    assert(
      events.some((e) => e.event === "bilingual" && e.showOriginal === true),
      `Expected bilingual toggle event from Extension v1.2.0, got ${JSON.stringify(events.slice(-5))}`
    );

    for (const [path, expected] of [
      ["/netflix.ttml", "Netflix TTML subtitle works!"],
      ["/bfs/subtitle/demo.json", "Bilibili JSON subtitle works!"],
      ["/movie.srt", "Movie SRT subtitle works!"],
    ]) {
      await cdpEval(
        pageWs,
        `(async () => {
          const v = document.getElementById("v");
          if (v.readyState < 1) await new Promise((r) => v.addEventListener("loadedmetadata", r, { once: true }));
          await fetch("${path}");
          v.currentTime = 2.0;
          await new Promise((r) => setTimeout(r, 150));
          v.dispatchEvent(new Event("seeked"));
        })()`
      );
      let found = false;
      for (let i = 0; i < 20; i++) {
        if (events.some((e) => e.event === "caption" && e.text === expected)) {
          found = true;
          break;
        }
        await sleep(100);
      }
      assert(found, `Expected synced caption "${expected}" from ${path}. Events: ${JSON.stringify(events.slice(-6))}`);
    }
    console.log("[2/3] PASS Release binary + Extension v1.2.0: Bilingual toggle + Netflix TTML + Bilibili JSON + SRT all verified!");
  } finally {
    edge.kill();
    bridge.stdin.end("\n");
    bridge.kill();
    srv.close();
    await sleep(500);
    rmSync(profile, { recursive: true, force: true });
  }

  const dataDir = join(tmpdir(), `innote-rel-gui-${Date.now()}`);
  mkdirSync(dataDir, { recursive: true });
  const gui = spawn(REL_EXE, [], { env: { ...process.env, MAY_DATA_DIR: dataDir }, stdio: "ignore" });
  try {
    let ok = false;
    for (let i = 0; i < 30; i++) {
      try {
        await new Promise((res, rej) => {
          const s = net.connect(47831, "127.0.0.1", () => {
            s.end();
            res();
          });
          s.on("error", rej);
        });
        ok = true;
        break;
      } catch {
        await sleep(200);
      }
    }
    assert(ok, "Release GUI innote.exe did not listen on 127.0.0.1:47831");
    console.log("[3/3] PASS Real Release GUI innote.exe booted cleanly & listening on 127.0.0.1:47831!");
  } finally {
    gui.kill();
    await sleep(500);
    rmSync(dataDir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error("RELEASE SMOKE FAILED:", e);
  process.exit(1);
});
