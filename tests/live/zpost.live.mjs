/*
 * ZPost (apps/zpost/): the player registers (or is signed in to) an address, writes to a corp in the GM's
 * address book (its body in Markdown), it lands in their Sent; the GM picks that corp's mailbox and the thread
 * shows in its look, the Markdown rendered and typed HTML as text.
 * Then: an alias registered, sign out and back in, an inbox the GM gave them and a changed password.
 * And phase 3: the GM's mail with a picture, a journal page, a job and an app package; the player accepts the
 * job, installs the app, reads the page and forwards the mail, which carries the picture and the page only.
 * Phase 4: the player gives a contact an email on its card and mails it from there; To suggests it as they
 * type, and the GM's To suggests that contact (writing as the character) and the character's address.
 * Phase 5: the GM saves a mail as a template, starts one from it, schedules it (listed, then cancelled), and a
 * scheduled mail reaches the player when the clock gets there.
 * The layout: the phone on its side with folders, list and reading pane; one pane at a time when narrow; a draft
 * with words in it asks before another mail replaces it.
 * The book entry, aliases, given inboxes and mail stay (lane-tagged, like the suite's other data).
 */

import { check, same, test } from "./lib.mjs";

test("ZPost: register or sign in, mail to a book corp, Sent, the GM reads it in the corp's look", async ({ gm, pl, pc, tag }) => {
  const corp = `${tag.toLowerCase().replace(/[^a-z0-9]+/g, "")}corp.test`;
  const hr = `hr@${corp}`;
  const subject = `${tag} application`;
  await gm.run(async a => {
    if (!api.feature("app_zpost")) await api.setFeature("app_zpost", true);
    if (api.pool?.on() && !api.pool.has(a.pc.id, "zpost")) await api.pool.grant({ actor: a.pc.id, app: "zpost" });
    // Written mixed case: the book keeps it lowercased.
    store.request("zpost-book", { address: a.hr.toUpperCase(), name: "Corp HR", look: { style: "corporate", client: "Corp SecureMail", banner: "Confidential" } });
    await until(() => Object.values(store.apps.zpostBook ?? {}).some(e => e.address === a.hr), "the book entry");
  }, { pc, hr });

  const sent = await pl.run(async a => {
    await go("zpost");
    // The first time, the register screen (a name from the character's); signed out, the sign-in screen.
    await until(() => el('[data-action="zp-register"], [data-action="zp-sign-in"], .agent-zp-head'), "ZPost's first screen");
    if (el('[data-action="zp-register"]')) {
      await fill('[data-zp-reg="password"]', "pw");
      await tap('[data-action="zp-register"]');
    } else if (el('[data-action="zp-sign-in"]')) await tap('[data-action="zp-sign-in"]');
    const address = await until(() => text(".agent-zp-head .agent-zp-address"), "the address on screen");
    await tap('[data-action="zp-compose"]');
    await fill('[data-zp="to"]', a.hr);
    await fill('[data-zp="subject"]', a.subject);
    await fill('[data-zp="body"]', "**Hire** me.\n- fast\n<b>x</b>");
    await tap('[data-action="zp-send"]');
    await until(() => els(".agent-zp-item").some(i => i.textContent.includes(a.subject)), "the mail in Sent");
    return { address, active: el(".agent-zp-folders .agent-zp-folder.active")?.dataset.folder };
  }, { pc, hr, subject });
  check(/@zpost\.nc$/.test(sent.address), `the character's address is at zpost.nc (${sent.address})`);
  same(sent.active, "sent", "after sending, the Sent folder");

  const seen = await gm.run(async a => {
    await go("zpost");
    await choose("zpostBox", a.hr);
    const item = await until(() => els(".agent-zp-item").find(i => i.textContent.includes(a.subject)), "the mail in the corp's inbox");
    hit(item);
    const thread = await until(() => el(".agent-zp-thread"), "the thread");
    const body = el(".agent-zp-card .agent-zp-body");
    return {
      look: thread.dataset.look, client: el(".agent-zp-client-name")?.textContent, from: el(".agent-zp-card .agent-zp-address")?.textContent,
      body: { strong: body?.querySelector("p strong")?.textContent, item: body?.querySelector("ul li")?.textContent, typed: !!body?.querySelector("b"), text: body?.textContent }
    };
  }, { hr, subject });
  same(seen.look, "plain", "a character's mail is plain ZPost, whoever reads it");
  same(seen.client, "ZPost", "with ZPost's own header");
  same(seen.from, sent.address, "from the character's address");
  same(seen.body.strong, "Hire", "the body's Markdown: **bold**");
  same(seen.body.item, "fast", "and a list");
  check(!seen.body.typed && seen.body.text.includes("<b>x</b>"), `typed HTML shows as text (${seen.body.text})`);

  const reply = await gm.run(async a => {
    await tap('[data-action="zp-reply"][data-all="false"]');
    await fill('[data-zp="body"]', "Report Monday.");
    await tap('[data-action="zp-send"]');
    const thread = await until(() => el(".agent-zp-thread") && els(".agent-zp-card").length === 2 && el(".agent-zp-thread"), "the reply in the thread");
    return { look: thread.dataset.look, client: el(".agent-zp-client-name")?.textContent };
  }, { hr });
  same(reply.look, "corporate", "once the corp answers, the thread takes its look");
  same(reply.client, "Corp SecureMail", "and its client name");
});

