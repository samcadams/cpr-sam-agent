import { addActor, addUser, actAs, hooks, reset } from "./foundry-stub.js";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

import { store } from "../scripts/store.js";
import { appsFor, emptyApps } from "../scripts/model/apps.js";
import { emptyGarden } from "../apps/garden/model.js";
import { isInstalled } from "../apps/pool/model.js";
import { accountsOf, addressesOf, boxView, cleanTemplate, mailHtml, plainText, stripImages, correspondents, defaultAddress, findMatch, forwardSubject, MAILER_DAEMON, MAX_ATTACHMENTS, MAX_SUGGESTIONS, parseAddresses, pick, replyAll, replySubject, signedInAs, suggest, unclaimed, zpostFlag } from "../apps/zpost/model.js";

/*
 * ZPost (apps/zpost): addresses, sending between characters and from the GM's book, who sees what,
 * Unclaimed and bouncing, reading and filing per mailbox, the GM's renames, signal, replies; registering,
 * signing in and out, aliases, corp domains and NPC inboxes given to characters (phase 2); attachments,
 * forwarding, a job accepted and an app installed from a mail (phase 3); To and CC's suggestions (phase 4);
 * the GM's templates and scheduled mail (phase 5).
 */

let gm, alice, bob, carol;

const from = (user, type, data = {}) => store._onSocket({ ...data, type }, user.id);
const settle = async () => {
  await store._enqueue(() => {});
  await store._writing;
};
const mails = () => Object.values(store.apps.zpostMail).sort((a, b) => a.ts - b.ts);
const alertsOf = id => Object.values(store.apps.alerts).filter(a => a.actorId === id);
const gmCards = () => hooks.filter(h => h.hook === "cpr-sam-agent.gmCard").map(h => h.args[0]);
const VEX = "vex.ramos@zpost.nc";
const JUNO = "juno@zpost.nc";

beforeEach(async () => {
  await store._writing;
  reset();
  gm = addUser({ id: "gm", isGM: true });
  alice = addUser({ id: "alice" });
  bob = addUser({ id: "bob" });
  carol = addUser({ id: "carol" });
  actAs(gm);
  addActor({ id: "pcA", name: "Vex Ramos", owners: ["alice"], flags: { zpost: { addresses: [VEX] } } });
  addActor({ id: "pcB", name: "Juno", owners: ["bob"], flags: { zpost: { addresses: [JUNO] } } });
  addActor({ id: "pcC", name: "Kit", owners: ["carol"] });
  game.settings.set("cpr-sam-agent", "features", { app_zpost: true });
  game.settings.set("cpr-sam-agent", "noSignal", {});
  Object.assign(store, { threads: new Map(), calls: new Map(), requests: new Map(), quests: new Map(), apps: emptyApps(), garden: emptyGarden(), loaded: true, loadFailed: false, gardenFailed: false, _written: new Map(), _writing: null });
  store._folders = store._ensureFolders();
});

test("addresses: a name, dotted, at zpost.nc; a number when taken; lists parsed and deduped", () => {
  assert.equal(defaultAddress("Vex Ramos"), VEX);
  assert.equal(defaultAddress("Vex Ramos", [VEX]), "vex.ramos2@zpost.nc");
  assert.equal(defaultAddress("???"), "choom@zpost.nc");
  assert.deepEqual(parseAddresses(" A@b.com; a@B.com, c@d.com "), ["a@b.com", "c@d.com"]);
});

test("zpost-address: a character with none gets one, once; not for someone else's character", async () => {
  from(bob, "zpost-address", { actorId: "pcC" });
  await settle();
  assert.deepEqual(addressesOf(game.actors.get("pcC")), []);
  from(carol, "zpost-address", { actorId: "pcC" });
  await settle();
  assert.deepEqual(addressesOf(game.actors.get("pcC")), ["kit@zpost.nc"]);
  from(carol, "zpost-address", { actorId: "pcC" });
  await settle();
  assert.deepEqual(addressesOf(game.actors.get("pcC")), ["kit@zpost.nc"]);
});

test("character to character: Sent for one, Inbox for the other, an alert, seen by those two only", async () => {
  from(alice, "zpost-send", { from: VEX, to: JUNO, subject: "Job", body: "Meet at the Afterlife." });
  await settle();
  const [mail] = mails();
  assert.deepEqual(mail.boxes, { [VEX]: { folder: "sent", read: true }, [JUNO]: { folder: "inbox", read: false } });
  assert.deepEqual(mail.actorIds.sort(), ["pcA", "pcB"]);
  assert.equal(boxView(mails(), VEX, "sent").length, 1);
  assert.equal(boxView(mails(), JUNO, "inbox")[0].unread, true);
  assert.equal(alertsOf("pcB").filter(a => a.kind === "mail").length, 1);
  assert.equal(alertsOf("pcA").filter(a => a.kind === "mail").length, 0);
  assert.ok(appsFor(alice, store.apps).zpostMail[mail.id] && appsFor(bob, store.apps).zpostMail[mail.id]);
  assert.equal(Object.keys(appsFor(carol, store.apps).zpostMail).length, 0);
  assert.equal(gmCards().length, 0, "mail between characters isn't the GM's");
});

test("a player can't send from another character's address", async () => {
  from(bob, "zpost-send", { from: VEX, to: JUNO, subject: "Fake", body: "x" });
  await settle();
  assert.equal(mails().length, 0);
});

