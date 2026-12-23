import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { buildMailhogMessageUrl, createContext, detectServer, loadMessages, matchesAddresses, normalizeBaseUrl, originPattern, pruneCache, resolveProvider } from "../js/api.js";
import { basicAuthHeader } from "../js/http.js";
import { mailhogProvider } from "../js/providers/mailhog.js";
import { mailpitProvider } from "../js/providers/mailpit.js";

function mailhogItem(id, created, to, subject, body) {
  const [mailbox, domain] = to.split("@");
  return {
    ID: id,
    Created: created,
    From: { Mailbox: "app", Domain: "example.test" },
    To: [{ Mailbox: mailbox, Domain: domain }],
    Content: {
      Headers: { From: ["App <app@example.test>"], To: [to], Subject: [subject], "Content-Type": ["text/plain; charset=utf-8"], "Content-Transfer-Encoding": ["quoted-printable"] },
      Body: body
    },
    MIME: null
  };
}

const MAILHOG_ITEMS = [
  mailhogItem("hog-1", "2026-12-10T04:00:00Z", "other@example.test", "Welcome", "Welcome aboard."),
  mailhogItem("hog-2", "2026-12-10T05:00:00Z", "me@example.test", "Your code", "Your verification code is 24=\r\n6810."),
  mailhogItem("hog-3", "2026-12-10T06:00:00Z", "notme@example.test", "Reset", "Reset your password.")
];

const MAILPIT_SUMMARIES = [
  { ID: "pit-1", Created: "2026-12-10T05:00:00Z", From: { Name: "App", Address: "app@example.test" }, To: [{ Name: "", Address: "me@example.test" }], Cc: [], Bcc: [], Subject: "Your OTP", Snippet: "Your one-time password is 583921" },
  { ID: "pit-2", Created: "2026-12-10T06:00:00Z", From: { Name: "", Address: "app@example.test" }, To: [{ Name: "Other", Address: "other@example.test" }], Cc: [{ Name: "", Address: "me@example.test" }], Bcc: null, Subject: "Hello", Snippet: "Hi" }
];

function startServer(kind, { requireAuth = "" } = {}) {
  const log = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      const url = new URL(request.url, "http://x");
      log.push({ method: request.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body, auth: request.headers.authorization || "" });
      if (requireAuth && request.headers.authorization !== requireAuth) {
        response.statusCode = 401;
        return response.end("Unauthorized");
      }
      const send = (data) => {
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify(data));
      };
      const path = url.pathname.replace(/^\/mail/, "");
      if (kind === "mailhog") {
        if (path === "/api/v2/messages") return send({ total: 812, count: MAILHOG_ITEMS.length, start: 0, items: MAILHOG_ITEMS });
        if (path === "/api/v2/search") {
          const items = MAILHOG_ITEMS.filter((item) => item.Content.Headers.To[0].includes(url.searchParams.get("query")));
          return send({ total: items.length, count: items.length, start: 0, items });
        }
        if (request.method === "DELETE" && path.startsWith("/api/v1/messages")) return response.end();
      }
      if (kind === "mailpit") {
        if (path === "/api/v1/info") return send({ Version: "v1.21.0" });
        if (path === "/api/v1/messages" && request.method === "GET") return send({ total: 2, unread: 2, count: 2, messages_count: 2, start: 0, messages: MAILPIT_SUMMARIES });
        if (path === "/api/v1/search") return send({ total: 2, unread: 0, count: 2, messages_count: 2, start: 0, messages: MAILPIT_SUMMARIES });
        if (path.startsWith("/api/v1/message/")) {
          const id = decodeURIComponent(path.split("/").pop());
          return send({ ID: id, Text: id === "pit-1" ? "Your one-time password is 583921." : "Hi there", HTML: "" });
        }
        if (path === "/api/v1/messages" && request.method === "DELETE") return response.end("ok");
      }
      response.statusCode = 404;
      response.end("404 page not found");
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({
      base: `http://127.0.0.1:${server.address().port}`,
      log,
      close: () => new Promise((done) => server.close(done))
    }));
  });
}

