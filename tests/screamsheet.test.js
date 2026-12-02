import { addActor, addUser, actAs, hooks, reset } from "./foundry-stub.js";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { store } from "../scripts/store.js";
import { appsFor, emptyApps } from "../scripts/model/apps.js";
import { emptyGarden } from "../apps/garden/model.js";
import {
  activeTerms, canReach, clipFields, credibilityOf, depthOf, DESK, filedClip, isFrontPage, journalDraft, localSync, matches, parseLine, pcSheet, pressOf,
  repDepth, screamsheetPool, surfaced, watchTerms
} from "../apps/screamsheet/model.js";
import { cleanSheet, contrast, inkOn, newBlock, newSheet, renderSheet, safeSrc, sheetText, summary, switchOutlet, teaser } from "../apps/screamsheet/render.js";
import { clipRequest, clipSheet, clipTags, runClip } from "../apps/screamsheet/ai.js";

/*
 * DataPool (apps/screamsheet): the sheet renderer (escaping, unsafe images, cleaning what the GM sends), the
 * crawl's rules (watchlists, matching, depth, reach), journal entries as a source, what players may see,
 * and the host's flows: publish and the passive crawl, the deep crawl and the GM's confirm, suggestions
 * from Reputation events.
 */

let gm, alice, bob, dice;

const from = (user, type, data = {}) => store._onSocket({ ...data, type }, user.id);
const settle = async () => {
  await store._enqueue(() => {});
  await store._writing;
};
const clips = () => Object.values(store.apps.screamClips);
const alertsOf = id => Object.values(store.apps.alerts).filter(a => a.actorId === id).sort((a, b) => a.ts - b.ts);
const gmCards = () => hooks.filter(h => h.hook === "cpr-sam-agent.gmCard").map(h => h.args[0]);

/** A clipping as the desk would save it. */
const clip = (over = {}) => ({ sheet: newSheet("n54", [newBlock("headline", { text: over.headline ?? "Gang war in Watson" }), newBlock("paragraph", { text: over.text ?? "Maelstrom and the Tyger Claws traded fire." })]), ...over });

beforeEach(async () => {
  await store._writing;
  reset();
  gm = addUser({ id: "gm", isGM: true });
  alice = addUser({ id: "alice" });
  bob = addUser({ id: "bob" });
  actAs(gm);
  addActor({ id: "pcA", name: "Vex Ramos", owners: ["alice"], system: { stats: { int: { value: 6 } }, reputation: { value: 2, transactions: [] } } });
  addActor({ id: "pcB", name: "Juno", owners: ["bob"], system: { stats: { int: { value: 5 } }, reputation: { value: 0, transactions: [] } } });
  addActor({ id: "npc", name: "Rogue", type: "mook" });
  game.settings.set("cpr-sam-agent", "features", { app_screamsheet: true });
  dice = [];
  globalThis.Roll = class { constructor() {} async evaluate() { return { total: dice.length ? dice.shift() : 5 }; } };
  globalThis.ChatMessage = { created: [], async create(data) { this.created.push(data); }, getSpeaker: () => ({}), getWhisperRecipients: () => [] };
  game.messages = new Map();
  Object.assign(store, { threads: new Map(), calls: new Map(), requests: new Map(), quests: new Map(), apps: emptyApps(), garden: emptyGarden(), loaded: true, loadFailed: false, gardenFailed: false, _written: new Map(), _writing: null });
  store._folders = store._ensureFolders();
});

/* ---------- the sheet ---------- */

test("the sheet: text escaped, unsafe images dropped, empty images only in the GM's preview", () => {
  const sheet = newSheet("street", [
    newBlock("headline", { text: "<script>alert(1)</script>" }),
    newBlock("image", { src: "javascript:alert(1)" }),
    newBlock("quote", { text: "  " }),
    newBlock("ad", { bg: "red;background:url(x)", copy: "BUY" })
  ]);
  const html = renderSheet(sheet);
  assert.ok(!html.includes("<script>") && html.includes("&lt;script&gt;"));
  assert.ok(!html.includes("javascript:"));
  assert.ok(!html.includes("NO IMAGE") && renderSheet(sheet, { editing: true }).includes("NO IMAGE"));
  assert.ok(!html.includes("“”"), "an empty quote draws nothing");
  assert.ok(html.includes("--ad-bg:#ffffff") && !html.includes("url(x)"), "a bad colour falls back");
  assert.equal(safeSrc("worlds/x/a.webp"), "worlds/x/a.webp");
  assert.equal(safeSrc("x\" onerror=\"1"), "");
  assert.equal(inkOn("#00e0ff"), "#111111");
  assert.ok(contrast("#000000", "#ffffff") > 20);
});

