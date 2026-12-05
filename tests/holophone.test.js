import { addActor, addUser, actAs, reset } from "./foundry-stub.js";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { store } from "../scripts/store.js";
import { AgentPhone } from "../scripts/ui/phone/AgentPhone.js";
import { emptyApps, agentLabel, hasBiomonitor } from "../scripts/model/apps.js";
import { agentItem, agentType, getPhoneSettings, playerLook, setPhoneSettings } from "../scripts/model/agent.js";
import { holoEyes } from "../scripts/ui/phone/pages/holophone.js";
import { eyesOf, HOLO_LOOK, holophoneOn, looseShards, sectionOf, shardSlots } from "../scripts/model/holophone.js";
import { setContacts } from "../scripts/model/contacts.js";
import { emptyGarden } from "../apps/garden/model.js";
import { poolOn } from "../apps/pool/model.js";

/* The Holophone (world setting phoneType, model/holophone.js): the 2070s players' phone. Off, nothing changes. */

const MODULE = "cpr-sam-agent";
const set = (key, value) => game.settings.set(MODULE, key, value);
let gm, alice, actor;

const ware = (id, name, system = {}) => ({ id, name, img: `${id}.svg`, type: "cyberware", system: { type: "neuralWare", isInstalled: true, isInstalledInActor: true, installLocation: "clinic", installedItems: { list: [] }, ...system } });
const loose = { isInstalled: false, isInstalledInActor: false };

const NEUROPORT = [
  ware("np", "Neuroport", { isFoundational: true }),
  ware("ss", "Neuroport Shard Slots", { installedItems: { slots: 2, list: ["chip"] } }),
  ware("chip", "Skill Chip (Pistol)", { installLocation: "notApplicable" }),
  ware("mem", "Memory Chip", { ...loose, installLocation: "notApplicable" }),
  ware("link", "Neural Link", { ...loose, isFoundational: true, installLocation: "hospital" }),
  ware("boost", "Kerenzikov", { ...loose })
];

/** Give the character these items (the stub's list of items, as it is). */
function items(list) {
  actor.items.length = 0;
  actor.items.push(...list);
}

beforeEach(async () => {
  await store._writing;
  reset();
  gm = addUser({ id: "gm", isGM: true });
  alice = addUser({ id: "alice" });
  actor = addActor({ id: "pcA", name: "V", owners: ["alice"], items: [], system: { derivedStats: { hp: { value: 14, max: 40 }, seriouslyWounded: 20 } } });
  alice.character = actor;
  items(NEUROPORT);
  Object.assign(store, { threads: new Map(), calls: new Map(), requests: new Map(), quests: new Map(), apps: emptyApps(), garden: emptyGarden(), loaded: true, loadFailed: false, _written: new Map(), _writing: null });
  AgentPhone.token = AgentPhone.console = null;
  canvas.tokens.controlled = [];
  await set("phoneType", "holophone");
  await set("features", { app_screamsheet: true, app_weather: true, app_map: true, app_calendar: true, app_notes: true, app_alex: true, app_garden: true, app_pool: true });
  actAs(alice, gm);
});

test("off by default: a Neuroport is no phone, and the look and the Pool are as they were", async () => {
  await set("phoneType", "agent");
  assert.equal(holophoneOn(), false);
  assert.equal(agentType(actor), null);
  assert.equal(hasBiomonitor(actor), false);
  assert.notEqual(playerLook({}), HOLO_LOOK);
  items([{ id: "a", name: "Agent", type: "gear", system: { equipped: "carried" } }]);
  const data = AgentPhone.get("token").getData();
  assert.equal(data.holo, undefined);
  assert.equal(data.page.holoHome, undefined);
});

test("a Neuroport is the phone and the Biomonitor; a carried holophone is only a phone", () => {
  assert.equal(agentType(actor), "internal");
  assert.equal(agentItem(actor).name, "Neuroport");
  assert.equal(hasBiomonitor(actor), true);
  assert.equal(agentLabel(actor), "Neuroport");
  items([{ id: "h", name: "Holophone", type: "gear", system: { equipped: "carried" } }]);
  assert.equal(agentType(actor), "agent");
  assert.equal(hasBiomonitor(actor), false);
  assert.equal(agentLabel(actor), "Holophone");
});

test("shard slots show the chip in them; loose shards are the chipware on the sheet, nothing else", () => {
  const slots = () => shardSlots(actor).map(s => [s.socket?.id ?? null, s.chip?.id ?? null]);
  assert.deepEqual(slots(), [["ss", "chip"], ["ss", null]]);
  assert.deepEqual(looseShards(actor).map(i => i.id), ["mem"]);
  // The Mission Kit's pregens: only the Neuroport, whose two slots aren't an item. One may be used already.
  items([ware("np", "Neuroport (Character Generation)", { isFoundational: true, installedItems: { list: ["ice", "chip"] } }), ware("ice", "Self-ICE"), NEUROPORT[2]]);
  assert.deepEqual(slots(), [[null, "chip"], [null, null]]);
  // And an extra socket is one more.
  items([...NEUROPORT, ware("cs", "Chipware Socket", { installedItems: { slots: 1, list: [] } })]);
  assert.deepEqual(slots().length, 3);
});

