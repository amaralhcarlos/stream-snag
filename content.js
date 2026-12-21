// Complements network-level detection by scanning the page's DOM and inline
// scripts for .m3u8 URLs that may not trigger a network request Chrome
// exposes to webRequest (e.g. URLs only ever assigned to element attributes).
// Also renders a floating overlay directly on the page, so detected streams
// are usable without opening the extension popup.

const api = globalThis.browser ?? globalThis.chrome;

const M3U8_PATTERN = /https?:\/\/[^\s"'<>]+\.m3u8[^\s"'<>]*/g;

function findUrlsInText(text) {
  return text.match(M3U8_PATTERN) ?? [];
}

function scanPage() {
  const found = new Set();

  for (const el of document.querySelectorAll("video, source")) {
    const src = el.src || el.getAttribute("src");
    if (src && src.includes(".m3u8")) {
      found.add(src);
    }
  }

  for (const script of document.querySelectorAll("script:not([src])")) {
    for (const url of findUrlsInText(script.textContent)) {
      found.add(url);
    }
  }

  if (found.size > 0) {
    api.runtime.sendMessage({ type: "CONTENT_URLS", urls: Array.from(found) });
  }
}

scanPage();

let scanTimeout = null;
function scheduleScan() {
  if (scanTimeout) {
    return;
  }
  scanTimeout = setTimeout(() => {
    scanTimeout = null;
    scanPage();
  }, 500);
}

const observer = new MutationObserver(scheduleScan);
observer.observe(document.documentElement, { childList: true, subtree: true });

// --- On-page overlay -------------------------------------------------

function ffmpegCommand(url, pageTitle) {
  const command = `ffmpeg -i "${url}" -c copy output.mp4`;
  return pageTitle ? `# ${pageTitle}\n${command}` : command;
}

async function copyToClipboard(text) {
  await navigator.clipboard.writeText(text);
}

function flashCopied(button) {
  const originalText = button.textContent;
  button.textContent = "Copiado!";
  button.disabled = true;
  setTimeout(() => {
    button.textContent = originalText;
    button.disabled = false;
  }, 1500);
}

let overlayHost = null;
let overlayRoot = null;
let overlayEls = null;
let overlayOpen = false;
let currentUrls = [];

const OVERLAY_STYLES = `
  :host { all: initial; }
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  .wrapper { position: fixed; bottom: 16px; right: 16px; z-index: 2147483647; }
  .toggle {
    position: relative;
    display: flex; align-items: center; justify-content: center;
    width: 44px; height: 44px; border-radius: 50%;
    background: #1a1a2e; color: #e6e6f0; border: 1px solid #2e2e48;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
    font-size: 18px; cursor: pointer;
  }
  .toggle:hover { background: #22223a; }
  .badge {
    position: absolute; top: -4px; right: -4px;
    min-width: 16px; height: 16px; padding: 0 3px;
    border-radius: 8px; background: #e53e3e; color: #fff;
    font-size: 10px; line-height: 16px; text-align: center;
  }
  .panel {
    position: absolute; bottom: 52px; right: 0;
    width: 320px; max-height: 360px; overflow-y: auto;
    background: #1a1a2e; color: #e6e6f0; border: 1px solid #2e2e48;
    border-radius: 10px; box-shadow: 0 4px 18px rgba(0, 0, 0, 0.4);
    font-size: 13px;
  }
  .panel-header {
    display: flex; align-items: center; justify-content: space-between;
    padding: 10px 12px; border-bottom: 1px solid #2e2e48;
    font-weight: 600; color: #f0f0f5;
  }
  .close {
    background: none; border: none; color: #c9c9e0; font-size: 16px;
    cursor: pointer; line-height: 1; padding: 0 2px;
  }
  .close:hover { color: #fff; }
  .list { list-style: none; margin: 0; padding: 8px 10px; display: flex; flex-direction: column; gap: 8px; }
  .item { background: #22223a; border-radius: 8px; padding: 8px 10px; }
  .page {
    display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    color: #8888a8; font-size: 11px; margin-bottom: 2px;
  }
  .url {
    display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    color: #c9c9e0; margin-bottom: 6px;
  }
  .actions { display: flex; gap: 6px; }
  .action {
    flex: 1; border: none; border-radius: 6px; padding: 6px 8px;
    font-size: 12px; cursor: pointer; white-space: nowrap; color: #e6e6f0;
    background: #2e2e48;
  }
  .action:hover { background: #3b3b5c; }
  .action.ffmpeg { background: #2f855a; color: #fff; }
  .action.ffmpeg:hover { background: #38a169; }
`;

function ensureOverlay() {
  if (overlayHost) {
    return;
  }

  overlayHost = document.createElement("div");
  overlayHost.id = "streamsnag-overlay-host";
  overlayHost.style.display = "none";
  overlayRoot = overlayHost.attachShadow({ mode: "open" });

  overlayRoot.innerHTML = `
    <style>${OVERLAY_STYLES}</style>
    <div class="wrapper">
      <button type="button" class="toggle" aria-label="StreamSnag">
        ▶<span class="badge" hidden></span>
      </button>
      <div class="panel" hidden>
        <div class="panel-header">
          <span>StreamSnag</span>
          <button type="button" class="close" aria-label="Fechar">×</button>
        </div>
        <ul class="list"></ul>
      </div>
    </div>
  `;

  overlayEls = {
    toggle: overlayRoot.querySelector(".toggle"),
    badge: overlayRoot.querySelector(".badge"),
    panel: overlayRoot.querySelector(".panel"),
    close: overlayRoot.querySelector(".close"),
    list: overlayRoot.querySelector(".list"),
  };

  overlayEls.toggle.addEventListener("click", () => setOverlayOpen(!overlayOpen));
  overlayEls.close.addEventListener("click", () => setOverlayOpen(false));

  (document.body ?? document.documentElement).appendChild(overlayHost);
}

function setOverlayOpen(open) {
  overlayOpen = open;
  overlayEls.panel.hidden = !open;
}

function createOverlayItem(url) {
  const pageTitle = document.title;
  const li = document.createElement("li");
  li.className = "item";

  if (pageTitle) {
    const pageText = document.createElement("span");
    pageText.className = "page";
    pageText.textContent = pageTitle;
    pageText.title = pageTitle;
    li.appendChild(pageText);
  }

  const urlText = document.createElement("span");
  urlText.className = "url";
  urlText.textContent = url;
  urlText.title = url;

  const actions = document.createElement("div");
  actions.className = "actions";

  const copyUrlBtn = document.createElement("button");
  copyUrlBtn.type = "button";
  copyUrlBtn.className = "action";
  copyUrlBtn.textContent = "Copiar URL";
  copyUrlBtn.addEventListener("click", async () => {
    await copyToClipboard(url);
    flashCopied(copyUrlBtn);
  });

  const copyFfmpegBtn = document.createElement("button");
  copyFfmpegBtn.type = "button";
  copyFfmpegBtn.className = "action ffmpeg";
  copyFfmpegBtn.textContent = "Copiar ffmpeg";
  copyFfmpegBtn.addEventListener("click", async () => {
    await copyToClipboard(ffmpegCommand(url, pageTitle));
    flashCopied(copyFfmpegBtn);
  });

  actions.append(copyUrlBtn, copyFfmpegBtn);
  li.append(urlText, actions);
  return li;
}

function renderOverlay() {
  if (currentUrls.length === 0) {
    if (overlayHost) {
      overlayHost.style.display = "none";
    }
    return;
  }

  ensureOverlay();
  overlayHost.style.display = "block";
  overlayEls.badge.hidden = false;
  overlayEls.badge.textContent = String(currentUrls.length);

  overlayEls.list.textContent = "";
  for (const url of currentUrls) {
    overlayEls.list.appendChild(createOverlayItem(url));
  }
}

function setDetectedUrls(urls) {
  currentUrls = urls;
  renderOverlay();
}

api.runtime.onMessage.addListener((message) => {
  if (message.type === "URLS_UPDATED") {
    setDetectedUrls(message.urls ?? []);
  }
});

api.runtime
  .sendMessage({ type: "GET_SELF_URLS" })
  .then((urls) => setDetectedUrls(urls ?? []))
  .catch(() => {});
