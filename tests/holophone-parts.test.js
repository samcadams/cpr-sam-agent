import { addActor, addUser, actAs, reset, sent } from "./foundry-stub.js";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { store } from "../scripts/store.js";
import { AgentPhone } from "../scripts/ui/phone/AgentPhone.js";
import { emptyApps } from "../scripts/model/apps.js";
import { asksFrom, eyesOf, holoState, looseShards, shardSlots, virtuData } from "../scripts/model/holophone.js";
import { emptyGarden } from "../apps/garden/model.js";

/*
 * The Holophone's step 2 (model/holophone.js, host/holo.js, ui/phone/pages/holophone.js and holoGm.js): data and
 * virtu shards, the Personal Link and its asks, virtus, call subtitles and talking out loud, and the GM's page.
 */

const MODULE = "cpr-sam-agent";
const set = (key, value) => game.settings.set(MODULE, key, value);
let gm, alice, actor;

const ware = (id, name, system = {}) => ({ id, name, img: `${id}.svg`, type: "cyberware", system: { type: "neuralWare", isInstalled: true, isInstalledInActor: true, installLocation: "clinic", installedItems: { list: [] }, ...system } });
const shard = (id, data) => ({ id, name: `Memory Chip: ${data.title}`, img: "chip.svg", type: "gear", system: {}, flags: { [MODULE]: { shard: data } } });
const NOTE = shard("note", { kind: "data", title: "Delivery note", text: "Case 4 of 6.\nHand it to the driver.", img: "van.png" });
const RACE = shard("race", { kind: "virtu", title: "Roach Race", text: "", game: "roach" });
const DESK = { id: "desk", name: "Front desk terminal", text: "Visitor log\n21:30 Refrigerated van", img: null, asks: asksFrom("Unlock the loading door"), actorIds: ["pcA"] };

function items(list) {
  actor.items.length = 0;
  actor.items.push(...list);
}

/** A player's request as it reaches the host, and the host done with it. */
const from = (user, type, data = {}) => store._onSocket({ ...data, type }, user.id);
const settle = async () => {
  await store._enqueue(() => {});
  await store._writing;
};

beforeEach(async () => {
  await store._writing;
  reset();
  gm = addUser({ id: "gm", isGM: true });
  alice = addUser({ id: "alice" });
  actor = addActor({ id: "pcA", name: "V", owners: ["alice"], items: [], system: { derivedStats: { hp: { value: 30, max: 40 } } } });
  alice.character = actor;
  items([ware("np", "Neuroport", { isFoundational: true }), ware("ss", "Neuroport Shard Slots", { installedItems: { slots: 2, list: [] } }), NOTE, RACE]);
  Object.assign(store, { threads: new Map(), calls: new Map(), requests: new Map(), quests: new Map(), scheduled: new Map(), apps: emptyApps(), garden: emptyGarden(), loaded: true, loadFailed: false, _written: new Map(), _writing: null });
  store._folders = store._ensureFolders();
  AgentPhone.token = AgentPhone.console = null;
  canvas.tokens.controlled = [];
  await set("phoneType", "holophone");
  await set("holoDevices", { desk: DESK });
  await set("features", { app_roach: true, app_notes: true });
  actAs(alice, gm);
});

test("eyes: gold on a call says out loud; blue for money, then for a plugged-in link", () => {
  assert.equal(eyesOf({ onCall: true, aloud: true, linked: true }), "aloud");
  assert.equal(eyesOf({ onCall: true }), "gold");
  assert.equal(eyesOf({ paying: true, linked: true }), "blue");
  assert.equal(eyesOf({ linked: true }), "link");
});

