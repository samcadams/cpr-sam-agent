import { weatherOptions, dayView } from "../../../../apps/weather/model.js";
import { noteView, scApi } from "../../../../apps/calendar/model.js";
import { clipRow } from "../../../../apps/screamsheet/model.js";
import { covered, traumaConfig } from "../../../../apps/trauma/model.js";
import { MODULE_ID } from "../../../config.js";
import { getPhoneSettings, phoneSubject } from "../../../model/agent.js";
import { appsOn, hasBiomonitor, vitalsOf, WOUND_LABELS } from "../../../model/apps.js";
import { findContact, getContacts } from "../../../model/contacts.js";
import { commsOn, feature } from "../../../model/features.js";
import { notesEntry } from "../../../../apps/notes/model.js";
import {
  askState, devicesFor, EYES, eyesOf, holophoneOn, holoState, linkedDevice, looseShards, MEMORY_CHIP, neuroportOf, readingsFor, SECTIONS,
  sectionOf, setHoloState, shardOf, SHARD_SLOTS, shardSlots, VIRTU_GAMES, virtuData
} from "../../../model/holophone.js";
import { objectiveHidden } from "../../../model/quests.js";
import { callLines, getService } from "../../../model/services.js";
import { store } from "../../../store.js";
import { viewFromRow } from "./inbox.js";

/*
 * The Holophone (model/holophone.js): a player's phone in a 2070s world. Three parts, of which only the middle
 * changes:
 *   the head    eyes (what everyone sees), clock, and the biomonitor; the folded window is just this
 *   the middle  the people list (with what's next, the news, the weather and the map above it), or one of the
 *               phone's own pages: conversations, calls, and the sections (SECTIONS) with their tabs
 *   the ports   the Neuroport's shard slots and its Personal Link
 * It has its own pages for the people list ("home"), the vitals ("bio"), the slots ("shards"), the link ("link")
 * and a virtu, which fills the middle until they wake up; every other page is the Agent's. A carried holophone has
 * no biomonitor, slots or link. On a call it shows the GM's subtitles and, with a Neuroport, how they talk.
 * Methods and click actions are installed onto AgentPhone.
 */

/** How long the eyes stay blue once money is on its way. */
const MONEY_MS = 4000;
/** How many notices show above the people list (the rest are in the notification center). */
const NOTICES = 3;
/** How many days ahead the next plan is looked for. */
const PLAN_DAYS = 7;
/** How many subtitle lines a call shows. */
const SUB_LINES = 6;

/** A player's eyes now, and whose they are, or null when nothing shows (ui/activity.js tells the GMs). */
export function holoEyes() {
  if (game.user.isGM || !holophoneOn()) return null;
  const subject = phoneSubject();
  if (subject?.agent !== "internal") return null;
  const color = eyesNow();
  return color === "normal" ? null : { color, actorUuid: subject.actor.uuid };
}

let paying = 0; // money dialogs open, and transfers on their way
function eyesNow() {
  const role = commsOn() ? store.myCall() : null;
  const actor = phoneSubject()?.actor;
  const onCall = !!role && role.kind !== "incoming";
  return eyesOf({ onCall, aloud: onCall && !!role.me.aloud, paying: paying > 0, linked: !!actor && !!linkedDevice(actor) });
}

/** The virtu this character is in, or null. */
export function virtuOf(actor, ctx) {
  const virtu = ctx?.internal ? holoState(actor).virtu : null;
  return virtu && (!virtu.game || virtu.game in VIRTU_GAMES) ? virtu : null;
}

/** What a link's button shows once pressed. */
const ASKED = { waiting: "Waiting for the GM", allowed: "Done", refused: "Refused" };

/** A shard's text as paragraphs. */
const paragraphs = text => String(text ?? "").split(/\n\s*\n|\n/).map(t => t.trim()).filter(Boolean);

/** The slot whose page is open. */
const openSlot = (phone, slots) => slots.find(s => s.id === phone.holoSlot) ?? slots[0] ?? null;

/** What slotting this chip costs: the system's "roll", "static" or "none", or null when they cancel. */
async function askHumanity(chip) {
  const { roll, static: flat } = chip.system.humanityLoss ?? {};
  if (!flat && !Number.parseInt(roll, 10)) return "none";
  return Dialog.wait({
    title: `Slot ${chip.name}`,
    content: "<p>A chip you've never used before costs Humanity. Have you used this one?</p>",
    buttons: {
      none: { label: "Used it before", callback: () => "none" },
      roll: { label: `First time: roll ${roll}`, callback: () => "roll" },
      static: { label: `First time: lose ${flat}`, callback: () => "static" }
    },
    default: "none",
    close: () => null
  });
}

