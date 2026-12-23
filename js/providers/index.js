import { requestJson } from "../http.js";
import { mailhogProvider } from "./mailhog.js";
import { mailpitProvider } from "./mailpit.js";

const PROVIDERS = { mailhog: mailhogProvider, mailpit: mailpitProvider };

export function getProvider(type) {
  return PROVIDERS[type] || null;
}

/**
 * Works out whether the server is Mailpit or MailHog. Mailpit answers /api/v1/info with its
 * version; MailHog has no such endpoint but answers /api/v2/messages.
 * Returns { type, version }. Throws a readable error when neither answers.
 */
export async function detectServer({ base, auth }) {
  try {
    const info = await requestJson(`${base}/api/v1/info`, { auth });
    if (info && typeof info === "object" && "Version" in info) return { type: "mailpit", version: String(info.Version || "") };
  } catch (error) {
    if (error.status === 401 || error.status === 0) throw error;
  }
  const data = await requestJson(`${base}/api/v2/messages?start=0&limit=1`, { auth });
  if (data && typeof data === "object" && Array.isArray(data.items)) return { type: "mailhog", version: "" };
  throw new Error("This URL does not look like MailHog or Mailpit. Check the URL in Settings.");
}
