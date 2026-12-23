import { createContext, loadMessages, normalizeBaseUrl, originPattern, pruneCache, resolveProvider } from "./api.js";
import { fillOtp } from "./autofill.js";
import { scanMessage } from "./otp.js";
import { loadSettings, saveSettings, setActiveServer, updateServer } from "./settings.js";

const OPEN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/></svg>';
const TRASH_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
const COPY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>';

const CHECK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

const AUTO_REFRESH_MS = 5000;
const DELETE_CONFIRM_MS = 3000;
const state = {
  settings: null,
  provider: null,
  messages: [],
  total: 0,
  filter: "all",
  search: "",
  loading: false,
  lastUpdated: null,
  timer: null,
  toastTimer: null,
  refreshRequested: false,
  detailId: "",
  listScroll: 0,
  renderedKey: "",
  knownIds: null,
  detailCache: new Map()
};

const els = {
  status: document.getElementById("connectionStatus"),
  statusText: document.getElementById("connectionText"),
  settingsButton: document.getElementById("settingsButton"),
  serverName: document.getElementById("serverName"),
  listMeta: document.getElementById("listMeta"),
  serverSwitch: document.getElementById("serverSwitch"),
  refresh: document.getElementById("refreshButton"),
  search: document.getElementById("searchInput"),
  clearSearch: document.getElementById("clearSearchButton"),
  allFilter: document.getElementById("allFilter"),
  otpFilter: document.getElementById("otpFilter"),
  allCount: document.getElementById("allCount"),
  otpCount: document.getElementById("otpCount"),
  mine: document.getElementById("mineToggle"),
  mineControl: document.getElementById("mineControl"),
  autoRefresh: document.getElementById("autoRefreshToggle"),
  summary: document.getElementById("resultSummary"),
  lastUpdated: document.getElementById("lastUpdated"),
  list: document.getElementById("messageList"),
  serverHost: document.getElementById("serverHost"),
  openInbox: document.getElementById("openInboxButton"),
  toast: document.getElementById("toast"),
  listView: document.getElementById("listView"),
  deleteMine: document.getElementById("deleteMineButton"),
  confirmBar: document.getElementById("confirmBar"),
  confirmText: document.getElementById("confirmText"),
  confirmCancel: document.getElementById("confirmCancelButton"),
  confirmOk: document.getElementById("confirmOkButton"),
  detail: document.getElementById("detailView"),
  detailScroll: document.getElementById("detailScroll"),
  back: document.getElementById("backButton"),
  detailTabs: document.getElementById("detailTabs"),
  htmlTab: document.getElementById("htmlTab"),
  textTab: document.getElementById("textTab"),
  detailSubject: document.getElementById("detailSubject"),
  detailFrom: document.getElementById("detailFrom"),
  detailTo: document.getElementById("detailTo"),
  detailDate: document.getElementById("detailDate"),
  detailDetected: document.getElementById("detailDetected"),
  detailFrame: document.getElementById("detailFrame"),
  detailText: document.getElementById("detailText"),
  detailOpen: document.getElementById("detailOpenButton"),
  detailDelete: document.getElementById("detailDeleteButton")
};

initialize().catch((error) => showFatalError(error));

async function initialize() {
  // Clears the toolbar badge: the new codes it counted are about to be shown here.
  chrome.runtime.sendMessage({ type: "popup-opened" }).catch(() => {});
  state.settings = await loadSettings();
  els.autoRefresh.checked = state.settings.autoRefresh;
  els.mine.checked = state.settings.mineOnly && state.settings.myAddresses.length > 0;
  updateMineControl();
  updateServerLabels();
  renderServerSwitch();
  bindEvents();
  await refreshMessages();
  updateAutoRefresh();
}