test("ZPost: an alias registered, sign out and in; a given inbox stops working when the GM changes its password", async ({ gm, pl, pc, tag }) => {
  const local = `${tag.toLowerCase().replace(/[^a-z0-9]+/g, "")}.alias${Date.now() % 100000}`;
  const npc = `${local}@npc.test`;
  const subject = `${tag} orders`;

  const reg = await pl.run(async a => {
    await go("zpost");
    await until(() => el('[data-action="zp-sign-in"], .agent-zp-head'), "ZPost's first screen");
    if (el('[data-action="zp-sign-in"]')) await tap('[data-action="zp-sign-in"]');
    const main = await until(() => text(".agent-zp-head .agent-zp-address"), "signed in");
    await tap('[data-action="zp-sign-out"]');
    await until(() => el('[data-action="zp-sign-in"]'), "the sign-in screen");
    const box = el('.agent-zp-sign input[type="password"]');
    const password = { filled: !!box?.value, readonly: !!box?.readOnly };
    await tap('[data-action="zp-register-open"]');
    const note = text(".agent-zp-sign-note");
    await fill('[data-zp-reg="name"]', a.local);
    await fill('[data-zp-reg="password"]', "not-a-real-one");
    await tap('[data-action="zp-register"]');
    const head = await until(() => text(".agent-zp-head .agent-zp-address") === `${a.local}@zpost.nc` && text(".agent-zp-head .agent-zp-address"), "signed in to the alias");
    return { main, password, note, head };
  }, { local });
  same(reg.password, { filled: true, readonly: true }, "the sign-in password fills itself in, hidden");
  same(reg.note, "Your password is not encrypted. Don't use an actual password.", "the register screen's warning");
  same(reg.head, `${local}@zpost.nc`, "registering signs them in to the new address");

  await gm.run(async a => {
    store.request("zpost-access", { actorId: a.pc.id, address: a.npc });
    store.request("zpost-send", { from: `boss@npc.test`, to: [a.npc], subject: a.subject, body: "Burn it." });
    await until(() => game.actors.get(a.pc.id).getFlag(MODULE, "zpost")?.access?.some(g => g.address === a.npc), "the given inbox");
  }, { pc, npc, subject });

  const hacked = await pl.run(async a => {
    await tap('[data-action="zp-sign-out"]');
    await choose("zpostAccount", a.npc);
    await tap('[data-action="zp-sign-in"]');
    await until(() => text(".agent-zp-head .agent-zp-address") === a.npc, "signed in to the given inbox");
    return !!(await until(() => els(".agent-zp-item").find(i => i.textContent.includes(a.subject)), "its mail"));
  }, { npc, subject });
  check(hacked, "the given inbox's mail shows");

  const gmView = await gm.run(async a => {
    store.request("zpost-access", { actorId: a.pc.id, address: a.npc, invalid: true });
    await go("zpost");
    // The GM's views are links under the folders only, not options of the Mailbox dropdown.
    const inDropdown = els('.agent-dropdown-option[data-name="zpostBox"]').some(o => ["~unclaimed", "~scheduled", "~templates", "~accounts", "~book"].includes(o.dataset.value));
    await tap('.agent-zp-views [data-value="~accounts"]');
    const row = await until(() => els(".agent-zp-given.invalid").find(r => r.textContent.includes(a.npc)), "the locked inbox in Accounts");
    const label = el('.agent-dropdown[data-name="zpostBox"] .agent-dropdown-label')?.textContent;
    return { changed: row.textContent.includes("password changed"), inDropdown, label };
  }, { pc, npc });
  check(gmView.changed, "the GM's Accounts view shows the changed password");
  check(!gmView.inDropdown, "the Mailbox dropdown doesn't list the GM's views");
  same(gmView.label, "Pick a mailbox…", "on a view, the Mailbox dropdown names no mailbox");

  const locked = await pl.run(async a => {
    await until(() => el('[data-action="zp-sign-in"]'), "signed out when the password changed");
    await choose("zpostAccount", a.npc);
    await tap('[data-action="zp-sign-in"]');
    const error = await until(() => text(".agent-zp-sign-error"), "the error");
    await choose("zpostAccount", a.main);
    await tap('[data-action="zp-sign-in"]');
    const back = await until(() => text(".agent-zp-head .agent-zp-address") === a.main && a.main, "back in the main address");
    return { error, back };
  }, { npc, main: reg.main });
  same(locked.error, "Invalid password.", "a changed password refuses the sign-in");
  same(locked.back, reg.main, "and they sign in to their own again");
});

