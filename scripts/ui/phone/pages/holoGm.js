import { formDialog, formIn } from "../../dialogs/formDialog.js";
import { DIALOGS, MODULE_ID } from "../../../config.js";
import { agentType } from "../../../model/agent.js";
import { appFeature, vitalsOf, WOUND_LABELS } from "../../../model/apps.js";
import { playerCharacters } from "../../../model/contacts.js";
import { feature } from "../../../model/features.js";
import {
  asksFrom, holoDevices, holophoneOn, holoState, hudLabelOf, linkedDevice, MEMORY_CHIP, setHoloState, shardSlots, VIRTU_GAMES, virtuData
} from "../../../model/holophone.js";
import { displayName } from "../../../model/threads.js";
import { imagePath } from "../../../host/validate.js";
import { store } from "../../../store.js";
import { PHONE_STATUS } from "../../phoneStatus.js";

/*
 * The GM Phone's Holophones page (a Holophone world only, model/holophone.js): a peek at each character's
 * Holophone (eyes, vitals, slots, link, virtu, call) with the GM's controls beside it: give a data or virtu shard,
 * start or end a virtu, set up the machines a Personal Link plugs into, and label tokens for some characters.
 * Asks from a link come to the GM as cards (host/holo.js). Methods and click actions are installed onto AgentPhone.
 */

/** The games a virtu can run: the ones the GM hasn't switched off. */
const games = () => Object.entries(VIRTU_GAMES).filter(([id]) => feature(appFeature(id))).map(([id, name]) => ({ id, name }));

/** Characters with a phone, for the "who" lists. */
const people = (checked = []) => playerCharacters().filter(a => agentType(a)).map(a => ({ id: a.id, name: displayName(a), checked: checked.includes(a.id) }))
  .sort((a, b) => a.name.localeCompare(b.name));

const names = ids => ids.map(id => game.actors.get(id)).filter(Boolean).map(displayName);
const list = arr => arr.join(", ") || "Nobody";

/** A form's fields: one value each, and every ticked `actorIds`. */
function fields(html) {
  const form = new FormData(formIn(html));
  const out = Object.fromEntries([...form.entries()].filter(([k]) => k !== "actorIds").map(([k, v]) => [k, String(v).trim()]));
  out.actorIds = form.getAll("actorIds").map(String).filter(id => game.actors.has(id));
  return out;
}

/** The picture and video buttons, and the virtu-only rows following the Kind select. */
function wire(html) {
  const form = formIn(html);
  for (const button of form.querySelectorAll(".agent-holo-pick")) {
    button.addEventListener("click", () => {
      const input = form.querySelector(`[name=${button.dataset.target}]`);
      new FilePicker({ type: button.dataset.type, current: input.value, callback: path => (input.value = path) }).render(true);
    });
  }
  const kind = form.querySelector("[name=kind]");
  const showKind = () => form.querySelectorAll(".agent-holo-virtu-only").forEach(el => (el.hidden = kind.value !== "virtu"));
  if (kind) {
    kind.addEventListener("change", showKind);
    showKind();
  }
}

const media = f => ({ img: imagePath(f.img), video: imagePath(f.video), game: f.game in VIRTU_GAMES ? f.game : null });

