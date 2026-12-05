import { MODULE_ID } from "../config.js";

/*
 * The Holophone: what players have instead of an Agent in a 2070s world (world setting "phoneType"). One view
 * and one theme, no app store, home screen or skins: the people you know, with the Neuroport's biomonitor
 * above and its shard slots below (ui/phone/pages/holophone.js, styles/skins/holophone.css). The GM Phone and
 * every world that keeps Agents are untouched.
 *
 * A Neuroport is the phone and the Biomonitor; a carried holophone has neither the biomonitor nor the slots.
 */

/** Do this world's players have Holophones instead of Agents? */
export const holophoneOn = () => game.settings.get(MODULE_ID, "phoneType") === "holophone";

/** Items that count as an implanted phone and a Biomonitor, and as a carried phone, besides the GM's own names. */
export const NEUROPORT_NAMES = ["neuroport", "neuroport (free)", "neuroport (character generation)"];
export const HANDHELD_NAMES = ["holophone", "handheld holophone"];

/** What a player's phone is called: agentType's "internal" or "agent". */
export function phoneName(type) {
  if (holophoneOn()) return type === "internal" ? "Neuroport" : "Holophone";
  return type === "internal" ? "Internal Agent" : "Agent";
}

/** The one look (AgentPhone's classes, see phoneLook). */
export const HOLO_LOOK = { skin: "holophone", theme: "holophone", dockSide: false, hud: true, forced: true };

/** The window's first size. */
export const HOLO_SIZE = { width: 400, height: 720 };

/**
 * The pages behind the one view, each with its tabs (app ids; "bio" is the Holophone's own page). An app that
 * the GM switched off loses its tab, and a section without tabs isn't offered.
 */
export const SECTIONS = {
  schedule: { title: "Schedule", tabs: { quests: "Gigs", calendar: "Calendar", notes: "Notes" } },
  net: { title: "CitiNet", tabs: { screamsheet: "News", alex: "Search", market: "Great River" } },
  bio: { title: "Biomonitor", tabs: { bio: "Vitals", trauma: "Trauma Team" } },
  weather: { title: "Weather", tabs: { weather: "Weather" } },
  map: { title: "Map", tabs: { map: "Map" } },
  settings: { title: "Settings", tabs: { settings: "Settings" } }
};

/** The module's apps (apps/manifest.js) a Holophone can open. The rest don't exist in the 2070s. */
export const HOLO_APPS = new Set(["calendar", "notes", "screamsheet", "alex", "market", "trauma", "weather", "map"]);

/** The section a page belongs to, or null (the people list, conversations, shard slots). */
export const sectionOf = app => Object.keys(SECTIONS).find(id => app in SECTIONS[id].tabs) ?? null;

/* -------------------------------------------- */
/*  Eyes                                        */
/* -------------------------------------------- */

/** What an implanted phone does to its user's eyes (Edgerunner's Handbook p. 10), which everyone can see. */
export const EYES = {
  normal: { name: "Eyes normal", why: "Idle", tint: "normal" },
  gold: { name: "Eyes gold", why: "On a call", tint: "gold" },
  aloud: { name: "Eyes gold", why: "On a call, out loud", tint: "gold" },
  blue: { name: "Eyes blue", why: "Sending money", tint: "blue" },
  link: { name: "Eyes blue", why: "Plugged in", tint: "blue" }
};

export const eyesOf = ({ onCall = false, aloud = false, paying = false, linked = false } = {}) =>
  onCall ? (aloud ? "aloud" : "gold") : paying ? "blue" : linked ? "link" : "normal";

/* -------------------------------------------- */
/*  Shard slots                                 */
/* -------------------------------------------- */

/** The Mission Kit's item for a Neuroport's two slots: one item, two chips. Not every sheet has it. */
export const SHARD_SLOTS = "Neuroport Shard Slots";
const BUILT_IN = 2;
const SOCKET_NAMES = [SHARD_SLOTS.toLowerCase(), "chipware socket", "budget chipware socket"];
const named = (item, names) => names.includes(item.name.trim().toLowerCase());
const installedInActor = item => !!(item.system.isInstalledInActor ?? item.system.isInstalled);

/** Chipware has no type of its own in the system: it's neuralware no clinic installs. */
const isChip = item =>
  item.type === "cyberware" && item.system.type === "neuralWare" && !item.system.isFoundational && !named(item, SOCKET_NAMES)
  && (item.system.installLocation === "notApplicable" || /\b(chip|shard)\b/i.test(item.name));

/** A character's installed Neuroport, or null. */
export const neuroportOf = actor =>
  [...(actor?.items ?? [])].find(i => i.type === "cyberware" && named(i, NEUROPORT_NAMES) && installedInActor(i)) ?? null;

/**
 * A character's shard slots: [{ id, index, socket, chip }]. `socket` is the item a chip goes into, null for a
 * Neuroport whose two slots aren't on the sheet as an item yet (pages/holophone.js shard-insert adds it). A chip
 * someone installed in the Neuroport itself shows in a free slot.
 */
