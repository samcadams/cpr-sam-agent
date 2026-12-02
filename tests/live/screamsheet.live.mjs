/*
 * DataPool (id "screamsheet"): the GM writes a clipping in the desk's editor and publishes it; the player's
 * Front Page and My Crawl get it (with the badge), and the reader opens it page sized. A crew clipping
 * about a crewmate reaches the player through the crew's name, while drafts, buried clippings and the GM's
 * fields stay off their phone. My Crawl's "Monitor for something" adds a term or an alias, a tap drops it. A deep crawl
 * ("Deep Search") is the sheet's Library Search; the GM confirms what it finds. The reader's
 * "Send to…" opens a contact's conversation with the clipping typed in.
 * A Reputation event on a sheet becomes a suggested clipping on the desk. Claude drafts and redrafts on the desk
 * (Anthropic's API stubbed in the page: no key, no cost). My Desk: a Media character with a press pass writes a story,
 * closes and reopens it (autosaved) and files it; another character's story never reaches them; the GM sends it back,
 * then accepts and publishes it, and the author gets the alert and the clipping. Written with no host, it saves on
 * the device and syncs when one is back.
 */

import { check, same, test } from "./lib.mjs";

/**
 * DataPool on (and installed), and a crewmate the player doesn't own (another lane's player owns it, so
 * it's a player character the player can't see through), in a crew HQ with the lane's character.
 */
const ready = (gm, pc, prefix) => gm.run(async a => {
  if (!api.feature("app_screamsheet")) await api.setFeature("app_screamsheet", true);
  if (api.pool?.on() && !api.pool.has(a.pc.id, "screamsheet")) await api.pool.grant({ actor: a.pc.id, app: "screamsheet" });
  const lane = Number(a.prefix.match(/\d+/)[0]);
  const owner = game.users.getName(`ClaudePlayer${(lane % 5) + 1}`);
  const name = `${a.prefix}Crewmate`;
  let mate = game.actors.getName(name);
  if (!mate) {
    mate = await Actor.create({ name, type: "character", ownership: { default: 0, [owner.id]: 3 } });
    await mate.createEmbeddedDocuments("Item", [{ name: "Agent", type: "gear", system: { equipped: "carried" } }]);
  }
  const hq = game.modules.get("cpr-hq")?.active ? game.modules.get("cpr-hq").api : null;
  if (hq) {
    let entry = game.journal.getName(`${a.prefix}Kiosk`);
    entry ??= await hq.createHQ({ name: `${a.prefix}Kiosk` });
    const crew = [game.actors.get(a.pc.id), mate].map(x => ({ uuid: x.uuid, tenant: false, teamMember: false, sponsor: "" }));
    await hq.updateHQ(entry, { crew });
  }
  return { mate: mate.id, crew: hq ? `${a.prefix}Kiosk` : null };
}, { pc, prefix });

/** The player's phone on DataPool, on a tab. */
const open = (pl, tab) => pl.run(async a => {
  const p = await go("screamsheet");
  if (p.screamTab !== a.tab) await tap(`[data-action="scream-tab"][data-tab="${a.tab}"]`);
  await until(() => el(`.agent-tab.active[data-tab="${a.tab}"]`), `the ${a.tab} tab`);
}, { tab });