export const actions = {
  "holo-gm-sheet"({ actorId }) {
    game.actors.get(actorId)?.sheet.render(true);
  },

  /** A data or virtu shard, on a Memory Chip in their gear. */
  async "holo-gm-shard"({ actorId }) {
    const actor = game.actors.get(actorId);
    if (!actor) return;
    const f = await formDialog({
      title: `A shard for ${displayName(actor)}`, template: DIALOGS.holoShard, data: { name: displayName(actor), games: games() },
      label: "Give it", callback: fields, render: wire
    });
    if (!f) return;
    const virtu = f.kind === "virtu";
    const title = f.title || (virtu ? VIRTU_GAMES[f.game] ?? "Virtu" : "Unmarked shard");
    const shard = { kind: virtu ? "virtu" : "data", title, text: f.text.slice(0, 4000), ...(virtu ? media(f) : { img: imagePath(f.img), video: null, game: null }) };
    await actor.createEmbeddedDocuments("Item", [{ ...MEMORY_CHIP, name: `${virtu ? "Virtu shard" : "Memory Chip"}: ${title}`, flags: { [MODULE_ID]: { shard } } }]);
    ui.notifications.info(`${displayName(actor)} has a new shard: ${title}.`);
  },

  /** A virtu straight into their eyes (the GM's own, not from a shard). */
  async "holo-gm-virtu"({ actorId }) {
    const f = await formDialog({
      title: "Start a virtu", template: DIALOGS.holoVirtu, data: { people: people(actorId ? [actorId] : []).filter(p => this._holoImplanted(p.id)), games: games() },
      label: "Start it", callback: fields, render: wire
    });
    if (!f?.actorIds.length) return;
    const virtu = virtuData({ title: f.title || VIRTU_GAMES[f.game], text: f.text, ...media(f) }, "gm");
    for (const id of f.actorIds) await setHoloState(game.actors.get(id), { virtu });
  },

  async "holo-gm-wake"({ actorId }) {
    const actor = game.actors.get(actorId);
    if (actor) await setHoloState(actor, { virtu: null });
  },

  /** Add or change a machine a Personal Link can plug into. */
  async "holo-gm-device"({ deviceId }) {
    const all = holoDevices();
    const device = all[deviceId] ?? { name: "", text: "", img: "", asks: [], actorIds: [] };
    const f = await formDialog({
      title: deviceId ? `Edit ${device.name}` : "A device to plug into", template: DIALOGS.holoDevice,
      data: { device, asks: (device.asks ?? []).map(a => a.label).join("\n"), people: people(device.actorIds ?? []).filter(p => this._holoImplanted(p.id)) },
      label: "Save", callback: fields, render: wire
    });
    if (!f) return;
    const id = deviceId || foundry.utils.randomID();
    const next = { id, name: f.name.slice(0, 60) || "Terminal", text: f.text.slice(0, 4000), img: imagePath(f.img), asks: asksFrom(f.asks), actorIds: f.actorIds };
    await game.settings.set(MODULE_ID, "holoDevices", { ...all, [id]: next });
  },

  async "holo-gm-device-delete"({ deviceId }) {
    const all = holoDevices();
    const device = all[deviceId];
    if (!device) return;
    const ok = await Dialog.confirm({ title: "Delete device", content: `<p>Delete ${foundry.utils.escapeHTML?.(device.name) ?? device.name}? Anyone plugged into it is unplugged.</p>` });
    if (!ok) return;
    const { [deviceId]: gone, ...rest } = all;
    await game.settings.set(MODULE_ID, "holoDevices", rest);
  },

  /** A HUD label on the tokens selected on the canvas. */
  async "holo-gm-label"() {
    const tokens = canvas.tokens?.controlled ?? [];
    if (!tokens.length) return ui.notifications.warn("Select the tokens to label first.");
    const label = hudLabelOf(tokens[0].document) ?? { title: "", sub: "", actorIds: [] };
    const f = await formDialog({
      title: "HUD label", template: DIALOGS.holoLabel,
      data: { tokens: tokens.map(t => t.document.name).join(", "), label, people: people(label.actorIds ?? []) },
      label: "Label", callback: fields
    });
    if (!f) return;
    const hudLabel = f.title ? { title: f.title.slice(0, 40), sub: f.sub.slice(0, 60), actorIds: f.actorIds } : null;
    for (const t of tokens) await t.document.update({ [`flags.${MODULE_ID}.hudLabel`]: hudLabel });
    this.render();
  },

  async "holo-gm-unlabel"({ tokenId }) {
    await canvas.scene?.tokens.get(tokenId)?.update({ [`flags.${MODULE_ID}.hudLabel`]: null });
    this.render();
  }
};

export const methods = {
  /** Does this character have an implanted phone (a Neuroport), so slots, link and virtus? */
  _holoImplanted(actorId) {
    return agentType(game.actors.get(actorId)) === "internal";
  },

  /** The Holophones page. */
  holoGmData() {
    const devices = Object.values(holoDevices()).sort((a, b) => a.name.localeCompare(b.name));
    const pcs = playerCharacters().filter(a => agentType(a)).sort((a, b) => displayName(a).localeCompare(displayName(b)));
    const calls = [...store.calls.values()];
    return {
      people: pcs.map(actor => {
        const internal = agentType(actor) === "internal";
        const state = holoState(actor);
        const v = vitalsOf(actor);
        const effect = actor.effects?.find(e => e.statuses?.has?.(PHONE_STATUS));
        const call = calls.find(c => c.participants.some(p => p.actorId === actor.id && p.state === "joined"));
        const me = call?.participants.find(p => p.actorId === actor.id);
        const device = internal ? linkedDevice(actor) : null;
        return {
          id: actor.id,
          name: displayName(actor),
          img: actor.img,
          internal,
          eyes: effect?.name ?? (internal ? "Eyes normal" : "Handheld holophone"),
          vitals: v ? { hp: v.hp, max: v.max, label: v.state ? WOUND_LABELS[v.state] : "Stable", state: v.state ?? "ok" } : null,
          slots: internal ? shardSlots(actor).map(s => ({ label: `Slot ${s.index + 1}`, value: s.chip?.name ?? s.data?.name ?? "Empty", empty: !s.chip && !s.data })) : [],
          link: device ? device.name : null,
          waiting: device ? state.asks.filter(a => a.deviceId === device.id && a.state === "waiting").length : 0,
          virtu: internal ? state.virtu?.title ?? null : null,
          call: call ? { with: call.participants.filter(p => p !== me && p.state === "joined").map(p => p.name).join(", ") || "Ringing", aloud: !!me?.aloud } : null
        };
      }),
      devices: devices.map(d => ({
        id: d.id,
        name: d.name,
        reach: list(names(d.actorIds ?? [])),
        plugged: list(pcs.filter(a => linkedDevice(a)?.id === d.id).map(displayName)),
        asks: (d.asks ?? []).map(a => a.label).join(" · ")
      })),
      labels: [...(canvas.scene?.tokens ?? [])].map(t => ({ t, label: hudLabelOf(t) })).filter(x => x.label)
        .map(({ t, label }) => ({ tokenId: t.id, name: t.name, title: label.title, sub: label.sub, who: list(names(label.actorIds ?? [])) })),
      selected: (canvas.tokens?.controlled ?? []).length,
      games: games().length > 0
    };
  },

  /** The GM Phone's head in a Holophone world: the clock, the notifications and the way to this page. */
  holoGmFrame(data) {
    return { gm: true, count: data.shadeCount ?? null, online: this.online, holos: holophoneOn() };
  }
};
