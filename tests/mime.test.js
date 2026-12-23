import test from "node:test";
import assert from "node:assert/strict";
import { decodeBase64, decodeQuotedPrintable, extractBodies, parseContentType } from "../js/mime.js";

const b64 = (text) => Buffer.from(text, "utf8").toString("base64").replace(/(.{20})/g, "$1\r\n");

// Same shape as the real local MailHog messages: multipart/alternative, quoted-printable parts,
// Content.Body holding the raw source, and an empty trailing part after the closing boundary.
function mailhogMessage(parts, { withMime = true } = {}) {
  const boundary = "i1doHywy";
  const raw = parts.map((part) => `--${boundary}\r\n${Object.entries(part.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n${part.body}`).join("\r\n") + `\r\n--${boundary}--\r\n`;
  return {
    Content: { Headers: { "Content-Type": [`multipart/alternative; boundary=${boundary}`] }, Body: raw },
    MIME: withMime
      ? { Parts: [...parts.map((part) => ({ Headers: Object.fromEntries(Object.entries(part.headers).map(([k, v]) => [k, [v]])), Body: part.body })), { Headers: {}, Body: "" }] }
      : null
  };
}

test("decodes quoted-printable, joining a code split by a soft line break", () => {
  assert.equal(decodeQuotedPrintable("Your code is 24=\r\n6810 and a=3Db"), "Your code is 246810 and a=b");
});

test("decodes quoted-printable UTF-8 and other charsets", () => {
  assert.equal(decodeQuotedPrintable("Gr=C3=BC=C3=9Fe"), "Grüße");
  assert.equal(decodeQuotedPrintable("caf=E9", "iso-8859-1"), "café");
});

test("decodes base64 with line breaks", () => {
  assert.equal(decodeBase64(b64("Your one-time password is 583921")), "Your one-time password is 583921");
});

test("reads the charset and boundary from Content-Type", () => {
  assert.deepEqual(parseContentType('multipart/alternative; boundary="abc 1"; charset=UTF-8'), { type: "multipart/alternative", charset: "UTF-8", boundary: "abc 1" });
});

test("extracts decoded text and HTML from MailHog MIME parts", () => {
  const message = mailhogMessage([
    { headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Transfer-Encoding": "quoted-printable" }, body: "Your verification code is 24=\r\n6810." },
    { headers: { "Content-Type": "text/html; charset=utf-8", "Content-Transfer-Encoding": "base64" }, body: b64("<p>Code <b>246810</b></p>") }
  ]);
  const { text, html } = extractBodies(message);
  assert.equal(text, "Your verification code is 246810.");
  assert.equal(html, "<p>Code <b>246810</b></p>");
});

test("parses the raw body itself when MailHog gives no MIME parts", () => {
  const message = mailhogMessage([
    { headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Transfer-Encoding": "quoted-printable" }, body: "Hello =E2=9C=93" }
  ], { withMime: false });
  assert.equal(extractBodies(message).text, "Hello ✓");
});

test("walks nested multipart and skips attachments", () => {
  const message = {
    Content: { Headers: { "Content-Type": ["multipart/mixed; boundary=outer"] }, Body: "" },
    MIME: {
      Parts: [
        { Headers: { "Content-Type": ["text/plain"], "Content-Disposition": ["attachment; filename=codes.txt"] }, Body: "not this 999999" },
        {
          Headers: { "Content-Type": ["multipart/alternative; boundary=inner"] },
          Body: "",
          MIME: { Parts: [{ Headers: { "Content-Type": ["text/plain; charset=utf-8"] }, Body: "inner text" }] }
        }
      ]
    }
  };
  assert.equal(extractBodies(message).text, "inner text");
});

test("decodes a single-part message using the top-level headers", () => {
  const message = {
    Content: { Headers: { "Content-Type": ["text/plain; charset=utf-8"], "Content-Transfer-Encoding": ["quoted-printable"] }, Body: "PIN: 12=\r\n34" }
  };
  assert.equal(extractBodies(message).text, "PIN: 1234");
});