test("ZPost: a mail with a picture, a page, a job and an app; accept, install, read, forward", async ({ gm, pl, pc, prefix, tag }) => {
  const corp = `${tag.toLowerCase().replace(/[^a-z0-9]+/g, "")}corp.test`;
  const hr = `hr@${corp}`;
  const subject = `${tag} briefing`;
  const name = `${prefix}Job ${tag}`;

  const me = await pl.run(async () => {
    await go("zpost");
    await until(() => el('[data-action="zp-sign-in"], [data-action="zp-register"], .agent-zp-head'), "ZPost's first screen");
    if (el('[data-action="zp-register"]')) {
      await fill('[data-zp-reg="password"]', "pw");
      await tap('[data-action="zp-register"]');
    } else if (el('[data-action="zp-sign-in"]')) await tap('[data-action="zp-sign-in"]');
    return until(() => text(".agent-zp-head .agent-zp-address"), "the address on screen");
  });

  const sent = await gm.run(async a => {
    if (!api.feature("jobs")) await api.setFeature("jobs", true);
    const questId = await api.jobs.save({ name: a.name, description: "Get the floor plan.", hidden: true });
    // An app the character doesn't have, to install from the mail (none with the App Store off: every app is on).
    const rows = store.apps.installs?.[a.pc.id] ?? {};
    const app = api.pool.on() ? (await appsOn()).find(id => !["pool", "zpost"].includes(id) && !api.pool.has(a.pc.id, id) && !rows[id]?.revoked) : null;
    const attachments = [
      { kind: "image", src: "icons/svg/mystery-man.svg" },
      { kind: "page", name: "Floor plan", html: "<h2>Level 3</h2><p>Vault behind the lobby.</p>" },
      { kind: "job", questId },
      ...(app ? [{ kind: "app", app }] : [])
    ];
    store.request("zpost-send", { from: a.hr, to: [a.me], subject: a.subject, body: "Read the attachments.", attachments });
    await until(() => Object.values(store.apps.zpostMail ?? {}).some(m => m.subject === a.subject), "the mail");
    return { questId, app };
  }, { pc, hr, me, subject, name });

  const read = await pl.run(async a => {
    await go("zpost");
    await tap('[data-action="zp-folder"][data-folder="inbox"]');
    const item = await until(() => els(".agent-zp-item").find(i => i.textContent.includes(a.subject)), "the mail in the inbox");
    const clip = !!item.querySelector(".fa-paperclip");
    hit(item);
    await until(() => el(".agent-zp-attachments"), "the attachments");
    const image = !!el('.agent-zp-image[data-action="open-photo"]');
    await tap('[data-action="zp-page"]');
    await until(() => el(".agent-zp-page-body"), "the page, opened");
    const page = [text(".agent-zp-page-body h2"), text(".agent-zp-page-body p")];
    await tap('[data-action="zp-job"][data-accept="true"]');
    await until(() => el(".agent-zp-job.accepted"), "the job card says Accepted");
    const job = await until(() => store.visibleQuests().find(q => q.id === a.questId), "the job on the phone");
    let installed = null;
    if (a.app) {
      await tap('[data-action="zp-pkg"]');
      await until(() => el(".agent-zp-pkg.installed"), "the package says Installed");
      installed = await until(() => api.pool.has(game.user.character.id, a.app), "the app installed");
    }
    await tap('[data-action="zp-forward"]');
    const chips = els(".agent-zp-chip").map(c => c.textContent.trim());
    const title = text(".agent-zp-compose .agent-zp-title") || "";
    await fill('[data-zp="to"]', a.hr);
    await tap('[data-action="zp-send"]');
    await until(() => els(".agent-zp-item").some(i => i.textContent.includes(`Fwd: ${a.subject}`)), "the forward in Sent");
    return { clip, image, page, status: job.status, installed, chips, title };
  }, { hr, subject, questId: sent.questId, app: sent.app });
  check(read.clip, "a paperclip on the mail in the list");
  check(read.image, "the picture opens in a popout");
  same(read.page, ["Level 3", "Vault behind the lobby."], "the journal page opens in the mail, as HTML");
  same(read.status, "active", "accepting starts the job");
  if (sent.app) same(read.installed, true, `the package installs ${sent.app}`);
  same(read.title, "Forward", "Forward opens the compose screen as a forward");
  same(read.chips, ["Picture", "Floor plan"], "a forward carries the picture and the page, not the job or the app");

  const fwd = await gm.run(a => {
    const m = Object.values(store.apps.zpostMail ?? {}).find(m => m.subject === `Fwd: ${a.subject}`);
    return { kinds: m?.attachments?.map(x => x.kind), from: m?.forwarded?.from.address, quote: m?.quote };
  }, { subject });
  same(fwd, { kinds: ["image", "page"], from: hr, quote: "Read the attachments." }, "the GM gets the forward with its header and quote");
});

