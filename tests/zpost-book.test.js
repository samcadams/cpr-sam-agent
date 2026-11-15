import { addActor, addUser, actAs, reset } from "./foundry-stub.js";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { store } from "../scripts/store.js";
import { emptyApps } from "../scripts/model/apps.js";
import { emptyGarden } from "../apps/garden/model.js";
import { cleanLook, lookFor, lookSource } from "../apps/zpost/model.js";

/*
 * ZPost's address book (T352): a whole domain (@ravenmicro.nc) and one address at it (legal@ravenmicro.nc)
 * are separate entries. An address shares its domain's look unless it has its own, or opts out with
 * plain ZPost.
 */

let gm;
const from = (user, type, data = {}) => store._onSocket({ ...data, type }, user.id);
const settle = async () => {
  await store._enqueue(() => {});
  await store._writing;
};
const VEX = "vex.ramos@zpost.nc";
const CORP = { style: "corporate", accent: "#112233", client: "Raven SecureMail", banner: "Confidential" };

beforeEach(async () => {
  await store._writing;
  reset();
  gm = addUser({ id: "gm", isGM: true });
  addUser({ id: "alice" });
  actAs(gm);
  addActor({ id: "pcA", name: "Vex Ramos", owners: ["alice"], flags: { zpost: { addresses: [VEX] } } });
  game.settings.set("cpr-sam-agent", "features", { app_zpost: true });
  game.settings.set("cpr-sam-agent", "noSignal", {});
  Object.assign(store, { threads: new Map(), calls: new Map(), requests: new Map(), quests: new Map(), apps: emptyApps(), garden: emptyGarden(), loaded: true, loadFailed: false, gardenFailed: false, _written: new Map(), _writing: null });
  store._folders = store._ensureFolders();
});

test("lookSource: an address's own look, else its domain's, else none; plain opts out of the domain's", () => {
  const book = {
    d: { id: "d", address: "@ravenmicro.nc", name: "Raven Microcybernetics", look: CORP },
    l: { id: "l", address: "legal@ravenmicro.nc", name: "Raven Legal", look: null },
    p: { id: "p", address: "pr@ravenmicro.nc", name: "", look: { style: "plain" } },
    s: { id: "s", address: "sec@ravenmicro.nc", name: "", look: { style: "terminal", accent: "#00ff00", client: "", banner: "" } }
  };
  assert.deepEqual(lookSource("legal@ravenmicro.nc", book), { look: CORP, from: "domain", domain: "@ravenmicro.nc" });
  assert.deepEqual(lookSource("anyone@ravenmicro.nc", book), { look: CORP, from: "domain", domain: "@ravenmicro.nc" });
  assert.deepEqual(lookSource("pr@ravenmicro.nc", book), { look: null, from: "own", domain: "@ravenmicro.nc" });
  assert.equal(lookSource("sec@ravenmicro.nc", book).look.style, "terminal");
  assert.deepEqual(lookSource("hr@arasaka.com", book), { look: null, from: "none", domain: null });
  assert.equal(lookFor("pr@ravenmicro.nc", book), null);
  assert.deepEqual(cleanLook({ style: "plain", accent: "#ffffff" }), { style: "plain" });
  assert.equal(cleanLook({ style: "nope" }), null);
});

test("a look's extras: its own banner colour or none (the accent), a logo path, a department and a footer", () => {
  assert.deepEqual(cleanLook({ style: "executive", accent: "red", bannerColor: "#B91C1C", logo: " worlds/x/logo.png ", dept: "Office of Internal Affairs", footer: " Raven Microcybernetics\r\nCorporate Plaza " }), {
    style: "executive", accent: "#3d5a80", client: "", banner: "", bannerColor: "#b91c1c",
    logo: "worlds/x/logo.png", dept: "Office of Internal Affairs", footer: "Raven Microcybernetics\nCorporate Plaza"
  });
  const odd = cleanLook({ style: "letterhead", bannerColor: "blue", logo: "javascript:alert(1)", dept: "d".repeat(99), footer: "f".repeat(999) });
  assert.equal(odd.accent, "#111418");
  assert.equal(odd.bannerColor, "");
  assert.equal(odd.logo, "");
  assert.equal(odd.dept.length, 60);
  assert.equal(odd.footer.length, 300);
  assert.equal(cleanLook({ style: "corporate", logo: "https://x.nc/l.png" }).logo, "https://x.nc/l.png");
});

test("mail from an address under a book domain: the domain's look, its own, or plain when it opts out", async () => {
  from(gm, "zpost-book", { address: "@ravenmicro.nc", name: "Raven Microcybernetics", look: CORP });
  from(gm, "zpost-book", { address: "legal@ravenmicro.nc", name: "Raven Legal", look: null });
  from(gm, "zpost-book", { address: "pr@ravenmicro.nc", name: "", look: { style: "plain" } });
  from(gm, "zpost-book", { address: "sec@ravenmicro.nc", name: "", look: { style: "terminal" } });
  await settle();
  const book = Object.values(store.apps.zpostBook);
  assert.equal(book.length, 4);
  assert.deepEqual(book.find(e => e.address === "pr@ravenmicro.nc").look, { style: "plain" });
  for (const [sender, i] of [["legal@ravenmicro.nc", 1], ["pr@ravenmicro.nc", 2], ["sec@ravenmicro.nc", 3]]) {
    from(gm, "zpost-send", { from: sender, to: VEX, subject: `S${i}`, body: "Hi" });
    await settle();
  }
  const sent = Object.values(store.apps.zpostMail).sort((a, b) => a.subject.localeCompare(b.subject));
  assert.equal(sent[0].look.client, "Raven SecureMail");
  assert.equal(sent[0].from.name, "Raven Legal");
  assert.equal(sent[1].look, null);
  assert.equal(sent[1].from.name, "Raven Microcybernetics");
  assert.equal(sent[2].look.style, "terminal");
});