test("the sheet: cleaned for the host (unknown blocks, bad fields, long text), round-trips through JSON", () => {
  const raw = {
    outlet: "nope", background: "javascript:x",
    masthead: { columns: 9, paper: "silk", brand: { accent: "pink", desks: ["A", "", "B"] } },
    blocks: [{ type: "evil", html: "<b>" }, { type: "headline", text: "x".repeat(500), size: "giant" }, { type: "columns", left: { kind: "image", src: "a/b.png" }, right: "nope" }]
  };
  const s = cleanSheet(raw);
  assert.equal(s.outlet, "custom");
  assert.equal(s.background, "");
  assert.equal(s.masthead.columns, 3);
  assert.equal(s.masthead.paper, "clean");
  assert.equal(s.masthead.brand.accent, "#00e0ff");
  assert.deepEqual(s.masthead.brand.desks, ["A", "B"]);
  assert.deepEqual(s.blocks.map(b => b.type), ["headline", "columns"]);
  assert.equal(s.blocks[0].text.length, 300);
  assert.equal(s.blocks[0].size, "lead");
  assert.equal(s.blocks[1].left.src, "a/b.png");
  assert.equal(s.blocks[1].right.kind, "text");
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
  assert.deepEqual(cleanSheet(s), s, "cleaning is stable");
});

test("the sheet: summary, searchable text, switching outlets keeps the blocks", () => {
  const sheet = clip({ headline: "WHO'S VEX?" }).sheet;
  sheet.masthead.ticker = "Breaking: Arasaka";
  assert.equal(summary(sheet).headline, "WHO'S VEX?");
  assert.equal(summary(sheet).outlet, "N54 NEWS");
  assert.match(sheetText(sheet), /Arasaka[\s\S]*Maelstrom/);
  const street = switchOutlet(sheet, "street");
  assert.equal(street.outlet, "street");
  assert.equal(street.masthead.ticker, "Breaking: Arasaka");
  assert.equal(street.blocks, sheet.blocks);
  assert.ok(renderSheet(switchOutlet(sheet, "board")).includes("ss-mast-board"));
});

test("the sheet: masthead styles per outlet, kept by cleaning, drawn only on the desks layout", () => {
  assert.equal(newSheet("wns").masthead.brand.style, "wire");
  assert.equal(newSheet("blotter").masthead.brand.style, "bulletin");
  const flick = cleanSheet(newSheet("flickin"));
  assert.equal(flick.outlet, "flickin", "Flick's blog is a preset, not custom");
  assert.equal(flick.masthead.brand.style, "blog");
  assert.equal(flick.masthead.brand.name, "WHAT'S FLICKIN IN NC?");
  assert.equal(cleanSheet({ outlet: "nope", masthead: { brand: { style: "blog" } } }).masthead.brand.style, "blog");
  assert.equal(cleanSheet({ outlet: "n54", masthead: { brand: { style: "neon" } } }).masthead.brand.style, "site", "an unknown style falls back to the outlet's");
  assert.equal(cleanSheet({ outlet: "custom", masthead: { brand: {} } }).masthead.brand.style, "site", "old sheets without one stay as they were");

  const sheet = clip().sheet;
  sheet.masthead.ticker = "Arasaka down 4%";
  assert.ok(renderSheet(sheet).includes("ss-style-site") && renderSheet(sheet).includes("▸ Arasaka"), "site keeps its arrow, no label");
  sheet.masthead.brand.style = "broadsheet";
  const html = renderSheet(sheet);
  assert.ok(html.includes("ss-style-broadsheet") && html.includes('class="ss-ticker-label">Latest</b>'));
  assert.ok(html.indexOf("ss-mast-desks") < html.indexOf("ss-status"), "a broadsheet's date line sits under the nameplate");
  const board = renderSheet(switchOutlet(sheet, "board"));
  assert.ok(!board.includes("ss-style-") && !board.includes("ss-ticker-label"), "the board keeps its own masthead");
});

/* ---------- the crawl's rules ---------- */

test("watchlists: automatic terms, aliases and extras without repeats, muted ones not searched", () => {
  const terms = watchTerms({ name: "Vex Ramos", handle: "@vexr", crews: ["The Kiosk"], aliases: ["Vex", "vex "], extra: ["Maelstrom", "maelstrom", "x"], muted: ["The Kiosk"] });
  assert.deepEqual(terms.map(t => [t.term, t.kind, t.auto, t.muted]), [
    ["Vex Ramos", "name", true, false], ["@vexr", "handle", true, false], ["The Kiosk", "crew", true, true], ["Vex", "alias", false, false], ["Maelstrom", "extra", false, false]
  ], "what the player added (aliases too) is dropped with a tap, not muted");
  assert.deepEqual(activeTerms(terms), ["Vex Ramos", "@vexr", "Vex", "Maelstrom"]);
});

test("matching: whole words, handles with or without @, subjects, a crewmate's clipping through the crew name", () => {
  const c = { sheet: clip({ text: "vexr was seen at the Afterlife with Rogue." }).sheet, subjects: ["pcB"], tags: [] };
  const ctx = { names: { pcB: "Juno" }, crews: { pcB: ["The Kiosk"] } };
  assert.ok(matches(c, "pcA", ["@vexr"], ctx), "the handle without its @");
  assert.ok(matches(c, "pcA", ["afterlife"], ctx), "any case");
  assert.ok(!matches(c, "pcA", ["Rog"], ctx), "whole words only");
  assert.ok(matches(c, "pcA", ["The Kiosk"], ctx), "a subject's crew");
  assert.ok(matches(c, "pcB", [], ctx), "its subjects always");
  assert.ok(matches({ ...c, tags: ["Arasaka"] }, "pcA", ["arasaka"], ctx), "tags");
});