test("ZPost: a contact's email on its card, Mail from there; To suggests it, the GM's too", async ({ gm, pl, pc, prefix, tag }) => {
  const name = `${prefix}Fixer ${tag}`;
  const email = `fixer.${tag.toLowerCase().replace(/[^a-z0-9]+/g, "")}@npc.test`;
  await gm.run(async a => {
    if (!api.feature("app_zpost")) await api.setFeature("app_zpost", true);
    if (api.pool?.on() && !api.pool.has(a.pc.id, "zpost")) await api.pool.grant({ actor: a.pc.id, app: "zpost" });
    const actor = game.actors.get(a.pc.id);
    const contacts = (actor.getFlag(MODULE, "contacts") ?? []).filter(c => c.name !== a.name);
    await actor.setFlag(MODULE, "contacts", [...contacts, { name: a.name, img: "icons/svg/mystery-man.svg" }]);
  }, { pc, name });

  const mine = await pl.run(async a => {
    await go("zpost");
    await until(() => el('[data-action="zp-sign-in"], [data-action="zp-register"], .agent-zp-head'), "ZPost's first screen");
    if (el('[data-action="zp-register"]')) {
      await fill('[data-zp-reg="password"]', "pw");
      await tap('[data-action="zp-register"]');
    } else if (el('[data-action="zp-sign-in"]')) await tap('[data-action="zp-sign-in"]');
    const me = await until(() => text(".agent-zp-head .agent-zp-address"), "the address on screen");
    await go("contacts");
    await tap(`[data-action="open-contact"][data-contact="${a.name}"]`);
    // Written mixed case: kept lowercased.
    await fill("input[name=contactEmail]", a.email.toUpperCase());
    el("input[name=contactEmail]").blur(); // (the phone holds its redraws while a field is being typed in)
    const stored = await until(() => (game.actors.get(a.pc.id).getFlag(MODULE, "contacts") ?? []).find(c => c.name === a.name)?.email, "the email on the contact");
    await tap('[data-action="card-mail"]');
    const to = await until(() => el('[data-zp="to"]')?.value, "the compose screen");
    const from = text(".agent-zp-compose .agent-zp-address");
    // Typed again, in part: suggested, by the name on the phone; a pick fills it in.
    await fill('[data-zp="to"]', "fixer.");
    const shown = await until(() => text(`[data-action="zp-suggest"][data-address="${a.email}"]`), "the suggestion");
    await tap(`[data-action="zp-suggest"][data-address="${a.email}"]`);
    const picked = el('[data-zp="to"]');
    const after = { value: picked.value, focused: document.activeElement === picked, left: els(".agent-zp-suggest").length };
    await tap('[data-action="zp-back"]');
    return { me, stored, to, from, shown, after };
  }, { pc, name, email });
  same(mine.stored, email, "the card keeps the contact's email");
  same(mine.to, `${email}, `, "Mail on the card opens a mail to it");
  same(mine.from, mine.me, "from the address they're signed in to");
  check(mine.shown?.includes(name), `the suggestion carries the contact's name (${mine.shown})`);
  same(mine.after, { value: `${email}, `, focused: true, left: 0 }, "a pick fills To, keeps typing there and closes the list");

  const gmSide = await gm.run(async a => {
    await go("zpost");
    await choose("zpostBox", a.me);
    await tap('[data-action="zp-compose"]');
    await fill('[data-zp="to"]', "fixer.");
    const contact = !!(await until(() => el(`[data-action="zp-suggest"][data-address="${a.email}"]`), "the character's contact"));
    await fill('[data-zp="from"]', "boss@npc.test");
    await fill('[data-zp="to"]', a.me.split("@")[0]);
    const character = !!(await until(() => el(`[data-action="zp-suggest"][data-address="${a.me}"]`), "the character's address"));
    await tap('[data-action="zp-back"]');
    return { contact, character };
  }, { me: mine.me, email });
  same(gmSide, { contact: true, character: true }, "the GM's To suggests the character's contact (from them) and the character");
});