test("the GM writes as the book: an address's own look, else its domain's, stamped on the mail", async () => {
  from(gm, "zpost-book", { address: "HR@Arasaka.com", name: "Arasaka HR", look: { style: "corporate", accent: "#112233", client: "Arasaka SecureMail", banner: "Confidential" } });
  from(gm, "zpost-book", { address: "@militech.com", name: "Militech", look: { style: "terminal" } });
  await settle();
  from(gm, "zpost-send", { from: "hr@arasaka.com", to: VEX, subject: "Offer", body: "Join us." });
  from(gm, "zpost-send", { from: "x@militech.com", to: VEX, subject: "Warning", body: "Back off." });
  await settle();
  const [hr, mt] = mails();
  assert.deepEqual(hr.look, { style: "corporate", accent: "#112233", client: "Arasaka SecureMail", banner: "Confidential", bannerColor: "", logo: "", dept: "", footer: "" });
  assert.equal(hr.from.name, "Arasaka HR");
  assert.equal(mt.look.style, "terminal");
  assert.equal(mt.from.name, "Militech");
  assert.deepEqual(hr.actorIds, ["pcA"]);
  from(gm, "zpost-book", { address: VEX, name: "nope" });
  from(gm, "zpost-book", { address: "@zpost.nc", name: "nope" });
  await settle();
  assert.equal(Object.keys(store.apps.zpostBook).length, 2, "a character's address and ZPost's own domain aren't the book's");
});

test("unclaimed: mail to an unknown address waits for the GM; a bounce answers the sender in the same thread", async () => {
  from(alice, "zpost-send", { from: VEX, to: "fixer@nowhere.net", subject: "Need work", body: "Anything?" });
  await settle();
  assert.equal(gmCards().length, 1, "a player wrote to the GM's side");
  assert.deepEqual(unclaimed(mails(), [VEX, JUNO], store.apps.zpostBook), [{ address: "fixer@nowhere.net", count: 1, unread: 1 }]);
  from(alice, "zpost-bounce", { address: "fixer@nowhere.net" });
  await settle();
  assert.equal(mails().length, 1, "only the GM bounces");
  from(gm, "zpost-bounce", { address: "fixer@nowhere.net" });
  await settle();
  const [sent, notice] = mails();
  assert.equal(sent.boxes["fixer@nowhere.net"].folder, "bounced");
  assert.equal(notice.from.address, MAILER_DAEMON);
  assert.equal(notice.thread, sent.thread);
  assert.equal(notice.boxes[VEX].folder, "inbox");
  assert.equal(notice.quote, "Anything?");
  assert.deepEqual(unclaimed(mails(), [VEX, JUNO], store.apps.zpostBook), []);
});

test("reading and filing change only the mailbox doing it", async () => {
  from(alice, "zpost-send", { from: VEX, to: JUNO, cc: "kit@zpost.nc", subject: "Hi", body: "x" });
  await settle();
  const [mail] = mails();
  from(alice, "zpost-read", { address: JUNO, thread: mail.thread });
  from(bob, "zpost-read", { address: JUNO, thread: mail.thread });
  from(bob, "zpost-move", { address: JUNO, thread: mail.thread, folder: "archive" });
  from(alice, "zpost-move", { address: VEX, thread: mail.thread, folder: "spam" });
  await settle();
  assert.deepEqual(mail.boxes[JUNO], { folder: "archive", read: true });
  assert.deepEqual(mail.boxes["kit@zpost.nc"], { folder: "inbox", read: false });
  assert.deepEqual(mail.boxes[VEX], { folder: "sent", read: true }, "what it sent stays in Sent");
});

test("players can't keep the book, rename or bounce; the GM's rename follows the mail", async () => {
  from(alice, "zpost-book", { address: "hr@arasaka.com", name: "x" });
  from(alice, "zpost-rename", { actorId: "pcA", address: "vex@zpost.nc" });
  await settle();
  assert.equal(Object.keys(store.apps.zpostBook).length, 0);
  assert.deepEqual(addressesOf(game.actors.get("pcA")), [VEX]);
  from(alice, "zpost-send", { from: VEX, to: JUNO, subject: "Hi", body: "x" });
  await settle();
  from(gm, "zpost-rename", { actorId: "pcA", address: JUNO });
  await settle();
  assert.deepEqual(addressesOf(game.actors.get("pcA")), [VEX], "a taken address is refused");
  from(gm, "zpost-rename", { actorId: "pcA", address: "Vex@ZPost.nc" });
  await settle();
  const [mail] = mails();
  assert.deepEqual(addressesOf(game.actors.get("pcA")), ["vex@zpost.nc"]);
  assert.equal(mail.from.address, "vex@zpost.nc");
  assert.ok(mail.boxes["vex@zpost.nc"] && !mail.boxes[VEX]);
  assert.deepEqual(mail.actorIds.sort(), ["pcA", "pcB"]);
});

test("no signal: a player's send is refused and their Agent says so; no mail alert while it's out", async () => {
  game.settings.set("cpr-sam-agent", "noSignal", { pcA: Date.now() });
  from(alice, "zpost-send", { from: VEX, to: JUNO, subject: "Hi", body: "x" });
  await settle();
  assert.equal(mails().length, 0);
  assert.ok(alertsOf("pcA").some(a => a.kind === "system"));
  from(bob, "zpost-send", { from: JUNO, to: VEX, subject: "Hi", body: "x" });
  await settle();
  assert.equal(mails().length, 1);
  assert.equal(alertsOf("pcA").filter(a => a.kind === "mail").length, 0);
});

