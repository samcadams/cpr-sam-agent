import { gm } from "./validate.js";
import { askState, holoDevices, holoState, setHoloState } from "../model/holophone.js";
import { canActFor } from "../model/permissions.js";
import { displayName } from "../model/threads.js";
import { clean } from "../util/text.js";

/*
 * Host: the Holophone's parts that need the GM (model/holophone.js). A Personal Link's buttons ask the GM, who
 * allows or refuses them from a card; the GM types subtitles into a call; a player says whether they're talking
 * in their head or out loud. Methods run on the store (`this`); see host/index.js.
 */

/** How many subtitle lines a call keeps. */
const MAX_SUBS = 30;
const MAX_SUB = 400;

export const requests = {
  "holo-ask": "_onHoloAsk",
  "holo-answer": gm("_onHoloAnswer"),
  "call-sub": gm("_onCallSub"),
  "call-voice": "_onCallVoice"
};

const ANSWERS = new Set(["allowed", "refused"]);

export const methods = {
  /** A button on the device they're plugged into: waits for the GM. */
  async _onHoloAsk(user, { actorId, deviceId, askId }) {
    const actor = game.actors.get(actorId);
    const device = holoDevices()[deviceId];
    const ask = device?.asks?.find(a => a.id === askId);
    if (!actor || !ask || !actor.testUserPermission(user, "OWNER")) return;
    const state = holoState(actor);
    if (state.link !== deviceId || !(device.actorIds ?? []).includes(actorId) || askState(state, deviceId, askId) === "waiting") return;
    await this._holoAnswer(actor, deviceId, askId, "waiting");
    const data = { actorId, deviceId, askId };
    this._gmCard({
      id: `holo-ask:${actorId}:${deviceId}:${askId}`,
      title: `Personal Link: ${device.name}`,
      body: `${displayName(actor)} asks: ${ask.label}`,
      icon: "fa-plug",
      actions: [
        { label: "Allow", icon: "fa-check", request: "holo-answer", data: { ...data, answer: "allowed" } },
        { label: "Refuse", icon: "fa-xmark", request: "holo-answer", data: { ...data, answer: "refused" } }
      ]
    });
  },

  async _onHoloAnswer(user, { actorId, deviceId, askId, answer }) {
    const actor = game.actors.get(actorId);
    if (!actor || !ANSWERS.has(answer) || !holoDevices()[deviceId]?.asks?.some(a => a.id === askId)) return;
    await this._holoAnswer(actor, deviceId, askId, answer);
  },

  _holoAnswer(actor, deviceId, askId, state) {
    const asks = holoState(actor).asks.filter(a => !(a.deviceId === deviceId && a.askId === askId));
    return setHoloState(actor, { asks: [...asks, { deviceId, askId, state }] });
  },

  /** GM: a line of subtitles in a call, as one of its NPCs there; `orig` is what was said before translation. */
  _onCallSub(user, { callId, key, text, orig }) {
    const call = this.calls.get(callId);
    const from = call?.participants.find(p => p.key === key && p.state === "joined" && canActFor(user, p));
    text = clean(text ?? "", MAX_SUB);
    if (!from || !text) return;
    call.subs = [...(call.subs ?? []), { key, name: from.name, text, orig: clean(orig ?? "", MAX_SUB) || null, ts: Date.now() }].slice(-MAX_SUBS);
    this._pushCall(call);
  },

  /** A player talking in their head (nobody nearby hears) or out loud. */
  _onCallVoice(user, { callId, key, aloud }) {
    const call = this.calls.get(callId);
    const p = call?.participants.find(x => x.key === key && canActFor(user, x));
    if (!p || !p.actorId || !!p.aloud === !!aloud) return;
    p.aloud = !!aloud;
    this._pushCall(call);
  }
};