test("the desk's editor publishes a clipping: Front Page, My Crawl with the badge, the reader page sized", async ({ gm, pl, pc, tag, prefix }) => {
  await ready(gm, pc, prefix);
  const headline = `${tag} gang war at the Kiosk`;
  await gm.run(async a => {
    await go("screamsheet");
    await tap('[data-action="scream-write"]');
    const w = await until(() => document.querySelector("[id^=agent-scream-editor]"), "the editor");
    const set = (sel, v) => {
      const f = w.querySelector(sel);
      f.value = v;
      f.dispatchEvent(new Event("input", { bubbles: true }));
      f.dispatchEvent(new Event("change", { bubbles: true }));
    };
    set('[data-path="sheet.blocks.0.text"]', a.headline);
    set('[data-path="sheet.blocks.2.text"]', `${a.name} was seen leaving.`);
    set("[data-outlet]", "street");
    await until(() => w.querySelector(".ss-mast-tabloid"), "the street sheet's masthead in the preview");
    w.querySelector("[data-ed=publish]").click();
    await until(() => !document.querySelector("[id^=agent-scream-editor]"), "the editor to close");
  }, { headline, name: pc.name });
  const told = await gm.run(async a => {
    const { store } = game.modules.get("cpr-sam-agent").api;
    const of = await until(() => {
      const list = Object.values(store.apps.alerts ?? {}).filter(x => x.text.includes(a.headline));
      return list.some(x => x.actorId !== a.id) && list;
    }, "the Front Page alert to other characters");
    return { mine: of.filter(x => x.actorId === a.id).length, front: of.some(x => x.actorId !== a.id && /front page/.test(x.text)) };
  }, { headline, id: pc.id });
  check(told.mine === 1 && told.front, "a Front Page headline alerts every character; the one it's about only by the crawl");
  await open(pl, "front");
  const front = await pl.run(async a => until(() => els(".agent-scream-row .agent-scream-head").map(h => h.textContent).find(t => t.includes(a.headline)), "the headline on the Front Page"), { headline });
  check(front, "the Front Page shows the new headline");
  await open(pl, "crawl");
  const seen = await pl.run(async a => {
    const row = await until(() => els(".agent-scream-row.unread").find(r => r.textContent.includes(a.headline)), "the unread clipping on My Crawl");
    const badge = Number(el('.agent-tab[data-tab="crawl"] .agent-tab-count')?.textContent) || 0;
    hit(row);
    const w = await until(() => document.getElementById(`agent-scream-reader-${row.dataset.id}`), "the reader");
    const out = { badge, wide: w.offsetWidth, layout: !!w.querySelector(".ss-layout-tabloid"), clock: w.querySelector(".ss-clock")?.textContent.trim() };
    await until(() => !els(".agent-scream-row.unread").some(r => r.textContent.includes(a.headline)), "the clipping marked read");
    w.querySelector(".header-button.close")?.click();
    return out;
  }, { headline });
  check(seen.badge >= 1, "My Crawl counts the unread clipping");
  check(seen.wide >= 700 && seen.layout, `the reader is page sized with the outlet's masthead (${seen.wide}px)`);
  check(!!seen.clock, "the masthead's clock shows when it went out");
});

test("a crewmate's clipping reaches the player through the crew; drafts, buried items and GM fields don't", async ({ gm, pl, pc, tag, prefix }) => {
    const { mate, crew } = await ready(gm, pc, prefix);
  if (!crew) return; // CPR HQ isn't on in this world
  const ids = await gm.run(async a => ({
    crew: await api.screamsheet.publish({ headline: `${a.tag} who is the new face?`, subjects: [a.mate], reach: "subjects", title: "gm title", outlet: "board" }),
    buried: await api.screamsheet.publish({ headline: `${a.tag} buried`, body: `${a.name} again`, dv: 15 }),
    draft: await api.screamsheet.publish({ headline: `${a.tag} draft`, body: a.name, draft: true })
  }), { tag, mate, name: pc.name });
  const seen = await pl.run(async a => {
    await until(() => store.apps.screamClips?.[a.ids.crew], "the crew clipping on the player's phone");
    const c = store.apps.screamClips[a.ids.crew];
    return { pulled: c.actorIds.includes(a.pc), gm: ["title", "source", "notes"].filter(k => k in c), buried: !!store.apps.screamClips[a.ids.buried], draft: !!store.apps.screamClips[a.ids.draft] };
  }, { ids, pc: pc.id });
  same(seen, { pulled: true, gm: [], buried: false, draft: false }, "the player has the crew clipping, without the GM's fields, and nothing else");
});