/** A Neuroport comes with its slots: put them on a sheet that only has the Neuroport. They cost nothing. */
async function addShardSlots(actor) {
  const [slots] = await actor.createEmbeddedDocuments("Item", [{
    name: SHARD_SLOTS,
    type: "cyberware",
    img: "systems/cyberpunk-red-core/icons/compendium/cyberware/chipware_socket.svg",
    system: {
      type: "neuralWare",
      isFoundational: false, // (the system's default is true)
      size: 0,
      installLocation: "clinic",
      description: { value: "<p>Two sockets for chipware. Comes installed in a Neuroport.</p>" },
      humanityLoss: { roll: "0", static: 0 },
      installedItems: { allowed: true, allowedTypes: ["cyberware"], slots: 2, usedSlots: 0, list: [] }
    }
  }]);
  await neuroportOf(actor).installItems([slots]);
  return slots;
}

const sheetItem = (phone, id) => phone.context()?.subject?.actor.items.get(id) ?? null;
const myActor = phone => phone.context()?.subject?.actor ?? null;

/** Put a data shard's text in the character's Notes (the host makes their notes the first time). */
async function copyToNotes(actor, { title, text, img }) {
  let entry = notesEntry(actor.id);
  if (!entry) {
    store.request("notes-make", { actorId: actor.id }, { quiet: true });
    for (let n = 0; n < 20 && !entry; n++) {
      await new Promise(resolve => setTimeout(resolve, 150));
      entry = notesEntry(actor.id);
    }
  }
  if (!entry) return ui.notifications.warn("Your notes aren't ready yet. Try again in a moment.");
  const esc = foundry.utils.escapeHTML ?? (t => t);
  const content = paragraphs(text).map(t => `<p>${esc(t)}</p>`).join("") + (img ? `<p><img src="${esc(img)}" alt=""></p>` : "");
  await entry.createEmbeddedDocuments("JournalEntryPage", [{ name: title || "Shard", type: "text", text: { content }, sort: Date.now() }]);
  ui.notifications.info(`Copied to your notes: ${title || "Shard"}.`);
}