test("replies: Re: once; reply all to the sender and the rest, never yourself; a reply joins the thread", async () => {
  assert.equal(replySubject("Job"), "Re: Job");
  assert.equal(replySubject("RE: Job"), "RE: Job");
  const mail = { from: { address: VEX }, to: [JUNO, "kit@zpost.nc"], cc: ["hr@arasaka.com", JUNO] };
  assert.deepEqual(replyAll(mail, JUNO), { to: [VEX, "kit@zpost.nc"], cc: ["hr@arasaka.com"] });
  from(alice, "zpost-send", { from: VEX, to: JUNO, subject: "Job", body: "Meet me." });
  await settle();
  const [first] = mails();
  from(bob, "zpost-send", { from: JUNO, to: VEX, subject: "Re: Job", body: "OK.", replyTo: first.id });
  await settle();
  const reply = mails()[1];
  assert.equal(reply.thread, first.thread);
  assert.equal(reply.quote, "Meet me.");
  assert.equal(boxView(mails(), VEX, "inbox")[0].count, 2);
});

test("register: a name at zpost.nc and a password, signed in at once; as many as they like; taken or other domains refused", async () => {
  from(alice, "zpost-send", { from: VEX, to: "kit@zpost.nc", subject: "Early", body: "x" });
  await settle();
  from(carol, "zpost-register", { actorId: "pcC", address: "kit@zpost.nc", password: "hunter2" });
  await settle();
  const kit = game.actors.get("pcC");
  assert.deepEqual(addressesOf(kit), ["kit@zpost.nc"]);
  assert.equal(signedInAs(kit), "kit@zpost.nc");
  assert.deepEqual(accountsOf(kit), [{ address: "kit@zpost.nc", own: true, invalid: false, password: "hunter2" }]);
  assert.deepEqual(mails()[0].actorIds.sort(), ["pcA", "pcC"], "mail sent there before is theirs now");
  from(carol, "zpost-register", { actorId: "pcC", address: "k.burner@zpost.nc", password: "x" });
  from(carol, "zpost-register", { actorId: "pcC", address: "kit@arasaka.com", password: "x" });
  from(carol, "zpost-register", { actorId: "pcC", address: JUNO, password: "x" });
  from(carol, "zpost-register", { actorId: "pcC", address: "nopass@zpost.nc", password: "" });
  from(bob, "zpost-register", { actorId: "pcC", address: "bobs@zpost.nc", password: "x" });
  await settle();
  assert.deepEqual(addressesOf(kit), ["kit@zpost.nc", "k.burner@zpost.nc"], "an alias; not another domain, a taken address, no password or someone else's character");
  assert.equal(signedInAs(kit), "k.burner@zpost.nc");
  assert.ok(alertsOf("pcC").some(a => a.kind === "system" && a.text.includes("taken")));
});

test("sign in and out: one account at a time; characters from before phase 2 are in their main address", async () => {
  const vex = game.actors.get("pcA");
  assert.equal(signedInAs(vex), VEX, "never signed in: the main address");
  from(alice, "zpost-register", { actorId: "pcA", address: "v@zpost.nc", password: "pw" });
  await settle();
  assert.equal(signedInAs(vex), "v@zpost.nc");
  from(alice, "zpost-sign-out", { actorId: "pcA" });
  await settle();
  assert.equal(signedInAs(vex), null);
  from(alice, "zpost-sign-in", { actorId: "pcA", address: "hr@arasaka.com" });
  from(bob, "zpost-sign-in", { actorId: "pcA", address: VEX });
  await settle();
  assert.equal(signedInAs(vex), null, "not an account of theirs; not their character");
  from(alice, "zpost-sign-in", { actorId: "pcA", address: VEX });
  await settle();
  assert.equal(signedInAs(vex), VEX);
});

test("the GM gives a corp domain: that character's mail from it takes the corp's look; the book's own addresses stay the book's", async () => {
  from(gm, "zpost-book", { address: "@arasaka.com", name: "Arasaka", look: { style: "corporate" } });
  from(gm, "zpost-book", { address: "hr@arasaka.com", name: "Arasaka HR" });
  await settle();
  from(gm, "zpost-register", { actorId: "pcA", address: "v.ramos@arasaka.com" });
  from(gm, "zpost-register", { actorId: "pcB", address: "hr@arasaka.com" });
  from(gm, "zpost-rename", { actorId: "pcB", address: "hr@arasaka.com" });
  await settle();
  assert.deepEqual(addressesOf(game.actors.get("pcA")), [VEX, "v.ramos@arasaka.com"]);
  assert.equal(signedInAs(game.actors.get("pcA")), VEX, "the GM adding one doesn't sign them in");
  assert.deepEqual(addressesOf(game.actors.get("pcB")), [JUNO], "an address in the book is taken");
  from(gm, "zpost-rename", { actorId: "pcB", address: "juno@arasaka.com", old: JUNO });
  await settle();
  assert.deepEqual(addressesOf(game.actors.get("pcB")), ["juno@arasaka.com"]);
  from(alice, "zpost-send", { from: "v.ramos@arasaka.com", to: "juno@arasaka.com", subject: "Memo", body: "x" });
  from(alice, "zpost-send", { from: VEX, to: "juno@arasaka.com", subject: "Personal", body: "x" });
  await settle();
  const [memo, personal] = mails();
  assert.equal(memo.look.style, "corporate");
  assert.equal(memo.from.name, "Vex Ramos");
  assert.equal(personal.look, null, "their zpost.nc mail stays plain");
  from(gm, "zpost-remove", { actorId: "pcA", address: "v.ramos@arasaka.com" });
  await settle();
  assert.deepEqual(addressesOf(game.actors.get("pcA")), [VEX]);
  assert.deepEqual(memo.actorIds, ["pcB"], "its mail isn't theirs any more");
});