test("depth and reach: the passive crawl gets Headlines, a roll reaches its DV, subjects-only stays with the crew", () => {
  const pub = (id, dv, over = {}) => ({ id, status: "published", dv, subjects: [], tags: ["Watson"], sheet: clip().sheet, pub: dv, ...over });
  const all = { a: pub("a", 0), b: pub("b", 13), c: pub("c", 15), d: pub("d", 17), e: { ...pub("e", 0), status: "draft" }, f: pub("f", 0, { actorIds: ["pcA"] }) };
  assert.deepEqual(surfaced(all, "pcA", ["Watson"], 0).map(c => c.id), ["a"]);
  assert.deepEqual(surfaced(all, "pcA", ["Watson"], 15).map(c => c.id), ["c", "b", "a"]);
  assert.deepEqual(surfaced(all, "pcA", ["Kabuki"], 30), []);
  const secret = pub("s", 0, { reach: "subjects", subjects: ["pcB"] });
  assert.ok(!canReach(secret, "pcA", { mates: {} }));
  assert.ok(canReach(secret, "pcA", { mates: { pcA: ["pcB"] } }));
  assert.ok(canReach(secret, "pcB"));
  assert.equal(depthOf(19).name, "Ghost");
  assert.equal(depthOf(14).name, "Buried");
  assert.deepEqual([repDepth(4), repDepth(-2), repDepth(1)], [0, 13, 15]);
  assert.ok(isFrontPage({ status: "published", dv: 0, reach: "public" }));
  assert.ok(!isFrontPage({ status: "published", dv: 13, reach: "public" }));
  assert.ok(!isFrontPage({ status: "published", dv: 0, reach: "subjects" }));
});

test("the clipping's fields: subjects must exist, Reputation only for subjects, bounds", () => {
  const f = clipFields({ subjects: ["pcA", "ghost", "pcA"], dv: 99, reach: "x", spin: "hit", tags: "alpha, beta, Alpha", rep: [{ actorId: "pcA", delta: 40, reason: "r" }, { actorId: "npc", delta: 1 }, { actorId: "pcA", delta: 0 }] }, id => !!game.actors.get(id));
  assert.deepEqual(f.subjects, ["pcA"]);
  assert.equal(f.dv, 30);
  assert.equal(f.reach, "public");
  assert.equal(f.spin, "hit");
  assert.deepEqual(f.tags, ["alpha", "beta"]);
  assert.deepEqual(f.rep, [{ actorId: "pcA", delta: 10, reason: "r" }]);
});

test("journal entries: the Screamsheet: line, the folder, secrets dropped", () => {
  assert.deepEqual(parseLine(" N54, DV 13, subjects: Vex Ramos, Juno, tags: Watson"), { outlet: "n54", dv: 13, subjects: ["Vex Ramos", "Juno"], tags: ["Watson"] });
  assert.equal(parseLine("street sheet, dv 15").outlet, "street");
  const page = html => ({ type: "text", text: { content: html } });
  const entries = [
    { id: "j1", name: "Shootout at the Afterlife", folder: null, pages: [page("<p>Screamsheet: wns, DV 13, subjects: Vex Ramos</p><p>Shots fired.</p><section class=\"secret\"><p>It was Rogue.</p></section>")] },
    { id: "j2", name: "Weather", folder: { name: "Screamsheets", folder: null }, pages: [page("<p>Acid rain all week.</p>")] },
    { id: "j3", name: "Unrelated", folder: null, pages: [page("<p>Nothing here.</p>")] }
  ];
  const pool = screamsheetPool(entries);
  assert.deepEqual(pool.map(j => [j.id, j.outlet, j.dv]), [["j1", "wns", 13], ["j2", "wns", 0]]);
  assert.equal(pool[0].text, "Shots fired.");
  const draft = journalDraft(pool[0], name => (name === "Vex Ramos" ? "pcA" : null));
  assert.deepEqual(draft.subjects, ["pcA"]);
  assert.equal(summary(draft.sheet).headline, "Shootout at the Afterlife");
  assert.equal(draft.source.kind, "journal");
});

/* ---------- the host ---------- */

