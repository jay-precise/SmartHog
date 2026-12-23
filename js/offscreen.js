// Hidden page used by the background worker to write to the clipboard.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target !== "offscreen" || message.type !== "copy") return;
  const field = document.createElement("textarea");
  field.value = String(message.text ?? "");
  document.body.appendChild(field);
  field.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } finally {
    field.remove();
  }
  sendResponse({ ok });
});