function bindEvents() {
  els.settingsButton.addEventListener("click", () => chrome.runtime.openOptionsPage());
  els.refresh.addEventListener("click", () => refreshMessages());
  els.search.addEventListener("input", () => {
    state.search = els.search.value.trim().toLowerCase();
    els.clearSearch.hidden = !state.search;
    renderMessages();
  });
  els.clearSearch.addEventListener("click", () => {
    els.search.value = "";
    state.search = "";
    els.clearSearch.hidden = true;
    renderMessages();
    els.search.focus();
  });
  els.allFilter.addEventListener("click", () => setFilter("all"));
  els.otpFilter.addEventListener("click", () => setFilter("otp"));
  els.mine.addEventListener("change", async () => {
    if (els.mine.checked && state.settings.myAddresses.length === 0) {
      els.mine.checked = false;
      showToast("Add your email address in Settings first");
      return;
    }
    await saveSettings({ mineOnly: els.mine.checked });
    state.settings.mineOnly = els.mine.checked;
    state.messages = [];
    state.total = 0;
    refreshMessages();
  });
  els.autoRefresh.addEventListener("change", async () => {
    await saveSettings({ autoRefresh: els.autoRefresh.checked });
    updateAutoRefresh();
    showLastUpdated();
    showToast(els.autoRefresh.checked ? "Auto-refresh enabled" : "Auto-refresh paused");
  });
  els.serverSwitch.addEventListener("change", () => switchServer(els.serverSwitch.value));
  els.openInbox.addEventListener("click", () => {
    chrome.tabs.create({ url: normalizeBaseUrl(state.settings.baseUrl) }).catch(() => showToast("Could not open the inbox"));
  });
  els.list.addEventListener("click", handleActionClick);
  els.detail.addEventListener("click", handleActionClick);
  els.back.addEventListener("click", closeDetail);
  els.htmlTab.addEventListener("click", () => showDetailTab("html"));
  els.textTab.addEventListener("click", () => showDetailTab("text"));
  els.deleteMine.addEventListener("click", askDeleteMine);
  els.confirmCancel.addEventListener("click", hideConfirm);
  els.confirmOk.addEventListener("click", deleteMine);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!els.confirmBar.hidden) hideConfirm();
    else if (state.detailId) closeDetail();
    else return;
    event.preventDefault(); // otherwise Escape closes the whole popup
  });
}

/** One click handler for the list and the detail view: both use the same buttons. */
async function handleActionClick(event) {
  const openButton = event.target.closest("[data-open-url]");
  if (openButton) {
    chrome.tabs.create({ url: openButton.dataset.openUrl }).catch(() => showToast("Could not open this email"));
    return;
  }

  const linkButton = event.target.closest("[data-open-link]");
  if (linkButton) {
    chrome.tabs.create({ url: linkButton.dataset.openLink }).catch(() => showToast("Could not open this link"));
    return;
  }

  const fillButton = event.target.closest("[data-fill-code]");
  if (fillButton) {
    fillIntoPage(fillButton.dataset.fillCode);
    return;
  }

  const deleteButton = event.target.closest("[data-delete-id]");
  if (deleteButton) {
    if (deleteButton.classList.contains("is-armed")) deleteEmail(deleteButton.dataset.deleteId, deleteButton);
    else armDelete(deleteButton);
    return;
  }

  const detailButton = event.target.closest("[data-detail-id]");
  if (detailButton) {
    openDetail(detailButton.dataset.detailId);
    return;
  }

  const button = event.target.closest("[data-copy-value]");
  if (!button) return;
  const value = button.dataset.copyValue;
  if (!value) return;
  try {
    await copyText(value);
    const label = button.querySelector(".code-copy");
    const original = button.dataset.copyLabel ? `${COPY_ICON}<span>${button.dataset.copyLabel}</span>` : COPY_ICON;
    button.classList.add("is-copied");
    label.innerHTML = `${CHECK_ICON}<span>Copied</span>`;
    showToast(button.dataset.copyToast);
    window.clearTimeout(Number(button.dataset.copyTimer));
    button.dataset.copyTimer = window.setTimeout(() => {
      button.classList.remove("is-copied");
      label.innerHTML = original;
    }, 1300);
  } catch {
    showToast("Clipboard access failed. Select the code and copy it manually.");
  }
}

