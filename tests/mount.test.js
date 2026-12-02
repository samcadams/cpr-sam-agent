import { addActor, addUser, actAs, reset } from "./foundry-stub.js";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { store } from "../scripts/store.js";
import { AgentPhone } from "../scripts/ui/phone/AgentPhone.js";
import { MountedApp } from "../scripts/ui/MountedApp.js";
import { emptyApps } from "../scripts/model/apps.js";
import { emptyGarden } from "../apps/garden/model.js";

/* api.apps.mount: one phone app drawn in another module's element (ui/MountedApp.js). */

let gm, alice;

beforeEach(async () => {
  await store._writing;
  reset();
  gm = addUser({ id: "gm", isGM: true });
  alice = addUser({ id: "alice" });
  addUser({ id: "nobody" });
  addActor({ id: "pcA", name: "V", owners: ["alice"] });
  store.threads = new Map();
  store.calls = new Map();
  store.quests = new Map();
  Object.assign(store, { loaded: true, loadFailed: false, _written: new Map(), _writing: null });
  AgentPhone.token = AgentPhone.console = null;
  AgentPhone.popouts.clear();
  canvas.tokens.controlled = [];
});

test("canMount: a switched-on app yes; a switched-off, unknown or Pool app no", async () => {
  actAs(gm);
  await game.settings.set("cpr-sam-agent", "features", { app_screamsheet: true, app_garden: false });
  assert.equal(MountedApp.canMount("screamsheet"), true);
  assert.equal(MountedApp.canMount("garden"), false);
  assert.equal(MountedApp.canMount("nope"), false);
  assert.equal(MountedApp.canMount("pool"), false);
});

test("canMount: a player with no character in hand can't mount anything", async () => {
  await game.settings.set("cpr-sam-agent", "features", { app_screamsheet: true });
  actAs(game.users.get("nobody"));
  assert.equal(MountedApp.canMount("screamsheet"), false);
  actAs(alice, gm);
  alice.character = game.actors.get("pcA");
  assert.equal(MountedApp.canMount("screamsheet"), true);
});

test("a mount shows its one app, without the dock or notifications", async () => {
  actAs(gm);
  await game.settings.set("cpr-sam-agent", "features", { app_screamsheet: true });
  const data = new MountedApp("screamsheet", {}).getData();
  assert.equal(data.page.screamsheet, true);
  assert.equal(data.dock, undefined);
  assert.equal(data.homeButton, undefined);
  assert.equal(data.shade, null);
});

test("switching app from a mount opens the user's own phone there, and the mount stays put", async () => {
  actAs(gm);
  await game.settings.set("cpr-sam-agent", "features", { app_garden: true });
  const mount = new MountedApp("garden", {});
  const view = { kind: "direct", actorId: "pcA", contact: "Rogue", hidden: false };
  Object.assign(mount, { app: "messages", view, persona: { name: "Rogue", actorId: null } });
  mount.getData();
  const phone = AgentPhone.console;
  assert.deepEqual([phone.app, phone.view, phone.persona?.name, phone.locked], ["messages", view, "Rogue", false]);
  assert.deepEqual([mount.app, mount.view], ["garden", null]);
});

test("a mount whose app was switched off shows nothing, not the Apps page", async () => {
  actAs(gm);
  await game.settings.set("cpr-sam-agent", "features", { app_screamsheet: false });
  const mount = new MountedApp("screamsheet", {});
  const data = mount.getData();
  assert.equal(data.page.none, true);
  assert.equal(mount.app, "screamsheet");
  assert.equal(AgentPhone.console, null, "no phone opened");
});

/* display: the big screen (a hub's Garden, DataPool or Map): never the GM's side */

const garden = () => {
  store.garden = emptyGarden();
  store.garden.accounts.v = { id: "v", handle: "@v", name: "V", kind: "pc", actorId: "pcA", followers: 1 };
  store.garden.posts.p = { id: "p", accountId: "v", text: "hi", ts: 1, wt: 1, replies: [], likedBy: [], graftedBy: [], likes: 0, grafts: 0 };
};

test("display: a mount says so in its context; a plain one doesn't", async () => {
  actAs(gm);
  assert.equal(new MountedApp("garden", {}, { display: true }).context().display, true);
  assert.equal(new MountedApp("garden", {}).context().display, undefined);
  assert.equal(new MountedApp("garden", {}).context().perspective, "gm");
});

test("display: the GM's Garden is everyone's feed: no GM tabs, no posting, no joining, no Dating", async () => {
  actAs(gm);
  garden();
  const mount = new MountedApp("garden", {}, { display: true });
  const data = mount.gardenData(mount.context());
  assert.deepEqual(data.tabs.map(t => t.id), ["feed", "news", "leads"]);
  assert.deepEqual([data.gm, data.canPost, data.canJoin, data.me], [false, false, false, null]);
  assert.equal(data.feed[0].tierName, null, "no GM detail on the posts");
  const phone = new MountedApp("garden", {});
  assert.ok(phone.gardenData(phone.context()).tabs.some(t => t.id === "queue"), "the plain mount is still the GM's");
});

test("display: a player's Garden is theirs, posting and all", async () => {
  actAs(alice, gm);
  alice.character = game.actors.get("pcA");
  garden();
  const mount = new MountedApp("garden", {}, { display: true });
  const data = mount.gardenData(mount.context());
  assert.deepEqual([data.gm, data.canPost, data.me?.handle], [false, true, "@v"]);
  assert.ok(data.tabs.some(t => t.id === "dating"));
});

const clips = () => {
  store.apps = emptyApps();
  store.apps.screamClips = {
    f: { id: "f", ts: 3, status: "published", everyone: true, actorIds: [], sheet: { headline: "Front" } },
    m: { id: "m", ts: 2, status: "published", actorIds: ["pcA"], sheet: { headline: "Mine" } },
    d: { id: "d", ts: 1, status: "draft", everyone: true, actorIds: [], sheet: { headline: "Draft" } }
  };
};

test("display: the GM's DataPool is the Front Page only; a player's adds their crawl", async () => {
  actAs(gm);
  clips();
  let mount = new MountedApp("screamsheet", {}, { display: true });
  let data = mount.screamsheetData(mount.context());
  assert.deepEqual([data.display, data.gm, data.crawl, data.front.map(c => c.id), data.mine], [true, false, false, ["f"], null]);
  actAs(alice, gm);
  alice.character = game.actors.get("pcA");
  mount = new MountedApp("screamsheet", {}, { display: true });
  data = mount.screamsheetData(mount.context());
  assert.deepEqual([data.crawl, data.front.map(c => c.id), data.mine.map(c => c.id), data.unread], [true, ["f"], ["m"], 1]);
});

test("display: the GM's Map shows only the pins everyone sees", async () => {
  actAs(gm);
  store.apps = emptyApps();
  const pin = (id, extra) => ({ id, name: id, x: 1, y: 1, type: "bar", everyone: false, actorIds: [], ...extra });
  store.apps.mapPins = { all: pin("all", { everyone: true }), some: pin("some", { actorIds: ["pcA"] }), gm: pin("gm") };
  const ids = app => app._mapPins(app.context()).map(p => p.id).sort();
  assert.deepEqual(ids(new MountedApp("map", {}, { display: true })), ["all"]);
  assert.deepEqual(ids(new MountedApp("map", {})), ["all", "gm", "some"]);
});