test("MailHog: loads one page from the v2 API with decoded bodies, newest first", async () => {
  const mock = await startServer("mailhog");
  try {
    const ctx = createContext({ baseUrl: mock.base });
    const result = await loadMessages(mailhogProvider, ctx, { limit: 50 });
    assert.equal(result.total, 812);
    assert.deepEqual(result.messages.map((m) => m.id), ["hog-3", "hog-2", "hog-1"]);
    const coded = result.messages[1];
    assert.equal(coded.text, "Your verification code is 246810.");
    assert.equal(coded.sender, "App <app@example.test>");
    assert.deepEqual(coded.recipientAddresses, ["me@example.test"]);
    assert.equal(new URL(coded.openUrl).searchParams.get("mailhogOpenMessage"), "hog-2");
    assert.equal(mock.log.length, 1, "no per-message detail requests");
    assert.deepEqual(mock.log[0].query, { start: "0", limit: "50" });
  } finally {
    await mock.close();
  }
});

test("MailHog: Mine searches per address and keeps only exact matches", async () => {
  const mock = await startServer("mailhog");
  try {
    const ctx = createContext({ baseUrl: mock.base });
    const result = await loadMessages(mailhogProvider, ctx, { limit: 50, myAddresses: ["me@example.test"], mineOnly: true });
    // The mock search is a substring match like MailHog's, so it also returns notme@; the client filter drops it.
    assert.deepEqual(result.messages.map((m) => m.id), ["hog-2"]);
    assert.equal(mock.log[0].path, "/api/v2/search");
    assert.equal(mock.log[0].query.kind, "to");
  } finally {
    await mock.close();
  }
});

test("MailHog: deletes one message and all messages", async () => {
  const mock = await startServer("mailhog");
  try {
    const ctx = createContext({ baseUrl: mock.base });
    await mailhogProvider.deleteOne(ctx, "hog 1");
    await mailhogProvider.deleteAll(ctx);
    assert.deepEqual(mock.log.map((r) => `${r.method} ${r.path}`), ["DELETE /api/v1/messages/hog%201", "DELETE /api/v1/messages"]);
  } finally {
    await mock.close();
  }
});

test("deleteMany sends every ID, and an empty ID never turns into delete-all", async () => {
  const hog = await startServer("mailhog");
  const pit = await startServer("mailpit");
  try {
    const hogCtx = createContext({ baseUrl: hog.base });
    const pitCtx = createContext({ baseUrl: pit.base });
    await mailhogProvider.deleteMany(hogCtx, ["a", "b"]);
    assert.deepEqual(hog.log.map((r) => `${r.method} ${r.path}`).sort(), ["DELETE /api/v1/messages/a", "DELETE /api/v1/messages/b"]);
    await mailpitProvider.deleteMany(pitCtx, ["p1", "p2"]);
    assert.deepEqual(JSON.parse(pit.log.find((r) => r.method === "DELETE").body), { IDs: ["p1", "p2"] });

    const before = hog.log.length + pit.log.length;
    for (const bad of [[], [""], ["x", " "], undefined]) {
      await assert.rejects(mailpitProvider.deleteMany(pitCtx, bad), /No email selected/);
      await assert.rejects(mailhogProvider.deleteMany(hogCtx, bad), /No email selected/);
    }
    await assert.rejects(mailpitProvider.deleteOne(pitCtx, ""), /No email selected/);
    await assert.rejects(mailhogProvider.deleteOne(hogCtx, ""), /No email selected/);
    assert.equal(hog.log.length + pit.log.length, before, "no request was sent for an empty ID");
  } finally {
    await hog.close();
    await pit.close();
  }
});

