// Live Desktop + Real Browser Visual QA:
// 1. Starts Vite dev server for debug innote.exe WebViews.
// 2. Launches REAL visible innote.exe (isolated MAY_DATA_DIR, never touches user data).
// 3. Launches REAL visible Microsoft Edge with our real MV3 browser-extension loaded.
// 4. Opens a REAL public YouTube video ("Me at the zoo" — jNQXAC9IVRw, guaranteed CC),
//    verifies our extension intercepts REAL live YouTube timedtext and syncs 0ms cues
//    into the REAL visible Innote floating caption overlay!
// 5. Captures real desktop screenshots for visual inspection, then cleans up every process.
import assert from "node:assert/strict";
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const ROOT = resolve(".");
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const EXE = join(ROOT, "src-tauri", "target", "debug", "innote.exe");
const EXT_DIR = join(ROOT, "browser-extension");
const OUT_DIR = join(ROOT, "test-results", "live-visual-qa");
mkdirSync(OUT_DIR, { recursive: true });

assert(existsSync(EXE), "Missing debug innote.exe");
assert(existsSync(EDGE), "Missing msedge.exe");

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

function captureDesktopScreenshot(outPath) {
  const ps = `
Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
public class Dpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }
"@
[Dpi]::SetProcessDPIAware() | Out-Null
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$bmp.Save('${outPath.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
`;
  execFileSync("powershell.exe", ["-NoProfile", "-Command", ps], { stdio: "ignore" });
}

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
      throw new Error(`Page error: ${r.exceptionDetails.text}`);
    }
    return r.result?.value;
  }
  close() {
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

async function waitForUrl(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch { /* booting */ }
    await sleep(200);
  }
  return false;
}

async function waitForCdpTarget(port, predicate, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const list = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
      const target = list.find(predicate);
      if (target?.webSocketDebuggerUrl) return target;
    } catch { /* booting */ }
    await sleep(200);
  }
  throw new Error("Timed out waiting for CDP target");
}

