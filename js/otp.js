const CODE_TOKEN_RE = /\b(?=[A-Z0-9]{4,8}\b)(?=[A-Z0-9]*\d)[A-Z0-9]{4,8}\b/gi;
// Codes split into groups: "123 456", "1234-5678", "AB12-CD34". The look-arounds keep phone numbers and
// longer number runs ("555 123 4567", "123-456-789") out.
const GROUPED_CODE_RE = /(?<![\w-]|\d[ -])(?:\d{3}[ -]\d{3}|\d{4}[ -]\d{4}|(?=[A-Z0-9]{3,4}-[A-Z0-9]{3,4}(?![\w-]))(?=[A-Z0-9-]*[A-Z])(?=[A-Z0-9-]*\d)[A-Z0-9]{3,4}-[A-Z0-9]{3,4})(?![\w-]|\s\d)/gi;
// Letters-only codes are accepted only right after "code", "OTP" or "PIN", and only in capitals.
const LETTER_CODE_RE = /\b(?:code|otp|pin|passcode)(?:\s+is)?(?:\s*:\s*|\s+)([A-Z]{4,8})\b/gi;
const LETTER_STOP_WORDS = new Set(["CODE", "BELOW", "ABOVE", "HERE", "THIS", "THAT", "WILL", "SENT", "FROM", "VALID", "ONLY", "EXPIRES", "YOUR", "WITH", "FOR"]);
const CONTEXT_RE = /\b(?:otp|one[\s-]?time|verification|verify|authentication|security\s+code|passcode|login|access\s+code|confirmation\s+code|confirm(?:ation)?|validation\s+code|temporary\s+code|pin|2fa|two[\s-]?factor|sign[\s-]?in\s+code|token)\b/i;