test("a deep crawl: the sheet's Library Search, the GM confirms, the player gets what it found", async ({ gm, pl, pc, tag, prefix }) => {
  await ready(gm, pc, prefix);
  const id = await gm.run(async a => {
    // The sheet roll needs the skill item: a bare lane character borrows it from a full one (a core item,
    // which the system only adds as a migration).
    const library = x => x.items.find(i => i.type === "skill" && /^library search$/i.test(i.name));
    const actor = game.actors.get(a.pc);
    if (!library(actor)) await actor.createEmbeddedDocuments("Item", [library(game.actors.find(x => x.type === "character" && library(x))).toObject()], { cprIsMigrating: true });
    const id = await api.screamsheet.publish({ headline: `${a.tag} scrubbed`, body: `${a.name} paid somebody off.`, dv: 13 });
    // An earlier run's crawl still waiting: confirm it empty first.
    if (store.apps.screamCrawls?.[a.pc]?.deep?.status === "review") store.request("scream-resolve", { actorId: a.pc, clipIds: [] });
    await until(() => store.apps.screamCrawls?.[a.pc]?.deep?.status !== "review", "no crawl waiting");
    return id;
  }, { tag, name: pc.name, pc: pc.id });
  await open(pl, "crawl");
  const ui = await pl.run(async () => {
    const dig = await until(() => el('[data-action="scream-deep"]'), "the dig button on My Crawl");
    return { watch: !!el('.agent-tab[data-tab="watch"]'), dig: dig.textContent.trim(), time: !!el(".agent-scream .agent-dropdown") };
  });
  same(ui, { watch: false, dig: "Deep Search", time: false }, "no Watchlist tab; the dig button on My Crawl, no time to pick");
  await pl.run(async () => {
    await tap('[data-action="scream-deep"]');
    const d = await dialog("Library Search");
    await press(d, "Confirm");
    await until(() => el(".agent-scream-digging"), "Your Agent is digging…", 15000);
  });
  const desk = await gm.run(async a => {
    await go("screamsheet");
    const card = await until(() => els(".agent-scream-deep").find(c => c.querySelector(`[data-actor="${a.pc}"]`)), "the deep crawl on the desk", 10000);
    const found = [...card.querySelectorAll("input[data-scream-found]")].map(i => i.value);
    const total = store.apps.screamCrawls[a.pc].deep.total;
    // Whatever the roll reached, the GM adds this one ("you also find…").
    if (!found.includes(a.id)) await choose("screamExtra", `${a.pc}|${a.id}`);
    await tap(`[data-action="scream-resolve"][data-actor="${a.pc}"]`);
    await until(() => store.apps.screamCrawls[a.pc].deep.status === "done", "the crawl confirmed");
    return { total, reached: found.includes(a.id) };
  }, { pc: pc.id, id });
  check(desk.reached === desk.total >= 13, `a roll of ${desk.total} ${desk.reached ? "reached" : "missed"} DV 13`);
  const got = await pl.run(async a => until(() => store.apps.screamClips?.[a.id]?.actorIds?.includes(a.pc), "the clipping on the player's phone"), { id, pc: pc.id });
  check(got, "the confirmed clipping reaches the player");
});

test("My Crawl: Monitor for something adds a term or an alias, a tap drops it", async ({ gm, pl, pc, tag, prefix }) => {
  await ready(gm, pc, prefix);
  await open(pl, "crawl");
  const out = await pl.run(async a => {
    const chip = t => els(".agent-scream-chip").find(c => c.dataset.term === t);
    const look = async (term, kind) => {
      await tap('[data-action="scream-look"]');
      const d = await dialog("monitor for something");
      inDialog(d, "[name=term]", term);
      inDialog(d, "[name=kind]", kind);
      await press(d, "Watch for it");
      return until(() => chip(term), `the ${term} chip`);
    };
    const term = await look(`${a.tag} Tyger Claws`, "extra");
    const alias = await look(`${a.tag}Ghost`, "alias");
    const row = () => store.apps.screamCrawls[a.pc];
    const saved = { extra: row().extra.includes(`${a.tag} Tyger Claws`), alias: row().aliases.includes(`${a.tag}Ghost`), removable: [term, alias].every(c => c.dataset.auto === "false") };
    hit(chip(`${a.tag}Ghost`));
    await until(() => !chip(`${a.tag}Ghost`) && !row().aliases.includes(`${a.tag}Ghost`), "the alias dropped");
    hit(chip(`${a.tag} Tyger Claws`));
    await until(() => !chip(`${a.tag} Tyger Claws`), "the term dropped");
    return saved;
  }, { tag, pc: pc.id });
  same(out, { extra: true, alias: true, removable: true }, "a term and an alias saved from the modal, both removable");
});

