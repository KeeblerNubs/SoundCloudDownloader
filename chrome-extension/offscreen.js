// Offscreen document: turns the M4A bytes into a blob URL that chrome.downloads can read.
// The bytes arrive in chunks because one runtime message is limited to 64 MiB.
const pendingChunks = new Map();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== 'offscreen') return false;

  if (message.type === 'chunk') {
    if (!pendingChunks.has(message.id)) pendingChunks.set(message.id, []);
    pendingChunks.get(message.id).push(message.bytes);
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'makeBlobUrl') {
    try {
      const parts = pendingChunks.get(message.id) ?? [];
      pendingChunks.delete(message.id);
      const blob = new Blob(parts, { type: message.mimeType });
      const url = URL.createObjectURL(blob);
      setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
      sendResponse({ url });
    } catch (error) {
      sendResponse({ error: String(error) });
    }
    return false;
  }

  return false;
});