test("players see the Front Page and what they pulled; drafts, GM fields and proposed finds stay on the host", async () => {
  from(gm, "scream-save", { clip: clip({ title: "secret title", notes: "gm note", text: "Vex Ramos spotted." }) });
  from(gm, "scream-save", { clip: clip({ headline: "Public headline", text: "Nothing about anyone." }), publish: true });
  from(gm, "scream-save", { clip: clip({ headline: "About Vex", text: "Vex Ramos again.", dv: 13 }), publish: true });
  await settle();
  const [draft, front, buried] = clips().sort((a, b) => a.ts - b.ts);
  assert.equal(draft.status, "draft");
  assert.ok(front.everyone && !buried.everyone);
  store._crawlRow("pcA").found = [buried.id];
  buried.actorIds = ["pcA"];
  const mine = appsFor(alice, store.apps);
  assert.deepEqual(Object.keys(mine.screamClips).sort(), [front.id, buried.id].sort());
  assert.ok(!("title" in mine.screamClips[buried.id]) && !("notes" in mine.screamClips[buried.id]) && !("source" in mine.screamClips[buried.id]));
  assert.ok(!("found" in mine.screamCrawls.pcA), "the deep crawl's proposal is the GM's");
  assert.ok(!(DESK in mine.screamCrawls));
  assert.deepEqual(Object.keys(appsFor(bob, store.apps).screamClips), [front.id]);
  assert.equal(Object.keys(appsFor(gm, store.apps).screamClips).length, 3);
});

test("publishing: the passive crawl pulls matching Headlines, alerts once, and the hook fires", async () => {
  from(alice, "scream-terms", { actorId: "pcA", extra: ["Maelstrom"] });
  from(bob, "scream-terms", { actorId: "pcA", extra: ["hijack"] });
  await settle();
  assert.deepEqual(store.apps.screamCrawls.pcA.extra, ["Maelstrom"], "only the owner edits a watchlist");
  from(gm, "scream-save", { clip: clip(), publish: true });
  await settle();
  const c = clips()[0];
  assert.deepEqual(c.actorIds, ["pcA"]);
  assert.match(alertsOf("pcA").at(-1).text, /pulled a new mention.*Gang war in Watson/);
  assert.equal(alertsOf("pcA").length, 1, "the crawl's alert, not a second one for the Front Page");
  assert.match(alertsOf("pcB").at(-1).text, /front page: "Gang war in Watson"/, "a Front Page headline: everyone hears of it");
  assert.equal(clips()[0].actorIds.includes("pcB"), false);
  assert.ok(hooks.some(h => h.hook === "cpr-sam-agent.screamPublished" && h.args[0].id === c.id));
  from(gm, "scream-crawl", {});
  await settle();
  assert.equal(alertsOf("pcA").length, 1, "nothing new: no second alert");
  from(alice, "scream-read", { actorId: "pcA", clipIds: [c.id] });
  await settle();
  assert.equal(store.apps.screamCrawls.pcA.read[c.id], 1);
});

test("publishing with a Reputation event puts it on the sheet, marked so it isn't suggested again", async () => {
  const actor = game.actors.get("pcA");
  const calls = [];
  actor.deltaLedgerProperty = (prop, delta, reason) => calls.push([prop, delta, reason]);
  from(gm, "scream-save", { clip: clip({ subjects: ["pcA"], rep: [{ actorId: "pcA", delta: 1, reason: "the hijack" }] }), publish: true });
  await settle();
  assert.deepEqual(calls, [["reputation", 1, "DataPool: the hijack"]]);
  assert.deepEqual(clips()[0].actorIds, ["pcA"], "a subject always pulls it");
});

test("leads: a new clipping may come flagged, saving again keeps the GM's flag, only the GM flags, players see it", async () => {
  from(gm, "scream-save", { clip: { ...clip(), lead: true }, publish: true });
  from(gm, "scream-save", { clip: clip({ headline: "Plain" }), publish: true });
  await settle();
  const find = text => clips().find(c => summary(c.sheet).headline === text);
  const [lead, plain] = [find("Gang war in Watson"), find("Plain")];
  assert.deepEqual([lead.lead, "lead" in plain], [true, false]);
  assert.equal(appsFor(alice, store.apps).screamClips[lead.id].lead, true);
  // A stale copy (an editor opened before the flag changed) doesn't bring the old flag back.
  const stale = structuredClone(lead);
  from(gm, "scream-lead", { clipId: lead.id, lead: false });
  from(gm, "scream-save", { clip: stale });
  from(gm, "scream-lead", { clipId: plain.id, lead: true });
  from(gm, "scream-save", { clip: clip({ id: plain.id, headline: "Plain, edited" }) });
  from(alice, "scream-lead", { clipId: lead.id, lead: true });
  await settle();
  assert.deepEqual([!!find("Gang war in Watson").lead, find("Plain, edited").lead], [false, true]);
});