test("the reader's Send to… opens a contact's conversation with the clipping typed in", async ({ gm, pl, pc, tag, prefix }) => {
  await ready(gm, pc, prefix);
  const contact = `${prefix}Fixer`;
  const headline = `${tag} sent along`;
  const id = await gm.run(async a => {
    const actor = game.actors.get(a.pc);
    const contacts = actor.getFlag("cpr-sam-agent", "contacts") ?? [];
    if (!contacts.some(c => c.name === a.contact)) await actor.setFlag("cpr-sam-agent", "contacts", [...contacts, { name: a.contact }]);
    return api.screamsheet.publish({ headline: a.headline, body: `${a.name} in the news.` });
  }, { pc: pc.id, contact, headline, name: pc.name });
  await open(pl, "crawl");
  const text = await pl.run(async a => {
    const row = await until(() => els(".agent-scream-row").find(r => r.dataset.id === a.id), "the clipping on My Crawl");
    hit(row);
    const w = await until(() => document.getElementById(`agent-scream-reader-${a.id}`), "the reader");
    w.querySelector("[data-scream=send]").click();
    const d = await dialog("Send to");
    inDialog(d, "[name=contact]", a.contact);
    await press(d, "Write the text");
    const box = await until(() => el(".agent-compose textarea"), "the conversation's message box");
    w.querySelector(".header-button.close")?.click();
    return box.value;
  }, { id, contact });
  check(text.includes(headline) && /^Saw this on the Pool/.test(text), "the message box has the clipping, unsent");
});

test("a Reputation event on a sheet becomes a suggested clipping on the desk", async ({ gm, pc, tag, prefix }) => {
  await ready(gm, pc, prefix);
  const reason = `${tag} saved a Trauma Team crew`;
  const shown = await gm.run(async a => {
    const actor = game.actors.get(a.pc);
    await actor.deltaLedgerProperty("reputation", 2, a.reason);
    await go("screamsheet");
    return until(() => Object.values(store.apps.screamClips).some(c => c.source?.kind === "rep" && c.notes?.includes(a.reason)) && els(".agent-scream-desk").some(d => d.textContent.includes("Reputation event")), "the suggestion on the desk");
  }, { pc: pc.id, reason });
  check(shown, "the desk lists the suggested clipping");
}, { player: false });