test("data shards: loose until slotted, then in their slot; a chip that lands in it moves the shard along", async () => {
  assert.deepEqual(looseShards(actor).map(i => i.id), ["note", "race"]);
  await actor.setFlag(MODULE, "holo", { slots: [null, "note"] });
  assert.deepEqual(shardSlots(actor).map(s => s.data?.id ?? null), [null, "note"]);
  assert.deepEqual(looseShards(actor).map(i => i.id), ["race"]);
  // The system puts a chip in the socket's first free place: slot 1 here, where the shard was.
  items([ware("np", "Neuroport", { isFoundational: true }), ware("ss", "Neuroport Shard Slots", { installedItems: { slots: 2, list: ["chip"] } }), ware("chip", "Skill Chip", { installLocation: "notApplicable" }), NOTE, RACE]);
  await actor.setFlag(MODULE, "holo", { slots: ["note"] });
  assert.deepEqual(shardSlots(actor).map(s => [s.chip?.id ?? null, s.data?.id ?? null]), [["chip", null], [null, "note"]]);
});

test("a slotted data shard's page shows its text and picture; a virtu shard offers to start", async () => {
  await actor.setFlag(MODULE, "holo", { slots: ["note", "race"] });
  const phone = AgentPhone.get("token");
  phone.app = "shards";
  phone.holoSlot = "ss-0";
  let data = phone.getData();
  assert.deepEqual(data.shards.data.paragraphs, ["Case 4 of 6.", "Hand it to the driver."]);
  assert.equal(data.shards.data.pic, "van.png");
  assert.equal(data.shards.data.copy, true);
  assert.deepEqual(data.holo.ports.slots.map(s => s.value), ["Memory Chip: Delivery note", "Memory Chip: Roach Race"]);
  phone.holoSlot = "ss-1";
  data = phone.getData();
  assert.equal(data.shards.data.virtu, true);
  assert.equal(data.shards.data.copy, false);
  assert.equal(data.shards.data.game, "Roach Race");
});

test("a virtu fills the view with no ports; a game's virtu is the game, with a Wake up bar", async () => {
  await actor.setFlag(MODULE, "holo", { virtu: virtuData({ title: "Braindance preview", text: "Rain.", img: "bd.png" }, "gm") });
  const phone = AgentPhone.get("token");
  let data = phone.getData();
  assert.ok(data.page.holoVirtu);
  assert.equal(data.virtu.img, "bd.png");
  assert.equal(data.holo.ports, undefined);
  await actor.setFlag(MODULE, "holo", { virtu: virtuData({ title: "Roach Race", game: "roach" }, "shard") });
  data = phone.getData();
  assert.equal(phone.app, "roach");
  assert.deepEqual(data.holo.virtu, { title: "Roach Race" });
  await actor.setFlag(MODULE, "holo", { virtu: null });
  phone.getData();
  assert.equal(phone.app, "home", "awake: back to the people list");
});

test("the Personal Link: devices in reach, then the one plugged into with its buttons", async () => {
  const phone = AgentPhone.get("token");
  phone.app = "link";
  let data = phone.getData();
  assert.deepEqual(data.link.devices, [{ id: "desk", name: "Front desk terminal" }]);
  assert.equal(data.holo.ports.link.value, "Stowed");
  await actor.setFlag(MODULE, "holo", { link: "desk", asks: [{ deviceId: "desk", askId: "a0", state: "waiting" }] });
  data = phone.getData();
  assert.deepEqual(data.link.device.paragraphs, ["Visitor log", "21:30 Refrigerated van"]);
  assert.deepEqual(data.link.device.asks.map(a => [a.label, a.waiting]), [["Unlock the loading door: Waiting for the GM", true]]);
  assert.equal(data.holo.ports.link.linked, true);
  assert.equal(data.holo.eyes.color, "link");
  // Out of reach now: unplugged as far as the phone is concerned.
  await set("holoDevices", { desk: { ...DESK, actorIds: [] } });
  assert.equal(phone.getData().link.device, undefined);
});