test("Mailpit: loads summaries plus decoded detail, and caches details between refreshes", async () => {
  const mock = await startServer("mailpit");
  try {
    const cache = new Map();
    const ctx = createContext({ baseUrl: mock.base }, { detailCache: cache });
    const first = await loadMessages(mailpitProvider, ctx, { limit: 50 });
    assert.deepEqual(first.messages.map((m) => m.id), ["pit-2", "pit-1"]);
    const otp = first.messages[1];
    assert.equal(otp.text, "Your one-time password is 583921.");
    assert.equal(otp.snippet, "Your one-time password is 583921");
    assert.equal(otp.sender, "App <app@example.test>");
    assert.equal(otp.openUrl, `${mock.base}/view/pit-1`);
    const detailCalls = () => mock.log.filter((r) => r.path.startsWith("/api/v1/message/")).length;
    assert.equal(detailCalls(), 2);
    await loadMessages(mailpitProvider, ctx, { limit: 50 });
    assert.equal(detailCalls(), 2, "second refresh reuses cached details");
  } finally {
    await mock.close();
  }
});

test("Mailpit: Mine matches To and Cc, and delete sends the IDs body", async () => {
  const mock = await startServer("mailpit");
  try {
    const ctx = createContext({ baseUrl: mock.base }, { detailCache: new Map() });
    const result = await loadMessages(mailpitProvider, ctx, { limit: 50, myAddresses: ["me@example.test"], mineOnly: true });
    assert.deepEqual(result.messages.map((m) => m.id), ["pit-2", "pit-1"]);
    assert.equal(mock.log[0].query.query, 'addressed:"me@example.test"');
    await mailpitProvider.deleteOne(ctx, "pit-1");
    const del = mock.log.find((r) => r.method === "DELETE");
    assert.deepEqual(JSON.parse(del.body), { IDs: ["pit-1"] });
  } finally {
    await mock.close();
  }
});

test("detects Mailpit and MailHog automatically", async () => {
  const hog = await startServer("mailhog");
  const pit = await startServer("mailpit");
  try {
    assert.deepEqual(await detectServer(createContext({ baseUrl: hog.base })), { type: "mailhog", version: "" });
    assert.deepEqual(await detectServer(createContext({ baseUrl: pit.base })), { type: "mailpit", version: "v1.21.0" });
    const provider = await resolveProvider({ serverType: "auto", baseUrl: pit.base }, createContext({ baseUrl: pit.base }));
    assert.equal(provider.type, "mailpit");
  } finally {
    await hog.close();
    await pit.close();
  }
});

test("sends Basic Auth and explains a 401", async () => {
  const header = basicAuthHeader("dev", "pässword");
  const mock = await startServer("mailhog", { requireAuth: header });
  try {
    await assert.rejects(loadMessages(mailhogProvider, createContext({ baseUrl: mock.base }), {}), /asked for a login/);
    const ctx = createContext({ baseUrl: mock.base, authUser: "dev", authPass: "pässword" });
    const result = await loadMessages(mailhogProvider, ctx, {});
    assert.equal(result.messages.length, 3);
    assert.equal(mock.log.at(-1).auth, header);
  } finally {
    await mock.close();
  }
});

test("works when the server runs under a sub-path", async () => {
  const mock = await startServer("mailpit");
  try {
    const ctx = createContext({ baseUrl: `${mock.base}/mail/` }, { detailCache: new Map() });
    assert.equal(ctx.base, `${mock.base}/mail`);
    const result = await loadMessages(mailpitProvider, ctx, {});
    assert.equal(result.messages.length, 2);
    assert.equal(result.messages[0].openUrl, `${mock.base}/mail/view/pit-2`);
  } finally {
    await mock.close();
  }
});

test("explains when the server cannot be reached", async () => {
  const ctx = createContext({ baseUrl: "http://127.0.0.1:1" });
  await assert.rejects(loadMessages(mailhogProvider, ctx, {}), /Cannot connect to 127\.0\.0\.1:1/);
});

