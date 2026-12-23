import { mapWithConcurrency, normalizeBaseUrl, requestJson, requireIds } from "../http.js";
import { extractBodies, headerValue } from "../mime.js";
import { addressFromPath, decodeMimeWords } from "../otp.js";

/**
 * MailHog adapter. The v2 list and search endpoints return each message with its full content,
 * so one request loads a whole page (no per-message detail requests).
 */
export const mailhogProvider = {
  type: "mailhog",
  label: "MailHog",

  async list({ base, auth }, { limit }) {
    const data = await requestJson(`${base}/api/v2/messages?start=0&limit=${limit}`, { auth });
    return toPage(data, base);
  },

  async search({ base, auth }, { address, limit }) {
    const query = new URLSearchParams({ kind: "to", query: address, start: "0", limit: String(limit) });
    const data = await requestJson(`${base}/api/v2/search?${query}`, { auth });
    return toPage(data, base);
  },

  async deleteOne({ base, auth }, id) {
    const clean = String(id ?? "").trim();
    if (!clean) throw new Error("No email selected to delete.");
    await requestJson(`${base}/api/v1/messages/${encodeURIComponent(clean)}`, { method: "DELETE", auth });
  },

  async deleteMany(ctx, ids) {
    const clean = requireIds(ids);
    await mapWithConcurrency(clean, 4, (id) => this.deleteOne(ctx, id));
  },

  async deleteAll({ base, auth }) {
    await requestJson(`${base}/api/v1/messages`, { method: "DELETE", auth });
  },

  /**
   * Calls onNew once connected and again for every new email, and onEnd when the connection is lost.
   * Returns a function that stops watching. Never send anything here: MailHog closes the connection.
   */
  watch({ base, auth }, { onNew, onEnd }) {
    const url = new URL(`${base}/api/v2/websocket`.replace(/^http/, "ws"));
    if (auth) {
      url.username = encodeURIComponent(auth.user);
      url.password = encodeURIComponent(auth.pass);
    }
    const socket = new WebSocket(url.href);
    socket.onopen = () => onNew();
    socket.onmessage = () => onNew();
    socket.onclose = () => onEnd();
    return () => {
      socket.onopen = socket.onmessage = socket.onclose = null;
      socket.close();
    };
  }
};

export function buildMailhogMessageUrl(baseUrl, messageId) {
  const id = String(messageId ?? "").trim();
  if (!id) throw new Error("Cannot open this email because its MailHog message ID is missing.");
  const url = new URL(normalizeBaseUrl(baseUrl));
  url.searchParams.set("mailhogOpenMessage", id);
  return url.toString();
}

export function normalizeMailhogMessage(message, base) {
  const headers = message?.Content?.Headers || message?.content?.headers || {};
  const id = String(message?.ID ?? message?.id ?? "");
  const { text, html } = extractBodies(message);
  const envelopeTo = Array.isArray(message?.To) ? message.To.map(addressFromPath).filter(Boolean) : [];
  const created = new Date(message?.Created ?? headerValue(headers, "Date")).getTime();
  return {
    id,
    openable: Boolean(id),
    openUrl: id ? buildMailhogMessageUrl(base, id) : "",
    created: Number.isFinite(created) ? created : 0,
    sender: decodeMimeWords(headerValue(headers, "From")) || addressFromPath(message?.From) || "Unknown sender",
    recipients: decodeMimeWords(headerValue(headers, "To")) || envelopeTo.join(", "),
    recipientAddresses: envelopeTo.map((address) => address.toLowerCase()),
    subject: decodeMimeWords(headerValue(headers, "Subject")) || "(No subject)",
    snippet: "",
    text,
    html
  };
}

function toPage(data, base) {
  const items = Array.isArray(data?.items) ? data.items : null;
  if (!items) throw new Error("Unexpected response from MailHog. Check that the server type in Settings is right.");
  return {
    total: Number.isFinite(data.total) ? data.total : items.length,
    messages: items.map((item) => normalizeMailhogMessage(item, base))
  };
}