test("Draft with Claude: the outlet's voice and the spin go out, a draft comes back; Redraft keeps the masthead", async ({ gm, pc, tag, prefix }) => {
  await ready(gm, pc, prefix);
  const out = await gm.run(async a => {
    const { MODULE_ID } = await import("/modules/" + MODULE + "/scripts/config.js");
    const saved = game.settings.get(MODULE_ID, "alexAi");
    const realFetch = window.fetch;
    const sent = [];
    let n = 0;
    // A placeholder, never a real key: the API is stubbed below.
    await game.settings.set(MODULE_ID, "alexAi", { ...saved, key: "placeholder-not-a-key", remember: true });
    window.fetch = async (url, init) => {
      if (!String(url).includes("api.anthropic.com")) return realFetch(url, init);
      sent.push(JSON.parse(init.body).messages[0].content);
      n += 1;
      const input = { headline: `${a.tag} ${n === 1 ? "CHROME CARNAGE" : "REWRITTEN"} AT THE KIOSK`, byline: "Gutter desk", paragraphs: ["Witnesses \u2014 three of them \u2014 saw it.", "Nobody is talking."], tags: ["Kiosk"], gm_note: "Invented the witnesses." };
      return new Response(JSON.stringify({ content: [{ type: "tool_use", id: "t", name: "clipping", input }], usage: { input_tokens: 900, output_tokens: 250 } }), { status: 200, headers: { "content-type": "application/json" } });
    };
    try {
      await go("screamsheet");
      await tap('[data-action="scream-claude"]:not([data-id])');
      let d = await dialog("Draft with Claude");
      inDialog(d, "[name=prompt]", "A brawl outside the kiosk");
      inDialog(d, "[name=outlet]", "street");
      inDialog(d, "[name=spin]", "hit");
      d.querySelector(`[name=about_${a.pc}]`).checked = true;
      await press(d, "Draft");
      const made = await until(() => Object.values(store.apps.screamClips).find(c => c.sheet?.blocks?.[0]?.text?.startsWith(`${a.tag} CHROME`)), "Claude's draft on the desk", 10000);
      await until(() => els(".agent-scream-desk").some(x => x.textContent.includes("CHROME CARNAGE")), "the draft drawn on the desk");
      await tap(`[data-action="scream-claude"][data-id="${made.id}"]`);
      d = await dialog("Redraft with Claude");
      inDialog(d, "[name=prompt]", "Make it shorter");
      await press(d, "Draft");
      const re = await until(() => store.apps.screamClips[made.id]?.sheet?.blocks?.[0]?.text?.includes("REWRITTEN") && store.apps.screamClips[made.id], "the redraft", 10000);
      return {
        status: re.status, source: made.source?.kind, subjects: made.subjects, spin: made.spin, outlet: re.sheet.outlet, brand: re.sheet.masthead.brand.name,
        body: re.sheet.blocks.find(b => b.type === "paragraph")?.text, notes: re.notes, first: sent[0], second: sent[1]
      };
    } finally {
      window.fetch = realFetch;
      await game.settings.set(MODULE_ID, "alexAi", saved);
    }
  }, { pc: pc.id, tag });
  same(out.status, "draft", "Claude's clipping stays a draft");
  same(out.source, "claude", "its source is Claude");
  same(out.subjects, [pc.id], "the character ticked is its subject");
  same(out.spin, "hit", "the spin is kept on the clipping");
  check(/The Gutter Eye/.test(out.first) && /lurid tabloid/.test(out.first) && /Spin: Hit piece/.test(out.first), "the request has the outlet's voice and the spin");
  check(/Subjects \(public facts\):\n- .+, Reputation \d+/.test(out.first) && /A brawl outside the kiosk/.test(out.first), "the request has the subject's public facts and the GM's prompt");
  check(/The draft now:/.test(out.second) && /Make it shorter/.test(out.second), "the redraft sends the draft's text and the new prompt");
  same([out.outlet, out.brand], ["street", "The Gutter Eye"], "the redraft keeps the outlet and masthead");
  check(!out.body.includes("\u2014") && out.body.startsWith("Witnesses, three of them, saw it."), "em dashes are taken out");
  check(/Invented the witnesses/.test(out.notes), "Claude's note for the GM is in the clipping's notes");
}, { player: false });

/** The lane's character as a Media PC (Credibility 4) with a press pass for Flick's blog, ticked on the GM's desk. */
const media = async (gm, pc, prefix) => {
  await ready(gm, pc, prefix);
  return gm.run(async a => {
    const actor = game.actors.get(a.pc);
    if (!actor.items.some(i => i.type === "role" && /^media/i.test(i.name))) await actor.createEmbeddedDocuments("Item", [{ name: "Media", type: "role", system: { rank: 4 } }]);
    await go("screamsheet");
    const chip = () => el(`[data-action="scream-press"][data-actor="${a.pc}"][data-outlet="flickin"]`);
    if ((await until(chip, "the press pass on the desk")).getAttribute("aria-pressed") !== "true") hit(chip());
    await until(() => store.apps.screamCrawls?.[a.pc]?.press?.includes("flickin") && chip()?.getAttribute("aria-pressed") === "true", "Flick's blog ticked");
  }, { pc: pc.id });
};

/** In the player's page: type into the character's open editor. */
const write = (pl, fields) => pl.run(async a => {
  const w = await until(() => document.querySelector("[id^=agent-scream-editor]"), "the editor");
  for (const [sel, v] of Object.entries(a.fields)) {
    const f = await until(() => w.querySelector(sel), sel);
    f.value = v;
    f.dispatchEvent(new Event("input", { bubbles: true }));
    f.dispatchEvent(new Event("change", { bubbles: true }));
  }
  return w.id.replace("agent-scream-editor-", "");
}, { fields });