function setFilter(filter) {
  state.filter = filter;
  const allActive = filter === "all";
  els.allFilter.classList.toggle("is-active", allActive);
  els.otpFilter.classList.toggle("is-active", !allActive);
  els.allFilter.setAttribute("aria-selected", String(allActive));
  els.otpFilter.setAttribute("aria-selected", String(!allActive));
  renderMessages();
}

/** @param quiet true for the automatic refresh: no spinner and no "Connecting" while the list is already on screen. */
async function refreshMessages({ quiet = false } = {}) {
  if (state.loading) {
    state.refreshRequested = true;
    return;
  }
  state.loading = true;
  if (!quiet) els.refresh.classList.add("is-loading");
  els.list.setAttribute("aria-busy", "true");
  if (!state.lastUpdated) setConnection("checking", "Connecting");
  if (state.messages.length === 0 && !quiet) renderLoadingState();

  const settingsAtStart = state.settings;
  try {
    const { settings } = state;
    const ctx = createContext(settings, {
      detailCache: state.detailCache,
      onProgress: (complete, total) => {
        if (total > 0 && state.messages.length === 0) setConnection("checking", `Reading ${complete} of ${total}`);
      }
    });
    if (!(await chrome.permissions.contains({ origins: [originPattern(ctx.base)] }))) {
      const error = new Error(`The extension does not have access to ${new URL(ctx.base).host} yet. Open Settings and click Save to allow it.`);
      error.title = "Access needed";
      throw error;
    }
    if (!state.provider) {
      const cachedType = settings.detected?.baseUrl === ctx.base ? settings.detected.type : "";
      const provider = await resolveProvider(settings, ctx, cachedType);
      if (settings !== state.settings) return; // the user switched server meanwhile
      state.provider = provider;
      if (settings.serverType === "auto" && !cachedType) {
        settings.detected = { baseUrl: ctx.base, type: provider.type, version: "" };
        await updateServer(settings.activeServerId, { detected: settings.detected });
      }
      updateServerLabels();
    }
    const mineOnly = els.mine.checked && settings.myAddresses.length > 0;
    const result = await loadMessages(state.provider, ctx, { limit: settings.pageSize, myAddresses: settings.myAddresses, mineOnly });
    if (settings !== state.settings) return; // results of the previous server
    pruneCache(state.detailCache, result.messages.map((message) => message.id));
    state.total = result.total;
    state.messages = result.messages.map(enrichMessage);
    state.lastUpdated = new Date();
    setConnection("connected", "Connected");
    renderMessages();
  } catch (error) {
    if (state.settings !== settingsAtStart) return;
    setConnection("error", "Offline");
    renderErrorState(error.message || "Unable to connect to the mail server.", error.title);
  } finally {
    state.loading = false;
    els.refresh.classList.remove("is-loading");
    els.list.setAttribute("aria-busy", "false");
    showLastUpdated();
    if (state.refreshRequested) {
      state.refreshRequested = false;
      refreshMessages();
    }
  }
}

function enrichMessage(message) {
  const { readableHtml, otp, link } = scanMessage(message);
  const preview = (message.snippet || readableHtml || message.text || "").replace(/\s+/g, " ").trim().slice(0, 180);
  return {
    id: message.id,
    openable: message.openable,
    openUrl: message.openUrl,
    sender: message.sender,
    recipients: message.recipients,
    subject: message.subject,
    created: message.created,
    otp,
    link,
    preview,
    html: message.html || "",
    text: message.text || "",
    detailError: message.detailError || ""
  };
}