test("an NPC inbox given to a character: they read and write as it, the GM hears; a changed password locks them out", async () => {
  from(gm, "zpost-book", { address: "@arasaka.com", name: "Arasaka", look: { style: "corporate" } });
  from(gm, "zpost-send", { from: "boss@arasaka.com", to: "spy@arasaka.com", subject: "Plans", body: "Secret." });
  await settle();
  const [plans] = mails();
  assert.equal(Object.keys(appsFor(alice, store.apps).zpostMail).length, 0);
  from(alice, "zpost-access", { actorId: "pcA", address: "spy@arasaka.com" });
  from(gm, "zpost-access", { actorId: "pcA", address: JUNO });
  await settle();
  assert.deepEqual(zpostFlag(game.actors.get("pcA")).access, [], "players can't, and a character's address isn't the GM's to give");
  from(gm, "zpost-access", { actorId: "pcA", address: "spy@arasaka.com" });
  await settle();
  assert.ok(appsFor(alice, store.apps).zpostMail[plans.id], "its mail is theirs to see");
  from(alice, "zpost-sign-in", { actorId: "pcA", address: "spy@arasaka.com" });
  from(alice, "zpost-read", { address: "spy@arasaka.com", thread: plans.thread });
  from(alice, "zpost-send", { from: "spy@arasaka.com", to: JUNO, subject: "Leak", body: "Look." });
  await settle();
  assert.equal(signedInAs(game.actors.get("pcA")), "spy@arasaka.com");
  assert.equal(plans.boxes["spy@arasaka.com"].read, true);
  const leak = mails()[1];
  assert.equal(leak.from.name, "Arasaka");
  assert.equal(leak.look.style, "corporate");
  assert.ok(gmCards().some(c => c.body.startsWith("Vex Ramos as spy@arasaka.com")));
  from(gm, "zpost-access", { actorId: "pcA", address: "spy@arasaka.com", invalid: true });
  await settle();
  const vex = game.actors.get("pcA");
  assert.equal(signedInAs(vex), null, "signed out");
  assert.equal(accountsOf(vex).find(a => a.address === "spy@arasaka.com").invalid, true);
  from(alice, "zpost-sign-in", { actorId: "pcA", address: "spy@arasaka.com" });
  from(alice, "zpost-send", { from: "spy@arasaka.com", to: JUNO, subject: "Again", body: "x" });
  await settle();
  assert.equal(signedInAs(vex), null, "the old password doesn't work");
  assert.equal(mails().length, 2);
  assert.ok(!appsFor(alice, store.apps).zpostMail[plans.id]);
  from(gm, "zpost-access", { actorId: "pcA", address: "spy@arasaka.com", remove: true });
  await settle();
  assert.deepEqual(zpostFlag(vex).access, []);
});

/* ---------- phase 3: attachments and forwarding ---------- */

const PAGE = { kind: "page", name: "Floor plan", html: "<p>Level 3</p>" };

async function job() {
  store.request("quest-save", { quest: { name: "Arasaka Heist", description: "Steal the chip.\nDetails later.", hidden: true } });
  await settle();
  return [...store.quests.values()][0];
}

test("attachments: players send pictures (with the photos feature); pages, jobs and apps are the GM's; at most six", async () => {
  game.settings.set("cpr-sam-agent", "features", { app_zpost: true, images: true, playerImages: true, jobs: true });
  const quest = await job();
  from(alice, "zpost-send", { from: VEX, to: JUNO, subject: "Pics", body: "x", attachments: [
    { kind: "image", src: "photos/a.webp" }, { kind: "image", src: "javascript:alert(1)" }, PAGE, { kind: "job", questId: quest.id }, { kind: "app", app: "breach" }
  ] });
  await settle();
  assert.deepEqual(mails()[0].attachments, [{ kind: "image", src: "photos/a.webp" }]);
  from(gm, "zpost-send", { from: "fixer@afterlife.nc", to: VEX, subject: "Work", body: "x", attachments: [
    PAGE, { kind: "job", questId: quest.id }, { kind: "app", app: "breach" }, { kind: "app", app: "pool" }, { kind: "app", app: "nope" }
  ] });
  await settle();
  const work = mails()[1];
  assert.deepEqual(work.attachments.map(a => a.kind), ["page", "job", "app"]);
  assert.deepEqual(work.attachments[1], { kind: "job", questId: quest.id, name: "Arasaka Heist", summary: "Steal the chip.", img: null, status: "offered" });
  assert.deepEqual(work.attachments[2], { kind: "app", app: "breach", name: "BREACH", installed: [] });
  from(gm, "zpost-send", { from: "fixer@afterlife.nc", to: VEX, subject: "Lots", body: "x", attachments: Array(9).fill(PAGE) });
  await settle();
  assert.equal(mails()[2].attachments.length, MAX_ATTACHMENTS);
  game.settings.set("cpr-sam-agent", "features", { app_zpost: true, images: true });
  from(alice, "zpost-send", { from: VEX, to: JUNO, subject: "More", body: "x", attachments: [{ kind: "image", src: "photos/b.webp" }] });
  await settle();
  assert.equal(mails()[3].attachments, undefined, "no player photos: nothing attached");
});