export function shardSlots(actor) {
  const items = [...(actor?.items ?? [])];
  const port = neuroportOf(actor);
  const sockets = items.filter(i => i.type === "cyberware" && named(i, SOCKET_NAMES) && installedInActor(i));
  const chipsIn = item => (item?.system.installedItems?.list ?? []).map(id => items.find(i => i.id === id)).filter(i => i && isChip(i));
  const slots = sockets.flatMap(socket => {
    const chips = chipsIn(socket);
    return Array.from({ length: Math.max(socket.system.installedItems?.slots ?? 1, chips.length) }, (_, n) => ({ socket, chip: chips[n] ?? null, id: `${socket.id}-${n}` }));
  });
  if (port && !sockets.some(s => named(s, [SHARD_SLOTS.toLowerCase()]))) {
    slots.unshift(...Array.from({ length: BUILT_IN }, (_, n) => ({ socket: null, chip: null, id: `port-${n}` })));
  }
  for (const chip of chipsIn(port)) {
    const free = slots.find(s => !s.chip);
    if (free) free.chip = chip;
  }
  // Data shards go in by the module's own record (the system can't install gear): in the slot they were put
  // in, or the next free one when a chip took it.
  for (const [at, itemId] of holoState(actor).slots.entries()) {
    const item = itemId ? items.find(i => i.id === itemId) : null;
    if (!item || !shardOf(item)) continue;
    const free = !slots[at]?.chip && !slots[at]?.data ? slots[at] : slots.find(s => !s.chip && !s.data);
    if (free) free.data = item;
  }
  return slots.map((slot, index) => ({ data: null, ...slot, index }));
}

/** Chipware and data shards on the sheet that aren't in a slot. */
export function looseShards(actor) {
  const slotted = new Set(shardSlots(actor).map(s => s.data?.id).filter(Boolean));
  return [...(actor?.items ?? [])].filter(i => (isChip(i) && !installedInActor(i) && !i.system.isInstalled) || (shardOf(i) && !slotted.has(i.id)));
}

/* -------------------------------------------- */
/*  Data shards, the Personal Link and virtus   */
/* -------------------------------------------- */

/**
 * What the GM wrote on a shard: { kind: "data"|"virtu", title, text, img, video, game } on any item (the
 * core Memory Chip is gear), or null. A virtu is a picture or video with a line of text, or one of the games.
 */
export const shardOf = item => {
  const shard = item?.flags?.[MODULE_ID]?.shard;
  return shard && typeof shard === "object" ? shard : null;
};

/** The games a virtu shard can hold (their apps run inside the virtu). */
export const VIRTU_GAMES = { roach: "Roach Race", redline: "REDLINE", ncart: "NCART Runner", pigeon: "Flappy Chrome", breach: "BREACH" };

/** The item a data shard goes on: the core Memory Chip, as gear. */
export const MEMORY_CHIP = { name: "Memory Chip", type: "gear", img: "systems/cyberpunk-red-core/icons/compendium/gear/memory_chip.svg" };

/**
 * A character's Neuroport state, on the actor (their players write it): { slots: [itemId|null] the data shard
 * in each slot by index, link: deviceId|null, asks: [{ deviceId, askId, state: "waiting"|"allowed"|"refused" }],
 * virtu: Virtu|null }. Virtu: { title, text, img, video, game, by: "gm"|"shard", ts }.
 * Lists, not keyed objects: a flag update merges objects, so keys could never be taken out.
 */
export function holoState(actor) {
  const raw = actor?.getFlag?.(MODULE_ID, "holo") ?? {};
  return {
    slots: Array.isArray(raw.slots) ? [...raw.slots] : [],
    link: raw.link ?? null,
    asks: Array.isArray(raw.asks) ? [...raw.asks] : [],
    virtu: raw.virtu?.title ? raw.virtu : null
  };
}

/** Change a character's Neuroport state. */
export const setHoloState = (actor, changes) => actor.setFlag(MODULE_ID, "holo", { ...holoState(actor), ...changes });

/** A virtu as it's stored: every key written, so a flag merge leaves nothing of the last one. */
export const virtuData = ({ title, text, img, video, game }, by) => ({
  title: String(title ?? "").slice(0, 80) || "Virtu", text: String(text ?? "").slice(0, 2000), img: img || null, video: video || null,
  game: game in VIRTU_GAMES ? game : null, by, ts: Date.now()
});

/** Where a link's button stands for this character, or null. */
export const askState = (state, deviceId, askId) => state.asks.find(a => a.deviceId === deviceId && a.askId === askId)?.state ?? null;

/**
 * The machines the GM lets characters plug into (world setting "holoDevices"): { [id]: Device }.
 * Device: { id, name, text, img, asks: [{ id, label }], actorIds: [] (the characters it's in reach of) }.
 */
export const holoDevices = () => game.settings.get(MODULE_ID, "holoDevices") ?? {};
export const devicesFor = actorId => Object.values(holoDevices()).filter(d => (d.actorIds ?? []).includes(actorId)).sort((a, b) => a.name.localeCompare(b.name));

/** The device a character is plugged into, if it's still there and in reach. */
export function linkedDevice(actor) {
  const id = holoState(actor).link;
  const device = id ? holoDevices()[id] : null;
  return device && (device.actorIds ?? []).includes(actor.id) ? device : null;
}

/** A device's buttons, one per line of the GM's text: "Unlock the loading door". */
export const asksFrom = text => String(text ?? "").split("\n").map(l => l.trim()).filter(Boolean).slice(0, 8)
  .map((label, n) => ({ id: `a${n}`, label: label.slice(0, 80) }));

/** A HUD label on a token (token flag "hudLabel"): { title, sub, actorIds } seen only by those characters. */
export const hudLabelOf = token => {
  const label = token?.flags?.[MODULE_ID]?.hudLabel;
  return label?.title ? label : null;
};

/* -------------------------------------------- */
/*  Biomonitor                                  */
/* -------------------------------------------- */

/** The readings a Biomonitor makes up from the wound state: only the HP and wounds come from the sheet. */
const READINGS = {
  ok: { bpm: 72, temp: "36.8 °C", breath: "14 a minute", sugar: "92 mg/dL" },
  serious: { bpm: 128, temp: "35.9 °C", breath: "26 a minute", sugar: "71 mg/dL" },
  mortal: { bpm: 41, temp: "34.2 °C", breath: "7 a minute", sugar: "54 mg/dL" }
};

export const readingsFor = state => READINGS[state] ?? READINGS.ok;