test("ZPost: the GM saves a template and starts a mail from it; schedules it, cancels it; a scheduled mail arrives", async ({ gm, pl, pc, prefix, tag }) => {
  const me = await pl.run(async () => {
    await go("zpost");
    await until(() => el('[data-action="zp-sign-in"], [data-action="zp-register"], .agent-zp-head'), "ZPost's first screen");
    if (el('[data-action="zp-register"]')) {
      await fill('[data-zp-reg="password"]', "pw");
      await tap('[data-action="zp-register"]');
    } else if (el('[data-action="zp-sign-in"]')) await tap('[data-action="zp-sign-in"]');
    return until(() => text(".agent-zp-head .agent-zp-address"), "the address on screen");
  });
  const name = `${prefix}Offer ${tag}`;
  const sender = `hr.${tag.toLowerCase().replace(/[^a-z0-9]+/g, "")}@npc.test`;
  const [subject, later] = [`${tag} offer`, `${tag} scheduled mail`];

  const r = await gm.run(async a => {
    await go("zpost");
    await choose("zpostBox", a.me);
    await tap('[data-action="zp-compose"]');
    await fill('[data-zp="from"]', a.sender);
    await fill('[data-zp="subject"]', a.subject);
    await fill('[data-zp="body"]', "Welcome aboard.");
    el('[data-zp="body"]').blur();
    await tap('[data-action="zp-template-save"]');
    const d = await dialog("save as a template");
    const offered = d.querySelector('[name="name"]').value;
    inDialog(d, '[name="name"]', a.name);
    await press(d, "Save");
    const template = await until(() => Object.values(store.apps.zpostTemplates ?? {}).find(t => t.name === a.name), "the template");
    // A fresh mail from it: From, subject and text filled in, To still to write.
    await tap('[data-action="zp-back"]');
    await tap('[data-action="zp-compose"]');
    await choose("zpostTemplate", template.id);
    await until(() => el('[data-zp="subject"]')?.value === a.subject, "the template applied");
    const filled = { from: el('[data-zp="from"]').value, body: el('[data-zp="body"]').value, to: el('[data-zp="to"]').value };
    await fill('[data-zp="to"]', a.me);
    el('[data-zp="to"]').blur();
    // Scheduled for tomorrow, whichever clock the world keeps.
    await tap('[data-action="zp-schedule"]');
    const s = await dialog("Schedule mail");
    const field = n => s.querySelector(`[name="${n}"]`);
    if (field("days")) inDialog(s, '[name="days"]', "1");
    else if (field("day")) inDialog(s, '[name="day"]', String(Number(field("day").value) + 1));
    else {
      const t = new Date(field("date").value + "T00:00:00Z");
      t.setUTCDate(t.getUTCDate() + 1);
      inDialog(s, '[name="date"]', t.toISOString().slice(0, 10));
    }
    await press(s, "Schedule");
    const entry = await until(() => [...store.scheduled.values()].find(e => e.request.subject === a.subject), "the scheduled mail");
    const closed = await until(() => !el(".agent-zp-compose") && el('[data-action="zp-compose"]'), "compose closed");
    await tap('.agent-zp-views [data-value="~scheduled"]');
    const row = await until(() => el(`.agent-zp-scheduled[data-id="${entry.id}"]`), "the Scheduled list");
    const listed = row.textContent.includes(a.subject) && row.textContent.includes(a.sender);
    await tap(`[data-action="zp-unschedule"][data-id="${entry.id}"]`);
    await until(() => !store.scheduled.has(entry.id), "the cancel");
    await tap('.agent-zp-views [data-value="~templates"]');
    const inTemplates = !!(await until(() => el(`.agent-zp-template[data-id="${template.id}"]`), "the Templates list"));
    // One that comes round in two seconds: the host's clock tick sends it.
    store.request("schedule-text", { at: Date.now() + 2_000, unit: "real", request: {
      type: "zpost-send", from: a.sender, to: [a.me], cc: [], subject: a.later, body: "On time.", attachments: []
    } });
    return { offered, template: { from: template.from, body: template.body }, filled, request: entry.request.to, closed: !!closed, listed, inTemplates };
  }, { me, name, sender, subject, later });
  same(r.offered, subject, "Save as template offers the subject as its name");
  same(r.template, { from: sender, body: "Welcome aboard." }, "the template keeps From and the text");
  same(r.filled, { from: sender, body: "Welcome aboard.", to: "" }, "picking it fills From and the text, not To");
  same(r.request, [me], "the scheduled mail is the draft's");
  check(r.closed, "scheduling closes the draft");
  check(r.listed, "Scheduled lists it with its subject and sender");
  check(r.inTemplates, "Templates lists the template");

  const arrived = await pl.run(a => until(() => Object.values(store.apps.zpostMail ?? {}).find(m => m.subject === a.later && m.boxes?.[a.me]), "the scheduled mail", 45_000).then(m => !!m), { me, later });
  check(arrived, "the scheduled mail reaches the player's inbox");
  same(await pl.run(a => Object.values(store.apps.zpostMail ?? {}).some(m => m.subject === a.subject), { subject }), false, "the cancelled one never sends");
});

