import { createContext, detectServer, getProvider, IS_FIREFOX, normalizeBaseUrl, originPattern, resolveProvider } from "./api.js";
import { syncOpener } from "./opener.js";
import { loadSettings, newServerId, parseAddressList, saveServers, saveSettings, updateServer } from "./settings.js";

const SERVER_INPUTS = ["serverName", "serverType", "baseUrl", "authUser", "authPass"];

const els = {
  form: document.getElementById("settingsForm"),
  serverSelect: document.getElementById("serverSelect"),
  addServer: document.getElementById("addServerButton"),
  removeServer: document.getElementById("removeServerButton"),
  serverName: document.getElementById("serverName"),
  serverType: document.getElementById("serverType"),
  baseUrl: document.getElementById("baseUrl"),
  authUser: document.getElementById("authUser"),
  authPass: document.getElementById("authPass"),
  myAddresses: document.getElementById("myAddresses"),
  pageSize: document.getElementById("pageSize"),
  backgroundCheck: document.getElementById("backgroundCheck"),
  notifyNewCodes: document.getElementById("notifyNewCodes"),
  notifyHint: document.getElementById("notifyHint"),
  shortcutKeys: document.getElementById("shortcutKeys"),
  shortcutButton: document.getElementById("shortcutButton"),
  clear: document.getElementById("clearButton"),
  clearCancel: document.getElementById("clearCancelButton"),
  clearStatus: document.getElementById("clearStatus"),
  test: document.getElementById("testButton"),
  save: document.getElementById("saveButton"),
  status: document.getElementById("status")
};

// Servers as edited on this page; nothing is stored until Save.
const state = { drafts: [], saved: [], activeServerId: "", selectedId: "" };

initialize().catch((error) => setStatus("error", error.message || "Could not load settings."));

async function initialize() {
  const settings = await loadSettings();
  loadServers(settings);
  state.selectedId = settings.activeServerId;
  renderServers();
  els.myAddresses.value = settings.myAddresses.join("\n");
  els.pageSize.value = String(settings.pageSize);
  els.backgroundCheck.checked = settings.backgroundCheck;
  els.notifyNewCodes.checked = settings.notifyNewCodes;
  els.notifyNewCodes.disabled = !settings.backgroundCheck;
  // Firefox notifications have no buttons; clicking one copies the code.
  if (IS_FIREFOX) els.notifyHint.textContent = "Click the notification to copy the code.";
  els.backgroundCheck.addEventListener("change", () => {
    els.notifyNewCodes.disabled = !els.backgroundCheck.checked;
  });
  showShortcut();
  els.shortcutButton.addEventListener("click", openShortcutSettings);
  els.clear.addEventListener("click", () => clearInbox());
  els.clearCancel.addEventListener("click", () => disarmClear(""));

  els.serverSelect.addEventListener("change", () => selectServer(els.serverSelect.value));
  els.addServer.addEventListener("click", addServer);
  els.removeServer.addEventListener("click", removeServer);
  for (const id of SERVER_INPUTS) els[id].addEventListener("input", writeDraft);
  els.serverType.addEventListener("change", writeDraft);

  els.test.addEventListener("click", () => handle(testConnection, "selected"));
  els.form.addEventListener("submit", (event) => {
    event.preventDefault();
    handle(save, "all");
  });
}

function loadServers(settings) {
  state.saved = settings.servers;
  state.drafts = settings.servers.map((server) => ({ ...server }));
  state.activeServerId = settings.activeServerId;
}

function selectedDraft() {
  return state.drafts.find((server) => server.id === state.selectedId) || state.drafts[0];
}

function renderServers() {
  if (!state.drafts.some((server) => server.id === state.selectedId)) state.selectedId = state.drafts[0].id;
  els.serverSelect.replaceChildren(...state.drafts.map((server) => {
    const option = document.createElement("option");
    option.value = server.id;
    option.textContent = draftName(server);
    return option;
  }));
  els.serverSelect.value = state.selectedId;
  els.removeServer.disabled = state.drafts.length < 2;
  els.removeServer.title = state.drafts.length < 2 ? "At least one server is needed" : "";
  const draft = selectedDraft();
  els.serverName.value = draft.name;
  els.serverType.value = draft.serverType;
  els.baseUrl.value = draft.baseUrl;
  els.authUser.value = draft.authUser;
  els.authPass.value = draft.authPass;
}

function writeDraft() {
  const draft = selectedDraft();
  draft.name = els.serverName.value;
  draft.serverType = els.serverType.value;
  draft.baseUrl = els.baseUrl.value;
  draft.authUser = els.authUser.value;
  draft.authPass = els.authPass.value;
  const option = els.serverSelect.selectedOptions[0];
  if (option) option.textContent = draftName(draft);
}

