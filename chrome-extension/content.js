// Adds a download button to SoundCloud track pages and reads the public client id from the page.
(() => {
  const BUTTON_ID = 'scvdj-m4a-button';
  const LABEL = '⬇ M4A for VirtualDJ';
  // First path segments that are site sections, not user profiles.
  const RESERVED_FIRST = new Set([
    'discover', 'search', 'stream', 'you', 'upload', 'charts', 'jobs', 'pages', 'settings',
    'messages', 'notifications', 'people', 'tags', 'popular', 'mobile', 'imprint', 'feed',
    'connect', 'signin', 'terms-of-use', 'pro', 'go', 'premier', 'stations',
  ]);
  // Second path segments that mean a user page, not a track.
  const USER_SUBPAGES = new Set([
    'tracks', 'albums', 'sets', 'reposts', 'likes', 'followers', 'following', 'comments',
    'popular-tracks', 'spotlight', 'groups', 'playlists', 'picks',
  ]);

  let button = null;

  function isTrackPage() {
    const parts = location.pathname.split('/').filter(Boolean);
    return parts.length === 2 && !RESERVED_FIRST.has(parts[0]) && !USER_SUBPAGES.has(parts[1]);
  }

  // SoundCloud's own API calls carry client_id in the URL. The browser records them as resource entries.
  function findClientId() {
    for (const entry of performance.getEntriesByType('resource')) {
      const match = /[?&]client_id=([A-Za-z0-9]{16,})/.exec(entry.name);
      if (match) return match[1];
    }
    return null;
  }

  function setLabel(text) {
    if (button) button.textContent = text;
  }

  async function onDownloadClick() {
    const current = button;
    if (!current) return;
    current.disabled = true;
    setLabel('Starting…');
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'download',
        pageUrl: location.origin + location.pathname,
        clientId: findClientId(),
      });
      setLabel(response?.ok ? `Saved ${response.filename}` : `Failed: ${response?.error ?? 'no response'}`);
    } catch (error) {
      setLabel(`Failed: ${error.message}`);
    } finally {
      setTimeout(() => {
        if (current.isConnected) {
          current.disabled = false;
          current.textContent = LABEL;
        }
      }, 8000);
    }
  }

  function ensureButton() {
    if (!isTrackPage()) {
      button?.remove();
      button = null;
      return;
    }
    if (button?.isConnected) return;

    button = document.createElement('button');
    button.id = BUTTON_ID;
    button.type = 'button';
    button.textContent = LABEL;
    Object.assign(button.style, {
      position: 'fixed',
      right: '16px',
      bottom: '96px',
      zIndex: '2147483647',
      padding: '10px 14px',
      borderRadius: '8px',
      border: '0',
      background: '#ff5500',
      color: '#fff',
      font: '600 13px system-ui, sans-serif',
      cursor: 'pointer',
      boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
    });
    button.addEventListener('click', onDownloadClick);
    document.body.append(button);
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'status') setLabel(message.text);
  });

  // SoundCloud is a single-page app, so re-check the page as the URL changes.
  ensureButton();
  setInterval(ensureButton, 1000);
})();