test("normalizes server URLs and allows remote hosts", () => {
  assert.equal(normalizeBaseUrl("http://localhost:8025/"), "http://localhost:8025");
  assert.equal(normalizeBaseUrl("https://mail.dev.example.test/mailpit/"), "https://mail.dev.example.test/mailpit");
  assert.equal(originPattern("https://mail.dev.example.test/mailpit"), "https://mail.dev.example.test/*");
  assert.throws(() => normalizeBaseUrl("ftp://example.test"), /http:\/\/ or https:\/\//);
  assert.throws(() => normalizeBaseUrl("not a url"), /invalid/);
});

test("match patterns keep the port in Chrome and drop it for Firefox", () => {
  assert.equal(originPattern("http://localhost:8025", false), "http://localhost:8025/*");
  assert.equal(originPattern("http://127.0.0.1:8026/mailpit", true), "http://127.0.0.1/*");
  assert.equal(originPattern("http://[::1]:8025", true), "http://[::1]/*");
});

test("matches full addresses exactly and @domains by suffix", () => {
  assert.equal(matchesAddresses(["Me@Example.test"], ["me@example.test"]), true);
  assert.equal(matchesAddresses(["notme@example.test"], ["me@example.test"]), false);
  assert.equal(matchesAddresses(["qa1@team.test"], ["@team.test"]), true);
});

test("prunes cached details that left the list", () => {
  const cache = new Map([["a", 1], ["b", 2]]);
  pruneCache(cache, ["b"]);
  assert.deepEqual([...cache.keys()], ["b"]);
});

test("builds a direct-open MailHog URL with a safely encoded message ID", () => {
  const url = new URL(buildMailhogMessageUrl("http://localhost:8025", "message id/42"));
  assert.equal(url.origin, "http://localhost:8025");
  assert.equal(url.searchParams.get("mailhogOpenMessage"), "message id/42");
});

test("does not build a direct-open URL without a message ID", () => {
  assert.throws(() => buildMailhogMessageUrl("http://localhost:8025", ""), /message ID is missing/);
});

test("Mailpit watch reports new emails, then ends once when the server stops, and can be stopped", async () => {
  let id = "a";
  const server = http.createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ messages: [{ ID: id }] }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const ctx = createContext({ baseUrl: `http://127.0.0.1:${server.address().port}` });
  const seen = { news: 0, ends: 0, stoppedEnds: 0 };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  mailpitProvider.watch(ctx, { onNew: () => { seen.news += 1; }, onEnd: () => { seen.ends += 1; } });
  const stop = mailpitProvider.watch(ctx, { onNew() {}, onEnd: () => { seen.stoppedEnds += 1; } });
  await wait(300);
  stop();
  assert.equal(seen.news, 1);
  id = "b";
  await wait(2200);
  assert.equal(seen.news, 2);
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await wait(2300);
  assert.deepEqual(seen, { news: 2, ends: 1, stoppedEnds: 0 });
});

test("MailHog watch uses the live connection of the server, with its path and login", () => {
  const sockets = [];
  const original = globalThis.WebSocket;
  globalThis.WebSocket = class { constructor(url) { this.url = url; sockets.push(this); } close() { this.closed = true; } };
  try {
    const seen = [];
    const handlers = { onNew: () => seen.push("new"), onEnd: () => seen.push("end") };
    mailhogProvider.watch(createContext({ baseUrl: "http://localhost:8025" }), handlers);
    const stop = mailhogProvider.watch(createContext({ baseUrl: "https://mail.example.test/hog/", authUser: "bob", authPass: "p@ss:1" }), handlers);
    assert.equal(sockets[0].url, "ws://localhost:8025/api/v2/websocket");
    assert.equal(sockets[1].url, "wss://bob:p%40ss%3A1@mail.example.test/hog/api/v2/websocket");
    sockets[0].onopen();
    sockets[0].onmessage();
    sockets[0].onclose();
    assert.deepEqual(seen, ["new", "new", "end"]);
    stop();
    assert.equal(sockets[1].closed, true);
    assert.equal(sockets[1].onclose, null);
  } finally {
    globalThis.WebSocket = original;
  }
});
