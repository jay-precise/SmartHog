import { createContext, IS_FIREFOX, loadMessages, originPattern, pruneCache, resolveProvider } from "./api.js";
import { syncOpener } from "./opener.js";
import { scanMessage } from "./otp.js";
import { loadSettings } from "./settings.js";

const ALARM = "check-new-emails";
const CHECK_LIMIT = 10; // only the newest emails matter here
const KNOWN_LIMIT = 300;
const CHECK_GAP = 500; // pause between two checks when many emails arrive together
const KEEP_AWAKE = 20000; // the browser stops an idle background script after 30 seconds
const BADGE_COLOR = "#12805c";
const detailCache = new Map();
let watcher = null; // { key, stop, timer } while SmartHog listens for new emails
let checking = false;
let checkAgain = false;
const ORIGIN_RULE_ID = 1;
const NOTIFY_ICON = chrome.runtime.getURL("icons/icon128.png");
// Firefox runs this file as a background page (it has a DOM and a clipboard) and its notifications have no buttons.

chrome.runtime.onInstalled.addListener(() => {
  setupOriginRule();
  setupAlarm();
  loadSettings().then((settings) => syncOpener(settings.servers)).catch(() => {});
});
chrome.runtime.onStartup.addListener(() => setupAlarm());

// The browser adds "Origin: chrome-extension://<id>" (or moz-extension://) to every request that is not a GET, and Mailpit refuses such
// requests ("Blocked due to CORS violation"), so deleting emails would fail. This rule removes that header from
// this extension's own requests only; pages and other extensions are not affected. Dynamic rules persist, and
// onInstalled also runs on every update.
async function setupOriginRule() {
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [ORIGIN_RULE_ID],
      addRules: [{
        id: ORIGIN_RULE_ID,
        priority: 1,
        action: { type: "modifyHeaders", requestHeaders: [{ header: "origin", operation: "remove" }] },
        // The host of the extension's own URL: the ID in Chrome, an internal UUID in Firefox.
        condition: { initiatorDomains: [new URL(chrome.runtime.getURL("")).host], resourceTypes: ["xmlhttprequest"] }
      }]
    });
  } catch (error) {
    console.warn("Could not set the request header rule", error);
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.backgroundCheck) setupAlarm();
  if (changes.servers || changes.activeServerId) detailCache.clear();
  if (changes.backgroundCheck || changes.servers || changes.activeServerId) startWatching();
  if (changes.myAddresses) queueCheck();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== ALARM) return;
  startWatching();
  queueCheck();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== "popup-opened") return;
  clearUnseen().then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
  return true;
});

chrome.commands.onCommand.addListener((command) => {
  if (command === "copy-latest-otp") copyLatestOtp();
});

chrome.notifications.onButtonClicked.addListener((notificationId, buttonIndex) => {
  handleNotificationAction(notificationId, buttonIndex).catch(() => {});
});

chrome.notifications.onClicked.addListener((notificationId) => {
  // Firefox has no buttons, so there a click does what the first button does; in Chrome it opens the email.
  handleNotificationAction(notificationId, IS_FIREFOX ? 0 : 1).catch(() => {});
});

startWatching(); // runs every time the browser starts this script

/**
 * Listens for new emails on the active server, so they are noticed right away. When the connection
 * is lost, the 30-second alarm still checks for emails and calls this again to reconnect.
 */
async function startWatching() {
  try {
    const settings = await loadSettings();
    const ctx = createContext(settings);
    const key = settings.backgroundCheck ? JSON.stringify([settings.serverType, ctx.base, ctx.auth]) : "";
    if (watcher && watcher.key === key) return;
    stopWatching();
    if (!key) return;
    const current = { key, stop: null, timer: 0 };
    const end = () => {
      if (watcher === current) stopWatching();
    };
    watcher = current;
    try {
      if (!(await chrome.permissions.contains({ origins: [originPattern(ctx.base)] }))) return end();
      const cachedType = settings.detected?.baseUrl === ctx.base ? settings.detected.type : "";
      const provider = await resolveProvider(settings, ctx, cachedType);
      if (watcher !== current) return;
      current.stop = provider.watch(ctx, { onNew: queueCheck, onEnd: end });
      current.timer = setInterval(() => chrome.runtime.getPlatformInfo(), KEEP_AWAKE);
    } catch {
      end();
    }
  } catch {
    stopWatching();
  }
}

function stopWatching() {
  if (!watcher) return;
  clearInterval(watcher.timer);
  watcher.stop?.();
  watcher = null;
}

/** Runs one check at a time. Emails that arrive during a check are picked up by one more check. */
async function queueCheck() {
  checkAgain = true;
  if (checking) return;
  checking = true;
  while (checkAgain) {
    checkAgain = false;
    await checkNewEmails().catch(() => {});
    if (checkAgain) await new Promise((resolve) => setTimeout(resolve, CHECK_GAP));
  }
  checking = false;
}

async function setupAlarm() {
  const settings = await loadSettings();
  if (settings.backgroundCheck) {
    await chrome.alarms.create(ALARM, { periodInMinutes: 0.5, delayInMinutes: 0.5 });
  } else {
    await chrome.alarms.clear(ALARM);
    await chrome.storage.local.remove("bgState");
    await setBadge(0);
  }
}

