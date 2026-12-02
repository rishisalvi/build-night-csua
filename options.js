const F = ['key', 'name', 'email', 'phone', 'address'];
chrome.storage.local.get([...F, 'screenReader']).then(v => {
  F.forEach(f => document.getElementById(f).value = v[f] || '');
  document.getElementById('screenReader').checked = !!v.screenReader;
});
document.getElementById('allowMic').onclick = async () => {
  const msg = document.getElementById('micMsg');
  try {
    (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach(t => t.stop());
    await chrome.storage.local.set({ micOK: Date.now() });   // the side panel starts listening when it sees this
    msg.textContent = 'Microphone allowed. You can close this tab.';
  } catch { msg.textContent = 'Blocked. Click the icon at the right of the address bar and allow the microphone.'; }
};
if (location.hash === '#mic') document.getElementById('allowMic').focus();
document.getElementById('save').onclick = async () => {
  await chrome.storage.local.set({ ...Object.fromEntries(F.map(f => [f, document.getElementById(f).value.trim()])), screenReader: document.getElementById('screenReader').checked });
  document.getElementById('msg').textContent = 'Saved.';
};