function renderMessages() {
  const mineOnly = els.mine.checked;
  const otpMessages = state.messages.filter(hasCodeOrLink);
  const visible = state.messages.filter((message) => {
    if (state.filter === "otp" && !hasCodeOrLink(message)) return false;
    if (!state.search) return true;
    const haystack = [message.sender, message.recipients, message.subject, message.preview, message.otp, message.link?.url].join(" ").toLowerCase();
    return haystack.includes(state.search);
  });

  els.deleteMine.hidden = !(mineOnly && state.messages.some((message) => message.id));
  if (els.deleteMine.hidden) hideConfirm();
  els.allCount.textContent = String(state.messages.length);
  els.otpCount.textContent = String(otpMessages.length);
  els.summary.textContent = summaryText(visible.length, mineOnly);
  els.listMeta.hidden = els.deleteMine.hidden && !state.search && !mineOnly && state.total <= state.messages.length;

  // Nothing changed since the last refresh: keep the rows, so focus, scroll position and "Copied" are not lost.
  const key = JSON.stringify([state.filter, state.search, mineOnly, state.messages.length, visible.map((message) => [message.id, message.otp, message.link?.url, message.detailError])]);
  if (key === state.renderedKey) {
    updateDates(visible);
    return;
  }

  if (state.messages.length === 0) {
    if (mineOnly) {
      renderEmptyState("No emails to you yet", `Emails sent to ${state.settings.myAddresses.join(", ")} will appear here.`, { label: "Show all emails", onClick: () => els.mine.click() });
    } else {
      renderEmptyState("No emails yet", "Send one from your application and it will appear here.");
    }
    state.knownIds = new Set();
    state.renderedKey = key;
    return;
  }
  if (visible.length === 0) {
    if (state.search) renderEmptyState("No matching emails", `Nothing contains "${els.search.value.trim()}".`, { label: "Clear search", onClick: () => els.clearSearch.click() });
    else renderEmptyState("No codes or links", "None of the loaded emails has one.", { label: "Show all emails", onClick: () => setFilter("all") });
    state.renderedKey = key;
    return;
  }

  // The newest code is the one people came for, so it gets the large size.
  const lead = visible.find((message) => message.otp);
  const fragment = document.createDocumentFragment();
  for (const message of visible) {
    const row = createMessageRow(message, message === lead);
    if (state.knownIds && !state.knownIds.has(message.id)) row.classList.add("is-new");
    fragment.appendChild(row);
  }
  const { scrollTop } = els.list;
  els.list.replaceChildren(fragment);
  els.list.scrollTop = scrollTop;
  state.knownIds = new Set(state.messages.map((message) => message.id));
  state.renderedKey = key;
}

function updateDates(messages) {
  els.list.querySelectorAll(".message-date").forEach((date, index) => {
    if (messages[index]?.created) date.textContent = formatRelative(messages[index].created);
  });
}

/** With auto-refresh on the list is always current, so the time is shown only while it is off. */
function showLastUpdated() {
  const text = state.lastUpdated ? `Updated ${formatClock(state.lastUpdated)}` : "";
  els.lastUpdated.textContent = els.autoRefresh.checked ? "" : text;
  els.refresh.title = text ? `Refresh emails (${text.toLowerCase()})` : "Refresh emails";
}

function summaryText(visibleCount, mineOnly) {
  const noun = visibleCount === 1 ? "email" : "emails";
  const scope = `${state.filter === "otp" ? " with a code or link" : ""}${mineOnly ? " to me" : ""}`;
  const more = state.total > state.messages.length ? ` (latest ${state.messages.length} of ${state.total})` : "";
  return `${visibleCount} ${noun}${scope}${more}`;
}

