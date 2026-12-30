// MV3 Service Worker: maintains a local-only WebSocket connection to Innote
// (127.0.0.1:47831) — zero external servers, zero cloud telemetry.
const DEFAULT_PORT = 47831;
let port = DEFAULT_PORT;
let enabled = true;
let translationMode = "free"; // "off" | "free" | "ai"
let targetLanguage = "vi";
let showOriginal = false;
let ws = null;
let reconnectTimer = null;
let backoffMs = 500;
let lastHello = null;
let lastTracks = null;
let lastState = null;

let statusState = {
  connected: false,
  mode: "idle",
  videoTitle: "",
  cueCount: 0,
  translatedCount: 0,
  translationMode: "free",
  targetLanguage: "vi",
  showOriginal: false,
  aiAvailable: false,
  port: DEFAULT_PORT,
  enabled: true,
};
globalThis.__innoteStatus = () => statusState;

chrome.storage.local.get(
  { enabled: true, port: DEFAULT_PORT, translationMode: "free", targetLanguage: "vi", showOriginal: false },
  (res) => {
    enabled = res.enabled !== false;
    port = Number(res.port) || DEFAULT_PORT;
    translationMode = res.translationMode || "free";
    targetLanguage = res.targetLanguage || "vi";
    showOriginal = Boolean(res.showOriginal);
    statusState.enabled = enabled;
    statusState.port = port;
    statusState.translationMode = translationMode;
    statusState.targetLanguage = targetLanguage;
    statusState.showOriginal = showOriginal;
    updateBadge();
    if (enabled) connect();
  }
);

chrome.storage.onChanged.addListener((changes) => {
  let configChanged = false;
  if (changes.enabled) {
    enabled = changes.enabled.newValue !== false;
    statusState.enabled = enabled;
    if (!enabled) {
      sendRaw({ type: "bye" });
      closeSocket();
    } else {
      connect();
    }
    updateBadge();
  }
  if (changes.translationMode) {
    translationMode = changes.translationMode.newValue || "free";
    statusState.translationMode = translationMode;
    configChanged = true;
  }
  if (changes.targetLanguage) {
    targetLanguage = changes.targetLanguage.newValue || "vi";
    statusState.targetLanguage = targetLanguage;
    configChanged = true;
  }
  if (changes.showOriginal) {
    showOriginal = Boolean(changes.showOriginal.newValue);
    statusState.showOriginal = showOriginal;
    configChanged = true;
  }
  if (changes.port) {
    port = Number(changes.port.newValue) || DEFAULT_PORT;
    statusState.port = port;
    closeSocket();
    if (enabled) connect();
  }
  if (configChanged && enabled) {
    sendRaw({ type: "config", translationMode, targetLanguage, showOriginal });
  }
});

function updateBadge() {
  if (!enabled || !statusState.connected) {
    chrome.action.setBadgeText({ text: "" });
    return;
  }
  if (statusState.mode === "sync") {
    chrome.action.setBadgeText({ text: "0ms" });
    chrome.action.setBadgeBackgroundColor({ color: "#146b56" });
  } else if (statusState.mode === "fallback") {
    chrome.action.setBadgeText({ text: "ASR" });
    chrome.action.setBadgeBackgroundColor({ color: "#c97a16" });
  } else {
    chrome.action.setBadgeText({ text: "ON" });
    chrome.action.setBadgeBackgroundColor({ color: "#146b56" });
  }
}

function closeSocket() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (ws) {
    try {
      ws.onclose = null;
      ws.close();
    } catch {
      /* ignore */
    }
    ws = null;
  }
  statusState.connected = false;
  statusState.mode = "idle";
  updateBadge();
}

function scheduleReconnect() {
  if (!enabled || reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, backoffMs);
  backoffMs = Math.min(5000, backoffMs * 2);
}

function sendRaw(payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function connect() {
  if (!enabled) return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  try {
    ws = new WebSocket(`ws://127.0.0.1:${port}`);
  } catch {
    scheduleReconnect();
    return;
  }
  ws.onopen = () => {
    backoffMs = 500;
    statusState.connected = true;
    updateBadge();
    sendRaw({ type: "config", translationMode, targetLanguage, showOriginal });
    if (lastHello) sendRaw(lastHello);
    if (lastTracks) sendRaw(lastTracks);
    if (lastState) sendRaw(lastState);
  };
  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(String(event.data || "{}"));
      if (msg.type === "status") {
        statusState = {
          ...statusState,
          connected: true,
          mode: msg.mode || statusState.mode,
          videoTitle: msg.videoTitle ?? statusState.videoTitle,
          cueCount: msg.cueCount ?? statusState.cueCount,
          translatedCount: msg.translatedCount ?? statusState.translatedCount,
          aiAvailable: typeof msg.aiAvailable === "boolean" ? msg.aiAvailable : statusState.aiAvailable,
        };
        updateBadge();
      }
    } catch {
      /* ignore */
    }
  };
  ws.onerror = () => {
    /* onclose handles reconnect */
  };
  ws.onclose = () => {
    ws = null;
    statusState.connected = false;
    statusState.mode = "idle";
    updateBadge();
    scheduleReconnect();
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;
  if (msg.type === "get_status") {
    sendResponse(statusState);
    return false;
  }
  if (msg.type === "hello") {
    lastHello = msg;
    statusState.videoTitle = msg.title || "";
    if (!lastTracks || lastTracks.videoId !== msg.videoId) {
      lastTracks = null;
      statusState.cueCount = 0;
      statusState.translatedCount = 0;
    }
  } else if (msg.type === "tracks") {
    lastTracks = msg;
    statusState.cueCount = Array.isArray(msg.cues) ? msg.cues.length : 0;
    statusState.translatedCount = Array.isArray(msg.cues)
      ? msg.cues.filter((c) => c && c.translated).length
      : 0;
  } else if (msg.type === "state") {
    lastState = msg;
  } else if (msg.type === "bye") {
    lastHello = null;
    lastTracks = null;
    lastState = null;
    statusState.mode = "idle";
    statusState.videoTitle = "";
    statusState.cueCount = 0;
    statusState.translatedCount = 0;
    updateBadge();
  }
  if (enabled) {
    if (!ws || ws.readyState !== WebSocket.OPEN) connect();
    sendRaw(msg);
  }
  sendResponse({ ok: true });
  return false;
});