test("forward: Fwd: once, a thread of its own, the original quoted with its pictures and pages but not its offers", async () => {
  game.settings.set("cpr-sam-agent", "features", { app_zpost: true, images: true, jobs: true });
  const quest = await job();
  from(gm, "zpost-send", { from: "fixer@afterlife.nc", to: VEX, subject: "Work", body: "The plan.", attachments: [
    { kind: "image", src: "maps/tower.webp" }, PAGE, { kind: "job", questId: quest.id }, { kind: "app", app: "breach" }
  ] });
  await settle();
  const work = mails()[0];
  from(bob, "zpost-send", { from: JUNO, to: "x@y.com", subject: "Fwd: Work", body: "", forward: work.id });
  from(alice, "zpost-send", { from: VEX, to: JUNO, subject: forwardSubject(work.subject), body: "Look at this.", forward: work.id });
  await settle();
  const [, stray, fwd] = mails();
  assert.deepEqual([stray.attachments, stray.forwarded, stray.quote], [undefined, undefined, ""], "Juno's mailbox doesn't have it: nothing forwarded");
  assert.equal(fwd.subject, "Fwd: Work");
  assert.equal(forwardSubject("FW: Work"), "FW: Work");
  assert.notEqual(fwd.thread, work.thread);
  assert.equal(fwd.quote, "The plan.");
  assert.deepEqual(fwd.forwarded, { from: { address: "fixer@afterlife.nc", name: "fixer@afterlife.nc" }, to: [VEX], subject: "Work", time: work.time, date: work.date });
  assert.deepEqual(fwd.attachments, [{ kind: "image", src: "maps/tower.webp" }, PAGE]);
  assert.ok(appsFor(bob, store.apps).zpostMail[fwd.id]);
});

test("a job in a mail: a recipient accepts it once and it starts; the sender, others and the GM can't answer it", async () => {
  game.settings.set("cpr-sam-agent", "features", { app_zpost: true, jobs: true });
  const quest = await job();
  from(gm, "zpost-send", { from: "fixer@afterlife.nc", to: VEX, cc: JUNO, subject: "Work", body: "x", attachments: [{ kind: "job", questId: quest.id }] });
  await settle();
  const mail = mails()[0];
  from(carol, "zpost-job", { id: mail.id, index: 0, address: VEX, accept: true });
  from(gm, "zpost-job", { id: mail.id, index: 0, address: VEX, accept: true });
  await settle();
  assert.equal(mail.attachments[0].status, "offered");
  from(bob, "zpost-job", { id: mail.id, index: 0, address: JUNO, accept: true });
  from(alice, "zpost-job", { id: mail.id, index: 0, address: VEX, accept: false });
  await settle();
  assert.deepEqual([mail.attachments[0].status, mail.attachments[0].by], ["accepted", "Juno"]);
  assert.deepEqual([quest.hidden, quest.status], [false, "active"]);
  assert.ok(gmCards().some(c => c.body === 'Juno accepted the job "Arasaka Heist"'));
});

test("an app package in a mail: each recipient character installs it once, for free; nobody else", async () => {
  game.settings.set("cpr-sam-agent", "features", { app_zpost: true, app_pool: true });
  from(gm, "zpost-send", { from: "fixer@afterlife.nc", to: VEX, subject: "Tools", body: "x", attachments: [{ kind: "app", app: "breach" }] });
  await settle();
  const [mail] = mails();
  from(bob, "zpost-pkg", { id: mail.id, index: 0, address: JUNO });
  from(alice, "zpost-pkg", { id: mail.id, index: 0, address: VEX });
  from(alice, "zpost-pkg", { id: mail.id, index: 0, address: VEX });
  await settle();
  assert.deepEqual(mail.attachments[0].installed, ["pcA"]);
  assert.ok(isInstalled(store.apps.installs, "pcA", "breach"));
  assert.equal(store.apps.installs.pcA.breach.source, "sideload");
  assert.ok(!isInstalled(store.apps.installs, "pcB", "breach"));
});

test("suggestions: who a mailbox mailed with, latest first; matches on address or name, starts first; picking one", () => {
  const rows = [
    { ts: 1, from: { address: VEX }, to: ["a@b.com"], cc: ["c@d.com"], boxes: { [VEX]: {} } },
    { ts: 2, from: { address: "e@f.com" }, to: [VEX], boxes: { [VEX]: {} } },
    { ts: 3, from: { address: MAILER_DAEMON }, to: [VEX], boxes: { [VEX]: {} } },
    { ts: 4, from: { address: "x@y.com" }, to: [JUNO], boxes: { [JUNO]: {} } }
  ];
  assert.deepEqual(correspondents(rows, [VEX]), ["e@f.com", "a@b.com", "c@d.com"]);
  const people = [
    { address: "rogue@afterlife.nc", name: "Rogue" },
    { address: "fixer@nc.net", name: "Big Rogue" },
    { address: "rogue@afterlife.nc", name: "Again" },
    { address: "kit@zpost.nc", name: "Kit" }
  ];
  // "Big Rogue" contains it; "Rogue" starts with it and comes first; a duplicate address once.
  assert.deepEqual(suggest("ro", [...people].reverse()).map(c => c.name), ["Again", "Big Rogue"]);
  assert.deepEqual(suggest("ro", people).map(c => c.address), ["rogue@afterlife.nc", "fixer@nc.net"]);
  // Only the part after the last comma; not what's listed already; nothing for an empty part.
  assert.deepEqual(suggest("rogue@afterlife.nc, k", people).map(c => c.address), ["kit@zpost.nc"]);
  assert.deepEqual(suggest("rogue@afterlife.nc, ro", people).map(c => c.address), ["fixer@nc.net"]);
  assert.deepEqual(suggest("kit@zpost.nc, ", people), []);
  assert.equal(suggest("o", Array.from({ length: 10 }, (_, i) => ({ address: `o${i}@x.com`, name: "" }))).length, MAX_SUGGESTIONS);
  assert.equal(pick("a@b.com,  ro", "rogue@afterlife.nc"), "a@b.com, rogue@afterlife.nc, ");
  assert.equal(pick("", "kit@zpost.nc"), "kit@zpost.nc, ");
});