function draftName(server) {
  if (server.name.trim()) return server.name.trim();
  if (!server.baseUrl.trim()) return "New server";
  try {
    return new URL(normalizeBaseUrl(server.baseUrl)).host;
  } catch {
    return "New server";
  }
}

function selectServer(id) {
  state.selectedId = id;
  renderServers();
  disarmClear("");
  setStatus("working", "");
}

function addServer() {
  const server = { id: newServerId(), name: "", serverType: "auto", baseUrl: "", authUser: "", authPass: "", detected: null };
  state.drafts.push(server);
  selectServer(server.id);
  setStatus("working", "New server added. Enter its URL, then click Save.");
  els.serverName.focus();
}

function removeServer() {
  if (state.drafts.length < 2) return;
  const draft = selectedDraft();
  state.drafts = state.drafts.filter((server) => server.id !== draft.id);
  selectServer(state.drafts[0].id);
  setStatus("working", `Removed ${draftName(draft)}. Click Save to apply.`);
}

/** Reads the form synchronously so the permission request still runs inside the click. */
function handle(action, scope) {
  let form;
  try {
    form = readForm();
  } catch (error) {
    setStatus("error", error.message);
    return;
  }
  const servers = scope === "all" ? form.servers : [form.selected];
  const origins = [...new Set(servers.map((server) => originPattern(server.baseUrl)))];
  const permission = chrome.permissions.request({ origins });
  setBusy(true);
  action(form, permission, origins)
    .catch((error) => setStatus("error", error.message || "Something went wrong."))
    .finally(() => setBusy(false));
}

async function testConnection(form, permission, origins) {
  if (!(await permission)) return setStatus("error", accessDeniedMessage(origins));
  setStatus("working", "Connecting...");
  const result = await checkServer(form.selected);
  setStatus("success", result.message);
}

async function save(form, permission, origins) {
  if (!(await permission)) return setStatus("error", `Not saved. ${accessDeniedMessage(origins)}`);
  setStatus("working", "Saving...");
  const servers = form.servers.map((server) => {
    const before = state.saved.find((saved) => saved.id === server.id);
    return { ...server, detected: before && before.baseUrl === server.baseUrl ? before.detected : null };
  });
  const previousOrigins = state.saved.map((server) => originPattern(server.baseUrl));
  await saveServers(servers, state.activeServerId);
  await saveSettings(form.globals);
  await releaseUnusedAccess(previousOrigins, origins);
  loadServers(await loadSettings());
  renderServers();
  els.myAddresses.value = form.globals.myAddresses.join("\n");

  const name = servers.length > 1 ? `${draftName(form.selected)}: ` : "";
  const others = servers.filter((server) => server.id !== form.selected.id && !server.detected);
  const [check, ...found] = await Promise.allSettled([
    checkServer(form.selected),
    ...others.map((server) => detectServer(createContext(server, { detailCache: new Map() })))
  ]);
  // One write at a time: updateServer reads and rewrites the whole list.
  for (const [index, result] of found.entries()) {
    if (result.status === "fulfilled") await updateServer(others[index].id, { detected: detectedFor(others[index], result.value) });
  }
  if (check.status === "fulfilled") {
    await updateServer(form.selected.id, { detected: detectedFor(form.selected, check.value) });
    setStatus("success", `Saved. ${name}${check.value.message}`);
  } else {
    setStatus("error", `Saved, but the connection test failed. ${name}${check.reason.message}`);
  }
  loadServers(await loadSettings());
  await syncOpener(state.saved);
}

function detectedFor(server, result) {
  return { baseUrl: server.baseUrl, type: result.type, version: result.version };
}

async function checkServer(server) {
  const ctx = createContext(server, { detailCache: new Map() });
  const detected = await detectServer(ctx);
  if (server.serverType !== "auto" && server.serverType !== detected.type) {
    throw new Error(`This server looks like ${label(detected.type)}, but Server type is set to ${label(server.serverType)}.`);
  }
  const page = await getProvider(detected.type).list(ctx, { limit: 1 });
  const version = detected.version ? ` ${detected.version}` : "";
  const count = `${page.total} ${page.total === 1 ? "email" : "emails"} on the server.`;
  return { ...detected, message: `Connected to ${label(detected.type)}${version}. ${count}` };
}

/** True when manifest.json already grants this host (any port), so the access can't and needn't be given back. */
function isBuiltIn(pattern) {
  const host = (value) => value.replace(/^([a-z]+:\/\/[^/]*?)(:\d+)?\/.*$/, "$1");
  return (chrome.runtime.getManifest().host_permissions || []).some((builtIn) => host(builtIn) === host(pattern));
}