function createMessageRow(message, isLead) {
  const row = element("article", "mail");

  const head = element("div", "mail-head");
  const subject = element(message.id ? "button" : "div", "subject", message.subject || "(no subject)");
  subject.title = message.subject || "";
  if (message.id) {
    subject.type = "button";
    subject.classList.add("subject-button");
    subject.dataset.detailId = message.id;
  }
  const date = element("time", "message-date", message.created ? formatRelative(message.created) : "No date");
  if (message.created) {
    date.dateTime = new Date(message.created).toISOString();
    date.title = new Date(message.created).toLocaleString();
  }
  head.append(subject, date);

  const sub = element("div", "mail-sub");
  const people = element("div", "mail-people");
  const to = element("span", "mail-to", message.recipients || "Unknown recipient");
  to.title = message.recipients || "";
  const from = element("span", "mail-from", `from ${senderName(message.sender)}`);
  from.title = message.sender || "";
  people.append(to, from);
  const tools = element("div", "mail-tools");
  tools.append(createDeleteButton(message), createOpenButton(message));
  sub.append(people, tools);
  row.append(head, sub);

  const detected = createDetectedRows(message, isLead);
  row.append(...detected);
  // The preview only helps when there is nothing to act on: with a code it just repeats the code.
  if (!detected.length && message.preview) row.append(element("div", "preview-text", message.preview));
  if (!detected.length && message.detailError) row.append(element("div", "no-otp-note", "Could not check this email for a code."));
  return row;
}

function element(tag, className, text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

/** "Portal <portal@example.test>" becomes "Portal"; a bare address stays as it is. */
function senderName(sender) {
  const name = (sender || "").replace(/<[^>]*>/g, "").replace(/"/g, "").trim();
  return name || (sender || "").replace(/[<>]/g, "").trim() || "unknown sender";
}

function createDetectedRows(message, isLead) {
  const rows = [];
  if (message.otp) {
    const row = element("div", `found${isLead ? " is-lead" : ""}`);
    const code = createCopyButton("code", "Copy", message.otp, `Code ${message.otp} copied`, `Copy code ${message.otp}`);
    const value = element("span", "code-value");
    value.append(...splitCode(message.otp).map((part) => element("span", "", part)));
    code.prepend(value);
    const fill = element("button", "button", "Fill");
    fill.type = "button";
    fill.dataset.fillCode = message.otp;
    fill.title = "Type the code into the page you are on";
    fill.setAttribute("aria-label", `Fill code ${message.otp} into the page`);
    row.append(code, fill);
    rows.push(row);
  }
  if (message.link) {
    const row = element("div", "found");
    const open = element("button", "link-open");
    open.type = "button";
    open.dataset.openLink = message.link.url;
    open.title = message.link.url;
    open.append(element("span", "", message.link.label || "Open link"));
    open.insertAdjacentHTML("beforeend", OPEN_ICON);
    open.setAttribute("aria-label", `Open link: ${message.link.label || message.link.url}`);
    const url = element("span", "link-url", shortUrl(message.link.url));
    url.title = message.link.url;
    const copy = createCopyButton("icon-button link-copy", "", message.link.url, "Link copied", "Copy link");
    copy.title = "Copy link";
    row.append(open, url, copy);
    rows.push(row);
  }
  return rows;
}

/** 6 and 8 character codes are easier to read in two halves. Copy and Fill always use the plain code. */
function splitCode(code) {
  if (code.length !== 6 && code.length !== 8) return [code];
  return [code.slice(0, code.length / 2), code.slice(code.length / 2)];
}

function createOpenButton(message) {
  const button = element("button", "icon-button");
  button.type = "button";
  button.innerHTML = OPEN_ICON;
  button.disabled = !message.openable;
  button.title = message.openable ? `Open email in ${inboxName()}` : "The mail server did not provide a message ID for this email";
  button.setAttribute("aria-label", `Open email: ${message.subject}`);
  if (message.openable) button.dataset.openUrl = message.openUrl;
  return button;
}

function createDeleteButton(message) {
  const button = element("button", "delete-email-button icon-button");
  button.type = "button";
  button.innerHTML = `${TRASH_ICON}<span></span>`;
  button.disabled = !message.id;
  button.title = "Delete email";
  button.setAttribute("aria-label", `Delete email: ${message.subject}`);
  if (message.id) button.dataset.deleteId = message.id;
  return button;
}

/** Deleting cannot be undone, so the first click only asks. */
function armDelete(button) {
  const label = button.getAttribute("aria-label");
  button.classList.add("is-armed");
  button.querySelector("span").textContent = "Delete?";
  button.setAttribute("aria-label", `Click again to confirm. ${label}`);
  window.setTimeout(() => {
    if (button.disabled) return;
    disarmDelete(button, label);
  }, DELETE_CONFIRM_MS);
}

function disarmDelete(button, label = button.getAttribute("aria-label").replace("Click again to confirm. ", "")) {
  button.classList.remove("is-armed");
  button.querySelector("span").textContent = "";
  button.setAttribute("aria-label", label);
}

function currentContext() {
  return createContext(state.settings, { detailCache: state.detailCache });
}

async function fillIntoPage(code) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("No tab");
    let results;
    try {
      results = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: fillOtp, args: [code] });
    } catch {
      results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: fillOtp, args: [code] });
    }
    const filled = results.some((entry) => entry?.result === "filled" || entry?.result === "split");
    showToast(filled ? `Code ${code} filled in` : "No code field found on this page");
  } catch {
    showToast("Cannot fill on this page. Copy the code instead.");
  }
}