test("scheduling: out when world time gets there, then everyone crawls", async () => {
  from(alice, "scream-terms", { actorId: "pcA", extra: ["Watson"] });
  from(gm, "scream-save", { clip: clip(), publish: true, hours: 2 });
  await settle();
  assert.equal(clips()[0].status, "scheduled");
  await store._tickScream();
  assert.equal(clips()[0].status, "scheduled");
  game.time.worldTime = 7200;
  await store._tickScream();
  assert.equal(clips()[0].status, "published");
  assert.deepEqual(clips()[0].actorIds, ["pcA"]);
  assert.match(alertsOf("pcB").at(-1).text, /front page/, "a scheduled Front Page headline is told to everyone too");
  from(gm, "scream-save", { clip: clip({ headline: "Buried one", dv: 13 }), publish: true, hours: 1 });
  await settle();
  game.time.worldTime = 10800;
  await store._tickScream();
  assert.equal(clips().find(c => c.dv === 13).status, "published");
  assert.equal(alertsOf("pcB").filter(a => /Buried one/.test(a.text)).length, 0, "a hidden one waits for a crawl");
});

test("the deep crawl: the roll reaches by DV, waits for the GM, who confirms, trims or adds", async () => {
  from(alice, "scream-terms", { actorId: "pcA", extra: ["Watson"] });
  from(gm, "scream-save", { clip: clip({ headline: "Buried", text: "Shots in Watson.", dv: 13 }), publish: true });
  from(gm, "scream-save", { clip: clip({ headline: "Ghost", text: "Bodies in Watson.", dv: 17 }), publish: true });
  from(gm, "scream-save", { clip: clip({ headline: "Elsewhere", text: "Pacifica", dv: 13 }), publish: true });
  await settle();
  const [buried, ghost, elsewhere] = clips().sort((a, b) => a.ts - b.ts);
  // No Library Search item: the host rolls 1d10 (8) + INT 6 + skill 0 + 2.
  dice = [8];
  from(alice, "scream-deep", { actorId: "pcA" });
  await settle();
  const row = store.apps.screamCrawls.pcA;
  assert.equal(row.deep.status, "review");
  assert.equal(row.deep.total, 16);
  assert.deepEqual(row.found, [buried.id]);
  assert.ok(!(buried.actorIds ?? []).includes("pcA"), "nothing until the GM says so");
  assert.match(gmCards().at(-1).title, /crawls deep/);
  from(alice, "scream-deep", { actorId: "pcA" });
  await settle();
  assert.equal(ChatMessage.created.length, 1, "one deep crawl at a time");
  from(alice, "scream-resolve", { actorId: "pcA", clipIds: [ghost.id] });
  await settle();
  assert.equal(row.deep.status, "review", "players can't confirm their own");
  from(gm, "scream-resolve", { actorId: "pcA", clipIds: [buried.id, elsewhere.id] });
  await settle();
  assert.equal(row.deep.status, "done");
  assert.ok(buried.actorIds.includes("pcA") && elsewhere.actorIds.includes("pcA") && !(ghost.actorIds ?? []).includes("pcA"));
  assert.ok(!("found" in row));
  assert.match(alertsOf("pcA").at(-1).text, /2 clippings/);
  dice = [1, 3];
  from(alice, "scream-deep", { actorId: "pcA" });
  await settle();
  from(gm, "scream-resolve", { actorId: "pcA", clipIds: [] });
  await settle();
  assert.equal(alertsOf("pcA").at(-1).text, "Nothing new past page 1.");
});

test("a Reputation event on a sheet becomes a suggested draft; the app's own events and the first look don't", async () => {
  await store._screamLoad();
  const actor = game.actors.get("pcA");
  actor.system.reputation = { value: 5, transactions: [["Reputation increased by 3 to 5", "Took down a cyberpsycho"]] };
  store._onScreamActor(actor, { system: { reputation: { value: 5 } } });
  const drafts = clips().filter(c => c.status === "draft");
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].source.kind, "rep");
  assert.equal(drafts[0].dv, 0, "a big event is a Headline");
  assert.match(sheetText(drafts[0].sheet), /cyberpsycho/);
  actor.system.reputation = { value: 6, transactions: [...actor.system.reputation.transactions, ["…", "DataPool: the hijack"]] };
  store._onScreamActor(actor, { system: { reputation: { value: 6 } } });
  assert.equal(clips().length, 1);
});

test("journal drafts: made once, the desk remembers which entries", async () => {
  const entry = { id: "j1", name: "Riot", folder: { name: "Screamsheets", folder: null }, pages: [{ type: "text", text: { content: "<p>Screamsheet: street, subjects: Juno</p><p>Trouble.</p>" } }] };
  game.journal = Object.assign([entry], { get: id => (id === entry.id ? entry : undefined) });
  from(gm, "scream-journal", { entryId: "j1" });
  await settle();
  assert.deepEqual(clips().map(c => [c.source.kind, c.sheet.outlet, c.subjects]), [["journal", "street", ["pcB"]]]);
  assert.deepEqual(store.apps.screamCrawls[DESK].journal, ["j1"]);
});

test("list previews are a short teaser, cut on a word", () => {
  assert.equal(teaser("Short one."), "Short one.");
  const t = teaser("In a stunning overnight maneuver, rival megacorps traded fire across the megabuilding skyline as fixers scrambled.");
  assert.ok(t.length <= 81 && t.endsWith("…"), t);
  assert.equal(t, "In a stunning overnight maneuver, rival megacorps traded fire across the…");
  assert.equal(summary(clip({ text: "x ".repeat(100) }).sheet).snippet.length <= 81, true);
});