/** Gives back access to servers that were removed or moved to another URL. */
async function releaseUnusedAccess(previousOrigins, currentOrigins) {
  const unused = [...new Set(previousOrigins)].filter((origin) => !currentOrigins.includes(origin) && !isBuiltIn(origin));
  if (!unused.length) return;
  try {
    await chrome.permissions.remove({ origins: unused });
  } catch {
    // Not fatal: the access stays granted but unused.
  }
}

function readForm() {
  writeDraft();
  const many = state.drafts.length > 1;
  const servers = state.drafts.map((draft) => {
    let baseUrl;
    try {
      if (!draft.baseUrl.trim()) throw new Error("Enter the server URL.");
      baseUrl = normalizeBaseUrl(draft.baseUrl);
    } catch (error) {
      if (draft.id !== state.selectedId) selectServer(draft.id);
      throw new Error(many ? `${draftName(draft)}: ${error.message}` : error.message);
    }
    return {
      id: draft.id,
      name: draft.name.trim() || new URL(baseUrl).host,
      serverType: draft.serverType,
      baseUrl,
      authUser: draft.authUser.trim(),
      authPass: draft.authPass,
      detected: draft.detected
    };
  });
  return {
    servers,
    selected: servers.find((server) => server.id === state.selectedId) || servers[0],
    globals: {
      myAddresses: parseAddressList(els.myAddresses.value),
      pageSize: Number(els.pageSize.value),
      backgroundCheck: els.backgroundCheck.checked,
      notifyNewCodes: els.notifyNewCodes.checked
    }
  };
}

async function showShortcut() {
  const commands = await chrome.commands.getAll();
  const shortcut = commands.find((command) => command.name === "copy-latest-otp")?.shortcut;
  els.shortcutKeys.textContent = shortcut || "not set";
}

/** Chrome has a shortcuts page; Firefox 137+ opens its own "Manage Extension Shortcuts" view. */
function openShortcutSettings() {
  if (chrome.commands.openShortcutSettings) return chrome.commands.openShortcutSettings();
  // Older Firefox has no API for it and add-ons can't open about:addons.
  if (IS_FIREFOX) return setStatus("working", "Open about:addons, click the gear icon, then Manage Extension Shortcuts.");
  return chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
}

let clearArmedCount = 0;

/** First click counts the emails and asks; the second click deletes. Uses the saved server, not the form. */
async function clearInbox() {
  els.clear.disabled = true;
  try {
    const server = state.saved.find((saved) => saved.id === state.selectedId);
    if (!server) throw new Error("This server is not saved yet. Click Save first.");
    const ctx = createContext(server, { detailCache: new Map() });
    const host = new URL(ctx.base).host;
    if (!(await chrome.permissions.contains({ origins: [originPattern(ctx.base)] }))) {
      throw new Error(`No access to ${host} yet. Click Save first.`);
    }
    const cachedType = server.detected?.baseUrl === ctx.base ? server.detected.type : "";
    const provider = await resolveProvider(server, ctx, cachedType);
    if (!clearArmedCount) {
      const { total } = await provider.list(ctx, { limit: 1 });
      if (!total) return disarmClear(`There are no emails on ${host}.`, "success");
      clearArmedCount = total;
      els.clear.classList.add("is-armed");
      els.clear.textContent = `Delete ${total} ${total === 1 ? "email" : "emails"}`;
      els.clearCancel.hidden = false;
      setClearStatus("error", `Delete all ${total} ${total === 1 ? "email" : "emails"} on ${host}? This cannot be undone.`);
      return;
    }
    setClearStatus("working", "Deleting...");
    await provider.deleteAll(ctx);
    disarmClear(`Deleted ${clearArmedCount} ${clearArmedCount === 1 ? "email" : "emails"} from ${host}.`, "success");
  } catch (error) {
    disarmClear(error.message || "Could not delete the emails.", "error");
  } finally {
    els.clear.disabled = false;
  }
}

function disarmClear(message, kind = "working") {
  clearArmedCount = 0;
  els.clear.classList.remove("is-armed");
  els.clear.textContent = "Delete all emails";
  els.clearCancel.hidden = true;
  setClearStatus(kind, message);
}

function setClearStatus(kind, message) {
  els.clearStatus.className = `status is-${kind}`;
  els.clearStatus.textContent = message;
}

function accessDeniedMessage(origins) {
  const hosts = origins.map((origin) => new URL(origin.replace(/\/\*$/, "/")).host).join(", ");
  return `The browser did not allow access to ${hosts}. Click the button again and choose Allow.`;
}

function label(type) {
  return type === "mailpit" ? "Mailpit" : "MailHog";
}

function setBusy(busy) {
  els.test.disabled = busy;
  els.save.disabled = busy;
  els.addServer.disabled = busy;
  els.removeServer.disabled = busy || state.drafts.length < 2;
}

function setStatus(kind, message) {
  els.status.className = `status is-${kind}`;
  els.status.textContent = message;
}