export const actions = {
  /** A person in the list: their conversation. Back leads to the list. */
  "holo-open"(d) {
    this._holoView(d);
    this.render();
  },
  /** The call button on their row. */
  "holo-call"(d, event) {
    event.stopPropagation();
    this._holoView(d);
    this.render();
    if (d.kind === "service") this._startCall(d.line);
    else this._startCall();
  },
  /** The search box's other half: ask the CitiNet what was typed. */
  "holo-ask"() {
    this.alexDraft = this.search.trim();
    this.search = "";
    this.app = "alex";
    this.render();
  },
  "holo-fold"() {
    if (this._minimized) this.maximize();
    else this.minimize();
  },
  "holo-slot"({ slotId }) {
    this.app = "shards";
    this.holoSlot = slotId || null;
    this.render();
  },
  /** Into the open slot, and its Humanity if it's a chip they've never used. A data shard costs nothing. */
  async "shard-insert"({ itemId }) {
    const chip = sheetItem(this, itemId);
    const slot = chip && openSlot(this, shardSlots(chip.actor));
    if (!slot || slot.chip || slot.data) return;
    if (shardOf(chip)) {
      const slots = holoState(chip.actor).slots.map(id => (id === chip.id ? null : id));
      slots[slot.index] = chip.id;
      await setHoloState(chip.actor, { slots: Array.from(slots, id => id ?? null) });
      this.holoSlot = slot.id;
      return this.render();
    }
    const loss = await askHumanity(chip);
    if (!loss) return;
    const socket = slot.socket ?? (await addShardSlots(chip.actor));
    if (await socket.installItems([chip])) await chip.actor.loseHumanityValue([chip], loss);
    this.holoSlot = shardSlots(chip.actor).find(s => s.chip?.id === chip.id)?.id ?? null;
    this.render();
  },
  async "shard-eject"({ itemId }) {
    const chip = sheetItem(this, itemId);
    if (!chip) return;
    if (shardOf(chip)) await setHoloState(chip.actor, { slots: holoState(chip.actor).slots.map(id => (id === chip.id ? null : id)) });
    else await chip.actor.uninstallCyberware(chip.id, null, true);
    this.render();
  },
  /** A virtu shard: it fills the view until they wake up. */
  async "shard-virtu"({ itemId }) {
    const item = sheetItem(this, itemId);
    const shard = shardOf(item);
    if (shard?.kind !== "virtu") return;
    await setHoloState(item.actor, { virtu: virtuData({ ...shard, title: shard.title || item.name }, "shard") });
  },
  async "shard-notes"({ itemId }) {
    const item = sheetItem(this, itemId);
    const shard = shardOf(item);
    if (shard) await copyToNotes(item.actor, { title: shard.title || item.name, text: shard.text, img: shard.img });
  },
  async "holo-wake"() {
    const actor = myActor(this);
    if (!actor) return;
    await setHoloState(actor, { virtu: null });
    if (this.app in VIRTU_GAMES) this.app = "home";
    this.render();
  },
  "holo-link"() {
    this.app = "link";
    this.render();
  },
  async "link-plug"({ deviceId }) {
    const actor = myActor(this);
    if (actor && devicesFor(actor.id).some(d => d.id === deviceId)) await setHoloState(actor, { link: deviceId });
  },
  async "link-unplug"() {
    const actor = myActor(this);
    const { link, asks } = actor ? holoState(actor) : {};
    if (!link) return;
    await setHoloState(actor, { link: null, asks: asks.filter(a => a.deviceId !== link) });
  },
  "link-ask"({ askId }) {
    const actor = myActor(this);
    const device = actor && linkedDevice(actor);
    if (device) store.request("holo-ask", { actorId: actor.id, deviceId: device.id, askId });
  },
  /** What's on the device's screen, onto a new data shard in their pocket. */
  async "link-copy"() {
    const actor = myActor(this);
    const device = actor && linkedDevice(actor);
    if (!device) return;
    await actor.createEmbeddedDocuments("Item", [{
      ...MEMORY_CHIP, name: `Memory Chip: ${device.name}`,
      flags: { [MODULE_ID]: { shard: { kind: "data", title: device.name, text: device.text ?? "", img: device.img ?? null } } }
    }]);
    ui.notifications.info(`Copied to a Memory Chip: ${device.name}.`);
  },
  /** On a call: in their head (nobody near hears) or out loud. */
  "call-voice"({ callId, aloud }) {
    const role = store.myCall();
    if (role?.call.id === callId) store.request("call-voice", { callId, key: role.me.key, aloud: aloud === "1" });
  },
  "shard-sheet"({ itemId }) {
    sheetItem(this, itemId)?.sheet.render(true);
  }
};