test("Claude drafts: the request carries the outlet's voice, the spin, the depth and only public facts", () => {
  const body = clipRequest({
    outlet: "street", spin: "hit", dv: 13, prompt: "Make them look reckless",
    subjects: [{ name: "Juno", role: "solo", reputation: 4, handle: "@juno", crews: ["Kiosk Kids"] }], event: "A shootout at the Afterlife."
  });
  const user = body.messages[0].content;
  assert.deepEqual(body.tool_choice, { type: "tool", name: "clipping" });
  assert.match(user, /The Gutter Eye/);
  assert.match(user, /lurid tabloid/);
  assert.match(user, /Spin: Hit piece/);
  assert.match(user, /Depth: Buried/);
  assert.match(user, /- Juno, solo, Reputation 4, on The Garden as @juno, crew: Kiosk Kids/);
  assert.match(user, /The event:\nA shootout/);
  assert.match(user, /GM's prompt: Make them look reckless/);
  assert.match(clipRequest({ outlet: "n54", spin: "nope" }).messages[0].content, /Spin: Accurate/);
});

test("Claude drafts: the answer becomes a sheet (masthead and images kept on a rewrite); API errors in words", async () => {
  const r = { headline: "CHROME BLOODBATH", byline: "Street desk", desk: "gossip", paragraphs: ["One \u2014 two.", "Three."], quote: { text: "Never again.", attr: "a bartender" }, tags: ["Afterlife", "afterlife", "Watson"], gm_note: "Made up the bartender." };
  const fresh = clipSheet(r, "n54");
  assert.equal(fresh.masthead.brand.name, "N54 NEWS");
  assert.equal(fresh.masthead.desk, "Gossip");
  assert.deepEqual(fresh.blocks.map(b => b.type), ["headline", "byline", "paragraph", "quote"]);
  assert.equal(fresh.blocks[2].text, "One, two.\n\nThree.");
  assert.equal(fresh.blocks[3].attr, "— a bartender");
  assert.deepEqual(clipTags(r, ["watson"]), ["watson", "Afterlife"]);

  const base = newSheet("street", [newBlock("headline", { text: "old" }), newBlock("image", { src: "worlds/x/pic.webp" }), newBlock("paragraph", { text: "old text" })]);
  base.masthead.brand.name = "THE RENAMED EYE";
  const re = clipSheet(r, "street", base);
  assert.equal(re.masthead.brand.name, "THE RENAMED EYE");
  assert.deepEqual(re.blocks.map(b => b.type), ["headline", "byline", "image", "paragraph", "quote"]);
  assert.equal(base.blocks[0].text, "old");
  assert.equal(cleanSheet(re).blocks.length, 5);

  const ok = async () => ({ ok: true, json: async () => ({ content: [{ type: "tool_use", name: "clipping", input: r }], usage: { input_tokens: 1000, output_tokens: 200 } }) });
  const out = await runClip(clipRequest({ outlet: "n54", spin: "accurate" }), { key: "k", fetch: ok });
  assert.equal(out.result.headline, "CHROME BLOODBATH");
  assert.ok(out.cost > 0);
  const broke = async () => ({ ok: false, status: 401, json: async () => ({}) });
  await assert.rejects(runClip({}, { key: "k", fetch: broke }), /key was refused/);
  const empty = async () => ({ ok: true, json: async () => ({ content: [{ type: "text", text: "hi" }] }) });
  await assert.rejects(runClip({}, { key: "k", fetch: empty }), /didn't write a clipping/);
});

test("Claude drafts land on the desk as drafts with the Claude source", async () => {
  from(gm, "scream-save", { clip: { ...clip({ headline: "By Claude" }), notes: "Claude, Accurate", source: { kind: "claude" } } });
  await settle();
  const c = clips().find(x => summary(x.sheet).headline === "By Claude");
  assert.equal(c.status, "draft");
  assert.equal(c.source.kind, "claude");
  assert.equal(c.everyone, undefined);
});

/* ---------- the characters' desk ---------- */

const draftId = n => `Draft${String(n).padStart(11, "0")}`;
/** A story as a character's editor sends it, with GM fields slipped in. */
const story = (over = {}) => ({
  id: draftId(1), actorId: "pcA", sheet: { ...clip({ headline: "Lazarus on the move" }).sheet, outlet: "flickin" }, pitch: "Got footage.",
  dv: 17, reach: "subjects", spin: "hit", tags: ["x"], subjects: ["pcB"], rep: [{ actorId: "pcA", delta: 5 }], title: "t", notes: "n", status: "published", ...over
});
const drafts = () => store.apps.screamDrafts;
const media = () => addActor({ id: "flick", name: "Flick", owners: ["alice"], items: ["Agent", { name: "Media", type: "role", system: { rank: 4 } }] });

test("pressOf: the board for everyone, plus the outlets the GM ticked for a Media PC", async () => {
  const flick = media();
  assert.deepEqual(pressOf(game.actors.get("pcA"), { press: ["flickin"] }), ["board"]);
  assert.deepEqual(pressOf(flick, {}), ["board"]);
  assert.equal(credibilityOf(flick), 4);
  assert.equal(credibilityOf(game.actors.get("pcA")), null);
  from(gm, "scream-press", { actorId: "flick", outlets: ["flickin", "board", "custom", "nope", "n54"] });
  from(gm, "scream-press", { actorId: "pcA", outlets: ["flickin"] });
  await settle();
  assert.deepEqual(store.apps.screamCrawls.flick.press, ["flickin", "n54"]);
  assert.equal(store.apps.screamCrawls.pcA?.press, undefined, "press passes are for Media PCs");
  assert.deepEqual(pressOf(flick, store.apps.screamCrawls.flick), ["board", "flickin", "n54"]);
});

test("a character's draft: only the sheet and pitch are kept, the outlet forced, the brand reset; only the author sees it", async () => {
  const raw = story();
  raw.sheet.masthead = { ...raw.sheet.masthead, clock: "23:59", brand: { ...raw.sheet.masthead.brand, name: "N54 NEWS", accent: "#000000" } };
  from(alice, "scream-draft-save", { draft: raw });
  from(bob, "scream-draft-save", { draft: story({ id: draftId(2) }) });
  await settle();
  assert.deepEqual(Object.keys(drafts()), [draftId(1)], "only the owner writes a character's draft");
  const d = drafts()[draftId(1)];
  assert.equal(d.status, "draft");
  assert.equal(d.pitch, "Got footage.");
  for (const k of ["dv", "reach", "spin", "tags", "subjects", "rep", "title", "notes"]) assert.ok(!(k in d), `${k} dropped`);
  assert.equal(d.sheet.outlet, "board", "not a Media PC: the board");
  assert.equal(d.sheet.masthead.brand.name, "NC//UNDERPOOL");
  assert.equal(d.sheet.masthead.clock, "");
  assert.equal(summary(d.sheet).headline, "Lazarus on the move");
  assert.deepEqual(Object.keys(appsFor(alice, store.apps).screamDrafts), [draftId(1)]);
  assert.deepEqual(Object.keys(appsFor(bob, store.apps).screamDrafts), [], "another player never sees it");
  // A Media PC with a pass keeps the ticked outlet.
  media();
  from(gm, "scream-press", { actorId: "flick", outlets: ["flickin"] });
  from(alice, "scream-draft-save", { draft: story({ id: draftId(3), actorId: "flick" }) });
  await settle();
  assert.equal(drafts()[draftId(3)].sheet.outlet, "flickin");
  assert.equal(drafts()[draftId(3)].sheet.masthead.brand.name, "WHAT'S FLICKIN IN NC?");
});

test("a character's draft: transitions in order only, signal to file, the 20-draft cap", async () => {
  from(alice, "scream-draft-save", { draft: story() });
  from(alice, "scream-draft-withdraw", { draftId: draftId(1) });
  await settle();
  assert.equal(drafts()[draftId(1)].status, "draft", "nothing to withdraw");
  await game.settings.set("cpr-sam-agent", "noSignal", { pcA: 1 });
  from(alice, "scream-draft-file", { draftId: draftId(1) });
  await settle();
  assert.equal(drafts()[draftId(1)].status, "draft", "no signal: can't file");
  await game.settings.set("cpr-sam-agent", "noSignal", {});
  from(alice, "scream-draft-save", { draft: story({ id: draftId(9), sheet: { ...newSheet("board"), blocks: [] } }) });
  from(alice, "scream-draft-file", { draftId: draftId(9) });
  await settle();
  assert.equal(drafts()[draftId(9)].status, "draft", "no headline: can't file");
  from(alice, "scream-draft-delete", { draftId: draftId(9) });
  from(bob, "scream-draft-file", { draftId: draftId(1) });
  await settle();
  assert.equal(drafts()[draftId(1)].status, "draft", "only the author files it");
  from(alice, "scream-draft-file", { draftId: draftId(1) });
  await settle();
  assert.equal(drafts()[draftId(1)].status, "filed");
  assert.match(gmCards().at(-1).title, /Vex Ramos filed a story/);
  from(alice, "scream-draft-save", { draft: story({ sheet: clip({ headline: "Changed" }).sheet }) });
  from(alice, "scream-draft-delete", { draftId: draftId(1) });
  await settle();
  assert.equal(summary(drafts()[draftId(1)].sheet).headline, "Lazarus on the move", "a filed one is read-only");
  assert.equal(drafts()[draftId(1)].status, "filed", "and can't be binned");
  from(alice, "scream-draft-withdraw", { draftId: draftId(1) });
  await settle();
  assert.equal(drafts()[draftId(1)].status, "draft");
  from(gm, "scream-draft-accept", { draftId: draftId(1) });
  await settle();
  assert.equal(drafts()[draftId(1)].status, "draft", "only a filed one is accepted");
  for (let i = 2; i <= 21; i++) from(alice, "scream-draft-save", { draft: story({ id: draftId(i) }) });
  await settle();
  assert.equal(Object.keys(drafts()).length, 20, "at most 20 open drafts");
  from(alice, "scream-draft-save", { draft: story({ id: "short" }) });
  await settle();
  assert.ok(!drafts().short, "ids are the editor's 16 characters");
});

test("the desk: send back with a note, refile, accept onto the desk, publish to the author, take down", async () => {
  from(alice, "scream-draft-save", { draft: story() });
  from(alice, "scream-draft-file", { draftId: draftId(1) });
  from(gm, "scream-draft-return", { draftId: draftId(1), note: "Who's your source?" });
  await settle();
  let d = drafts()[draftId(1)];
  assert.equal(d.status, "returned");
  assert.equal(d.reply, "Who's your source?");
  assert.match(alertsOf("pcA").at(-1).text, /came back from the desk.*Who's your source/);
  from(alice, "scream-draft-save", { draft: story({ pitch: "A Lazarus merc, on record." }) });
  from(alice, "scream-draft-file", { draftId: draftId(1) });
  await settle();
  assert.equal(d.status, "filed");
  from(alice, "scream-draft-accept", { draftId: draftId(1) });
  await settle();
  assert.equal(d.status, "filed", "players can't accept");
  const clipId = "Clip000000000001";
  from(gm, "scream-draft-accept", { draftId: draftId(1), clipId });
  await settle();
  assert.equal(d.status, "accepted");
  assert.equal(d.clipId, clipId);
  const c = store.apps.screamClips[clipId];
  assert.equal(c.status, "draft");
  assert.deepEqual(c.source, { kind: "pc", ref: draftId(1), label: "Vex Ramos" });
  assert.equal(c.notes, "Filed by Vex Ramos: A Lazarus merc, on record.");
  assert.equal(c.title, "Lazarus on the move");
  assert.deepEqual(c.subjects, ["pcA"]);
  assert.ok(!(clipId in appsFor(alice, store.apps).screamClips), "the editor's cut stays on the desk until it goes out");
  from(gm, "scream-save", { clip: { ...c, dv: 13 }, publish: true });
  await settle();
  assert.equal(d.status, "published");
  assert.ok(c.actorIds.includes("pcA"), "in the author's My Crawl");
  assert.match(alertsOf("pcA").at(-1).text, /Your story is on the Pool: "Lazarus on the move"/);
  assert.ok(clipId in appsFor(alice, store.apps).screamClips);
  from(gm, "scream-delete", { clipId });
  await settle();
  assert.equal(d.status, "spiked");
  assert.equal(d.reply, "Taken down");
  from(alice, "scream-draft-delete", { draftId: draftId(1) });
  await settle();
  assert.ok(!drafts()[draftId(1)], "a spiked one can be binned");
});

test("the desk: a filed Front Page story alerts the author once; spiking tells them", async () => {
  from(alice, "scream-draft-save", { draft: story() });
  from(alice, "scream-draft-file", { draftId: draftId(1) });
  from(gm, "scream-draft-accept", { draftId: draftId(1) });
  await settle();
  const c = clips()[0];
  from(gm, "scream-save", { clip: c, publish: true });
  await settle();
  assert.ok(c.everyone);
  assert.equal(alertsOf("pcA").length, 1, "their own story's alert, not the Front Page one too");
  assert.match(alertsOf("pcB").at(-1).text, /front page/);
  from(bob, "scream-draft-save", { draft: story({ id: draftId(2), actorId: "pcB" }) });
  from(bob, "scream-draft-file", { draftId: draftId(2) });
  from(gm, "scream-draft-return", { draftId: draftId(2), spike: true });
  await settle();
  assert.equal(drafts()[draftId(2)].status, "spiked");
  assert.match(alertsOf("pcB").at(-1).text, /spiked your story/);
  from(bob, "scream-draft-save", { draft: story({ id: draftId(2), actorId: "pcB" }) });
  from(bob, "scream-draft-file", { draftId: draftId(2) });
  await settle();
  assert.equal(drafts()[draftId(2)].status, "spiked", "spiked is final");
});

test("the device copy: newer than the host's is sent once, older or locked ones are dropped", () => {
  const rows = { a: { status: "draft", saved: 100 }, b: { status: "draft", saved: 300 }, c: { status: "filed", saved: 100 } };
  const copies = [{ id: "a", saved: 200 }, { id: "b", saved: 200 }, { id: "c", saved: 200 }, { id: "new", saved: 50 }];
  const { send, drop } = localSync(copies, rows);
  assert.deepEqual(send.map(c => c.id), ["a", "new"]);
  assert.deepEqual(drop, ["a", "b", "c", "new"]);
  assert.ok(pcSheet({ outlet: "n54", blocks: [] }, ["board", "flickin"]).outlet === "board");
  assert.equal(filedClip({ id: "x", actorId: "pcA", sheet: newSheet("board"), pitch: "" }, "Vex").notes, "Filed by Vex");
});
