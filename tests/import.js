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
const context = vm.createContext({ chrome, importScripts: file => vm.runInContext(read(file), context) });
vm.runInContext(read("background.js"), context);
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

const article = "newsletter ".repeat(2999) + "conclusion";
assert.equal(context.mapMindLimit(article).wasTruncated, false);
assert.equal(context.mapMindLimit(article + "\nextra").text, article);
for (const provider of ["openai", "groq", "perplexity", "gemini"]) {
  const request = context.buildRequestBody(context.mapMindLimit(article).text, provider, {});
  assert.equal(request.messages?.[1].content ?? request.contents[0].parts[0].text, article);
}
const many = Array.from({ length: 18 }, (_, i) => ({
  title: "Topic " + i, content: "Important facts from the article.", region: "Global", tags: ["trade", "markets"]
}));
const normalized = context.validateAndNormalizeNotes(many);
assert.equal(normalized.length, 15);
assert.equal(normalized[14].title, "Topic 14");