test("templates: the GM's alone; a name and a From needed; the same name replaces; delete", async () => {
  assert.equal(cleanTemplate({ name: "x", from: "nope" }), null);
  assert.equal(cleanTemplate({ name: " ", from: "hr@arasaka.com" }), null);
  assert.deepEqual(cleanTemplate({ name: "Offer", from: "HR@Arasaka.com", attachments: [PAGE, { kind: "image", src: 3 }, { kind: "nope" }] }),
    { name: "Offer", from: "hr@arasaka.com", subject: "", body: "", attachments: [PAGE] });

  from(alice, "zpost-template", { name: "Mine", from: VEX, subject: "x" });
  await settle();
  assert.deepEqual(store.apps.zpostTemplates ?? {}, {}, "players can't");
  from(gm, "zpost-template", { name: "Offer", from: "hr@arasaka.com", subject: "Your offer", body: "Welcome.", attachments: [PAGE] });
  from(gm, "zpost-template", { name: "Bill", from: "billing@ncpd.nc", subject: "Fine" });
  await settle();
  from(gm, "zpost-template", { name: "offer", from: "hr@arasaka.com", subject: "Your new offer", body: "Welcome." });
  await settle();
  const list = Object.values(store.apps.zpostTemplates);
  assert.deepEqual(list.map(t => [t.name, t.subject]).sort(), [["Bill", "Fine"], ["offer", "Your new offer"]], "same name, case aside: replaced");
  const bill = list.find(t => t.name === "Bill");
  from(alice, "zpost-template-delete", { id: bill.id });
  await settle();
  assert.ok(store.apps.zpostTemplates[bill.id], "players can't delete");
  from(gm, "zpost-template-delete", { id: bill.id });
  await settle();
  assert.deepEqual(Object.values(store.apps.zpostTemplates).map(t => t.name), ["offer"]);
});

test("scheduled mail: the GM's waits, then goes out when the world clock passes it, Communications off or not", async () => {
  game.settings.set("cpr-sam-agent", "features", { app_zpost: true, comms: false });
  const request = { type: "zpost-send", from: "fixer@afterlife.nc", to: [VEX], cc: [], subject: "Tonight", body: "Midnight.", attachments: [] };
  from(alice, "schedule-text", { at: 0, unit: "world", request: { ...request, from: VEX, to: [JUNO] } });
  store.request("schedule-text", { at: 3600, unit: "world", request });
  await settle();
  assert.equal(store.scheduled.size, 1, "players can't schedule");
  await store._enqueue(() => store._tick({ world: true }));
  await settle();
  assert.equal(mails().length, 0, "not yet");

  game.time.worldTime = 3600;
  await store._enqueue(() => store._tick({ world: true }));
  await settle();
  assert.deepEqual(mails().map(m => [m.from.address, m.to, m.subject]), [["fixer@afterlife.nc", [VEX], "Tonight"]]);
  assert.equal(store.scheduled.size, 0);
  assert.ok(alertsOf("pcA").some(a => a.kind === "mail"));
});

test("the GM's flavour recipients: To or CC an address nobody has gets no box and never waits in Unclaimed; a reply to it does", async () => {
  from(gm, "zpost-book", { address: "hr@arasaka.com", name: "Arasaka HR" });
  await from(gm, "zpost-access", { actorId: "pcB", address: "mole@biotechnica.com" });
  await settle();
  from(gm, "zpost-send", { from: "hr@arasaka.com", to: VEX, cc: "ceo@nowhere.corp", subject: "Offer", body: "Join us." });
  from(gm, "zpost-send", { from: "hr@arasaka.com", to: "ghost@void.net", subject: "Memo", body: "Shred it." });
  from(gm, "zpost-send", { from: "hr@arasaka.com", to: "mole@biotechnica.com", subject: "Hi", body: "A given inbox keeps its box." });
  await settle();
  const [offer, memo, given] = mails();
  assert.deepEqual(offer.cc, ["ceo@nowhere.corp"], "the mail still shows it");
  assert.deepEqual(Object.keys(offer.boxes).sort(), ["hr@arasaka.com", VEX]);
  assert.deepEqual(Object.keys(memo.boxes), ["hr@arasaka.com"], "only the sender's Sent");
  assert.equal(given.boxes["mole@biotechnica.com"].folder, "inbox");
  const waiting = unclaimed(mails(), [VEX, JUNO], store.apps.zpostBook).map(u => u.address);
  assert.ok(!waiting.includes("ceo@nowhere.corp") && !waiting.includes("ghost@void.net"));
  // A player's reply all reaches it: now the GM hears of it, and the GM's next mail there keeps its box.
  from(alice, "zpost-send", { from: VEX, ...replyAll(offer, VEX), subject: "Re: Offer", body: "Who's the CEO?", replyTo: offer.id });
  await settle();
  assert.equal(gmCards().length, 1);
  assert.ok(mails()[3].boxes["ceo@nowhere.corp"]);
  from(gm, "zpost-send", { from: "hr@arasaka.com", to: "ceo@nowhere.corp", subject: "Fwd", body: "See below." });
  await settle();
  assert.ok(mails()[4].boxes["ceo@nowhere.corp"]);
});