test("a link's button asks the GM, who allows it; only a plugged-in owner can ask, and only a GM answer", async () => {
  actAs(gm);
  from(alice, "holo-ask", { actorId: "pcA", deviceId: "desk", askId: "a0" });
  await settle();
  assert.deepEqual(holoState(actor).asks, [], "not plugged in");
  await actor.setFlag(MODULE, "holo", { link: "desk" });
  const mallory = addUser({ id: "mallory" });
  from(mallory, "holo-ask", { actorId: "pcA", deviceId: "desk", askId: "a0" });
  await settle();
  assert.deepEqual(holoState(actor).asks, [], "not their character");
  from(alice, "holo-ask", { actorId: "pcA", deviceId: "desk", askId: "a0" });
  await settle();
  assert.deepEqual(holoState(actor).asks, [{ deviceId: "desk", askId: "a0", state: "waiting" }]);
  const card = Object.values(store.apps.gmCards).find(c => c.id === "holo-ask:pcA:desk:a0");
  assert.match(card.body, /V asks: Unlock the loading door/);
  assert.deepEqual(card.actions.map(a => a.label), ["Allow", "Refuse"]);
  from(alice, "holo-answer", { ...card.actions[0].data });
  await settle();
  assert.equal(holoState(actor).asks[0].state, "waiting", "players can't answer");
  store.request(card.actions[0].request, card.actions[0].data);
  await settle();
  assert.deepEqual(holoState(actor).asks, [{ deviceId: "desk", askId: "a0", state: "allowed" }]);
});

test("calls: the GM's subtitles reach the player's call screen; the player talks out loud; subtitles can be off", async () => {
  actAs(gm);
  const call = {
    id: "c1", threadId: "t1", callerKey: "a:pcA", startedAt: Date.now(),
    participants: [{ key: "a:pcA", name: "V", actorId: "pcA", state: "joined" }, { key: "n:wakako", name: "Wakako", state: "joined" }]
  };
  store.calls.set(call.id, call);
  from(alice, "call-sub", { callId: "c1", key: "n:wakako", text: "Not yours to say" });
  store.request("call-sub", { callId: "c1", key: "a:pcA", text: "Not as a PC either" });
  store.request("call-sub", { callId: "c1", key: "n:wakako", text: "Eleven o'clock. Don't be late.", orig: "十一時よ。遅れないで。" });
  from(alice, "call-voice", { callId: "c1", key: "a:pcA", aloud: true });
  await settle();
  assert.deepEqual(call.subs.map(l => [l.name, l.text, l.orig]), [["Wakako", "Eleven o'clock. Don't be late.", "十一時よ。遅れないで。"]]);
  assert.equal(call.participants[0].aloud, true);
  assert.ok(sent.some(s => s.recipients?.includes("alice") && s.payload.type === "call"));

  actAs(alice, gm);
  const phone = AgentPhone.get("token");
  let data = phone.getData();
  assert.ok(data.page.call);
  assert.deepEqual(data.call.holo.subs, [{ name: "Wakako", text: "Eleven o'clock. Don't be late.", orig: "十一時よ。遅れないで。" }]);
  assert.equal(data.call.holo.voice.aloud, true);
  assert.equal(data.holo.eyes.color, "aloud");
  await actor.setFlag(MODULE, "phone", { holoSubs: false });
  data = phone.getData();
  assert.equal(data.call.holo.subs, null);

  actAs(gm);
  const card = AgentPhone.get("console").getData().calls[0];
  assert.equal(card.participants.find(p => p.key === "a:pcA").voice, "Out loud");
  assert.equal(card.subs.asKey, "n:wakako");
});

test("the GM's Holophones page: each character's slots, link, virtu and call, and the devices", async () => {
  await actor.setFlag(MODULE, "holo", { slots: ["note"], link: "desk", asks: [{ deviceId: "desk", askId: "a0", state: "waiting" }], virtu: virtuData({ title: "Roach Race", game: "roach" }, "shard") });
  actAs(gm);
  const phone = AgentPhone.get("console");
  phone.app = "holos";
  const { holoGm } = phone.getData();
  const [v] = holoGm.people;
  assert.equal(v.name, "V");
  assert.deepEqual(v.slots.map(s => s.value), ["Memory Chip: Delivery note", "Empty"]);
  assert.equal(v.link, "Front desk terminal");
  assert.equal(v.waiting, 1);
  assert.equal(v.virtu, "Roach Race");
  assert.deepEqual(holoGm.devices.map(d => [d.name, d.reach, d.plugged, d.asks]), [["Front desk terminal", "V", "V", "Unlock the loading door"]]);
  assert.equal(holoGm.games, true);
});