test("eyes: gold on a call before blue for money, and only an implanted phone's show", () => {
  assert.equal(eyesOf(), "normal");
  assert.equal(eyesOf({ paying: true }), "blue");
  assert.equal(eyesOf({ onCall: true, paying: true }), "gold");
  assert.equal(holoEyes(), null, "idle: nothing to show");
});

test("the phone opens on the people list, with no dock, lock screen, store or Garden", async () => {
  await setPhoneSettings(actor, { lockScreen: true, navigation: "home" });
  assert.equal(getPhoneSettings(actor).navigation, "home");
  const data = AgentPhone.get("token").getData();
  assert.equal(data.page.holoHome, true);
  assert.equal(data.dock ?? null, null);
  assert.equal(data.homeButton ?? null, null);
  assert.equal(data.page.lock ?? null, null);
  assert.equal(poolOn(), false);
  assert.equal(data.home.map, true);
  assert.ok(data.home.weather, "weather is there");
  const apps = [...AgentPhone.get("token")._holoHas(AgentPhone.get("token").context())];
  assert.ok(!apps.includes("garden") && !apps.includes("pool"));
});

test("the head: wounds from the sheet, the slots from the Neuroport", () => {
  const { holo } = AgentPhone.get("token").getData();
  assert.equal(holo.eyes.color, "normal");
  assert.deepEqual([holo.vitals.hp, holo.vitals.max, holo.vitals.state], [14, 40, "serious"]);
  assert.deepEqual(holo.ports.slots.map(s => s.value), ["Skill Chip (Pistol)", "Empty"]);
  assert.equal(holo.bar, undefined);
});

test("a carried holophone has no eyes, biomonitor or slots, and can't open their pages", () => {
  items([{ id: "h", name: "Holophone", type: "gear", system: { equipped: "carried" } }]);
  const phone = AgentPhone.get("token");
  for (const app of ["bio", "shards"]) {
    phone.app = app;
    const data = phone.getData();
    assert.equal(data.page.holoHome, true, app);
    assert.deepEqual([data.holo.eyes, data.holo.vitals, data.holo.ports], [undefined, undefined, undefined]);
  }
});

test("sections: each page's tabs, less the apps the GM switched off", async () => {
  const phone = AgentPhone.get("token");
  phone.app = "calendar";
  const tabs = () => phone.getData().holo.bar.tabs?.map(t => `${t.label}${t.active ? "*" : ""}`) ?? null;
  assert.ok(tabs().includes("Calendar*") && tabs().includes("Notes"));
  phone.app = "weather";
  assert.equal(tabs(), null, "one page, no tabs");
  assert.equal(sectionOf("garden"), null);
});

test("the slots' page: an empty slot offers the loose chips, a full one its chip", () => {
  const phone = AgentPhone.get("token");
  Object.assign(phone, { app: "shards", holoSlot: "ss-1" });
  let { shards, holo } = phone.getData();
  assert.deepEqual([shards.title, shards.chip, shards.loose.map(c => c.id)], ["Shard slot 2", null, ["mem"]]);
  assert.equal(holo.bar.title, "Shard slot 2");
  phone.holoSlot = "ss-0";
  ({ shards } = phone.getData());
  assert.deepEqual([shards.chip.id, shards.loose], ["chip", []]);
  items([ware("ia", "Internal Agent")]);
  ({ shards } = phone.getData());
  assert.equal(shards.none, true);
});

test("the people list: searching filters it, and offers the CitiNet", () => {
  const phone = AgentPhone.get("token");
  phone.search = "rogue";
  const { home } = phone.getData();
  assert.deepEqual([home.ask, home.news, home.next, home.map], ["rogue", null, null, false]);
  assert.deepEqual(home.people, []);
});

test("the people list: contacts never written to are in it, and one that takes no calls can't be rung", async () => {
  await setContacts(actor, [{ name: "Claire" }, { name: "Mr. Hands", noCall: true }]);
  const { people } = AgentPhone.get("token").getData().home;
  assert.deepEqual(people.filter(p => p.kind === "direct").map(p => [p.name, p.callable]), [["Claire", true], ["Mr. Hands", false]]);
});

test("the GM Phone takes the Holophone's look and keeps its dock; the GM head leads to the Holophones page", () => {
  actAs(gm);
  const phone = AgentPhone.get("console");
  const data = phone.getData();
  assert.equal(phone.context().look, HOLO_LOOK);
  assert.equal(data.holo.gm, true);
  assert.ok(data.dock);
  phone.app = "holos";
  assert.ok(phone.getData().page.holoGm);
});
