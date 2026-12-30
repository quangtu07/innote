// ISOLATED world content script: tracks active <video> playback + HTML5 textTracks,
// syncs language/mode preferences to injected.js, and forwards cues to background.js.
(() => {
  if (window.__innoteContent) return;
  window.__innoteContent = true;

  let enabled = true;
  let translationMode = "free";
  let targetLanguage = "vi";
  let activeVideo = null;
  let lastVideoId = "";
  let sentTrackKey = "";
  let timedTextVideoId = "";
  let hasCaptions = false;
  let noCaptionNotified = "";
  let playStartedAt = 0;
  let heartbeat = null;

  function pushPrefsToPage() {
    window.postMessage(
      {
        source: "innote-content",
        type: "pref",
        translationMode,
        targetLanguage,
      },
      "*"
    );
  }

  chrome.storage.local.get(
    { enabled: true, translationMode: "free", targetLanguage: "vi" },
    (res) => {
      enabled = res.enabled !== false;
      translationMode = res.translationMode || "free";
      targetLanguage = res.targetLanguage || "vi";
      pushPrefsToPage();
    }
  );

  chrome.storage.onChanged.addListener((changes) => {
    let prefChanged = false;
    if (changes.enabled) {
      enabled = changes.enabled.newValue !== false;
      if (!enabled) {
        send({ type: "bye" });
      } else if (activeVideo) {
        sendHello(activeVideo);
        sendState(activeVideo);
      }
    }
    if (changes.translationMode) {
      translationMode = changes.translationMode.newValue || "free";
      prefChanged = true;
    }
    if (changes.targetLanguage) {
      targetLanguage = changes.targetLanguage.newValue || "vi";
      prefChanged = true;
    }
    if (prefChanged) {
      sentTrackKey = "";
      pushPrefsToPage();
    }
  });

  function videoId() {
    try {
      const url = new URL(location.href);
      const v = url.searchParams.get("v");
      if (v) return v;
      const shorts = url.pathname.match(/^\/shorts\/([^/?]+)/);
      if (shorts) return shorts[1];
    } catch {
      /* ignore */
    }
    const src = activeVideo?.currentSrc || "";
    return `${location.hostname}${location.pathname}${src ? "#" + src.slice(-32) : ""}`;
  }

  function videoTitle() {
    const yt = document.querySelector("h1.ytd-watch-metadata yt-formatted-string, h1.title");
    return (yt?.textContent || document.title || "").replace(/\s*-\s*YouTube\s*$/i, "").trim();
  }

  function send(msg) {
    if (!enabled && msg.type !== "bye") return;
    try {
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch {
      /* extension context invalidated on reload */
    }
  }

  function sendHello(video) {
    const vid = videoId();
    if (vid !== lastVideoId) {
      lastVideoId = vid;
      sentTrackKey = "";
      timedTextVideoId = "";
      hasCaptions = false;
      noCaptionNotified = "";
      playStartedAt = 0;
    }
    send({
      type: "hello",
      client: "innote-ext",
      version: "1.2.0",
      videoId: vid,
      title: videoTitle(),
      url: location.href,
      hasCaptions,
    });
  }

  function readHtml5Tracks(video) {
    if (!video || !video.textTracks || video.textTracks.length === 0) return false;
    const vid = videoId();
    if (timedTextVideoId === vid) return true;
    let best = null;
    for (let i = 0; i < video.textTracks.length; i++) {
      const tr = video.textTracks[i];
      if (!["subtitles", "captions"].includes(tr.kind)) continue;
      if (tr.mode === "disabled") tr.mode = "hidden";
      if (tr.cues && tr.cues.length > 0) {
        best = tr;
        break;
      }
      if (!best) best = tr;
    }
    if (!best || !best.cues || best.cues.length === 0) return false;
    const cues = [];
    for (let i = 0; i < best.cues.length; i++) {
      const c = best.cues[i];
      const text = String(c.text || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (!text || !Number.isFinite(c.startTime) || !Number.isFinite(c.endTime)) continue;
      cues.push({ start: c.startTime, end: c.endTime, text });
    }
    if (!cues.length) return false;
    const key = `html5:${vid}:${best.language || ""}:${cues.length}:${cues[0].text.slice(0, 32)}`;
    if (key === sentTrackKey) return true;
    sentTrackKey = key;
    hasCaptions = true;
    send({
      type: "tracks",
      videoId: vid,
      lang: best.language || "",
      cues,
    });
    return true;
  }

  function sendState(video) {
    if (!video) return;
    const vid = videoId();
    if (vid !== lastVideoId) {
      sendHello(video);
    }
    readHtml5Tracks(video);
    send({
      type: "state",
      videoId: vid,
      currentTime: Number.isFinite(video.currentTime) ? video.currentTime : 0,
      paused: Boolean(video.paused || video.ended),
      playbackRate: Number.isFinite(video.playbackRate) && video.playbackRate > 0 ? video.playbackRate : 1,
      hasCaptions,
    });
    if (!video.paused && !video.ended) {
      if (!playStartedAt) playStartedAt = Date.now();
      const noCapDelay = location.hostname.includes("youtube.com") ? 3500 : 1500;
      if (!hasCaptions && noCaptionNotified !== vid && Date.now() - playStartedAt > noCapDelay) {
        noCaptionNotified = vid;
        send({ type: "no_captions", videoId: vid, title: videoTitle() });
      }
    }
  }

  function stopHeartbeat() {
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  }

  function startHeartbeat(video) {
    stopHeartbeat();
    heartbeat = setInterval(() => {
      if (!activeVideo || activeVideo.paused || activeVideo.ended) {
        stopHeartbeat();
        return;
      }
      sendState(activeVideo);
    }, 250);
  }

  function attachVideo(video) {
    if (!video || video === activeVideo) return;
    activeVideo = video;
    sendHello(video);
    readHtml5Tracks(video);

    const onPlay = () => {
      playStartedAt = Date.now();
      sendHello(video);
      sendState(video);
      startHeartbeat(video);
    };
    const onPauseOrSeek = () => {
      sendState(video);
      if (video.paused || video.ended) stopHeartbeat();
    };
    const onRate = () => sendState(video);

    video.addEventListener("play", onPlay);
    video.addEventListener("playing", onPlay);
    video.addEventListener("pause", onPauseOrSeek);
    video.addEventListener("ended", onPauseOrSeek);
    video.addEventListener("seeked", onPauseOrSeek);
    video.addEventListener("ratechange", onRate);
    video.addEventListener("loadedmetadata", () => {
      sendHello(video);
      readHtml5Tracks(video);
      sendState(video);
    });
    if (video.textTracks) {
      video.textTracks.addEventListener("addtrack", () => {
        readHtml5Tracks(video);
        sendState(video);
      });
    }
    if (!video.paused && !video.ended) {
      onPlay();
    } else {
      sendState(video);
    }
  }

  function scanForVideo() {
    const videos = Array.from(document.querySelectorAll("video"));
    if (!videos.length) return;
    const playing = videos.find((v) => !v.paused && !v.ended) || videos[0];
    attachVideo(playing);
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== "innote-page") return;
    if (event.data.type === "captions_detected") {
      const vid = event.data.videoId || videoId();
      if (vid === videoId()) {
        hasCaptions = true;
        noCaptionNotified = "";
      }
      return;
    }
    if (event.data.type === "tracks" && Array.isArray(event.data.cues) && event.data.cues.length) {
      const vid = event.data.videoId || videoId();
      const firstText = String(event.data.cues[0]?.text || "").slice(0, 32);
      const firstTr = String(event.data.cues[0]?.translated || "").slice(0, 32);
      const key = `timedtext:${vid}:${event.data.lang || ""}:${event.data.targetLang || ""}:${event.data.cues.length}:${firstText}:${firstTr}`;
      if (key === sentTrackKey) return;
      sentTrackKey = key;
      timedTextVideoId = vid;
      hasCaptions = true;
      noCaptionNotified = "";
      send({
        type: "tracks",
        videoId: vid,
        lang: event.data.lang || "",
        cues: event.data.cues,
      });
      if (activeVideo) sendState(activeVideo);
    }
  });

  window.addEventListener("yt-navigate-finish", () => {
    setTimeout(() => {
      pushPrefsToPage();
      if (activeVideo) {
        sendHello(activeVideo);
        sendState(activeVideo);
      } else {
        scanForVideo();
      }
    }, 300);
  });

  window.addEventListener("pagehide", () => {
    stopHeartbeat();
    send({ type: "bye" });
  });

  pushPrefsToPage();
  scanForVideo();
  const observer = new MutationObserver(() => scanForVideo());
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();
