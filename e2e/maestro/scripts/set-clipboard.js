// Used by subflows/paste-text.yaml: asks the bot server to put ${TEXT} on this
// device's own clipboard (e2e/bot/deviceClipboard.mjs). Sets output.pasteReady,
// or leaves it false (no bot server, no DEVICE_ID, a physical phone) so the
// subflow types instead. Also sets output.typedRe, a regex for exactly ${TEXT}.
var base = typeof BOT_URL !== 'undefined' && BOT_URL ? BOT_URL : 'http://127.0.0.1:7777';
var device = typeof DEVICE_ID !== 'undefined' ? DEVICE_ID : '';
output.typedRe = '(?s)' + String(TEXT).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
output.pasteReady = false;
if (device) {
  try {
    var res = http.post(base + '/device-clipboard', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device: device, text: String(TEXT) }),
    });
    output.pasteReady = res.status === 200 && json(res.body).ok === true;
  } catch (e) {
    output.pasteReady = false;
  }
}