test("ZPost: on its side in three panes, one at a time when narrow; a draft asks before it's dropped", async ({ gm, tag }) => {
  const box = `hr@${tag.toLowerCase().replace(/[^a-z0-9]+/g, "")}panes.test`;
  const subject = `${tag} panes`;
  const r = await gm.run(async a => {
    if (!api.feature("app_zpost")) await api.setFeature("app_zpost", true);
    store.request("zpost-book", { address: a.box, name: "Panes HR" });
    await until(() => Object.values(store.apps.zpostBook ?? {}).some(e => e.address === a.box), "the book entry");
    store.request("zpost-send", { from: "panes@npc.test", to: [a.box], cc: [], subject: a.subject, body: "Three panes.", attachments: [] });
    const p = await go("zpost");
    await choose("zpostBox", a.box);
    const mail = () => els(".agent-zp-item").find(i => i.textContent.includes(a.subject));
    const shown = sel => { const e = el(sel); return !!e && getComputedStyle(e).display !== "none"; };
    hit(await until(mail, "the mail in the list"));
    await until(() => el(".agent-zp-thread"), "the thread");
    const wide = {
      landscape: p.element[0].classList.contains("agent-landscape") && p.position.width > p.position.height,
      panes: [".agent-zp-nav", ".agent-zp-list", ".agent-zp-thread"].every(shown),
      folder: el(".agent-zp-folders .agent-zp-folder.active")?.dataset.folder
    };
    // A draft with words in it: opening a mail asks first, and No keeps the draft.
    await tap('[data-action="zp-compose"]');
    await fill('[data-zp="body"]', "Half written.");
    hit(mail());
    await press(await dialog("ZPost"), "No");
    const kept = el('[data-zp="body"]')?.value;
    // Narrow: the draft alone; discarded, the mail it was started from; Back, the list.
    const size = { width: p.position.width, height: p.position.height };
    p.setPosition({ width: 520 });
    await sleep(300);
    const narrow = { list: shown(".agent-zp-list"), read: shown(".agent-zp-read") };
    await tap(".agent-zp-discard");
    await until(() => !el(".agent-zp-compose") && el(".agent-zp-thread"), "the mail again");
    const discarded = { list: shown(".agent-zp-list"), read: shown(".agent-zp-read") };
    await tap('.agent-zp-read .agent-zp-back');
    await until(() => !el(".agent-zp-thread"), "the mail closed");
    const back = { list: shown(".agent-zp-list"), read: shown(".agent-zp-read") };
    p.setPosition(size);
    return { wide, kept, narrow, discarded, back };
  }, { box, subject });
  check(r.wide.landscape, "ZPost turns the phone on its side");
  check(r.wide.panes, "folders, the list and the open mail side by side");
  same(r.wide.folder, "inbox", "the Inbox folder is the active one");
  same(r.kept, "Half written.", "No keeps the draft");
  same(r.narrow, { list: false, read: true }, "narrow, the draft alone");
  same(r.discarded, { list: false, read: true }, "narrow, after Discard, the mail alone");
  same(r.back, { list: true, read: false }, "narrow, after Back, the list alone");
});

