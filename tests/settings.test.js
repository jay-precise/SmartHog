import test from "node:test";
import assert from "node:assert/strict";
import { loadSettings, sanitize, saveServers, saveSettings, setActiveServer, updateServer } from "../js/settings.js";

// Minimal chrome.storage.local stand-in.
function useStorage(initial = {}) {
  const data = structuredClone(initial);
  globalThis.chrome = {
    storage: {
      local: {
        async get(keys) {
          const list = typeof keys === "string" ? [keys] : keys;
          return Object.fromEntries(list.filter((key) => key in data).map((key) => [key, structuredClone(data[key])]));
        },
        async set(values) {
          Object.assign(data, structuredClone(values));
        }
      }
    }
  };
  return data;
}

test("a fresh install has one local MailHog server, active, with its fields at the top level", async () => {
  useStorage();
  const settings = await loadSettings();
  assert.equal(settings.servers.length, 1);
  assert.equal(settings.server.name, "Local MailHog");
  assert.equal(settings.activeServerId, settings.server.id);
  assert.equal(settings.baseUrl, "http://localhost:8025");
  assert.equal(settings.serverType, "auto");
  assert.equal(settings.authUser, "");
});

test("the active server's fields are what the popup and background read", () => {
  const settings = sanitize({
    servers: [
      { id: "a", name: "Local", baseUrl: "http://localhost:8025" },
      { id: "b", name: "QA", serverType: "mailpit", baseUrl: "https://mail.qa.test", authUser: "qa", authPass: "pw" }
    ],
    activeServerId: "b"
  });
  assert.equal(settings.server.name, "QA");
  assert.equal(settings.baseUrl, "https://mail.qa.test");
  assert.equal(settings.serverType, "mailpit");
  assert.equal(settings.authUser, "qa");
  assert.equal(settings.authPass, "pw");
});

test("an unknown active id falls back to the first server; duplicates and junk are dropped", () => {
  const settings = sanitize({
    servers: [{ id: "a", baseUrl: "http://one.test:8025" }, null, { id: "a", baseUrl: "http://dup.test" }, { id: "c", serverType: "exchange", baseUrl: "http://c.test" }],
    activeServerId: "gone"
  });
  assert.deepEqual(settings.servers.map((server) => server.id), ["a", "c"]);
  assert.equal(settings.activeServerId, "a");
  assert.equal(settings.servers[0].name, "one.test:8025", "an empty name becomes the host");
  assert.equal(settings.servers[1].serverType, "auto", "an unknown type becomes auto");
});

test("an empty server list never leaves the extension without a server", () => {
  const settings = sanitize({ servers: [], activeServerId: "x" });
  assert.equal(settings.servers.length, 1);
  assert.equal(settings.baseUrl, "http://localhost:8025");
});

test("saveSettings stores global options only, never server fields", async () => {
  const data = useStorage();
  await saveSettings({ pageSize: 25, baseUrl: "http://evil.test", servers: [], activeServerId: "x", detected: { type: "mailpit" } });
  assert.deepEqual(data, { pageSize: 25 });
});

test("saveServers keeps the active server when it still exists, else picks the first", async () => {
  const data = useStorage();
  const servers = [{ id: "a", name: "A", baseUrl: "http://a.test" }, { id: "b", name: "B", baseUrl: "http://b.test" }];
  await saveServers(servers, "b");
  assert.equal(data.activeServerId, "b");
  await saveServers([servers[0]], "b");
  assert.equal(data.activeServerId, "a");
});

test("updateServer and setActiveServer change only the named server", async () => {
  useStorage({ servers: [{ id: "a", name: "A", baseUrl: "http://a.test" }, { id: "b", name: "B", baseUrl: "http://b.test" }], activeServerId: "a" });
  await updateServer("b", { detected: { baseUrl: "http://b.test", type: "mailpit", version: "" }, id: "hijack" });
  await setActiveServer("b");
  const settings = await loadSettings();
  assert.equal(settings.activeServerId, "b");
  assert.equal(settings.detected.type, "mailpit");
  assert.equal(settings.servers[0].detected, null);
  assert.deepEqual(settings.servers.map((server) => server.id), ["a", "b"]);
});