/** Newest emails with their code and link, or null when the extension has no access to the server. */
async function fetchLatest(settings) {
  const ctx = createContext(settings, { detailCache });
  if (!(await chrome.permissions.contains({ origins: [originPattern(ctx.base)] }))) return null;
  const cachedType = settings.detected?.baseUrl === ctx.base ? settings.detected.type : "";
  const provider = await resolveProvider(settings, ctx, cachedType);
  const mineOnly = settings.myAddresses.length > 0;
  const result = await loadMessages(provider, ctx, { limit: CHECK_LIMIT, myAddresses: settings.myAddresses, mineOnly });
  pruneCache(detailCache, result.messages.map((message) => message.id));
  return {
    scope: `${ctx.base}|${mineOnly ? settings.myAddresses.join(",") : "*"}`,
    messages: result.messages.map((message) => {
      const { otp, link } = scanMessage(message);
      return { id: message.id, sender: message.sender, subject: message.subject, openUrl: message.openable ? message.openUrl : "", otp, link };
    })
  };
}

/**
 * Counts new emails with a code or link since the popup was last opened. The first check for a
 * server only remembers what is already there, so old emails never show up as new.
 */
async function checkNewEmails() {
  const settings = await loadSettings();
  if (!settings.backgroundCheck) return;
  const latest = await fetchLatest(settings);
  if (!latest) return;

  const { bgState } = await chrome.storage.local.get("bgState");
  const sameScope = bgState?.scope === latest.scope;
  const known = new Set(sameScope ? bgState.knownIds : []);
  let unseen = sameScope ? bgState.unseen : [];
  const fresh = latest.messages.filter((message) => message.id && !known.has(message.id));

  if (sameScope && !(await popupIsOpen())) {
    const withCode = fresh.filter((message) => message.otp || message.link);
    unseen = [...new Set([...withCode.map((message) => message.id), ...unseen])].slice(0, 99);
    if (settings.notifyNewCodes) {
      for (const message of withCode.slice(0, 3)) await notifyNewCode(message);
    }
  }

  const knownIds = [...new Set([...latest.messages.map((message) => message.id).filter(Boolean), ...known])].slice(0, KNOWN_LIMIT);
  await chrome.storage.local.set({ bgState: { scope: latest.scope, knownIds, unseen } });
  await setBadge(unseen.length);
}

async function clearUnseen() {
  const { bgState } = await chrome.storage.local.get("bgState");
  if (bgState) await chrome.storage.local.set({ bgState: { ...bgState, unseen: [] } });
  await setBadge(0);
}

async function popupIsOpen() {
  if (chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ["POPUP"] });
    return contexts.length > 0;
  }
  return (chrome.extension?.getViews?.({ type: "popup" }) || []).length > 0;
}

async function setBadge(count) {
  await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
  await chrome.action.setBadgeText({ text: count > 0 ? String(count) : "" });
}

async function notifyNewCode(message) {
  const id = `new:${message.id}`;
  const buttons = message.otp ? [{ title: "Copy code" }] : [{ title: "Open link" }];
  if (message.openUrl) buttons.push({ title: "Open email" });
  await chrome.storage.session.set({ [id]: { otp: message.otp || "", link: message.link?.url || "", openUrl: message.openUrl } });
  const title = message.otp ? `New code ${message.otp}` : "New verification link";
  const subject = message.subject || "(no subject)";
  if (IS_FIREFOX) {
    // No buttons in Firefox: a click on the notification does what the first button does.
    const action = message.otp ? "Click to copy the code." : "Click to open the link.";
    await chrome.notifications.create(id, { type: "basic", iconUrl: NOTIFY_ICON, title, message: `${subject}\n${action}` });
    return;
  }
  await chrome.notifications.create(id, {
    type: "basic",
    iconUrl: NOTIFY_ICON,
    title,
    message: subject,
    contextMessage: message.sender || "",
    buttons,
    priority: 1
  });
}

async function handleNotificationAction(notificationId, buttonIndex) {
  if (!notificationId.startsWith("new:")) return;
  const data = (await chrome.storage.session.get(notificationId))[notificationId];
  if (!data) return;
  if (buttonIndex === 0 && data.otp) {
    await copyToClipboard(data.otp);
    await notifyInfo(`Copied ${data.otp}`, "The code is on your clipboard.");
  } else if (buttonIndex === 0 && data.link) {
    await chrome.tabs.create({ url: data.link });
  } else if (data.openUrl) {
    await chrome.tabs.create({ url: data.openUrl });
  }
  await chrome.notifications.clear(notificationId);
  await chrome.storage.session.remove(notificationId);
}

async function copyLatestOtp() {
  try {
    const settings = await loadSettings();
    const latest = await fetchLatest(settings);
    if (!latest) {
      await notifyInfo("Access needed", "Open the extension settings and click Save to allow access to your mail server.");
      return;
    }
    const message = latest.messages.find((item) => item.otp);
    if (!message) {
      await notifyInfo("No code found", "None of your latest emails has a code.");
      return;
    }
    await copyToClipboard(message.otp);
    await notifyInfo(`Copied ${message.otp}`, message.subject || "The code is on your clipboard.");
  } catch (error) {
    await notifyInfo("Could not copy the code", error.message || "Something went wrong.");
  }
}

async function notifyInfo(title, message) {
  const options = { type: "basic", iconUrl: NOTIFY_ICON, title, message };
  if (!IS_FIREFOX) options.priority = 0;
  await chrome.notifications.create(`info:${Date.now()}`, options);
}

/**
 * Chrome: a service worker has no clipboard, so the text is copied by a hidden offscreen page.
 * Firefox: the background page has a DOM and may write to the clipboard itself.
 */
async function copyToClipboard(text) {
  if (!chrome.offscreen) {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    if (!copied) throw new Error("The clipboard did not accept the code.");
    return;
  }
  const existing = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (!existing.length) {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["CLIPBOARD"],
      justification: "Copy the one-time code to the clipboard."
    });
  }
  const result = await chrome.runtime.sendMessage({ target: "offscreen", type: "copy", text });
  if (!result?.ok) throw new Error("The clipboard did not accept the code.");
}
