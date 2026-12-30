// Run with node tests/import.js. Simulate two concurrent imports in separate tabs.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = file => fs.readFileSync(__dirname + "/../mapmind-extension/" + file, "utf8");
const pending = {};
const urls = [];
let receive, removed;
const chrome = {
  runtime: { onMessage: { addListener(fn) { receive = fn; } } },
  storage: { session: {
    async set(data) { Object.assign(pending, data); },
    async get(key) { return { [key]: pending[key] }; },
    async remove(key) { delete pending[key]; }
  } },
  tabs: {
    onRemoved: { addListener(fn) { removed = fn; } },
    async create({ url }) { return { id: urls.push(url) - 1 }; },
    async update(id, { url }) { urls[id] = url; }
  }
};
vm.runInNewContext(read("background.js"), { chrome });
const send = (message, sender = {}) => new Promise(resolve => {
  if (!receive(message, sender, resolve)) resolve(null);
});

(async () => {
  const notes = [[{ title: "Page" }], [{ title: "Paste" }]];
  const tabs = await Promise.all(notes.map(batch => send({ action: "openMapMindImport", notes: batch })));
  assert.equal(await send({ action: "stageNotes" }, { frameId: 0, tab: { id: 0 }, url: "https://example.org" }), null);
  for (const { tabId: id } of tabs.reverse()) {
    const sender = { url: urls[id], tab: { id }, frameId: 0 };
    assert.equal(new URL(sender.url).origin, "https://themapmind.com");
    const store = {};
    let destination;
    await vm.runInNewContext(read("handoff.js"), {
      chrome: { runtime: { sendMessage: message => send(message, sender) } },
      sessionStorage: { setItem(key, value) { store[key] = value; } },
      location: { href: sender.url, replace(url) {
        assert.deepEqual(JSON.parse(store.mapmind_pending_import), notes[id]);
        destination = url;
      } }
    });
    assert.equal(destination, "https://themapmind.com/?import=true");
  }
  assert.deepEqual(pending, {});
  const { tabId } = await send({ action: "openMapMindImport", notes: notes[0] });
  await removed(tabId);
  assert.deepEqual(pending, {});
})();
