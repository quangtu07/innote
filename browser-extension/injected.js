// MAIN world passive hook: captures YouTube timedtext tracks already fetched by
// the player (and optionally fetches YouTube's free native `tlang` translation
// in the same browser session — 0ms latency, 0 API key, 0% ASR CPU).
(() => {
  if (window.__innoteInjected) return;
  window.__innoteInjected = true;

  let translationMode = "free"; // "off" | "free" | "ai"
  let targetLanguage = "vi";
  let lastSourceTrack = null; // { videoId, lang, baseUrl, origCues }
  let publishSeq = 0;

  const YT_TLANG = {
    vi: "vi",
    en: "en",
    ko: "ko",
    zh: "zh-Hans",
    ja: "ja",
  };

  function normLang(code) {
    const s = String(code || "").toLowerCase();
    if (s.startsWith("zh")) return "zh";
    return s.split(/[-_]/)[0];
  }

  function currentVideoId() {
    try {
      const url = new URL(location.href);
      const v = url.searchParams.get("v");
      if (v) return v;
      const shorts = url.pathname.match(/^\/shorts\/([^/?]+)/);
      if (shorts) return shorts[1];
    } catch {
      /* ignore */
    }
    return location.pathname || "page-video";
  }

  function decodeHtml(raw) {
    return String(raw || "")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function parseJson3(text) {
    const data = JSON.parse(text);
    const events = Array.isArray(data?.events) ? data.events : [];
    const cues = [];
    for (const ev of events) {
      if (typeof ev.tStartMs !== "number" || !Array.isArray(ev.segs)) continue;
      const joined = ev.segs.map((s) => s?.utf8 || "").join("").replace(/\s+/g, " ").trim();
      if (!joined) continue;
      const start = ev.tStartMs / 1000;
      const dur = typeof ev.dDurationMs === "number" && ev.dDurationMs > 0 ? ev.dDurationMs / 1000 : 2.5;
      cues.push({ start, end: start + dur, text: joined });
    }
    return cues;
  }

  function parseTimestamp(str) {
    const parts = str.trim().replace(",", ".").split(":").map(Number);
    if (parts.some((n) => !Number.isFinite(n))) return NaN;
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    return parts[0];
  }

  function parseVtt(text) {
    const blocks = String(text || "").replace(/\r\n/g, "\n").split(/\n\n+/);
    const cues = [];
    for (const block of blocks) {
      const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
      const timeIdx = lines.findIndex((l) => l.includes("-->"));
      if (timeIdx < 0) continue;
      const [rawStart, rawEnd] = lines[timeIdx].split("-->").map((s) => s.trim().split(/\s+/)[0]);
      const start = parseTimestamp(rawStart);
      const end = parseTimestamp(rawEnd);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      const body = decodeHtml(lines.slice(timeIdx + 1).join(" ").replace(/<[^>]+>/g, ""));
      if (body) cues.push({ start, end, text: body });
    }
    return cues;
  }

  function parseXml(text) {
    const cues = [];
    const re = /<text\b[^>]*start="([^"]+)"[^>]*?(?:dur="([^"]+)")?[^>]*>([\s\S]*?)<\/text>/g;
    let m;
    while ((m = re.exec(text))) {
      const start = parseFloat(m[1]);
      const dur = parseFloat(m[2] || "2.5");
      const body = decodeHtml(m[3].replace(/<[^>]+>/g, ""));
      if (Number.isFinite(start) && body) {
        cues.push({ start, end: start + (Number.isFinite(dur) && dur > 0 ? dur : 2.5), text: body });
      }
    }
    return cues;
  }

  function parseBilibiliJson(text) {
    const data = JSON.parse(text);
    const body = Array.isArray(data?.body) ? data.body : [];
    const cues = [];
    for (const item of body) {
      const start = Number(item?.from);
      const end = Number(item?.to);
      const content = decodeHtml(String(item?.content || "").replace(/<[^>]+>/g, ""));
      if (!Number.isFinite(start) || !content) continue;
      cues.push({
        start,
        end: Number.isFinite(end) && end > start ? end : start + 2.5,
        text: content,
      });
    }
    return cues;
  }

  function parseTtmlTime(raw, tickRate) {
    const s = String(raw || "").trim();
    if (!s) return NaN;
    if (/^\d+(?:\.\d+)?t$/i.test(s)) {
      return parseFloat(s) / (tickRate || 10000000);
    }
    if (/^\d+(?:\.\d+)?s$/i.test(s)) return parseFloat(s);
    if (/^\d+(?:\.\d+)?ms$/i.test(s)) return parseFloat(s) / 1000;
    return parseTimestamp(s);
  }

  function parseTtml(text) {
    const tickMatch = text.match(/tickRate="(\d+)"/i);
    const tickRate = tickMatch ? parseFloat(tickMatch[1]) : 10000000;
    const cues = [];
    const re = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    let m;
    while ((m = re.exec(text))) {
      const attrs = m[1] || "";
      const beginM = attrs.match(/\bbegin="([^"]+)"/i);
      const endM = attrs.match(/\bend="([^"]+)"/i);
      const durM = attrs.match(/\bdur="([^"]+)"/i);
      if (!beginM) continue;
      const start = parseTtmlTime(beginM[1], tickRate);
      let end = endM ? parseTtmlTime(endM[1], tickRate) : NaN;
      if (!Number.isFinite(end) && durM) {
        const d = parseTtmlTime(durM[1], tickRate);
        if (Number.isFinite(d)) end = start + d;
      }
      const body = decodeHtml(
        m[2]
          .replace(/<br\s*\/?>/gi, " ")
          .replace(/<[^>]+>/g, "")
      );
      if (Number.isFinite(start) && body) {
        cues.push({ start, end: Number.isFinite(end) && end > start ? end : start + 2.5, text: body });
      }
    }
    return cues;
  }

  function parseTimedText(body) {
    const trimmed = String(body || "").trim();
    if (!trimmed) return [];
    try {
      if (trimmed.startsWith("{")) {
        const yt = parseJson3(trimmed);
        return yt.length ? yt : parseBilibiliJson(trimmed);
      }
      if (trimmed.startsWith("WEBVTT") || /^\d+\s*\r?\n\d{1,2}:\d{2}:\d{2}[,.]\d{3}\s*-->/.test(trimmed)) {
        return parseVtt(trimmed);
      }
      if (trimmed.startsWith("<")) {
        if (/<tt\b/i.test(trimmed) || /<p\b[^>]*\bbegin=/i.test(trimmed)) {
          const ttml = parseTtml(trimmed);
          if (ttml.length) return ttml;
        }
        return parseXml(trimmed);
      }
    } catch {
      /* ignore malformed response */
    }
    return [];
  }

  function isSubtitleUrl(url) {
    if (!url) return false;
    return (
      url.includes("/api/timedtext") ||
      /\.(vtt|srt|ttml|dfxp)(\?|$)/i.test(url) ||
      /aisubtitle\.hdslb\.com|bfs\/subtitle/i.test(url) ||
      (/nflxvideo\.net/i.test(url) && /[?&](o|c)=/i.test(url))
    );
  }

  function pairTranslatedCues(origCues, trCues) {
    if (!Array.isArray(trCues) || !trCues.length) {
      return origCues.map((c) => ({ start: c.start, end: c.end, text: c.text }));
    }
    return origCues.map((orig) => {
      // Exact or closest-start overlap match (handles slight timestamp jitter in YouTube tlang).
      let best = null;
      let bestScore = -1;
      for (const tr of trCues) {
        const overlap = Math.min(orig.end, tr.end) - Math.max(orig.start, tr.start);
        const startDist = Math.abs(orig.start - tr.start);
        const score = overlap > 0 ? overlap + 1 / (1 + startDist) : startDist < 0.6 ? 0.1 / (1 + startDist) : -1;
        if (score > bestScore) {
          bestScore = score;
          best = tr;
        }
      }
      return best && best.text
        ? { start: orig.start, end: orig.end, text: orig.text, translated: best.text }
        : { start: orig.start, end: orig.end, text: orig.text };
    });
  }

  const origFetch = window.fetch;

  function buildTlangUrl(rawUrl, targetLang) {
    try {
      const parsed = new URL(rawUrl, location.href);
      if (!parsed.pathname.includes("/api/timedtext")) return null;
      parsed.searchParams.set("tlang", YT_TLANG[targetLang] || targetLang);
      if (!parsed.searchParams.get("fmt")) parsed.searchParams.set("fmt", "json3");
      return parsed.toString();
    } catch {
      return null;
    }
  }

  async function publishSourceTrack(track) {
    if (!track || !track.origCues?.length) return;
    const seq = ++publishSeq;
    let outCues = track.origCues.map((c) => ({ start: c.start, end: c.end, text: c.text }));
    const needsFreeTranslate =
      translationMode === "free" &&
      targetLanguage &&
      normLang(track.lang) !== normLang(targetLanguage) &&
      track.baseUrl;

    if (needsFreeTranslate && typeof origFetch === "function") {
      const tlangUrl = buildTlangUrl(track.baseUrl, targetLanguage);
      if (tlangUrl) {
        try {
          const res = await origFetch(tlangUrl);
          if (seq !== publishSeq) return;
          if (res && res.ok) {
            const body = await res.text();
            if (seq !== publishSeq) return;
            const trCues = parseTimedText(body);
            if (trCues.length) {
              outCues = pairTranslatedCues(track.origCues, trCues);
            }
          }
        } catch {
          /* fall back cleanly to original cues */
        }
      }
    }

    if (seq !== publishSeq) return;
    window.postMessage(
      {
        source: "innote-page",
        type: "tracks",
        videoId: track.videoId,
        lang: track.lang,
        targetLang: translationMode === "free" ? targetLanguage : "",
        cues: outCues,
      },
      "*"
    );
  }

  function handleInterceptedTrack(url, body) {
    const cues = parseTimedText(body);
    if (!cues.length) return;
    let lang = "";
    let tlang = "";
    let videoId = currentVideoId();
    window.postMessage(
      { source: "innote-page", type: "captions_detected", videoId },
      "*"
    );
    let baseUrl = "";
    try {
      const parsed = new URL(url, location.href);
      lang = parsed.searchParams.get("lang") || "";
      tlang = parsed.searchParams.get("tlang") || "";
      videoId = parsed.searchParams.get("v") || videoId;
      if (parsed.pathname.includes("/api/timedtext")) {
        const clean = new URL(parsed.toString());
        clean.searchParams.delete("tlang");
        baseUrl = clean.toString();
      }
    } catch {
      /* ignore */
    }
    // If YouTube itself fetched a `tlang` translated track, pair it if we already have source cues.
    if (tlang) {
      if (lastSourceTrack && lastSourceTrack.videoId === videoId && translationMode === "free") {
        const paired = pairTranslatedCues(lastSourceTrack.origCues, cues);
        window.postMessage(
          {
            source: "innote-page",
            type: "tracks",
            videoId,
            lang: lastSourceTrack.lang,
            targetLang: normLang(tlang),
            cues: paired,
          },
          "*"
        );
      }
      return;
    }
    lastSourceTrack = { videoId, lang, baseUrl, origCues: cues };
    void publishSourceTrack(lastSourceTrack);
  }

  // Receive live preference changes from content.js (when user picks language/mode in popup).
  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== "innote-content") return;
    if (event.data.type === "pref") {
      const nextMode = event.data.translationMode || "free";
      const nextLang = event.data.targetLanguage || "vi";
      const changed = nextMode !== translationMode || nextLang !== targetLanguage;
      translationMode = nextMode;
      targetLanguage = nextLang;
      if (changed && lastSourceTrack && lastSourceTrack.videoId === currentVideoId()) {
        void publishSourceTrack(lastSourceTrack);
      }
    }
  });

  // Hook fetch passively for YouTube /api/timedtext and .vtt caption tracks.
  if (typeof origFetch === "function") {
    window.fetch = function (...args) {
      const req = args[0];
      const url = typeof req === "string" ? req : req?.url || "";
      const promise = origFetch.apply(this, args);
      if (isSubtitleUrl(url)) {
        promise
          .then((res) => {
            if (res && res.ok) return res.clone().text().then((txt) => handleInterceptedTrack(url, txt));
          })
          .catch(() => {});
      }
      return promise;
    };
  }

  // Hook XMLHttpRequest passively for legacy YouTube caption loads.
  const OrigXHR = window.XMLHttpRequest;
  if (OrigXHR && OrigXHR.prototype) {
    const origOpen = OrigXHR.prototype.open;
    const origSend = OrigXHR.prototype.send;
    OrigXHR.prototype.open = function (method, url, ...rest) {
      this.__innoteUrl = typeof url === "string" ? url : String(url || "");
      return origOpen.call(this, method, url, ...rest);
    };
    OrigXHR.prototype.send = function (...args) {
      if (isSubtitleUrl(this.__innoteUrl)) {
        this.addEventListener("load", () => {
          try {
            if (this.status >= 200 && this.status < 300 && typeof this.responseText === "string") {
              handleInterceptedTrack(this.__innoteUrl, this.responseText);
            }
          } catch {
            /* ignore */
          }
        });
      }
      return origSend.apply(this, args);
    };
  }

  // Auto-load YouTube's embedded caption track metadata if user hasn't toggled CC yet.
  let fetchedTrackForVideo = "";
  function tryAutoFetchYoutubeTrack() {
    if (!location.hostname.includes("youtube.com")) return;
    const vid = currentVideoId();
    if (!vid || vid === fetchedTrackForVideo) return;
    const player = document.querySelector("#movie_player");
    const resp =
      (typeof player?.getPlayerResponse === "function" ? player.getPlayerResponse() : null) ||
      document.querySelector("ytd-watch-flexy")?.playerData ||
      document.querySelector("ytd-app")?.data?.playerResponse ||
      window.ytInitialPlayerResponse ||
      null;
    const tracks = resp?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
    if (!Array.isArray(tracks) || !tracks.length) return;
    const chosen = tracks.find((t) => !t.kind) || tracks[0];
    if (!chosen?.baseUrl) return;
    fetchedTrackForVideo = vid;
    window.postMessage(
      { source: "innote-page", type: "captions_detected", videoId: vid },
      "*"
    );
    const url = chosen.baseUrl.includes("fmt=")
      ? chosen.baseUrl
      : `${chosen.baseUrl}&fmt=json3`;
    origFetch(url)
      .then((r) => (r.ok ? r.text() : ""))
      .then((txt) => {
        if (txt) handleInterceptedTrack(url, txt);
      })
      .catch(() => {});
  }

  window.addEventListener("yt-navigate-finish", () => {
    lastSourceTrack = null;
    setTimeout(tryAutoFetchYoutubeTrack, 600);
    setTimeout(tryAutoFetchYoutubeTrack, 2000);
  });
  setTimeout(tryAutoFetchYoutubeTrack, 900);
  setTimeout(tryAutoFetchYoutubeTrack, 2200);
})();