/** The row is removed only after the server confirms the delete. */
async function deleteEmail(id, button) {
  if (!id || !state.provider) return;
  button.disabled = true;
  const label = button.querySelector("span");
  if (label) label.textContent = "Deleting…";
  try {
    await state.provider.deleteOne(currentContext(), id);
    removeMessages([id]);
    if (state.detailId === id) closeDetail();
    showToast("Email deleted");
  } catch (error) {
    if (button.isConnected) {
      button.disabled = false;
      disarmDelete(button);
    }
    showToast(error.message || "Could not delete this email");
  }
}

function removeMessages(ids) {
  const gone = new Set(ids);
  state.messages = state.messages.filter((message) => !gone.has(message.id));
  state.total = Math.max(0, state.total - ids.length);
  for (const id of ids) state.detailCache.delete(id);
  renderMessages();
}

function mineIds() {
  return state.messages.map((message) => message.id).filter(Boolean);
}

function askDeleteMine() {
  const count = mineIds().length;
  if (!count) return;
  const more = state.total > state.messages.length ? ` (the latest ${count} of ${state.total})` : "";
  els.confirmText.textContent = `Delete ${count === 1 ? "the email" : `all ${count} emails`} sent to you${more}? This cannot be undone.`;
  els.confirmOk.textContent = `Delete ${count} ${count === 1 ? "email" : "emails"}`;
  els.confirmOk.disabled = false;
  els.confirmBar.hidden = false;
}

function hideConfirm() {
  els.confirmBar.hidden = true;
}

async function deleteMine() {
  const ids = mineIds();
  if (!ids.length || !state.provider) return hideConfirm();
  els.confirmOk.disabled = true;
  els.confirmOk.textContent = "Deleting…";
  try {
    await state.provider.deleteMany(currentContext(), ids);
    hideConfirm();
    removeMessages(ids);
    showToast(`Deleted ${ids.length} ${ids.length === 1 ? "email" : "emails"}`);
  } catch (error) {
    hideConfirm();
    showToast(error.message || "Could not delete the emails");
    refreshMessages();
  }
}