(async () => {
  const dataDir = join(tmpdir(), `innote-visual-qa-${Date.now()}`);
  const edgeProfile = join(tmpdir(), `innote-edge-visual-${Date.now()}`);
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(edgeProfile, { recursive: true });

  let vite = null;
  let innote = null;
  let edge = null;
  let pageCdp = null;
  let swCdp = null;

  try {
    // 1. Ensure Vite dev server is running on 127.0.0.1:1420 for debug innote.exe
    const alreadyUp = await waitForUrl("http://127.0.0.1:1420/caption.html", 800);
    if (!alreadyUp) {
      console.log("[1/5] Starting Vite dev server on 127.0.0.1:1420...");
      vite = spawn("cmd.exe", ["/c", "npm", "run", "dev"], { cwd: ROOT, stdio: "ignore" });
      assert(await waitForUrl("http://127.0.0.1:1420/caption.html", 15000), "Vite dev server did not start");
    }

    // 2. Launch REAL visible innote.exe with isolated MAY_DATA_DIR
    console.log("[2/5] Launching REAL visible innote.exe...");
    const webviewPort = await freePort();
    innote = spawn(EXE, [], {
      env: {
        ...process.env,
        MAY_DATA_DIR: dataDir,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${webviewPort}`,
      },
      stdio: "ignore",
    });

    // Wait for Innote's loopback bridge (127.0.0.1:47831) to listen
    let bridgeReady = false;
    for (let i = 0; i < 40; i++) {
      try {
        await new Promise((res, rej) => {
          const s = net.connect(47831, "127.0.0.1", () => { s.end(); res(); });
          s.on("error", rej);
        });
        bridgeReady = true;
        break;
      } catch {
        await sleep(250);
      }
    }
    assert(bridgeReady, "Real innote.exe bridge did not open on 127.0.0.1:47831");
    await sleep(1200);

    // 3. Launch REAL visible Microsoft Edge with our real MV3 browser-extension
    console.log("[3/5] Launching REAL visible Microsoft Edge with browser-extension/ on REAL YouTube...");
    const cdpPort = await freePort();
    const ytUrl = "https://www.youtube.com/watch?v=jNQXAC9IVRw";
    edge = spawn(
      EDGE,
      [
        `--user-data-dir=${edgeProfile}`,
        `--remote-debugging-port=${cdpPort}`,
        `--disable-extensions-except=${EXT_DIR}`,
        `--load-extension=${EXT_DIR}`,
        "--autoplay-policy=no-user-gesture-required",
        "--window-position=40,40",
        "--window-size=1100,720",
        "--no-first-run",
        "--no-default-browser-check",
        ytUrl,
      ],
      { stdio: "ignore" }
    );

    const ytTarget = await waitForCdpTarget(cdpPort, (t) => t.type === "page" && String(t.url).includes("youtube.com"));
    pageCdp = new CdpClient(ytTarget.webSocketDebuggerUrl);

    // Wait up to 12s for OUR extension's service worker (not Edge's built-in background.js!)
    const swDeadline = Date.now() + 12000;
    let lastUrls = [];
    while (Date.now() < swDeadline && !swCdp) {
      const swCandidates = await fetch(`http://127.0.0.1:${cdpPort}/json/list`).then((r) => r.json());
      const swList = swCandidates.filter((t) => t.type === "service_worker" && String(t.url).endsWith("/background.js"));
      lastUrls = swList.map((t) => t.url);
      for (const candidate of swList) {
        const client = new CdpClient(candidate.webSocketDebuggerUrl);
        try {
          const isOurs = await client.eval(`typeof globalThis.__innoteStatus === "function"`);
          if (isOurs) {
            swCdp = client;
            break;
          }
        } catch {
          /* ignore built-in Edge worker */
        }
        client.close();
      }
      if (!swCdp) await sleep(300);
    }
    assert(swCdp, `Could not find Innote extension service worker among ${lastUrls.join(", ")}`);

    // Wait for YouTube video element & start muted playback (click CC button if needed to trigger timedtext)
    console.log("[4/5] Controlling YouTube player in Edge and checking live 0ms sync with Innote...");
    await sleep(3000);
    await pageCdp.eval(`(async () => {
      const v = document.querySelector("video");
      if (v) {
        v.muted = true;
        v.currentTime = 1.0;
        try { await v.play(); } catch {}
      }
      const cc = document.querySelector(".ytp-subtitles-button");
      if (cc && cc.getAttribute("aria-pressed") === "false") cc.click();
    })()`);

    let extStatus = null;
    const deadline = Date.now() + 18000;
    while (Date.now() < deadline) {
      extStatus = await swCdp.eval(`globalThis.__innoteStatus()`);
      if (extStatus?.connected && extStatus?.mode === "sync" && extStatus?.cueCount > 0) break;
      // Nudge playback + CC once if YouTube delayed loading captions
      await pageCdp.eval(`(() => {
        const v = document.querySelector("video");
        if (v && v.paused) { v.muted = true; v.play().catch(()=>{}); }
      })()`);
      await sleep(500);
    }

    console.log("  [Real YouTube Extension Status]:", JSON.stringify(extStatus));
    // Inspect the actual synced YouTube cues and seek right into the middle of cue #1
    // so we visually verify real Vietnamese translation on the real Innote floating box!
    const sampleCue = await swCdp.eval(`lastTracks?.cues?.[1] || lastTracks?.cues?.[0] || null`);
    console.log("  [Real YouTube Translated Cue Sample]:", JSON.stringify(sampleCue));
    const targetTime = sampleCue ? (sampleCue.start + Math.min(0.6, (sampleCue.end - sampleCue.start) / 2)) : 5.5;
    await pageCdp.eval(`(async () => {
      const v = document.querySelector("video");
      if (v) {
        v.muted = true;
        await new Promise((res) => {
          v.addEventListener("seeked", res, { once: true });
          v.currentTime = ${targetTime};
          setTimeout(res, 1500);
        });
        v.pause();
      }
    })()`);

    // Wait for the REAL Innote WebView2 caption overlay to paint the Vietnamese translation!
    let renderedText = "";
    let lastDebug = null;
    const wvDeadline = Date.now() + 8000;
    while (Date.now() < wvDeadline) {
      try {
        const list = await fetch(`http://127.0.0.1:${webviewPort}/json/list`).then((r) => r.json());
        const capTarget = list.find((t) => String(t.url).includes("caption.html"));
        if (capTarget?.webSocketDebuggerUrl) {
          const capCdp = new CdpClient(capTarget.webSocketDebuggerUrl);
          try {
            lastDebug = await capCdp.eval(`(async () => ({
              text: document.querySelector(".caption-text")?.textContent?.trim() || "",
              orig: document.querySelector(".caption-original")?.textContent?.trim() || "",
              html: document.querySelector(".caption-lines")?.innerHTML || "",
              snap: await window.__TAURI_INTERNALS__.invoke("caption_snapshot"),
              sync: await window.__TAURI_INTERNALS__.invoke("video_sync_status")
            }))()`);
            renderedText = lastDebug?.text || "";
          } finally {
            capCdp.close();
          }
          if (renderedText.length > 0) break;
        }
      } catch { /* booting */ }
      await sleep(300);
    }
    console.log("  [Real Innote Floating Overlay Rendered Text]:", JSON.stringify(renderedText));
    if (!renderedText) console.log("  [Caption WebView Debug]:", JSON.stringify(lastDebug, null, 2));
    await sleep(300);
    const shotPath = join(OUT_DIR, "desktop-youtube-0ms.png");
    captureDesktopScreenshot(shotPath);
    console.log("  [Saved real desktop screenshot]:", shotPath);

    // Also capture a CDP screenshot of the Edge YouTube page itself
    const pagePng = await pageCdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(OUT_DIR, "edge-youtube.png"), Buffer.from(pagePng.data, "base64"));

    assert(extStatus?.connected, `Extension did not connect to live Innote GUI: ${JSON.stringify(extStatus)}`);
    assert.equal(extStatus?.mode, "sync", `Expected YouTube 0ms sync mode, got: ${JSON.stringify(extStatus)}`);
    assert(extStatus?.cueCount > 0, `Expected real YouTube caption cues > 0, got: ${JSON.stringify(extStatus)}`);
    assert(extStatus?.translatedCount > 0, `Expected real YouTube FREE Vietnamese auto-translation cues > 0, got: ${JSON.stringify(extStatus)}`);
    assert(renderedText.length > 0, "Expected REAL Vietnamese text painted inside Innote floating caption window");
    console.log(`[5/5] PASS! Real YouTube ("${extStatus.videoTitle}") synced ${extStatus.cueCount} cues & painted Vietnamese ("${renderedText}") at 0ms!`);
  } finally {
    if (pageCdp) pageCdp.close();
    if (swCdp) swCdp.close();
    if (edge) edge.kill();
    if (innote) innote.kill();
    if (vite) {
      try { execFileSync("taskkill", ["/PID", String(vite.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
    }
    await sleep(800);
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(edgeProfile, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error("\nLIVE VISUAL QA FAILED:", e);
  process.exit(1);
});
