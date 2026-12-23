import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../js/mailhog-opener.js", import.meta.url), "utf8");

function runOpener(urlString) {
  const url = new URL(urlString);
  const selected = [];
  const replaced = [];
  const body = {};
  const watchers = new Set();
  let resizes = 0;
  const scope = {
    preview: null,
    selectMessage(message) {
      selected.push(message);
      scope.preview = message;
    },
    resizePreview: () => { resizes += 1; },
    $watch(name, listener) {
      const watcher = () => listener(scope[name]);
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    $apply(callback) {
      callback();
      [...watchers].forEach((watcher) => watcher());
    }
  };
  const document = {
    body,
    querySelector: (selector) => (selector === ".tab-content" && !scope.preview ? null : body),
    createElement: () => ({ style: {}, setAttribute() {}, remove() {} })
  };
  const window = {
    location: { search: url.search, pathname: url.pathname, hash: url.hash },
    history: { state: null, replaceState: (...args) => replaced.push(args) },
    angular: { element: () => ({ scope: () => scope }) },
    setTimeout: (callback) => callback()
  };
  vm.runInNewContext(source, { window, document, URLSearchParams });
  const show = (preview) => scope.$apply(() => { scope.preview = preview; });
  return { selected, replaced, show, resizes: () => resizes };
}

test("opens the exact MailHog message ID through MailHog's controller", () => {
  const result = runOpener("http://localhost:8025/?mailhogOpenMessage=mail-123%2Fabc");
  assert.equal(result.selected.length, 1);
  assert.equal(result.selected[0].ID, "mail-123/abc");
  assert.equal(result.replaced.length, 1);
  assert.equal(result.replaced[0][2], "/");
});

test("resizes the preview once, after the full message has loaded", () => {
  const result = runOpener("http://localhost:8025/?mailhogOpenMessage=mail-1");
  assert.equal(result.resizes(), 0);
  result.show({ ID: "mail-1", Content: { Headers: {}, Body: "<p>Hi</p>" } });
  assert.equal(result.resizes(), 1);
  result.show({ ID: "mail-2" });
  assert.equal(result.resizes(), 1);
});

test("does nothing when no message-open parameter is present", () => {
  const result = runOpener("http://localhost:8025/");
  assert.equal(result.selected.length, 0);
  assert.equal(result.replaced.length, 0);
});