export const methods = {
  _holoView(d) {
    this.app = "messages";
    this.view = { ...viewFromRow(d), back: { app: "home" } };
    this.notesOpen = false;
  },

  /** Run something that moves money, with blue eyes until it's on its way. */
  async _holoPay(fn) {
    const show = () => {
      this._paintHolo();
      this._stateChanged();
    };
    paying++;
    show();
    try {
      const sent = await fn();
      if (sent) await new Promise(resolve => setTimeout(resolve, MONEY_MS));
    } finally {
      paying--;
      show();
    }
  },

  /** A call on a Holophone: the subtitles the GM types (unless they're off) and, with a Neuroport, how they talk. */
  _holoCall({ call, me }, nameOf) {
    const subs = this._ctx.settings.holoSubs !== false;
    const pc = me.actorId ? game.actors.get(me.actorId) : null;
    return {
      subs: subs ? (call.subs ?? []).slice(-SUB_LINES).map(l => {
        const p = call.participants.find(x => x.key === l.key);
        return { name: p ? nameOf(p) : l.name, text: l.text, orig: l.orig };
      }) : null,
      voice: this._ctx.internal && pc ? {
        aloud: !!me.aloud,
        hint: me.aloud ? "People near you can hear your side." : "Nobody near you hears it. Stray thoughts can slip in."
      } : null
    };
  },

  /** A service's first line to ring, or null when it takes no calls. */
  _holoServiceLine: serviceId => callLines(getService(serviceId))[0] ?? null,

  /** The apps this Holophone has: ids switched on by the GM, and its own pages. */
  _holoHas(ctx) {
    const on = new Set(appsOn(ctx.internal, this.installedApps(ctx)).map(a => a.id));
    if (feature("jobs")) on.add("quests");
    if (ctx.internal) on.add("bio");
    return on.add("settings");
  },

  /** A section's tabs on this phone, or the first one's app id (null when it has none). */
  _holoTabs(ctx, id) {
    const has = this._holoHas(ctx);
    return Object.entries(SECTIONS[id].tabs).filter(([app]) => has.has(app)).map(([app, label]) => ({ id: app, label }));
  },
  _holoEntry(ctx, id) {
    return this._holoTabs(ctx, id)[0]?.id ?? null;
  },

  /** The Holophone's own pages. True when one was drawn; every other page goes on as on an Agent. */
  holoPage(ctx, data) {
    // A virtu fills the view until they wake up: a game's own page, or the picture or video.
    const virtu = virtuOf(ctx.subject.actor, ctx);
    if (virtu?.game) {
      this.app = virtu.game;
      return false;
    }
    if (virtu) {
      data.virtu = { ...virtu, paragraphs: paragraphs(virtu.text) };
      data.page.holoVirtu = true;
      return true;
    }
    if (this.app in VIRTU_GAMES) this.app = "home";
    // No Contacts app, and no conversation list: both are the people list.
    if (["contacts", "agent"].includes(this.app) || (this.app === "messages" && !this.view)) this.app = "home";
    const slots = ctx.internal ? shardSlots(ctx.subject.actor) : [];
    if (["shards", "bio", "link"].includes(this.app) && !ctx.internal) this.app = "home";
    if (this.app === "link") {
      data.link = this.holoLinkData(ctx);
      data.page.holoLink = true;
    } else if (this.app === "home") {
      data.home = this.holoHomeData(ctx);
      data.page.holoHome = true;
    } else if (this.app === "bio") {
      data.bio = this.holoBioData(ctx);
      data.page.holoBio = true;
    } else if (this.app === "shards") {
      data.shards = this.holoShardsData(ctx, slots);
      data.page.holoShards = true;
    } else return false;
    return true;
  },

  /** Around every page: the head, the open section's tabs, and the ports. */
  holoFrame(ctx, data) {
    const frame = { folded: !!this._minimized, handheld: !!ctx && !ctx.internal, count: data.shadeCount ?? null, online: this.online };
    if (!ctx) return frame;
    if (ctx.internal) {
      const color = eyesNow();
      const actor = ctx.subject.actor;
      Object.assign(frame, { eyes: { color, ...EYES[color] }, vitals: this._holoVitals(ctx) });
      const virtu = virtuOf(actor, ctx);
      // In a virtu: no ports, and a game's virtu says what it is above the game.
      if (virtu) frame.virtu = virtu.game && !data.page.call && !data.page.incoming ? { title: virtu.title } : null;
      const slots = virtu ? [] : shardSlots(actor);
      const device = linkedDevice(actor);
      if (!virtu) frame.ports = {
        slots: slots.map(s => ({
          id: s.id, label: `Shard slot ${s.index + 1}`, value: s.chip?.name ?? s.data?.name ?? "Empty", empty: !s.chip && !s.data,
          active: this.app === "shards" && (this.holoSlot ?? slots[0]?.id) === s.id
        })),
        none: !slots.length,
        link: { value: device ? "Plugged in" : "Stowed", linked: !!device, active: this.app === "link" }
      };
    }
    const p = data.page;
    const section = p.call || p.incoming ? null : p.holoShards ? "shards" : p.holoLink ? "link" : sectionOf(this.app);
    if (section === "shards") frame.bar = { title: data.shards.title };
    else if (section === "link") frame.bar = { title: "Personal Link" };
    else if (section) {
      const tabs = this._holoTabs(ctx, section);
      frame.bar = {
        title: SECTIONS[section].title,
        tabs: tabs.length > 1 ? tabs.map(t => ({ ...t, active: t.id === this.app, ...(t.id === "bio" ? {} : this.dockBadge(ctx, t.id)) })) : null
      };
    }
    return frame;
  },

  /** Keep the head current without redrawing the page (core/dock.js _patchDock). */
  _paintHolo() {
    const el = this.element?.[0]?.querySelector(".agent-holo-head");
    const partial = globalThis.Handlebars?.partials?.["agent-holo-head"];
    if (!el || !this._ctx || typeof partial !== "function") return;
    const data = { page: {}, shadeCount: this.shadeItems(this._ctx, { all: true }).length || null };
    const time = el.querySelector(".agent-time")?.textContent;
    const date = el.querySelector(".agent-date")?.textContent;
    el.outerHTML = partial({ holo: { ...this.holoFrame(this._ctx, data), bar: null }, time, date });
  },

  _holoVitals(ctx) {
    const v = vitalsOf(ctx.subject.actor);
    if (!v) return null;
    return { ...v, state: v.state ?? "ok", label: v.state ? WOUND_LABELS[v.state] : "Stable", ...readingsFor(v.state) };
  },

  /* ---------------- The people list ---------------- */

  holoHomeData(ctx) {
    const schedule = this._holoEntry(ctx, "schedule");
    const net = this._holoEntry(ctx, "net");
    const has = this._holoHas(ctx);
    const notices = this.shadeItems(ctx, { all: true }).filter(i => i.kind === "alert");
    const query = this.search.trim();
    const comms = commsOn();
    return {
      notices: query ? [] : notices.slice(0, NOTICES),
      moreNotices: query ? 0 : Math.max(0, notices.length - NOTICES),
      next: schedule && !query ? { app: schedule, ...this._holoNext(ctx, has), dot: has.has("quests") && this.dockBadge(ctx, "quests").dot } : null,
      news: net && !query ? { app: net, ...this._holoHeadline(ctx, has) } : null,
      weather: has.has("weather") && !query ? this._holoWeather() : null,
      map: has.has("map") && !query,
      comms,
      search: this.search,
      ask: query && has.has("alex") ? query : null,
      people: comms ? this.holoPeople(ctx) : [],
      emptyText: query ? "Nobody by that name." : "No contacts yet.",
      pending: comms && !query ? store.visibleRequests().filter(r => r.actorId === ctx.actorId) : [],
      canRequest: comms && this.online,
      canCall: this.canStartCall
    };
  },

  /** Everyone this phone knows: conversations first, as in Messages, then contacts and services never written to. */
  holoPeople(ctx) {
    const rows = this.inboxRows(ctx);
    const key = r => (r.kind === "service" ? `s:${r.serviceId}` : `d:${String(r.contact).toLowerCase()}`);
    const seen = new Set(rows.filter(r => !r.isGroup && !r.hidden).map(key));
    const { rows: contacts, services } = this.contactsData(ctx);
    const query = this.search.trim().toLowerCase();
    const rest = [...contacts, ...services]
      .filter(r => !seen.has(key(r)) && (!query || r.name.toLowerCase().includes(query)))
      .map(r => ({ ...r, isService: r.kind === "service", preview: r.kind === "service" ? "Tap for options" : r.sub || "No messages yet" }));
    const book = getContacts(ctx.subject.actor);
    // (players may text a "no calls" contact, but not ring it)
    const callable = r => (r.isService ? !!this._holoServiceLine(r.serviceId) : r.isGroup || !findContact(book, r.contact)?.noCall);
    return [...rows, ...rest].map(r => ({ ...r, callable: callable(r), line: r.isService ? this._holoServiceLine(r.serviceId) : null }));
  },

  /** The next thing in the calendar, else the gig they're on. */
  _holoNext(ctx, has) {
    const plan = has.has("calendar") ? this._holoPlan() : null;
    if (plan) return plan;
    const gig = has.has("quests") ? this.questList(ctx).filter(q => q.status === "active").sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0))[0] : null;
    if (!gig) return { title: "Nothing planned", sub: "Gigs, calendar and notes", when: null };
    const step = gig.objectives.find(o => o.state === "incomplete" && !objectiveHidden(gig, o));
    return { title: gig.name, sub: step?.text ?? "In progress", when: "Gig" };
  },

  _holoPlan() {
    const api = scApi();
    if (!api) return null;
    const start = api.timestamp();
    const now = api.timestampToDate(start);
    for (let n = 0; n <= PLAN_DAYS; n++) {
      const day = n ? api.timestampToDate(api.timestampPlusInterval(start, { day: n })) : now;
      const [note] = api.getNotesForDay(day.year, day.month, day.day)
        .filter(e => e?.testUserPermission(game.user, "OBSERVER"))
        .map(e => noteView(e))
        .filter(v => n || v.sort < 0 || v.sort >= now.hour * 60 + now.minute)
        .sort((a, b) => a.sort - b.sort);
      if (!note) continue;
      const at = note.sort < 0 ? "" : note.time.split("–")[0];
      return { title: note.title, sub: n === 0 ? "Today" : n === 1 ? "Tomorrow" : `In ${n} days`, when: at || (n ? `+${n}d` : "Today") };
    }
    return null;
  },

  /** The newest screamsheet this character can read. */
  _holoHeadline(ctx, has) {
    const clips = has.has("screamsheet") ? Object.values(store.apps.screamClips ?? {}).filter(c => c.everyone || (c.actorIds ?? []).includes(ctx.actorId)) : [];
    const newest = clips.sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0))[0];
    if (!newest) return { outlet: "CitiNet", headline: has.has("screamsheet") ? "News and search" : "Search netsites" };
    const { outlet, headline } = clipRow(newest);
    return { outlet, headline };
  },

  _holoWeather() {
    const table = store.apps.weather ?? {};
    const row = table[table.now?.today];
    const view = row ? dayView(row, weatherOptions(game.settings.get(MODULE_ID, "weather")).units) : null;
    return view ? { icon: view.icon, label: view.cond, degrees: view.degrees } : { icon: "fas fa-cloud", label: "Weather", degrees: null };
  },

  /* ---------------- The biomonitor ---------------- */

  holoBioData(ctx) {
    const actor = ctx.subject.actor;
    const v = this._holoVitals(ctx);
    const sub = store.apps.subs?.[actor.id] ?? null;
    const plan = sub?.tier ? traumaConfig().tiers[sub.tier] : null;
    return {
      vitals: v ? {
        ...v,
        percent: Math.round(Math.min(1, Math.max(0, v.hp / v.max)) * 100),
        readings: [
          { label: "Pulse", value: `${v.bpm} bpm` },
          { label: "Temperature", value: v.temp },
          { label: "Breathing", value: v.breath },
          { label: "Blood sugar", value: v.sugar }
        ]
      } : null,
      injuries: [...actor.items].filter(i => i.type === "criticalInjury").map(i => i.name),
      warn: hasBiomonitor(actor) && getPhoneSettings(actor).biometrics !== false,
      trauma: this._holoHas(ctx).has("trauma") ? { plan: plan?.name ?? null, covered: covered(sub), lapsed: sub?.status === "lapsed" } : null
    };
  },

  /* ---------------- The shard slots ---------------- */

  holoShardsData(ctx, slots) {
    const slot = openSlot(this, slots);
    if (!slot) return { title: "Shard slots", none: true };
    const row = item => {
      const shard = shardOf(item);
      return { id: item.id, name: item.name, img: item.img, about: shard ? (shard.kind === "virtu" ? "Virtu" : "Data shard") : "Chipware" };
    };
    const shard = slot.data ? shardOf(slot.data) : null;
    const virtu = shard?.kind === "virtu";
    return {
      title: `Shard slot ${slot.index + 1}`,
      chip: slot.chip ? row(slot.chip) : null, // (its text is put in once drawn, see `phone` below)
      data: shard ? {
        ...row(slot.data), title: shard.title || slot.data.name, paragraphs: paragraphs(shard.text), pic: shard.img || null,
        virtu, game: VIRTU_GAMES[shard.game] ?? null, copy: !virtu && this._holoHas(ctx).has("notes")
      } : null,
      loose: slot.chip || slot.data ? [] : looseShards(ctx.subject.actor).map(row).sort((a, b) => a.name.localeCompare(b.name))
    };
  },

  /* ---------------- The Personal Link ---------------- */

  holoLinkData(ctx) {
    const actor = ctx.subject.actor;
    const device = linkedDevice(actor);
    if (!device) return { devices: devicesFor(actor.id).map(d => ({ id: d.id, name: d.name })) };
    const state = holoState(actor);
    return {
      device: {
        name: device.name, pic: device.img || null, paragraphs: paragraphs(device.text),
        asks: (device.asks ?? []).map(a => {
          const asked = askState(state, device.id, a.id);
          return { id: a.id, label: asked ? `${a.label}: ${ASKED[asked]}` : a.label, waiting: asked === "waiting", asked };
        })
      }
    };
  }
};

export const inputs = {
  "input[name=holoSubs]": {
    change(event) {
      this._saveSettings({ holoSubs: event.currentTarget.checked });
    }
  }
};

export const phone = {
  /** A slotted chip's description, as on its sheet but never with the GM's secrets. */
  async render(html) {
    const el = (html?.[0] ?? html)?.querySelector?.(".agent-holo-chip-text");
    const item = el ? sheetItem(this, el.dataset.itemId) : null;
    if (!item) return;
    const div = document.createElement("div");
    div.innerHTML = await TextEditor.enrichHTML(item.system.description?.value ?? "", { secrets: false, relativeTo: item, async: true });
    for (const secret of div.querySelectorAll("section.secret:not(.revealed)")) secret.remove();
    el.replaceChildren(...div.childNodes);
  }
};
