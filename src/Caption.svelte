<script lang="ts">
  import { onMount, tick } from "svelte";
  import { emit, listen } from "@tauri-apps/api/event";
  import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
  import { PhysicalPosition, PhysicalSize } from "@tauri-apps/api/dpi";
  import { invoke } from "@tauri-apps/api/core";
  import { CaptionPresentation } from "./lib/caption-presentation";
  import { CaptionPager, fitCaptionPage, fitCaptionTail } from "./lib/caption-pages";

  interface CaptionTextEvent {
    text: string;
    original: string;
    final_: boolean;
    translating?: boolean;
  }
  interface CaptionStatusEvent {
    state: string;
    provider: string;
    sending: boolean;
    message: string;
  }
  import { readCaptionStyle, CAPTION_STYLE_KEY } from "./lib/caption-style";
  const BOUNDS_KEY = "innote.caption.bounds";
  function saveBounds() {
    try {
      localStorage.setItem(BOUNDS_KEY, JSON.stringify(bounds));
    } catch {
      /* best-effort */
    }
  }

  let style = readCaptionStyle();
  let bounds: { x: number; y: number; w: number; h: number } | null = null;
  let text = "";
  let translatedLine: HTMLDivElement;
  let originalLine: HTMLDivElement;
  let captionLines: HTMLDivElement;
  let textProbe: HTMLDivElement;
  let originalProbe: HTMLDivElement;
  let pager = new CaptionPager();
  let pageTimer: ReturnType<typeof setTimeout> | undefined;
  let layoutRevision=0;
  let hasOriginal=false;
  let isTranslating=false;
  const presentation = new CaptionPresentation();
  let disposed = false;
  let textRevision=0;
  let statusRevision=0;
  // Zero-reflow Canvas 2D text measurer: avoids 6-10x forced synchronous DOM
  // layout reflows per incoming word while watching video on weak CPUs.
  const measureCanvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
  const measureCtx = measureCanvas?.getContext("2d") ?? null;
  interface TextMetricsCache {
    width: number;
    height: number;
    mainFont: string;
    mainLineHeight: number;
    origFont: string;
    origLineHeight: number;
  }
  let metricsCache: TextMetricsCache | null = null;
  function invalidateMetrics() {
    metricsCache = null;
  }
  function getMetrics(): TextMetricsCache | null {
    if (!captionLines || !textProbe || !originalProbe) return null;
    const width = captionLines.clientWidth;
    const height = captionLines.clientHeight;
    if (metricsCache && metricsCache.width === width && metricsCache.height === height) {
      return metricsCache;
    }
    const ms = getComputedStyle(textProbe);
    const os = getComputedStyle(originalProbe);
    metricsCache = {
      width,
      height,
      mainFont: `${ms.fontWeight} ${ms.fontSize} ${ms.fontFamily}`,
      mainLineHeight: parseFloat(ms.lineHeight) || parseFloat(ms.fontSize) * 1.45,
      origFont: `${os.fontWeight} ${os.fontSize} ${os.fontFamily}`,
      origLineHeight: parseFloat(os.lineHeight) || parseFloat(os.fontSize) * 1.4,
    };
    return metricsCache;
  }
  function estimateHeightCanvas(value: string, font: string, lineHeight: number, maxWidth: number): number {
    if (!measureCtx || !value) return 0;
    const safeWidth = Math.max(20, maxWidth - 2);
    measureCtx.font = font;
    // Fast path: single line fit
    if (measureCtx.measureText(value).width <= safeWidth) return lineHeight;
    let lines = 1;
    let currentWidth = 0;
    const tokens = value.split(/(\s+)/);
    for (const token of tokens) {
      if (!token) continue;
      const w = measureCtx.measureText(token).width;
      if (currentWidth + w <= safeWidth) {
        currentWidth += w;
      } else if (/^\s+$/.test(token)) {
        // Trailing whitespace wraps cleanly onto next line
        lines += 1;
        currentWidth = 0;
      } else if (w <= safeWidth) {
        lines += 1;
        currentWidth = w;
      } else {
        // Long word / CJK chunk: wrap by code point
        for (const ch of Array.from(token)) {
          const cw = measureCtx.measureText(ch).width;
          if (currentWidth + cw > safeWidth && currentWidth > 0) {
            lines += 1;
            currentWidth = cw;
          } else {
            currentWidth += cw;
          }
        }
      }
    }
    return lines * lineHeight;
  }
  async function updateCaption(payload: CaptionTextEvent) {
    presentation.push({...payload,original:payload.original??""});
    await applyPresentation();
  }
  async function applyPresentation(force=false) {
    if (force) invalidateMetrics();
    const cue=presentation.view(style.showOriginal);
    const nextMode=presentation.isTranslating();
    isTranslating=nextMode;
    hasOriginal=style.showOriginal&&!!cue.original;
    pager.set(cue.text,style.showOriginal?cue.original:"",Date.now(),cue.final_);
    await renderPage();
  }
  async function renderPage() {
    const revision=++layoutRevision;
    clearTimeout(pageTimer);
    await tick();
    if(disposed||revision!==layoutRevision||!captionLines||!textProbe||!originalProbe)return;
    const m = getMetrics();
    if (!m) return;
    const { height, width, origLineHeight: originalLineHeight, mainLineHeight } = m;
    const maxOriginalBudget = hasOriginal && height >= originalLineHeight + mainLineHeight + 8
      ? Math.min(
          Math.max(originalLineHeight + 2, Math.min(height * 0.42, originalLineHeight * 2 + 2)),
          Math.max(0, height - mainLineHeight - 10),
        )
      : 0;
    // Measure actual height needed by the original line (e.g. 1 line = ~23px)
    // instead of reserving a fixed 38% block that steals vertical space from
    // the translated subtitle and prematurely splits 2-line cues onto Page 2.
    const cueView = presentation.view(style.showOriginal);
    const origActualHeight =
      maxOriginalBudget && cueView.original
        ? Math.min(
            maxOriginalBudget,
            Math.max(
              originalLineHeight,
              measureCtx
                ? estimateHeightCanvas(cueView.original, m.origFont, originalLineHeight, width)
                : originalLineHeight,
            ),
          )
        : 0;
    const originalHeight = origActualHeight > 0 ? origActualHeight + 2 : 0;
    const targetHeight = Math.max(0, height - originalHeight - (originalHeight ? 6 : 0) - 2);
    const fitsCanvas = (font: string, lh: number, budget: number) => (part: string) =>
      estimateHeightCanvas(part, font, lh, width) <= budget;
    const fitsDom = (probe: HTMLDivElement, budget: number) => {
      probe.style.width = `${width}px`;
      return (part: string) => {
        probe.textContent = part;
        return probe.getBoundingClientRect().height <= budget;
      };
    };
    const mainFits = measureCtx
      ? fitsCanvas(m.mainFont, mainLineHeight, targetHeight)
      : fitsDom(textProbe, targetHeight);
    const origFits = originalHeight
      ? (measureCtx
          ? fitsCanvas(m.origFont, originalLineHeight, originalHeight - 2)
          : fitsDom(originalProbe, originalHeight - 2))
      : null;
    const fitMain = (value: string, start: number) => fitCaptionPage(value, start, mainFits);
    const fitOrig = origFits
      ? (value: string, start: number) => fitCaptionPage(value, start, origFits)
      : (value: string) => ({ text: "", end: value.length });
    const tailMain = (value: string) => fitCaptionTail(value, mainFits);
    const tailOrig = origFits
      ? (value: string) => fitCaptionTail(value, origFits)
      : () => ({ text: "", start: 0 });
    const page=pager.layout(fitMain, fitOrig, Date.now(), tailMain, tailOrig);
    text=page.text;original=page.original;
    if(page.delay!==null)pageTimer=setTimeout(()=>{pager.advance();void renderPage();},page.delay);
  }
  function syncStyle(){style=readCaptionStyle();void applyPresentation(true);}
  let original = "";
  let status: CaptionStatusEvent = {
    state: "idle",
    provider: "",
    sending: false,
    message: "",
  };
  let passthrough = true;
  const appWindow = getCurrentWebviewWindow();

  // Keep pointer capture while resizing a transparent WebView. Applying the
  // latest position after the async size lookup also handles fast drags.
  function startGesture(event: PointerEvent, direction: string) {
    if (event.button !== 0) return;
    event.preventDefault();
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    const start = { x: event.screenX, y: event.screenY };
    let pointer = { ...start };
    let origin: { x: number; y: number; w: number; h: number } | null = null;
    let dirty = false,
      applying = false;
    async function apply() {
      if (!origin || applying) return;
      applying = true;
      try {
        while (dirty) {
          dirty = false;
          const dx = Math.round((pointer.x - start.x) * devicePixelRatio);
          const dy = Math.round((pointer.y - start.y) * devicePixelRatio);
          if (direction === "move") {
            await appWindow.setPosition(
              new PhysicalPosition(origin.x + dx, origin.y + dy),
            );
          } else {
            const west = direction.includes("West"),
              north = direction.includes("North");
            const w = Math.max(
              Math.round(180 * devicePixelRatio),
              origin.w + (west ? -dx : dx),
            );
            const h = Math.max(
              Math.round(90 * devicePixelRatio),
              origin.h + (north ? -dy : dy),
            );
            await appWindow.setSize(new PhysicalSize(w, h));
            if (west || north) {
              await appWindow.setPosition(
                new PhysicalPosition(
                  origin.x + (west ? origin.w - w : 0),
                  origin.y + (north ? origin.h - h : 0),
                ),
              );
            }
          }
        }
      } catch (e) {
        status = { ...status, message: String(e) };
      } finally {
        applying = false;
      }
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return;
      pointer = { x: e.screenX, y: e.screenY };
      dirty = true;
      void apply();
    };
    const end = (e: PointerEvent) => {
      move(e);
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", end);
      target.removeEventListener("pointercancel", end);
      if (target.hasPointerCapture(event.pointerId))
        target.releasePointerCapture(event.pointerId);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", end);
    target.addEventListener("pointercancel", end);
    void Promise.all([appWindow.outerPosition(), appWindow.innerSize()]).then(
      ([position, size]) => {
        origin = {
          x: position.x,
          y: position.y,
          w: size.width,
          h: size.height,
        };
        void apply();
      },
    );
  }
  async function enableDirectDragging() {
    try { await appWindow.setIgnoreCursorEvents(false); passthrough = false; }
    catch { void emit("caption-layout-error", {}).catch(() => {}); }
  }

  onMount(() => {
    void enableDirectDragging();
    const unlisteners: Array<() => void> = [];
    const track = (p: Promise<() => void>) =>
      p
        .then((fn) => {
          if (disposed) fn();
          else unlisteners.push(fn);
        })
        .catch(() => {});
    track(
      listen<CaptionTextEvent>("caption-text", ({ payload }) => {
        textRevision++;
        void updateCaption(payload);
      }),
    );
    track(
      listen<CaptionStatusEvent>("caption-status", ({ payload }) => {
        statusRevision++;
        status = payload;
        if (["idle","error","connecting"].includes(payload.state)) { clearTimeout(pageTimer);pager=new CaptionPager();presentation.clear();isTranslating=false;text = ""; original = ""; }
      }),
    );
    track(listen<boolean>("caption-mode",({payload})=>{textRevision++;presentation.setMode(payload);void applyPresentation();}));
    track(listen<boolean>("video-sync-bilingual", ({ payload }) => {
      style = { ...style, showOriginal: Boolean(payload) };
      try { localStorage.setItem(CAPTION_STYLE_KEY, JSON.stringify(style)); } catch { /* ignore */ }
      void applyPresentation(true);
    }));
    track(listen("caption-style", syncStyle));
    const syncStorage = (event: StorageEvent) => {
      if (event.key === CAPTION_STYLE_KEY) syncStyle();
    };
    window.addEventListener("storage", syncStorage);
    const relayout=()=>{invalidateMetrics();void renderPage();};
    window.addEventListener("resize",relayout);
    const initialTextRevision=textRevision,initialStatusRevision=statusRevision;
    void invoke<{ status: CaptionStatusEvent; caption: CaptionTextEvent; translating?:boolean; paired?:CaptionTextEvent|null }>(
      "caption_snapshot",
    )
      .then((s) => {
        if (!disposed) {
          if(statusRevision===initialStatusRevision)status = s.status;
          const activeStatus = statusRevision === initialStatusRevision ? s.status : status;
          if (textRevision===initialTextRevision && (activeStatus.sending || activeStatus.state === "stopping" || activeStatus.state === "active")) {presentation.restore(s);void applyPresentation();}
        }
      })
      .catch(() => {});
    // Rust owns close handling and stops the worker; avoid a second WebView
    // close listener that requires an additional native destroy permission.
    const saved = (() => {
      try {
        return JSON.parse(localStorage.getItem(BOUNDS_KEY) ?? "null");
      } catch {
        return null;
      }
    })();
    if (saved && saved.x !== undefined && saved.y !== undefined) {
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(Math.round(180 * dpr), saved.w || Math.round(640 * dpr));
      const h = Math.max(Math.round(90 * dpr), saved.h || Math.round(130 * dpr));
      const maxX = Math.max(0, Math.round(screen.availWidth * dpr) - w);
      const maxY = Math.max(0, Math.round(screen.availHeight * dpr) - h);
      const clampedX = Math.min(Math.max(0, Math.round(saved.x)), maxX);
      const clampedY = Math.min(Math.max(0, Math.round(saved.y)), maxY);
      void appWindow.setSize(new PhysicalSize(w, h));
      void appWindow.setPosition(new PhysicalPosition(clampedX, clampedY));
    }
    track(
      appWindow.onMoved((event) => {
        const pos = event.payload;
        bounds = { x: pos.x, y: pos.y, w: bounds?.w ?? 0, h: bounds?.h ?? 0 };
        saveBounds();
      }),
    );
    track(
      appWindow.onResized((event) => {
        const size = event.payload;
        bounds = {
          x: bounds?.x ?? 0,
          y: bounds?.y ?? 0,
          w: size.width,
          h: size.height,
        };
        saveBounds();
        requestAnimationFrame(() => {
          void renderPage();
        });
      }),
    );
    return () => {
      disposed = true;
      clearTimeout(pageTimer);
      window.removeEventListener("storage", syncStorage);
      window.removeEventListener("resize",relayout);
      unlisteners.forEach((fn) => fn());
    };
  });

</script>
<svelte:head><title>Innote — Phụ đề</title></svelte:head>
<div class="caption-root" class:bilingual={hasOriginal} data-passthrough={passthrough} style={`--font-size:${style.fontSize}px; --text-color:${style.color}; text-align:${style.align}; background-color:${style.transparent ? "transparent" : style.backgroundColor};`} role="presentation" onpointerdown={(e) => startGesture(e, "move")}>
  <div class="caption-lines" bind:this={captionLines}>
    {#if style.showOriginal && original.trim()}<div class="caption-original" bind:this={originalLine}>{original}</div>{/if}
    {#if text}<div class="caption-text" bind:this={translatedLine}>{text}</div>{/if}
    {#if !text && !original && style.showOriginal && isTranslating && status.state === "idle"}<div class="caption-placeholder">Đang chờ cặp bản gốc và bản dịch…</div>
    {:else if !text && !original && status.state === "idle"}<div class="caption-placeholder">Kéo dòng chữ này để đặt vị trí phụ đề</div>{/if}
  </div>
  <div class="caption-probe-target caption-probe" aria-hidden="true" bind:this={textProbe}></div>
  <div class="caption-probe-original caption-probe" aria-hidden="true" bind:this={originalProbe}></div>
  {#each ["NorthWest", "NorthEast", "SouthWest", "SouthEast"] as direction}
      <span class="resize" class:west={direction.includes("West")} class:north={direction.includes("North")} role="presentation" onpointerdown={(e) => { e.stopPropagation(); startGesture(e,direction); }}></span>
  {/each}
</div>
<style>
  .caption-root { width: 100vw; height: 100vh; padding: 10px 20px; border-radius: 12px; cursor: grab; touch-action: none; box-sizing: border-box; overflow: hidden; user-select: none; --display-font-size: min(var(--font-size), max(12px, calc((100vh - 20px) / 2.5))); }
  .caption-root.bilingual { --display-font-size: min(var(--font-size), max(12px, calc((100vh - 24px) / 3.3))); }
  .caption-lines { height: 100%; min-height: 0; display: flex; flex-direction: column; justify-content: flex-end; gap: 6px; pointer-events: none; overflow: hidden; }
  .caption-root:active { cursor: grabbing; }
  .caption-text, .caption-placeholder, .caption-probe-target { min-height: 0; flex-shrink: 0; color: var(--text-color); font-size: var(--display-font-size); line-height: 1.32; font-weight: 600; overflow: hidden; overflow-wrap: anywhere; text-shadow: -1px -1px 1px #101c17, 1px -1px 1px #101c17, -1px 1px 1px #101c17, 1px 1px 1px #101c17, 0 2px 4px #101c17; scrollbar-width: none; }
  .caption-original, .caption-probe-original { min-height: 0; flex-shrink: 0; font-size: max(12px, calc(var(--display-font-size) * .72)); line-height: 1.28; color: var(--text-color); opacity: 0.92; overflow: hidden; scrollbar-width: none; overflow-wrap: anywhere; text-shadow: 0 1px 2px #101c17, 1px 0 2px #101c17, -1px 0 2px #101c17; }
  .caption-probe { position: fixed; left: -20000px; top: 0; height: auto; max-height: none; visibility: hidden; pointer-events: none; }
  .resize { position: absolute; width: 20px; height: 20px; z-index: 1; right: 0; bottom: 0; touch-action: none; cursor: nwse-resize; }
  .resize.west { left: 0; right: auto; cursor: nesw-resize; }
  .resize.north { top: 0; bottom: auto; cursor: nesw-resize; }
  .resize.north.west { cursor: nwse-resize; }
  @media(max-height:120px) { .caption-root { padding: 6px 12px; } .caption-lines { gap: 4px; } }
</style>
