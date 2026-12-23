export const DEFAULT_BASE_URL = "http://localhost:8025";
const REQUEST_TIMEOUT_MS = 12000;

/**
 * Returns the server URL without a trailing slash. Any http(s) host is allowed; the path is kept
 * because Mailpit can run under a sub-path such as http://dev.example.test/mailpit.
 */
export function normalizeBaseUrl(input) {
  let url;
  try {
    url = new URL(String(input || DEFAULT_BASE_URL).trim());
  } catch {
    throw new Error("Server URL is invalid. Example: http://localhost:8025");
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Server URL must start with http:// or https://.");
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

// Firefox has getBrowserInfo, Chrome does not.
export const IS_FIREFOX = typeof globalThis.chrome?.runtime?.getBrowserInfo === "function";

/**
 * Match pattern for the server's origin, used for host permissions and content scripts. Firefox never matches a
 * pattern that has a port (host access is granted but requests still fail), so there it covers every port of the host.
 */
export function originPattern(baseUrl, anyPort = IS_FIREFOX) {
  const url = new URL(normalizeBaseUrl(baseUrl));
  return `${url.protocol}//${anyPort ? url.hostname : url.host}/*`;
}

export function basicAuthHeader(user, pass) {
  if (!user) return "";
  const bytes = new TextEncoder().encode(`${user}:${pass ?? ""}`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

/**
 * Sends a request to the mail server and returns parsed JSON (or text when the server replies
 * with plain text, as Mailpit does for DELETE). Errors carry a readable message and `status`.
 */
export async function requestJson(url, { method = "GET", body, auth } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const host = safeHost(url);
  const headers = { Accept: "application/json" };
  const authHeader = basicAuthHeader(auth?.user, auth?.pass);
  if (authHeader) headers.Authorization = authHeader;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  try {
    const response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      // "omit" stops Chrome from showing its own login dialog on a 401 (the request would hang
      // behind it). The Authorization header set above is still sent.
      credentials: "omit",
      signal: controller.signal
    });
    if (!response.ok) throw httpError(response, host);
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  } catch (error) {
    if (error.name === "AbortError") throw withStatus(new Error(`The request to ${host} timed out. Check that the server is running.`), 0);
    if (error instanceof TypeError) {
      throw withStatus(new Error(`Cannot connect to ${host}. Check that the server is running and the URL in Settings is right.`), 0);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

/** Runs `worker` over `items` with at most `limit` requests in flight; keeps the original order. */
/** Checks a list of message IDs before any delete request: none may be empty. */
export function requireIds(ids) {
  const clean = (Array.isArray(ids) ? ids : []).map((id) => String(id ?? "").trim()).filter(Boolean);
  if (!clean.length || clean.length !== ids.length) throw new Error("No email selected to delete.");
  return clean;
}

export async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

function httpError(response, host) {
  if (response.status === 401) {
    const error = withStatus(new Error(`${host} asked for a login. Check the username and password in Settings.`), 401);
    error.title = "Login needed";
    return error;
  }
  if (response.status === 404) {
    return withStatus(new Error(`The mail server API was not found at ${host}. Check the URL and server type in Settings.`), 404);
  }
  return withStatus(new Error(`${host} returned HTTP ${response.status} ${response.statusText}.`.replace(/\s+\./, ".")), response.status);
}

function withStatus(error, status) {
  error.status = status;
  return error;
}

function safeHost(url) {
  try {
    return new URL(url).host;
  } catch {
    return "the mail server";
  }
}