test("a body's Markdown: blocks, inline marks, links, and no HTML gets through", () => {
  assert.equal(mailHtml(""), "");
  assert.equal(mailHtml("Hi choom,\nmeet me.\n\nV"), "<p>Hi choom,<br>meet me.</p><p>V</p>");
  assert.equal(mailHtml("**bold** *it* _it_ ~~gone~~ `x < y`"), "<p><strong>bold</strong> <em>it</em> <em>it</em> <s>gone</s> <code>x &#60; y</code></p>");
  assert.equal(mailHtml("# Title\n### Small"), "<h3>Title</h3><h5>Small</h5>");
  assert.equal(mailHtml("- one\n- **two**\n\n1. a\n2. b"), "<ul><li>one</li><li><strong>two</strong></li></ul><ol><li>a</li><li>b</li></ol>");
  assert.equal(mailHtml("> said\n> more\n\nok"), "<blockquote><p>said<br>more</p></blockquote><p>ok</p>");
  assert.equal(mailHtml("a\n---\nb"), "<p>a</p><hr><p>b</p>");
  assert.equal(mailHtml("```\n<b>*raw*</b>\n```"), "<pre><code>&#60;b&#62;*raw*&#60;/b&#62;</code></pre>");
  assert.equal(mailHtml("[Arasaka](https://arasaka.com/a_b_c) [`id`](https://x.nc)"),
    '<p><a href="https://arasaka.com/a_b_c" target="_blank" rel="noopener noreferrer">Arasaka</a> <a href="https://x.nc" target="_blank" rel="noopener noreferrer"><code>id</code></a></p>');
  // Only http(s) and mailto links; typed HTML is shown as text.
  assert.equal(mailHtml("[x](javascript:alert(1))"), "<p>[x](javascript:alert(1))</p>");
  assert.equal(mailHtml('<img src=x onerror="alert(1)">'), "<p>&#60;img src&#61;x onerror&#61;&#34;alert(1)&#34;&#62;</p>");
  assert.equal(mailHtml('[a](https://x.nc/"onmouseover=1)'), '<p><a href="https://x.nc/&#34;onmouseover&#61;1" target="_blank" rel="noopener noreferrer">a</a></p>');
  // Not emphasis: lone stars, snake_case.
  assert.equal(mailHtml("2 * 3 * 4 vex_ramos_jr"), "<p>2 * 3 * 4 vex_ramos_jr</p>");
  assert.equal(plainText("# Hi\n- **Urgent:** see [this](https://x.nc), vex_ramos"), "Hi\nUrgent: see this, vex_ramos");
});

test("a body's | tables |: a header row, each column's alignment, inline Markdown in cells; no rule row, no table", () => {
  assert.equal(mailHtml("Costs:\n| Item | Cost |\n|:---|---:|\n| **Chrome** | 500 |\n| <b> | 6 | extra |\nDone"),
    "<p>Costs:</p><table><thead><tr><th style=\"text-align: left\">Item</th><th style=\"text-align: right\">Cost</th></tr></thead>"
    + "<tbody><tr><td style=\"text-align: left\"><strong>Chrome</strong></td><td style=\"text-align: right\">500</td></tr>"
    + "<tr><td style=\"text-align: left\">&#60;b&#62;</td><td style=\"text-align: right\">6</td></tr></tbody></table><p>Done</p>");
  assert.equal(mailHtml("|a|b|\n|---|:-:|"), "<table><thead><tr><th>a</th><th style=\"text-align: center\">b</th></tr></thead></table>");
  // A line that starts with | but has no rule row under it is text.
  assert.equal(mailHtml("| not a table\nline"), "<p>| not a table<br>line</p>");
  assert.equal(plainText("| Item | Cost |\n|---|---|\n| A | 5 |"), "Item · Cost\n\nA · 5");
});

test("a body's pictures: ![alt](src) from the web or the server, nothing else, and their alt text without them", () => {
  const img = (src, alt) => `<img class="agent-zp-inline-image" src="${src}" alt="${alt}" data-action="open-photo" data-src="${src}">`;
  assert.equal(mailHtml("Look: ![the tower](maps/tower.webp)"), `<p>Look: ${img("maps/tower.webp", "the tower")}</p>`);
  assert.equal(mailHtml("![](https://x.nc/a_b.png) **hi**"), `<p>${img("https://x.nc/a_b.png", "")} <strong>hi</strong></p>`);
  // Not a picture: another scheme, a quote in the alt escaped, a code span left alone.
  assert.equal(mailHtml("![x](javascript:alert(1))"), "<p>![x](javascript:alert(1))</p>");
  assert.equal(mailHtml("![x](data:image/png;base64,AA)"), "<p>![x](data:image/png;base64,AA)</p>");
  assert.equal(mailHtml('![a"b](p.png)'), `<p>${img("p.png", "a&#34;b")}</p>`);
  assert.equal(mailHtml("`![a](p.png)`"), "<p><code>![a](p.png)</code></p>");
  assert.equal(stripImages("See ![the tower](maps/tower.webp) and [a link](https://x.nc)"), "See the tower and [a link](https://x.nc)");
  assert.equal(plainText("![tower](t.webp) [link](https://x.nc)"), "tower link");
});

