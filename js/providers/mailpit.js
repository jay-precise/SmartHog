import { mapWithConcurrency, requestJson, requireIds } from "../http.js";

const DETAIL_CONCURRENCY = 6;
const WATCH_INTERVAL = 2000;

/**
 * Mailpit adapter. The list returns summaries (with a decoded Snippet); the decoded Text and
 * HTML bodies come from one detail request per message, cached across refreshes.
 */
export const mailpitProvider = {
  type: "mailpit",
  label: "Mailpit",

  async list(ctx, { limit }) {
    const data = await requestJson(`${ctx.base}/api/v1/messages?start=0&limit=${limit}`, { auth: ctx.auth });
    return toPage(ctx, data);
  },

  async search(ctx, { address, limit }) {
    const query = new URLSearchParams({ query: `addressed:"${address}"`, start: "0", limit: String(limit) });
    const data = await requestJson(`${ctx.base}/api/v1/search?${query}`, { auth: ctx.auth });
    return toPage(ctx, data);
  },

  async deleteOne(ctx, id) {
    await this.deleteMany(ctx, [id]);
  },

  // Mailpit deletes EVERY email when IDs is empty, so an empty or blank list is refused here.
  async deleteMany({ base, auth }, ids) {
    const clean = requireIds(ids);
    await requestJson(`${base}/api/v1/messages`, { method: "DELETE", body: { IDs: clean }, auth });
  },

  async deleteAll({ base, auth }) {
    await requestJson(`${base}/api/v1/messages`, { method: "DELETE", body: { IDs: [] }, auth });
  },

  /**
   * Same contract as the MailHog adapter. Mailpit refuses live connections from extensions (their
   * Origin header cannot be removed), so this asks for the newest email only, every 2 seconds.
   */
  watch({ base, auth }, { onNew, onEnd }) {
    let stopped = false;
    let timer = 0;
    let newestId = null;
    const look = async () => {
      try {
        const data = await requestJson(`${base}/api/v1/messages?start=0&limit=1`, { auth });
        if (stopped) return;
        const id = String(data?.messages?.[0]?.ID ?? "");
        if (id !== newestId) onNew();
        newestId = id;
        timer = setTimeout(look, WATCH_INTERVAL);
      } catch {
        if (!stopped) onEnd();
      }
    };
    look();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }
};

export function normalizeMailpitMessage(summary, detail, base) {
  const id = String(summary?.ID ?? "");
  const to = [...list(summary?.To), ...list(summary?.Cc), ...list(summary?.Bcc)];
  const created = new Date(summary?.Created ?? detail?.Date).getTime();
  return {
    id,
    openable: Boolean(id),
    openUrl: id ? `${base}/view/${encodeURIComponent(id)}` : "",
    created: Number.isFinite(created) ? created : 0,
    sender: formatAddress(summary?.From) || "Unknown sender",
    recipients: list(summary?.To).map(formatAddress).filter(Boolean).join(", "),
    recipientAddresses: to.map((entry) => String(entry?.Address ?? "").toLowerCase()).filter(Boolean),
    subject: summary?.Subject || "(No subject)",
    snippet: summary?.Snippet || "",
    text: detail?.Text || "",
    html: detail?.HTML || ""
  };
}

async function toPage(ctx, data) {
  const summaries = Array.isArray(data?.messages) ? data.messages : null;
  if (!summaries) throw new Error("Unexpected response from Mailpit. Check that the server type in Settings is right.");
  let completed = 0;
  const messages = await mapWithConcurrency(summaries, DETAIL_CONCURRENCY, async (summary) => {
    const id = String(summary?.ID ?? "");
    let detail = null;
    try {
      if (id && ctx.detailCache?.has(id)) {
        detail = ctx.detailCache.get(id);
      } else if (id) {
        detail = await requestJson(`${ctx.base}/api/v1/message/${encodeURIComponent(id)}`, { auth: ctx.auth });
        ctx.detailCache?.set(id, detail);
      }
    } catch (error) {
      // Keep the message in the list even if its content cannot be loaded.
      detail = null;
      summary = { ...summary, _detailError: error.message };
    } finally {
      completed += 1;
      ctx.onProgress?.(completed, summaries.length);
    }
    const message = normalizeMailpitMessage(summary, detail, ctx.base);
    if (summary._detailError) message.detailError = summary._detailError;
    return message;
  });
  return { total: Number.isFinite(data.messages_count) ? data.messages_count : Number(data.total) || messages.length, messages };
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

function formatAddress(entry) {
  if (!entry?.Address) return "";
  return entry.Name ? `${entry.Name} <${entry.Address}>` : entry.Address;
}
