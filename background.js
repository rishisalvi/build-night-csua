// Toolbar icon (or Alt+Shift+V) opens the side panel.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

chrome.runtime.onInstalled.addListener(async () => {
  const { key } = await chrome.storage.local.get('key');
  if (!key) chrome.runtime.openOptionsPage();
});