test("a player without picture rights sends ![pictures](…) as their alt text", async () => {
  game.settings.set("cpr-sam-agent", "features", { app_zpost: true, images: true });
  from(alice, "zpost-send", { from: VEX, to: JUNO, subject: "Pic", body: "Here: ![the tower](maps/tower.webp)" });
  from(gm, "zpost-send", { from: "fixer@afterlife.nc", to: VEX, subject: "Pic", body: "Here: ![the tower](maps/tower.webp)" });
  await settle();
  assert.equal(mails()[0].body, "Here: the tower");
  assert.equal(mails()[1].body, "Here: ![the tower](maps/tower.webp)");
  game.settings.set("cpr-sam-agent", "features", { app_zpost: true, images: true, playerImages: true });
  from(alice, "zpost-send", { from: VEX, to: JUNO, subject: "Pic", body: "![t](maps/t.webp)" });
  await settle();
  assert.equal(mails()[2].body, "![t](maps/t.webp)");
});

test("the list's snippet drops the Markdown marks", () => {
  const rows = { m1: { id: "m1", thread: "m1", ts: 1, from: { address: VEX }, to: [JUNO], cc: [], subject: "Job", body: "**Tonight**, the _docks_.", boxes: { [JUNO]: { folder: "inbox", read: false } } } };
  assert.equal(boxView(Object.values(rows), JUNO, "inbox", a => a)[0].snippet, "Tonight, the docks.");
});

test("the GM's Accounts / Address book search: every word typed, in any of the texts, case aside", () => {
  assert.equal(findMatch("", "Vex Ramos", VEX), true);
  assert.equal(findMatch("  ", "Vex Ramos"), true);
  assert.equal(findMatch("vex zpost", "Vex Ramos", VEX), true);
  assert.equal(findMatch("RAMOS", "Vex Ramos"), true);
  assert.equal(findMatch("vex arasaka", "Vex Ramos", VEX), false);
  assert.equal(findMatch("legal", undefined, "legal@arasaka.com"), true);
});

test("share to chat: the whole thread as the mailbox holds it, public, as its character; no quotes; others' mailboxes refused", async () => {
  globalThis.ChatMessage = { created: [], async create(data) { this.created.push(data); } };
  from(alice, "zpost-send", { from: VEX, to: JUNO, subject: "Job <b>", body: "Meet *me*." });
  await settle();
  const [first] = mails();
  from(bob, "zpost-send", { from: JUNO, to: VEX, subject: "Re: Job <b>", body: "OK.", replyTo: first.id });
  await settle();
  game.settings.set("cpr-sam-agent", "noSignal", { pcA: Date.now() + 1 });
  await new Promise(r => setTimeout(r, 5));
  from(bob, "zpost-send", { from: JUNO, to: VEX, subject: "Re: Job <b>", body: "Late news.", replyTo: first.id });
  await settle();
  assert.equal(mails().length, 3);

  from(carol, "zpost-share", { address: VEX, thread: first.thread });
  from(alice, "zpost-share", { address: VEX, thread: "nope" });
  await settle();
  assert.equal(ChatMessage.created.length, 0, "not her mailbox; no such thread");

  from(alice, "zpost-share", { address: VEX, thread: first.thread });
  await settle();
  const [card] = ChatMessage.created;
  const { html, ...shared } = card.flags["cpr-sam-agent"].sharedMail;
  assert.equal(card.speaker.alias, "Vex Ramos");
  assert.equal(card.whisper, undefined, "public");
  assert.deepEqual(shared, { thread: first.thread, address: VEX, userId: "alice", subject: "Job <b>" });
  // The chat card: the head, who wrote, and the button; the thread itself is the window's (client.js).
  assert.match(card.content, /data-look="plain"/);
  assert.match(card.content, /2 mails · from Vex Ramos's ZPost/);
  assert.match(card.content, /Vex Ramos, Juno · /);
  assert.match(card.content, /data-zp-shared/);
  assert.doesNotMatch(card.content, /Meet/);
  assert.match(html, /agent-zp-chat-page/);
  for (const text of [card.content, html]) {
    assert.match(text, /Job &#60;b&#62;/);
    assert.doesNotMatch(text, /<b>Job|Job <b>/, "escaped");
  }
  assert.match(html, /Meet <em>me<\/em>\./);
  assert.equal(html.match(/Meet/g).length, 1, "the reply's quote left out");
  assert.match(html, /OK\./);
  assert.doesNotMatch(html, /Late news/, "after the signal went, not on her Agent");
  assert.match(html, /To: Juno/);

  from(gm, "zpost-share", { address: JUNO, thread: first.thread });
  await settle();
  assert.equal(ChatMessage.created[1].speaker.alias, "Juno");
  assert.match(ChatMessage.created[1].content, /3 mails · from Juno's ZPost/);
  assert.match(ChatMessage.created[1].flags["cpr-sam-agent"].sharedMail.html, /Late news/);
});
