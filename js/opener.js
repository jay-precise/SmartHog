import { IS_FIREFOX, originPattern } from "./http.js";

const OPENER_SCRIPT_ID = "mailhog-opener-custom";

/**
 * Lets "Open email" select the exact message on every MailHog the user has saved. Chrome already runs the opener on
 * localhost:8025 through manifest.json. Firefox never matches a pattern that has a port, so there every MailHog,
 * the default one included, is registered here without its port. The opener does nothing unless the URL asks for it.
 */
export async function syncOpener(servers) {
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [OPENER_SCRIPT_ID] });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [OPENER_SCRIPT_ID] });
  const staticMatches = IS_FIREFOX ? [] : chrome.runtime.getManifest().content_scripts?.[0]?.matches || [];
  const matches = [...new Set(servers
    .filter((server) => server.serverType !== "mailpit" && server.detected?.type !== "mailpit")
    .map((server) => originPattern(server.baseUrl))
    .filter((pattern) => !staticMatches.includes(pattern)))];
  if (!matches.length) return;
  await chrome.scripting.registerContentScripts([{
    id: OPENER_SCRIPT_ID,
    matches,
    js: ["js/mailhog-opener.js"],
    runAt: "document_idle",
    world: "MAIN"
  }]);
}