test("My Desk: a Media character writes, closes, reopens (autosaved) and files; another character's story never reaches them", async ({ gm, pl, pc, tag, prefix }) => {
  await media(gm, pc, prefix);
  const { mate } = await ready(gm, pc, prefix);
  const headline = `${tag} what the underpool won't say`;
  const other = await gm.run(async a => {
    const id = foundry.utils.randomID();
    store.request("scream-draft-save", { draft: { id, actorId: a.mate, sheet: { outlet: "board", blocks: [{ type: "headline", text: `${a.tag} not yours` }] } } });
    await until(() => store.apps.screamDrafts?.[id], "the crewmate's story on the host");
    return id;
  }, { mate, tag });
  await open(pl, "desk");
  const first = await pl.run(async () => {
    await tap('[data-action="scream-story"]:not([data-id])');
    const w = await until(() => document.querySelector("[id^=agent-scream-editor]"), "the editor");
    return {
      outlets: [...w.querySelectorAll("[data-outlet] option")].map(o => o.value),
      gmParts: ["[data-ed=publish]", 'input[name=hours]', "[data-path=dv]", "[data-path=title]", "[data-path=notes]"].filter(s => w.querySelector(s)),
      file: w.querySelector("[data-ed=file]")?.textContent.trim()
    };
  });
  same(first.outlets, ["board", "flickin"], "a Media character files to the board and the outlets ticked for them");
  same(first.gmParts, [], "no publish, schedule, depth, title or GM notes in the character's editor");
  same(first.file, "File with the editor", "the button files it");
  const id = await write(pl, { "[data-outlet]": "flickin", '[data-path="sheet.blocks.0.text"]': headline, '[data-path="sheet.blocks.2.text"]': "Somebody paid to keep it quiet.", '[data-path="pitch"]': "I have the footage." });
  const saved = await pl.run(async a => {
    const w = document.getElementById(`agent-scream-editor-${a.id}`);
    await until(() => /^Saved \d/.test(w.querySelector(".scream-ed-status")?.textContent ?? ""), "Saved HH:MM after the autosave", 10000);
    w.querySelector(".header-button.close")?.click();
    await until(() => !document.getElementById(`agent-scream-editor-${a.id}`), "the editor closed");
    const row = await until(() => els(".agent-scream-story").find(r => r.textContent.includes(a.headline)), "the story on My Desk");
    hit(row.querySelector('[data-action="scream-story"]'));
    const again = await until(() => document.getElementById(`agent-scream-editor-${a.id}`), "the editor again");
    const back = { headline: again.querySelector('[data-path="sheet.blocks.0.text"]').value, pitch: again.querySelector('[data-path="pitch"]').value, outlet: again.querySelector("[data-outlet]").value };
    again.querySelector("[data-ed=file]").click();
    await until(() => !document.getElementById(`agent-scream-editor-${a.id}`) && store.apps.screamDrafts?.[a.id]?.status === "filed", "filed");
    await until(() => els(".agent-scream-story .agent-scream-status").some(s => s.dataset.status === "filed"), "the Filed chip");
    return { back, theirs: !!store.apps.screamDrafts?.[a.other], ids: Object.values(store.apps.screamDrafts).map(d => d.actorId).filter(x => x !== a.pc) };
  }, { id, headline, other, pc: pc.id });
  same(saved.back, { headline, pitch: "I have the footage.", outlet: "flickin" }, "reopened, the story is as it was left");
  same([saved.theirs, saved.ids], [false, []], "the player's client has only their own character's stories");
  const desk = await gm.run(async a => {
    await go("screamsheet");
    const card = await until(() => els(".agent-scream-filed").find(c => c.textContent.includes(a.headline)), "the story under Filed");
    return { pitch: card.querySelector(".agent-scream-pitch")?.textContent, guide: /Credibility 4 \(Media\)/.test(card.textContent), badge: Number(el('.agent-tab[data-tab="desk"] .agent-tab-count')?.textContent) || 0 };
  }, { headline });
  same(desk.pitch, "I have the footage.", "the desk shows the note to the editor");
  check(desk.guide && desk.badge >= 1, "with the author's Credibility as guidance, counted on the Desk tab");
});