test("ZPost: the GM's Mailbox picker searches; an address hidden in the Address book or Accounts leaves it; both views search", async ({ gm, pc, tag }) => {
  const ops = `ops@${tag.toLowerCase().replace(/[^a-z0-9]+/g, "")}hide.test`;
  const r = await gm.run(async a => {
    if (!api.feature("app_zpost")) await api.setFeature("app_zpost", true);
    store.request("zpost-book", { address: a.ops, name: `${a.tag} Ops` });
    await until(() => Object.values(store.apps.zpostBook ?? {}).some(e => e.address === a.ops), "the book entry");
    const actor = game.actors.get(a.pc.id);
    if (!actor.getFlag(MODULE, "zpost")?.addresses?.length) store.request("zpost-address", { actorId: a.pc.id });
    const mine = await until(() => actor.getFlag(MODULE, "zpost")?.addresses?.[0], "the character's address");
    // Start from nothing hidden (a run that stopped halfway may have left these).
    await game.settings.set(MODULE, "zpostHidden", (game.settings.get(MODULE, "zpostHidden") ?? []).filter(x => x !== a.ops && x !== mine));
    const offered = () => els('.agent-dropdown-option[data-name="zpostBox"]').map(o => o.dataset.value);
    const shown = list => els(`[data-short-list="${list}"] > .agent-zp-row-card`).filter(row => getComputedStyle(row).display !== "none");
    // The search draws the list again (debounced): wait for it, and see the caret is still in the box.
    const search = async (list, value) => {
      await fill(`[data-zp-find="${list}"]`, value);
      await sleep(300);
      return document.activeElement === el(`[data-zp-find="${list}"]`);
    };
    await go("zpost");
    const pickerSearch = !!el('.agent-dropdown[data-name="zpostBox"] .agent-dropdown-search input');
    const before = { ops: offered().includes(a.ops), mine: offered().includes(mine) };

    // The Address book: its search narrows to ops; the eye hides it, and the search stays through the redraw.
    await tap('.agent-zp-views [data-value="~book"]');
    const typing = await search("book", a.ops);
    const bookRows = shown("zpost-book").map(row => row.querySelector(".agent-zp-address")?.textContent.split(" · ").at(-1));
    await tap(`[data-short-list="zpost-book"] [data-action="zp-hide"][data-address="${a.ops}"]`);
    await until(() => !offered().includes(a.ops), "ops out of the picker");
    const bookAfter = { kept: el('[data-zp-find="book"]').value, rows: shown("zpost-book").length, on: el(`[data-action="zp-hide"][data-address="${a.ops}"]`)?.getAttribute("aria-pressed") };

    // Accounts: nothing matches gibberish; the character's name finds them; the eye hides their address.
    await tap('.agent-zp-views [data-value="~accounts"]');
    await search("accounts", "zzqx nothing");
    const none = shown("zpost-accounts").length;
    await search("accounts", a.pc.name);
    const found = shown("zpost-accounts").some(row => row.textContent.includes(mine));
    await tap(`[data-short-list="zpost-accounts"] [data-action="zp-hide"][data-address="${mine}"]`);
    await until(() => !offered().includes(mine), "the character's address out of the picker");
    const tagged = els(".agent-zp-account-row").find(row => row.textContent.includes(mine))?.textContent.includes("hidden");

    // Both back.
    await tap(`[data-short-list="zpost-accounts"] [data-action="zp-hide"][data-address="${mine}"]`);
    await tap('.agent-zp-views [data-value="~book"]');
    await tap(`[data-short-list="zpost-book"] [data-action="zp-hide"][data-address="${a.ops}"]`);
    await until(() => offered().includes(a.ops) && offered().includes(mine), "both back in the picker");
    return { pickerSearch, typing, before, bookRows, bookAfter, none, found, tagged, left: game.settings.get(MODULE, "zpostHidden").filter(x => x === a.ops || x === mine) };
  }, { pc, ops, tag });
  check(r.pickerSearch, "the Mailbox picker has a search box");
  check(r.typing, "the caret stays in the book's search as the list narrows");
  same(r.before, { ops: true, mine: true }, "before, the picker offers both");
  same(r.bookRows, [ops], "the book's search narrows to the one entry");
  same(r.bookAfter, { kept: ops, rows: 1, on: "true" }, "hidden: the eye is on and the search kept");
  same(r.none, 0, "Accounts' search: nothing matches gibberish");
  check(r.found, "Accounts' search finds the character by name");
  check(r.tagged, "a hidden address says so in Accounts");
  same(r.left, [], "shown again, nothing of theirs stays hidden");
});