function openDetail(id) {
  const message = state.messages.find((item) => item.id === id);
  if (!message) return;
  state.detailId = id;
  hideConfirm();
  els.detailSubject.textContent = message.subject || "(no subject)";
  els.detailFrom.textContent = message.sender || "Unknown sender";
  els.detailTo.textContent = message.recipients || "-";
  els.detailDate.textContent = message.created ? new Date(message.created).toLocaleString() : "-";
  els.detailDetected.replaceChildren(...createDetectedRows(message, true));

  const hasHtml = Boolean(message.html.trim());
  const hasText = Boolean(message.text.trim());
  els.htmlTab.hidden = !hasHtml;
  els.textTab.hidden = !hasText;
  els.detailTabs.hidden = !(hasHtml && hasText);
  els.detailFrame.srcdoc = hasHtml ? emailDocument(message.html) : "";
  els.detailText.textContent = hasText ? message.text : "This email has no content.";
  showDetailTab(hasHtml ? "html" : "text");

  els.detailOpen.disabled = !message.openable;
  if (message.openable) els.detailOpen.dataset.openUrl = message.openUrl;
  else delete els.detailOpen.dataset.openUrl;
  els.detailDelete.replaceWith(createDeleteButton(message));
  els.detailDelete = els.detail.querySelector(".detail-actions .delete-email-button");

  state.listScroll = els.list.scrollTop;
  els.listView.hidden = true;
  els.detail.hidden = false;
  els.detailScroll.scrollTop = 0;
  els.back.focus();
}

function closeDetail() {
  const id = state.detailId;
  state.detailId = "";
  els.detail.hidden = true;
  els.detailFrame.srcdoc = "";
  els.listView.hidden = false;
  els.list.scrollTop = state.listScroll;
  // Back to the row the user came from, for keyboard users.
  [...els.list.querySelectorAll("[data-detail-id]")].find((button) => button.dataset.detailId === id)?.focus({ preventScroll: true });
}

function showDetailTab(tab) {
  const html = tab === "html";
  els.htmlTab.classList.toggle("is-active", html);
  els.textTab.classList.toggle("is-active", !html);
  els.htmlTab.setAttribute("aria-selected", String(html));
  els.textTab.setAttribute("aria-selected", String(!html));
  els.detailFrame.hidden = !html;
  els.detailText.hidden = html;
}

/** Shown in a sandboxed frame without scripts; links open in a new tab. */
function emailDocument(html) {
  const head = '<meta charset="utf-8"><base target="_blank"><style>body{margin:12px;font:13px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:#17191c;background:#fff;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}</style>';
  return `<!doctype html><html><head>${head}</head><body>${html}</body></html>`;
}

function hasCodeOrLink(message) {
  return Boolean(message.otp || message.link);
}

function createCopyButton(className, label, value, toast, ariaLabel) {
  const button = element("button", className);
  button.type = "button";
  button.dataset.copyValue = value;
  button.dataset.copyToast = toast;
  button.dataset.copyLabel = label;
  button.setAttribute("aria-label", ariaLabel);
  button.innerHTML = `<span class="code-copy">${COPY_ICON}${label ? `<span>${label}</span>` : ""}</span>`;
  return button;
}

function shortUrl(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
}

/** No list on screen: the numbers of the previous list would be wrong. */
function clearCounts() {
  els.allCount.textContent = "";
  els.otpCount.textContent = "";
  els.listMeta.hidden = true;
  hideConfirm();
}

function renderLoadingState() {
  state.renderedKey = "";
  clearCounts();
  els.list.innerHTML = '<div class="skeleton"><i></i><i></i><i></i></div>'.repeat(4);
}

function renderErrorState(message, title = "Cannot reach the mail server") {
  const key = `error:${title}:${message}`;
  if (key === state.renderedKey) return; // still the same error after an automatic refresh
  state.renderedKey = key;
  clearCounts();
  els.list.replaceChildren(createState(title, message, [
    { label: "Try again", onClick: () => refreshMessages() },
    { label: "Open settings", onClick: () => chrome.runtime.openOptionsPage() }
  ], true));
}

function renderEmptyState(title, copy, action = null) {
  els.list.replaceChildren(createState(title, copy, action ? [action] : []));
}