test("My Desk: the GM sends a story back with a note, then accepts it and publishes; the author's alert and My Crawl", async ({ gm, pl, pc, tag, prefix }) => {
  await media(gm, pc, prefix);
  const headline = `${tag} the footage nobody ran`;
  await open(pl, "desk");
  await pl.run(async () => tap('[data-action="scream-story"]:not([data-id])'));
  const id = await write(pl, { '[data-path="sheet.blocks.0.text"]': headline, '[data-path="sheet.blocks.2.text"]': "Lazarus was there." });
  await pl.run(async a => {
    document.getElementById(`agent-scream-editor-${a.id}`).querySelector("[data-ed=file]").click();
    await until(() => store.apps.screamDrafts?.[a.id]?.status === "filed", "filed");
  }, { id });
  await gm.run(async a => {
    await go("screamsheet");
    await tap(`[data-action="scream-filed-return"][data-id="${a.id}"][data-spike="false"]`);
    const d = await dialog("Send back");
    inDialog(d, "[name=note]", "Name a source.");
    await press(d, "Send it back");
    await until(() => store.apps.screamDrafts[a.id]?.status === "returned", "sent back");
  }, { id });
  const back = await pl.run(async a => {
    const row = await until(() => els(".agent-scream-story").find(r => r.textContent.includes(a.headline) && r.querySelector('[data-status="returned"]')), "Sent back on My Desk");
    const out = { reply: row.querySelector(".agent-scream-pitch")?.textContent.trim(), badge: Number(el('.agent-tab[data-tab="desk"] .agent-tab-count')?.textContent) || 0 };
    hit(row.querySelector('[data-action="scream-story"]'));
    const w = await until(() => document.getElementById(`agent-scream-editor-${a.id}`), "the editor");
    out.note = w.querySelector(".scream-ed-reply")?.textContent ?? "";
    const p = w.querySelector('[data-path="sheet.blocks.2.text"]');
    p.value = "Lazarus was there, says a medtech.";
    p.dispatchEvent(new Event("input", { bubbles: true }));
    w.querySelector("[data-ed=file]").click();
    await until(() => store.apps.screamDrafts[a.id]?.status === "filed", "filed again");
    return out;
  }, { id, headline });
  same(back.reply, "From the desk: Name a source.", "My Desk shows the desk's note");
  check(back.badge >= 1 && back.note.includes("Name a source."), "the tab counts it and the editor shows the note on top");
  const clip = await gm.run(async a => {
    await go("screamsheet");
    await tap(`[data-action="scream-filed-accept"][data-id="${a.id}"]`);
    const w = await until(() => [...document.querySelectorAll("[id^=agent-scream-editor]")].find(x => store.apps.screamClips[x.id.replace("agent-scream-editor-", "")]?.source?.ref === a.id), "the GM's editor on the accepted story");
    const clipId = w.id.replace("agent-scream-editor-", "");
    const made = store.apps.screamClips[clipId];
    const dv = w.querySelector("[data-path=dv]");
    if (dv) { dv.value = "0"; dv.dispatchEvent(new Event("change", { bubbles: true })); }
    w.querySelector("[data-ed=publish]").click();
    await until(() => store.apps.screamClips[clipId]?.status === "published", "published");
    return { clipId, source: made.source.kind, notes: made.notes, body: made.sheet.blocks.find(b => b.type === "paragraph")?.text, row: store.apps.screamDrafts[a.id].status };
  }, { id });
  same([clip.source, clip.row], ["pc", "published"], "accepted as a pc clipping; the author's row is published");
  check(clip.body.includes("says a medtech") && /Filed by/.test(clip.notes), "the refiled text, with the filing in the GM's notes");
  const got = await pl.run(async a => {
    await until(() => store.apps.screamClips?.[a.clipId]?.actorIds?.includes(a.pc), "the clipping pulled for the author");
    const alert = await until(() => Object.values(store.apps.alerts ?? {}).find(x => x.actorId === a.pc && x.text.includes(a.headline) && /^Your story is on the Pool/.test(x.text)), "the author's alert");
    return !!alert;
  }, { clipId: clip.clipId, pc: pc.id, headline });
  await open(pl, "crawl");
  const row = await pl.run(async a => !!await until(() => els(".agent-scream-row").find(r => r.dataset.id === a.clipId), "the clipping on My Crawl"), { clipId: clip.clipId });
  same({ alert: got, row }, { alert: true, row: true }, "the author gets the alert and the clipping in My Crawl");
});

