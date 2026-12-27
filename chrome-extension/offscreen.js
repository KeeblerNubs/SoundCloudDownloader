// Offscreen document: turns the M4A bytes into a blob URL that chrome.downloads can read.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== 'offscreen' || message.type !== 'makeBlobUrl') return false;
  try {
    const blob = new Blob([message.bytes], { type: message.mimeType });
    const url = URL.createObjectURL(blob);
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
    sendResponse({ url });
  } catch (error) {
    sendResponse({ error: String(error) });
  }
  return false;
});