const COPYRIGHT_RE = /(?:©|&copy;|\(c\)|copyright)\s*$/i;
// A token touching other digits or a price/order sign is part of a phone number, date, ZIP+4, price or order number.
const NUMBER_RUN_LEFT_RE = /(?:\d[ -]|[-./$€£¥#])$/;
const NUMBER_RUN_RIGHT_RE = /^(?:[-./]\d|\s\d{3})/;
// Codes are never part of a URL (a port such as localhost:3000) or an email address.
const INSIDE_URL_LEFT_RE = /(?:https?:\/\/|www\.)\S*$/i;

/**
 * Scans the text body first, then the HTML body (as text). They are scanned separately so the end
 * of one (a footer year) never sits next to the start of the other (a "Verification" heading).
 */
export function detectOtpInMessage(subject, text, htmlText) {
  return detectOtp(subject, text) || detectOtp(subject, htmlText);
}

/** Code and link for a normalized message. Used by the popup and the background worker alike. */
export function scanMessage(message) {
  const readableHtml = message.html ? stripHtml(message.html) : "";
  const text = message.text || "";
  return {
    readableHtml,
    otp: detectOtpInMessage(message.subject, text.slice(0, 24000), readableHtml.slice(0, 24000)),
    link: detectLinks(String(message.html || "").slice(0, 200000), text.slice(0, 24000))
  };
}

/**
 * Detects a likely one-time code without mistaking unrelated numbers for OTPs.
 * A candidate is 4-8 letters/digits with at least one digit, a grouped code ("123 456", returned as
 * "123456"), or capital letters right after "code:". It must appear near OTP/verification wording in
 * the email or its subject.
 */
export function detectOtp(subject = "", content = "") {
  const normalizedSubject = normalizeText(subject);
  const normalizedContent = normalizeText(content);
  const combined = `${normalizedSubject}\n${normalizedContent}`;
  if (!combined.trim()) return null;

  const contextInSubject = CONTEXT_RE.test(normalizedSubject);
  const candidates = [];

  const consider = (raw, start, { grouped = false, explicit = false } = {}) => {
    const end = start + raw.length;
    const code = raw.replace(/[ -]/g, "");
    const left = combined.slice(Math.max(0, start - 100), start);
    const right = combined.slice(end, Math.min(combined.length, end + 100));
    if (/^(?:19|20)\d{2}$/.test(code) && COPYRIGHT_RE.test(left)) return;
    if (INSIDE_URL_LEFT_RE.test(left) || right.startsWith("@")) return;
    if (!grouped && !explicit && (NUMBER_RUN_LEFT_RE.test(left) || NUMBER_RUN_RIGHT_RE.test(right))) return;
    const contextMatch = explicit || CONTEXT_RE.test(`${left} ${right}`);
    const subjectMatch = start <= normalizedSubject.length && contextInSubject;
    if (!contextMatch && !subjectMatch) return;

    // Prefer digit-only codes and candidates closest to the related wording. A grouped code beats its own halves.
    const digits = (code.match(/\d/g) || []).length;
    const letters = (code.match(/[A-Z]/gi) || []).length;
    const contextIndex = explicit ? 0 : nearestContextDistance(left, right);
    const score = (contextMatch ? 100 : 60) + (letters === 0 ? 12 : 0) + digits * 2 + (grouped ? 14 : 0) - contextIndex / 10;
    candidates.push({ code, score, start });
  };

  let match;
  CODE_TOKEN_RE.lastIndex = 0;
  while ((match = CODE_TOKEN_RE.exec(combined)) !== null) consider(match[0], match.index);

  GROUPED_CODE_RE.lastIndex = 0;
  while ((match = GROUPED_CODE_RE.exec(combined)) !== null) {
    const raw = match[0];
    if (/[a-z]/.test(raw)) continue; // "pre-2fa" is a word, not a code
    consider(raw, match.index, { grouped: true });
  }

  LETTER_CODE_RE.lastIndex = 0;
  while ((match = LETTER_CODE_RE.exec(combined)) !== null) {
    const word = match[1];
    if (word !== word.toUpperCase() || LETTER_STOP_WORDS.has(word)) continue;
    consider(word, match.index + match[0].length - word.length, { explicit: true });
  }

  candidates.sort((a, b) => b.score - a.score || a.start - b.start);
  return candidates.length ? candidates[0].code : null;
}

export function getHeader(message, headerName) {
  const headers = message?.Content?.Headers || message?.content?.headers || {};
  const target = headerName.toLowerCase();
  const key = Object.keys(headers).find((name) => name.toLowerCase() === target);
  if (!key) return "";
  const value = headers[key];
  const first = Array.isArray(value) ? value[0] : value;
  return decodeMimeWords(String(first ?? ""));
}

export function decodeMimeWords(value) {
  if (!value) return "";
  return String(value).replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (whole, charset, encoding, data) => {
    try {
      if (encoding.toLowerCase() === "b") {
        const binary = atob(data.replace(/\s/g, ""));
        const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
        return new TextDecoder(charset || "utf-8").decode(bytes);
      }
      const decoded = data.replace(/_/g, " ").replace(/=([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
      return decodeURIComponent(escape(decoded));
    } catch {
      return data;
    }
  });
}

export function addressFromPath(path) {
  if (!path) return "";
  if (typeof path === "string") return path;
  const mailbox = path.Mailbox ?? path.mailbox ?? "";
  const domain = path.Domain ?? path.domain ?? "";
  if (mailbox && domain) return `${mailbox}@${domain}`;
  return mailbox || domain || "";
}

const BLOCK_TAGS = "p, div, br, li, tr, td, th, h1, h2, h3, h4, h5, h6, table, section, article, header, footer, blockquote, pre, hr";

export function stripHtml(html) {
  if (!html) return "";
  try {
    const doc = new DOMParser().parseFromString(String(html), "text/html");
    doc.querySelectorAll("script, style, noscript, head").forEach((node) => node.remove());
    // textContent glues blocks together ("Code</td><td>583921" -> "Code583921"), so space them out first.
    doc.querySelectorAll(BLOCK_TAGS).forEach((node) => node.after(" "));
    return (doc.body?.textContent || "").replace(/\s+/g, " ").trim();
  } catch {
    // No DOMParser in the background service worker.
    return String(html)
      .replace(/<(style|script|noscript|head)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
}

function normalizeText(value) {
  return String(value ?? "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#(\d{1,6});/g, (_, code) => safeFromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, hex) => safeFromCodePoint(parseInt(hex, 16)))
    .replace(/\s+/g, " ");
}

function nearestContextDistance(left, right) {
  const leftMatch = left.match(CONTEXT_RE);
  const rightMatch = right.match(CONTEXT_RE);
  const leftDistance = leftMatch ? left.length - left.lastIndexOf(leftMatch[0]) : Infinity;
  const rightDistance = rightMatch ? right.indexOf(rightMatch[0]) : Infinity;
  return Math.min(leftDistance, rightDistance);
}

function safeFromCodePoint(code) {
  try {
    return String.fromCodePoint(code);
  } catch {
    return " ";
  }
}

const LINK_STRONG_RE = /verif|confirm|activat|reset|magic|one[-_ ]?time|validate/i;
const LINK_MEDIUM_RE = /password|log[-_ ]?in|sign[-_ ]?in|invit|token|auth|set[-_ ]?up[-_ ]?account/i;
const LINK_DROP_RE = /unsubscribe|opt[-_ ]?out|preferences|privacy|terms|policy|help[-_ ]?center|support|view[-_ ]?(?:in|this)[-_ ]?browser/i;
const ANCHOR_RE = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
const BARE_URL_RE = /https?:\/\/[^\s<>"'()[\]{}]+/gi;

/**
 * Finds the most likely verification, reset, magic-login or invite link in an email.
 * Returns { url, label } or null. Unsubscribe, privacy and similar footer links are never returned.
 */
export function detectLinks(html = "", text = "") {
  const found = [];
  let match;
  ANCHOR_RE.lastIndex = 0;
  while ((match = ANCHOR_RE.exec(String(html || ""))) !== null) {
    const url = decodeHtmlEntities((match[1] ?? match[2] ?? match[3] ?? "").trim());
    const label = normalizeText(match[4]).trim();
    found.push({ url, label });
  }
  BARE_URL_RE.lastIndex = 0;
  while ((match = BARE_URL_RE.exec(String(text || ""))) !== null) {
    found.push({ url: match[0].replace(/[.,;:!?]+$/, ""), label: "" });
  }

  let best = null;
  for (const [index, link] of found.entries()) {
    if (!/^https?:\/\//i.test(link.url)) continue;
    let decodedUrl = link.url;
    try {
      decodedUrl = decodeURIComponent(link.url);
    } catch {
      // keep the raw URL
    }
    const haystack = `${decodedUrl} ${link.label}`;
    if (LINK_DROP_RE.test(haystack)) continue;
    const labelScore = LINK_STRONG_RE.test(link.label) ? 4 : LINK_MEDIUM_RE.test(link.label) ? 2 : 0;
    const urlScore = LINK_STRONG_RE.test(decodedUrl) ? 3 : LINK_MEDIUM_RE.test(decodedUrl) ? 1 : 0;
    const score = labelScore + urlScore;
    if (score === 0) continue;
    if (!best || score > best.score || (score === best.score && index < best.index)) {
      best = { url: link.url, label: link.label, score, index };
    }
  }
  return best ? { url: best.url, label: best.label } : null;
}

function decodeHtmlEntities(value) {
  return String(value)
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d{1,6});/g, (_, code) => safeFromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, hex) => safeFromCodePoint(parseInt(hex, 16)));
}
