/**
 * Decodes MailHog message bodies. MailHog returns the raw MIME source: multipart boundaries,
 * part headers and quoted-printable or base64 encoded text. This module turns that into the
 * readable text/plain and text/html bodies.
 */

const MAX_DEPTH = 8;

export function extractBodies(message) {
  const result = { text: "", html: "" };
  const content = message?.Content || message?.content || {};
  const headers = content.Headers || content.headers || {};
  const body = content.Body ?? content.body ?? "";
  const mime = message?.MIME || message?.mime;
  walkEntity(headers, body, mimeParts(mime), result, 0);
  return result;
}

export function decodeQuotedPrintable(input, charset = "utf-8") {
  const source = new TextEncoder().encode(String(input ?? "").replace(/=\r?\n/g, ""));
  const bytes = [];
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === 0x3d && i + 2 < source.length &&isHex(source[i + 1]) && isHex(source[i + 2])) {
      bytes.push(parseInt(String.fromCharCode(source[i + 1], source[i + 2]), 16));
      i += 2;
    } else {
      bytes.push(source[i]);
    }
  }
  return decodeBytes(Uint8Array.from(bytes), charset);
}

export function decodeBase64(input, charset = "utf-8") {
  try {
    const binary = atob(String(input ?? "").replace(/[^A-Za-z0-9+/=]/g, ""));
    return decodeBytes(Uint8Array.from(binary, (char) => char.charCodeAt(0)), charset);
  } catch {
    return "";
  }
}

export function parseContentType(value) {
  const text = String(value ?? "");
  const type = text.split(";")[0].trim().toLowerCase();
  const charset = (text.match(/charset\s*=\s*"?([^";\s]+)"?/i) || [])[1] || "";
  const boundary = (text.match(/boundary\s*=\s*"([^"]+)"/i) || text.match(/boundary\s*=\s*([^;\s]+)/i) || [])[1] || "";
  return { type, charset, boundary };
}

export function headerValue(headers, name) {
  if (!headers || typeof headers !== "object") return "";
  const key = Object.keys(headers).find((header) => header.toLowerCase() === name.toLowerCase());
  if (!key) return "";
  const value = headers[key];
  return String((Array.isArray(value) ? value[0] : value) ?? "");
}

function walkEntity(headers, body, parts, result, depth) {
  if (depth > MAX_DEPTH) return;
  const { type, charset, boundary } = parseContentType(headerValue(headers, "Content-Type"));

  if (type.startsWith("multipart/")) {
    const children = parts.length ? parts : parseMultipart(body, boundary);
    for (const child of children) walkEntity(child.headers, child.body, child.parts, result, depth + 1);
    return;
  }

  if (headerValue(headers, "Content-Disposition").trim().toLowerCase().startsWith("attachment")) return;
  const effectiveType = type || "text/plain";
  if (effectiveType !== "text/plain" && effectiveType !== "text/html") return;
  // MailHog sometimes adds an empty trailing part after the closing boundary.
  if (!type && /^[\s-]*$/.test(String(body ?? ""))) return;

  const decoded = decodeTransfer(body, headerValue(headers, "Content-Transfer-Encoding"), charset);
  if (effectiveType === "text/html") {
    if (!result.html) result.html = decoded;
  } else if (!result.text) {
    result.text = decoded;
  }
}

function decodeTransfer(body, encoding, charset) {
  const value = String(body ?? "");
  switch (encoding.trim().toLowerCase()) {
    case "quoted-printable":
      return decodeQuotedPrintable(value, charset || "utf-8");
    case "base64":
      return decodeBase64(value, charset || "utf-8");
    default:
      return value;
  }
}

function mimeParts(mime) {
  const list = mime?.Parts || mime?.parts;
  if (!Array.isArray(list)) return [];
  return list.map((part) => ({
    headers: part?.Headers || part?.headers || {},
    body: part?.Body ?? part?.body ?? "",
    parts: mimeParts(part?.MIME || part?.mime)
  }));
}

/** Fallback when MailHog did not split the parts itself. */
export function parseMultipart(body, boundary) {
  if (!boundary) return [];
  const delimiter = new RegExp(`(?:^|\\r?\\n)--${escapeRegExp(boundary)}(--)?[ \\t]*(?=\\r?\\n|$)`);
  const pieces = String(body ?? "").split(delimiter);
  const parts = [];
  // split() with a capture group yields [preamble, closeMarker, part, closeMarker, part, ...].
  for (let i = 2; i < pieces.length; i += 2) {
    if (pieces[i - 1] === "--") break;
    const piece = pieces[i];
    if (typeof piece !== "string") continue;
    const trimmed = piece.replace(/^\r?\n/, "");
    const split = trimmed.search(/\r?\n\r?\n/);
    const headerBlock = split === -1 ? trimmed : trimmed.slice(0, split);
    const partBody = split === -1 ? "" : trimmed.slice(split).replace(/^\r?\n\r?\n/, "");
    parts.push({ headers: parseHeaderBlock(headerBlock), body: partBody, parts: [] });
  }
  return parts;
}

function parseHeaderBlock(block) {
  const headers = {};
  const unfolded = block.replace(/\r?\n[ \t]+/g, " ");
  for (const line of unfolded.split(/\r?\n/)) {
    const index = line.indexOf(":");
    if (index <= 0) continue;
    const name = line.slice(0, index).trim();
    (headers[name] ||= []).push(line.slice(index + 1).trim());
  }
  return headers;
}

function decodeBytes(bytes, charset) {
  try {
    return new TextDecoder(charset || "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

function isHex(byte) {
  return (byte >= 0x30 && byte <= 0x39) || (byte >= 0x41 && byte <= 0x46) || (byte >= 0x61 && byte <= 0x66);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
