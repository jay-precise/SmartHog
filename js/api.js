import { normalizeBaseUrl } from "./http.js";
import { detectServer, getProvider } from "./providers/index.js";

export { DEFAULT_BASE_URL, IS_FIREFOX, normalizeBaseUrl, originPattern } from "./http.js";
export { buildMailhogMessageUrl } from "./providers/mailhog.js";
export { detectServer, getProvider } from "./providers/index.js";

/** Request context shared by every provider call. */
export function createContext(settings, { detailCache, onProgress } = {}) {
  return {
    base: normalizeBaseUrl(settings.baseUrl),
    auth: settings.authUser ? { user: settings.authUser, pass: settings.authPass } : null,
    detailCache,
    onProgress
  };
}

/**
 * Returns the provider for the settings. With server type "auto" it uses `cachedType` when the
 * caller already detected this URL, otherwise it asks the server.
 */
export async function resolveProvider(settings, ctx, cachedType = "") {
  const type = settings.serverType !== "auto" ? settings.serverType : cachedType || (await detectServer(ctx)).type;
  const provider = getProvider(type);
  if (!provider) throw new Error(`Unknown server type "${type}". Pick MailHog or Mailpit in Settings.`);
  return provider;
}

/**
 * Loads the newest messages, or only messages sent to `myAddresses` when `mineOnly` is set
 * (one server-side search per address, merged), newest first.
 * Returns { total, messages } with normalized messages.
 */
export async function loadMessages(provider, ctx, { limit = 50, myAddresses = [], mineOnly = false } = {}) {
  if (!mineOnly) {
    const page = await provider.list(ctx, { limit });
    return { total: page.total, messages: sortNewest(page.messages) };
  }

  const pages = await Promise.all(myAddresses.map((address) => provider.search(ctx, { address, limit })));
  const byId = new Map();
  for (const page of pages) {
    for (const message of page.messages) {
      if (matchesAddresses(message.recipientAddresses, myAddresses)) byId.set(message.id, message);
    }
  }
  const messages = sortNewest([...byId.values()]).slice(0, limit);
  return { total: pages.length === 1 ? Math.max(pages[0].total, messages.length) : messages.length, messages };
}

/** An entry is a full address (exact match) or a domain starting with "@". Case-insensitive. */
export function matchesAddresses(addresses = [], entries = []) {
  const wanted = entries.map((entry) => entry.toLowerCase());
  return addresses.some((address) => {
    const value = String(address).toLowerCase();
    return wanted.some((entry) => (entry.startsWith("@") ? value.endsWith(entry) : value === entry));
  });
}

/** Drops cached message details that are no longer in the list, so the cache stays small. */
export function pruneCache(cache, keepIds) {
  if (!cache) return;
  const keep = new Set(keepIds);
  for (const id of cache.keys()) if (!keep.has(id)) cache.delete(id);
}

function sortNewest(messages) {
  return [...messages].sort((a, b) => b.created - a.created);
}
