import { DEFAULT_BASE_URL } from "./http.js";

export const SERVER_TYPES = ["auto", "mailhog", "mailpit"];
export const PAGE_SIZES = [25, 50, 100];
export const DEFAULT_SERVER_ID = "default";

/** One mail server profile. `detected` is { baseUrl, type, version } from the last successful detection. */
export const DEFAULT_SERVER = Object.freeze({
  id: DEFAULT_SERVER_ID,
  name: "Local MailHog",
  serverType: "auto",
  baseUrl: DEFAULT_BASE_URL,
  authUser: "",
  authPass: "",
  detected: null
});

export const DEFAULT_SETTINGS = Object.freeze({
  servers: [DEFAULT_SERVER],
  activeServerId: DEFAULT_SERVER_ID,
  myAddresses: [], // one list for every server
  pageSize: 50,
  autoRefresh: true,
  mineOnly: false,
  backgroundCheck: true, // badge with the number of new codes/links while the popup is closed
  notifyNewCodes: false // desktop notification for each new code/link
});

// Fields of the active server copied onto the settings object, so callers can use settings.baseUrl etc.
const SERVER_FIELDS = ["serverType", "baseUrl", "authUser", "authPass", "detected"];

/**
 * Everything lives in chrome.storage.local, so passwords never sync to other devices.
 * Returns the global settings plus `server` (the active profile) and its fields at the top level.
 */
export async function loadSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return sanitize({ ...DEFAULT_SETTINGS, ...stored });
}

/** Saves global settings. Server fields are ignored here: use saveServers or updateServer for those. */
export async function saveSettings(partial) {
  const clean = { ...partial };
  for (const field of [...SERVER_FIELDS, "server", "servers", "activeServerId"]) delete clean[field];
  await chrome.storage.local.set(clean);
}

export async function saveServers(servers, activeServerId) {
  const list = sanitizeServers(servers);
  const active = list.some((server) => server.id === activeServerId) ? activeServerId : list[0].id;
  await chrome.storage.local.set({ servers: list, activeServerId: active });
}

export async function setActiveServer(id) {
  await chrome.storage.local.set({ activeServerId: id });
}

/** Changes fields of one saved server, for example its detected type. */
export async function updateServer(id, patch) {
  const { servers } = await chrome.storage.local.get("servers");
  const list = sanitizeServers(servers).map((server) => (server.id === id ? sanitizeServer({ ...server, ...patch, id }) : server));
  await chrome.storage.local.set({ servers: list });
}

export function newServerId() {
  return `server-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Splits a free-text list (new lines, commas or spaces) into lower-case addresses or @domains. */
export function parseAddressList(text) {
  return [...new Set(String(text ?? "")
    .split(/[\s,;]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.includes("@")))];
}

export function sanitize(settings) {
  const servers = sanitizeServers(settings.servers);
  const server = servers.find((item) => item.id === settings.activeServerId) || servers[0];
  const result = {
    servers,
    activeServerId: server.id,
    server,
    myAddresses: Array.isArray(settings.myAddresses) ? settings.myAddresses : [],
    pageSize: PAGE_SIZES.includes(Number(settings.pageSize)) ? Number(settings.pageSize) : 50,
    autoRefresh: settings.autoRefresh !== false,
    mineOnly: settings.mineOnly === true,
    backgroundCheck: settings.backgroundCheck !== false,
    notifyNewCodes: settings.notifyNewCodes === true
  };
  for (const field of SERVER_FIELDS) result[field] = server[field];
  return result;
}

function sanitizeServers(servers) {
  const list = Array.isArray(servers) ? servers.filter((server) => server && typeof server === "object").map(sanitizeServer) : [];
  const unique = list.filter((server, index) => list.findIndex((other) => other.id === server.id) === index);
  return unique.length ? unique : [{ ...DEFAULT_SERVER }];
}

function sanitizeServer(server) {
  const baseUrl = String(server.baseUrl || DEFAULT_BASE_URL);
  return {
    id: String(server.id || newServerId()),
    name: String(server.name || "").trim() || hostName(baseUrl),
    serverType: SERVER_TYPES.includes(server.serverType) ? server.serverType : "auto",
    baseUrl,
    authUser: String(server.authUser || ""),
    authPass: String(server.authPass || ""),
    detected: server.detected && typeof server.detected === "object" ? server.detected : null
  };
}

function hostName(baseUrl) {
  try {
    return new URL(baseUrl).host;
  } catch {
    return "Mail server";
  }
}
