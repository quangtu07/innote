const badge = document.getElementById("badge");
const conn = document.getElementById("conn");
const video = document.getElementById("video");
const cues = document.getElementById("cues");
const enabledEl = document.getElementById("enabled");
const modeEl = document.getElementById("translationMode");
const langEl = document.getElementById("targetLanguage");
const langRow = document.getElementById("langRow");
const bilingualEl = document.getElementById("showOriginal");
const bilingualRow = document.getElementById("bilingualRow");
const modeHint = document.getElementById("modeHint");

let latestStatus = {};

function render(s) {
  latestStatus = s || {};
  enabledEl.checked = s.enabled !== false;
  const mode = s.translationMode || "free";
  const lang = s.targetLanguage || "vi";
  modeEl.value = mode;
  langEl.value = lang;
  bilingualEl.checked = Boolean(s.showOriginal);
  langRow.style.display = mode === "off" ? "none" : "flex";
  bilingualRow.style.display = mode === "off" ? "none" : "flex";

  if (!s.enabled) {
    badge.className = "pill";
    badge.textContent = "Đang tắt";
    conn.textContent = "Đã tạm tắt";
  } else if (!s.connected) {
    badge.className = "pill";
    badge.textContent = "Chưa kết nối";
    conn.textContent = "Mở ứng dụng Innote để nối";
  } else if (s.mode === "sync") {
    badge.className = "pill ok";
    badge.textContent = "Đồng bộ 0ms";
    conn.textContent = "Đã kết nối nội bộ";
  } else if (s.mode === "fallback") {
    badge.className = "pill fallback";
    badge.textContent = "Nghe loa (ASR)";
    conn.textContent = "Video không có sub gốc";
  } else {
    badge.className = "pill ok";
    badge.textContent = "Sẵn sàng";
    conn.textContent = "Đã kết nối nội bộ";
  }

  video.textContent = s.videoTitle || "—";
  const total = s.cueCount || 0;
  const tr = s.translatedCount || 0;
  cues.textContent = tr > 0 && mode !== "off" ? `${total} dòng · đã dịch ${tr}` : `${total} dòng`;

  if (mode === "ai" && s.connected && !s.aiAvailable) {
    modeHint.className = "hint warn";
    modeHint.textContent = "Chưa có cấu hình AI trong Innote — hãy thêm API key ở mục Cài đặt, hoặc chọn Tự dịch miễn phí.";
  } else if (mode === "free") {
    modeHint.className = "hint";
    modeHint.textContent = "Dùng bản dịch sẵn của YouTube (0đ, 0ms). Đổi ngôn ngữ áp dụng ngay không cần tải lại video.";
  } else if (mode === "ai") {
    modeHint.className = "hint";
    modeHint.textContent = "Dịch cuốn chiếu theo ngữ cảnh bằng AI trong Innote, tự lưu cache khi tua lại.";
  } else {
    modeHint.className = "hint";
    modeHint.textContent = "Hiển thị nguyên văn phụ đề gốc của video (0ms).";
  }
}

function refresh() {
  chrome.runtime.sendMessage({ type: "get_status" }, (res) => {
    if (res) render(res);
  });
}

refresh();

enabledEl.addEventListener("change", () => {
  chrome.storage.local.set({ enabled: enabledEl.checked }, refresh);
});
modeEl.addEventListener("change", () => {
  chrome.storage.local.set({ translationMode: modeEl.value }, () => {
    render({ ...latestStatus, translationMode: modeEl.value });
  });
});
langEl.addEventListener("change", () => {
  chrome.storage.local.set({ targetLanguage: langEl.value }, () => {
    render({ ...latestStatus, targetLanguage: langEl.value });
  });
});
bilingualEl.addEventListener("change", () => {
  chrome.storage.local.set({ showOriginal: bilingualEl.checked }, () => {
    render({ ...latestStatus, showOriginal: bilingualEl.checked });
  });
});
