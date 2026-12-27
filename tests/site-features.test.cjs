"use strict";
// Regression checks for public-site interactions. No network, private sync,
// audio assets, or third-party test dependencies are required.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const read = (path) => readFileSync(path, "utf8");
const app = read("docs/assets/app.js");
const html = read("docs/index.html");

function harness() {
  const callbacks = [];
  const document = { addEventListener() {}, querySelector() { return null; } };
  const window = { matchMedia() { return { matches: true }; } };
  const context = vm.createContext({ document, window, performance: { now: () => 0 }, requestAnimationFrame: (cb) => callbacks.push(cb), setTimeout });
  const marker = app.lastIndexOf("})();");
  const instrumented = app.slice(0, marker)
    + "globalThis.features={state,renderCatalog,indexEssayTrackMentions,publicCatalogMarkdown,pauseBgmForPreview,resumeBgmIfReady,stopPreviewAudio,jumpToEssayMention,renderEssayTrackMentions,overridePaint(){paintBgmState=()=>{};},overrideNavigate(fn){navigate=fn;},overrideClose(fn){closeDrawer=fn;}};\n" + app.slice(marker);
  vm.runInContext(instrumented, context);
  return { ...context.features, document, callbacks };
}

test("every existing essay song link has an exact occurrence-level backlink", () => {
  const h = harness();
  const { essays } = JSON.parse(read("docs/data/essays.json"));
  const index = new Map();
  let expected = 0;
  for (const essay of essays) {
    // Match actual published h2/h3 headings and explicit inline link identifiers.
    const nodes = Array.from(essay.html.matchAll(/<(h[23])\b[^>]*\bid="[^"]+"[^>]*>([\s\S]*?)<\/\1>|<button\b[^>]*\bdata-open-track="([^"]+)"[^>]*>[\s\S]*?<\/button>/g), (match) => match[3]
      ? { dataset: { openTrack: match[3] }, matches: () => false }
      : { dataset: {}, matches: () => true, textContent: match[2].replace(/<[^>]*>/g, "") });
    h.indexEssayTrackMentions(essay, { querySelectorAll: () => nodes }, index);
    expected += (essay.html.match(/data-open-track="/g) || []).length;
  }
  assert.equal(Array.from(index.values()).flat().length, expected);
  assert.ok(index.size > 0);
  const repeated = Array.from(index.values()).find((mentions) => mentions.some((m) => m.occurrence === 1));
  assert.ok(repeated, "repeated mentions must stay independently addressable");
  const catalogIds = new Set(JSON.parse(read("docs/data/catalog.json")).tracks.map((t) => t.id));
  for (const id of index.keys()) assert.ok(catalogIds.has(id), "each reference resolves to a public track");
});

test("backlink focuses and scrolls the specific repeated occurrence, not a same-title track", async () => {
  const h = harness();
  let focused = false;
  let selected = false;
  const wrong = { dataset: { openTrack: "VR-SAME-TITLE" } };
  const first = { dataset: { openTrack: "VR-A" } };
  const second = {
    dataset: { openTrack: "VR-A" },
    classList: { add: () => { selected = true; }, remove() {} },
    focus: ({ preventScroll }) => { focused = preventScroll; },
    scrollIntoView: ({ behavior, block }) => { assert.equal(behavior, "instant"); assert.equal(block, "center"); },
  };
  h.document.querySelector = (selector) => selector === "#essay-article" ? { querySelectorAll: () => [wrong, first, second] } : null;
  h.overrideClose(({ immediate }) => assert.equal(immediate, true));
  h.overrideNavigate(async (route, sub) => { h.state.route = route; h.state.activeEssayId = sub; });
  await h.jumpToEssayMention("VR-A", { essayId: "example", occurrence: 1 });
  assert.ok(selected && focused);
});

test("catalog markdown exports all rows using only the seven public bibliography fields", () => {
  const h = harness();
  const md = h.publicCatalogMarkdown({ tracks: [{ id: "A", title: "x|y\n<script>", artist: "z", album: "a", year: 2026, dur: 65, fmt: "FLAC", quote: "secret-quote", first: "secret-first", path: "secret-path", src: "secret-src" }] });
  assert.match(md, /x\\\|y &lt;script&gt;/);
  assert.match(md, /01:05/);
  assert.doesNotMatch(md, /secret-/);
  const catalog = JSON.parse(read("docs/data/catalog.json"));
  const all = h.publicCatalogMarkdown(catalog);
  assert.ok(all.includes("馆藏曲目：" + catalog.tracks.length + " 首"));
  assert.equal(all.split("\n").filter((line) => line.startsWith("| ")).length, catalog.tracks.length + 2);
});

test("preview pauses previous BGM and restores it once with fade; silent or stale tracks do not start", async () => {
  const h = harness();
  h.overridePaint();
  const audio = { paused: false, ended: false, volume: .55, plays: 0, pause() { this.paused = true; }, play() { this.paused = false; this.plays++; return Promise.resolve(); } };
  Object.assign(h.state.bgm, { audio, playing: true, idx: 0, loadedIdx: 0, tracks: [{ id: 1 }], volume: .55 });
  h.pauseBgmForPreview();
  assert.ok(audio.paused && h.state.bgm.pausedByPreview && !h.state.bgm.playing);
  h.resumeBgmIfReady();
  await Promise.resolve();
  assert.equal(audio.plays, 1);
  assert.equal(audio.volume, 0);
  h.callbacks.shift()(150);
  assert.equal(audio.volume, .275);
  h.callbacks.shift()(300);
  assert.equal(audio.volume, .55);
  h.resumeBgmIfReady();
  assert.equal(audio.plays, 1);
  audio.paused = true;
  h.state.bgm.playing = false;
  h.pauseBgmForPreview();
  h.resumeBgmIfReady();
  assert.equal(audio.plays, 1);
  audio.paused = false;
  h.state.bgm.playing = true;
  h.pauseBgmForPreview();
  h.state.bgm.idx = 1;
  h.resumeBgmIfReady();
  assert.equal(audio.plays, 1);
});

test("six ARIA tabs pair with their labelled panels", () => {
  for (const route of ["overview", "catalog", "cabinet", "acoustic", "dual", "essays"]) {
    const tab = html.match(new RegExp('<button[^>]+id="tab-' + route + '"[^>]+>'))[0];
    const panel = html.match(new RegExp('<section[^>]+id="view-' + route + '"[^>]+>'))[0];
    assert.ok(tab.includes('role="tab"') && tab.includes('aria-controls="view-' + route + '"'));
    assert.ok(panel.includes('role="tabpanel"') && panel.includes('aria-labelledby="tab-' + route + '"'));
  }
});

test("album recent-play sorting uses the newest matching track, with unplayed albums last", async () => {
  const h = harness();
  const fixture = [
    { id: "old", artist: "A", album: "Old", plays: 20, last: "2025-10-01 20:00:00", fmt: "FLAC" },
    { id: "new-old", artist: "B", album: "New", plays: 1, last: "2024-02-01 20:00:00", fmt: "FLAC" },
    { id: "new-latest", artist: "B", album: "New", plays: 1, last: "2026-11-01 20:00:00", fmt: "DSD64" },
    { id: "none", artist: "C", album: "Never", plays: 0, last: null, fmt: "FLAC" },
  ].map((track) => ({ dur: 180, year: 1989, shelf: "测试架", ...track }));
  h.state.catalog = { tracks: fixture };
  const callbacks = new Map();
  const nodes = new Map();
  h.document.querySelector = (selector) => {
    if (!nodes.has(selector)) {
      nodes.set(selector, {
        innerHTML: "",
        textContent: "",
        addEventListener(event, handler) { callbacks.set(selector + ":" + event, handler); },
        querySelectorAll() { return []; },
      });
    }
    return nodes.get(selector);
  };
  const albumOrder = () => Array.from(nodes.get("#cat-body").innerHTML.matchAll(/data-album-card="([^"]+)"/g), (m) => m[1]);
  await h.renderCatalog();
  assert.deepEqual(albumOrder(), ["A|||Old", "B|||New", "C|||Never"]);
  callbacks.get("#cat-sort:change")({ target: { value: "last_desc" } });
  assert.deepEqual(albumOrder(), ["B|||New", "A|||Old", "C|||Never"]);
  callbacks.get("#cat-fmt:change")({ target: { value: "FLAC" } });
  assert.deepEqual(albumOrder(), ["A|||Old", "B|||New", "C|||Never"]);
  callbacks.get("#cat-fmt:change")({ target: { value: "" } });
  assert.deepEqual(albumOrder(), ["B|||New", "A|||Old", "C|||Never"]);
  callbacks.get("#cat-sort:change")({ target: { value: "plays_desc" } });
  assert.deepEqual(albumOrder(), ["A|||Old", "B|||New", "C|||Never"]);
});