function createState(title, copy, actions, isError = false) {
  const box = element("div", `state${isError ? " is-error" : ""}`);
  box.append(element("div", "state-title", title), element("div", "state-copy", copy));
  if (actions.length) {
    const row = element("div", "state-actions");
    for (const { label, onClick } of actions) {
      const button = element("button", "button", label);
      button.type = "button";
      button.addEventListener("click", onClick);
      row.appendChild(button);
    }
    box.appendChild(row);
  }
  return box;
}

/** The server name in the header becomes a picker when more than one server is set up. */
function renderServerSwitch() {
  const { servers, activeServerId } = state.settings;
  const many = servers.length > 1;
  els.serverSwitch.hidden = !many;
  els.serverName.hidden = many;
  els.serverName.textContent = state.settings.server.name;
  els.serverSwitch.replaceChildren(...servers.map((server) => {
    const option = document.createElement("option");
    option.value = server.id;
    option.textContent = server.name;
    return option;
  }));
  els.serverSwitch.value = activeServerId;
}

async function switchServer(id) {
  if (id === state.settings.activeServerId) return;
  await setActiveServer(id);
  state.settings = await loadSettings();
  state.provider = null;
  state.messages = [];
  state.total = 0;
  state.lastUpdated = null;
  state.detailCache.clear();
  state.knownIds = null;
  showLastUpdated();
  hideConfirm();
  if (state.detailId) closeDetail();
  els.mine.checked = state.settings.mineOnly && state.settings.myAddresses.length > 0;
  updateServerLabels();
  renderServerSwitch();
  showToast(`Showing ${state.settings.server.name}`);
  refreshMessages();
}

function updateServerLabels() {
  let host = state.settings.baseUrl;
  try {
    const url = new URL(normalizeBaseUrl(state.settings.baseUrl));
    host = `${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    // Keep the raw value; refresh shows the URL error.
  }
  els.serverHost.textContent = host;
  els.openInbox.title = `Open ${inboxName()}`;
  els.openInbox.setAttribute("aria-label", els.openInbox.title);
  els.detailOpen.textContent = `Open in ${inboxName()}`;
}

function inboxName() {
  const type = state.provider?.type || (state.settings.serverType !== "auto" ? state.settings.serverType : "");
  return type === "mailpit" ? "Mailpit" : type === "mailhog" ? "MailHog" : "inbox";
}

function updateMineControl() {
  const hasAddresses = state.settings.myAddresses.length > 0;
  els.mineControl.title = hasAddresses
    ? `Show only emails sent to ${state.settings.myAddresses.join(", ")}`
    : "Add your email address in Settings to use this";
}

function setConnection(status, label) {
  els.status.className = `connection-status is-${status}`;
  els.statusText.textContent = label;
}

function updateAutoRefresh() {
  if (state.timer) window.clearInterval(state.timer);
  state.timer = null;
  if (els.autoRefresh.checked) state.timer = window.setInterval(() => refreshMessages({ quiet: true }), AUTO_REFRESH_MS);
}

async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const field = document.createElement("textarea");
  field.value = value;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.appendChild(field);
  field.select();
  const copied = document.execCommand("copy");
  field.remove();
  if (!copied) throw new Error("Copy command failed");
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("is-visible");
  if (state.toastTimer) window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => els.toast.classList.remove("is-visible"), 1800);
}

function showFatalError(error) {
  setConnection("error", "Error");
  renderErrorState(error.message || "The extension could not initialize.");
}

function formatRelative(timestamp) {
  const date = new Date(timestamp);
  const deltaSeconds = Math.round((date.getTime() - Date.now()) / 1000);
  const absolute = Math.abs(deltaSeconds);
  if (absolute < 60) return "just now";
  if (absolute < 3600) return `${Math.round(absolute / 60)}m ago`;
  if (absolute < 86400) return `${Math.round(absolute / 3600)}h ago`;
  if (absolute < 7 * 86400) return `${Math.round(absolute / 86400)}d ago`;
  return date.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function formatClock(date) {
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