test("My Desk: written with no host, a story saves on the device and syncs when a GM is back", async ({ gm, pl, pc, tag, prefix }) => {
  await ready(gm, pc, prefix);
  const headline = `${tag} written in the dark`;
  await open(pl, "desk");
  const out = await pl.run(async a => {
    // No GM online, as far as this client knows (the host still runs: nothing is sent while it's out).
    const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(store), "online");
    Object.defineProperty(store, "online", { get: () => false, configurable: true });
    let id;
    try {
      await tap('[data-action="scream-story"]:not([data-id])');
      const w = await until(() => document.querySelector("[id^=agent-scream-editor]"), "the editor");
      id = w.id.replace("agent-scream-editor-", "");
      const h = w.querySelector('[data-path="sheet.blocks.0.text"]');
      h.value = a.headline;
      h.dispatchEvent(new Event("input", { bubbles: true }));
      w.querySelector("[data-ed=save]").click();
      const status = await until(() => /on this device/.test(w.querySelector(".scream-ed-status")?.textContent ?? "") && w.querySelector(".scream-ed-status").textContent, "Saved on this device");
      w.querySelector(".header-button.close")?.click();
      const local = !!localStorage.getItem(`cpr-sam-agent.screamDraft.${id}`);
      const row = await until(() => els(".agent-scream-story").find(r => r.textContent.includes(a.headline)), "the story on My Desk");
      return { id, status, local, onDevice: /on this device/.test(row.textContent), host: !!store.apps.screamDrafts?.[id] };
    } finally {
      delete store.online;
      if (!desc) throw new Error("store.online getter not found");
      Hooks.callAll("cpr-sam-agent.changed", { all: true });
    }
  }, { headline });
  check(/syncs when a GM is online/.test(out.status), "the editor says it saved on the device");
  same([out.local, out.onDevice, out.host], [true, true, false], "kept on the device, shown on My Desk, not on the host");
  const synced = await pl.run(async a => {
    await until(() => store.apps.screamDrafts?.[a.id]?.sheet?.blocks?.[0]?.text === a.headline, "the story on the host", 10000);
    return !localStorage.getItem(`cpr-sam-agent.screamDraft.${a.id}`);
  }, { id: out.id, headline });
  check(synced, "once a GM is back the story syncs up and the device's copy is dropped");
});

test("Leads: the GM flags a clipping on the desk; the player sees it highlighted on the Front Page", async ({ gm, pl, pc, tag, prefix }) => {
  await ready(gm, pc, prefix);
  const id = await gm.run(async a => {
    const clip = await api.screamsheet.publish({ headline: `${a.tag} humming arm on the loose`, body: "It hums." });
    await go("screamsheet");
    await tap('[data-action="scream-tab"][data-tab="front"]');
    await until(() => el(`[data-action="scream-lead"][data-id="${clip}"]`), "the flag button on the desk card");
    await tap(`[data-action="scream-lead"][data-id="${clip}"]`);
    await until(() => store.apps.screamClips[clip].lead, "the flag");
    await until(() => el(`.agent-scream-desk.lead [data-action="scream-lead"][data-id="${clip}"]`), "the desk card marked");
    return clip;
  }, { tag });
  await pl.run(async a => until(() => store.apps.screamClips?.[a.id]?.lead, "the flag on the player's client"), { id });
  await open(pl, "front");
  const seen = await pl.run(async a => {
    const row = await until(() => el(`.agent-scream-row.lead[data-id="${a.id}"]`), "the flagged row");
    const bg = r => getComputedStyle(r.querySelector(".agent-scream-head span")).backgroundColor;
    const plain = el(".agent-scream-row:not(.lead)");
    return { highlighted: !plain || bg(row) !== bg(plain), said: /\blead\b|flagged/i.test(row.textContent) };
  }, { id });
  same(seen, { highlighted: true, said: false }, "the headline is highlighted, with no label");
});
