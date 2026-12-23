/* Synthetic and public-field-only tests; no listening events are emitted. */
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const source = readFileSync(path.join(__dirname, "../docs/assets/experiments.js"), "utf8");
const sandbox = { window: {} };
vm.runInNewContext(source, sandbox);
const api = sandbox.window.VRExperiments;
const sample = (id, extra = {}) => ({
  id, title: "Track " + id, artist: "Artist", album:"Album", dur: 200, intro: 20,
  interlude: 10, outro: 10, blank: 20, mora: 2, ...extra
});
const a=sample("a"), b=sample("b"), c=sample("c",{intro:30}),
  d=sample("d",{intro:null}), e=sample("e",{blank:80,mora:5}), copy=sample("copy",{title:a.title});
assert.deepEqual(Array.from(api.neighbors(a,[a,b,c,d,e,copy]), x=>x.id),["b","c","e"]);
assert.equal(api.neighbors(d,[a,b]).length,0);
assert.equal(api.neighbors(a,[copy]).length,0);
assert.equal(api.neighbors(a,[sample("z",{dur:0})]).length,0);
const r=api.publicTrack({...a,first:"private",last:"private",quote:{orig:"private"},plays:7,secret:"private"});
assert.deepEqual(Object.keys(r).sort(),["album","artist","blank","dur","id","title"]);
assert.equal(api.receiptTotals([r,c,d]).seconds,600);
const total=api.receiptTotals([r,c,sample("missing",{blank:null})]);
assert.equal(total.blankCount,2);
assert.equal(total.blankSeconds,80);
const tracks=[sample("a",{plays:1,last:"2026-12-01 11:00"}),sample("b",{plays:2,last:"2026-12-02 11:30"}),sample("c",{plays:0,last:"2026-12-02 11:30"}),sample("d",{plays:1,last:"2026-12-01 12:00"})];
assert.deepEqual(Array.from(api.hourCandidates(tracks,11),x=>x.id),["a","b"]);
assert.equal(api.chooseHour(tracks,11,"a",()=>0).id,"b");
assert.equal(api.chooseHour(tracks,12,"d",()=>0).id,"d");
assert.equal(api.chooseHour(tracks,3,null,()=>0),null);
assert.equal(api.chooseHour(tracks,24,null,()=>0),null);
assert.equal(api.hourCandidates([{id:"a",plays:1,last:"not valid"}],11).length,0);

const app=readFileSync(path.join(__dirname,"../docs/assets/app.js"),"utf8");
const charts=readFileSync(path.join(__dirname,"../docs/assets/charts.js"),"utf8");
const html=readFileSync(path.join(__dirname,"../docs/index.html"),"utf8");
assert.equal((app.match(/VRExperiments\.attachCircadian\(/g)||[]).length,2);
assert.equal((app.match(/VRExperiments\.attachDrawer\(/g)||[]).length,1);
assert.ok(charts.includes("data-vr-now-marker"));
assert.ok(html.indexOf('src="assets/experiments.js"') < html.indexOf('src="assets/app.js"'));
const marker=app.lastIndexOf("})();");
const math=Object.create(Math);math.random=()=>0;
const ctx={window:{},document:{addEventListener(){},querySelector(){return null;}},Math:math,setTimeout};
vm.runInNewContext(app.slice(0,marker)+"globalThis.crate={state,pickWeightedTreasure};"+app.slice(marker),ctx);
const pool=[{track:{id:"a"},weight:1},{track:{id:"b"},weight:1}];
ctx.crate.state.crateHistory=["a","b"];
assert.equal(ctx.crate.pickWeightedTreasure(pool).chosen.track.id,"a","avoid immediate repeat when history resets");
assert.ok(app.includes('const deck = reduced ? [pick] : animatedDeck'));
assert.ok(app.includes('不等九张陪跑封面，不倒计时'));
console.log("Experiments: structure distance, receipt field allowlist and totals, hour pool, integration anchors, and repeat avoidance passed.");

