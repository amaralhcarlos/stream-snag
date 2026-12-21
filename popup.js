const api = globalThis.browser ?? globalThis.chrome;

const emptyState = document.getElementById("empty-state");
const urlList = document.getElementById("url-list");
const clearBtn = document.getElementById("clear-btn");

let activeTabId = null;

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

function createUrlItem(url, pageTitle) {
  const li = document.createElement("li");
  li.className = "url-item";

  if (pageTitle) {
    const pageText = document.createElement("span");
    pageText.className = "page-text";
    pageText.textContent = pageTitle;
    pageText.title = pageTitle;
    li.appendChild(pageText);
  }

  const urlText = document.createElement("span");
  urlText.className = "url-text";
  urlText.textContent = url;
  urlText.title = url;

  const actions = document.createElement("div");
  actions.className = "url-actions";

  const copyUrlBtn = document.createElement("button");
  copyUrlBtn.className = "action-btn copy-url-btn";
  copyUrlBtn.textContent = "Copiar URL";
  copyUrlBtn.addEventListener("click", async () => {
    await copyToClipboard(url);
    flashCopied(copyUrlBtn);
  });

  const copyFfmpegBtn = document.createElement("button");
  copyFfmpegBtn.className = "action-btn copy-ffmpeg-btn";
  copyFfmpegBtn.textContent = "Copiar ffmpeg";
  copyFfmpegBtn.addEventListener("click", async () => {
    await copyToClipboard(ffmpegCommand(url, pageTitle));
    flashCopied(copyFfmpegBtn);
  });

  actions.appendChild(copyUrlBtn);
  actions.appendChild(copyFfmpegBtn);

  li.appendChild(urlText);
  li.appendChild(actions);

  return li;
}

function render(urls, pageTitle) {
  urlList.textContent = "";

  if (urls.length === 0) {
    emptyState.style.display = "block";
    urlList.style.display = "none";
    return;
  }

  emptyState.style.display = "none";
  urlList.style.display = "flex";

  for (const url of urls) {
    urlList.appendChild(createUrlItem(url, pageTitle));
  }
}

let activePageTitle = "";

async function loadUrls() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  if (!tab) {
    render([]);
    return;
  }
  activeTabId = tab.id;
  activePageTitle = tab.title ?? "";
  const urls = await api.runtime.sendMessage({ type: "GET_URLS", tabId: activeTabId });
  render(urls ?? [], activePageTitle);
}

clearBtn.addEventListener("click", async () => {
  if (activeTabId === null) {
    return;
  }
  await api.runtime.sendMessage({ type: "CLEAR_URLS", tabId: activeTabId });
  render([]);
});

loadUrls();
