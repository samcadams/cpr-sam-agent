import { MODULE_ID } from "../config.js";
import { holophoneOn, hudLabelOf } from "../model/holophone.js";

/*
 * HUD labels (a Holophone world, model/holophone.js hudLabelOf): a tag the GM puts on a token, drawn beside it
 * for the players of the characters the GM picked, as their HUD would show it. GMs see every label, dimmed.
 * Set on the GM Phone's Holophones page (ui/phone/pages/holoGm.js).
 */

const KEY = "_ctpHudLabel";
const PAD = 6;

/** Does this user play one of the characters the label is for? */
const forMe = label => (label.actorIds ?? []).some(id => game.actors.get(id)?.testUserPermission(game.user, "OWNER"));

function build(label, mine) {
  const box = new PIXI.Container();
  const style = (size, weight, fill) => ({ fontFamily: "Inter, Signika, sans-serif", fontSize: size, fontWeight: weight, fill });
  const title = new PIXI.Text(label.title, style(15, "600", 0xafd7f0));
  const sub = label.sub ? new PIXI.Text(label.sub, style(12, "400", 0xc9d4d8)) : null;
  title.position.set(PAD, PAD - 2);
  if (sub) sub.position.set(PAD, title.y + title.height);
  const w = Math.max(title.width, sub?.width ?? 0) + PAD * 2;
  const h = title.height + (sub?.height ?? 0) + PAD * 2 - 4;
  const bg = new PIXI.Graphics().lineStyle(1, 0xafd7f0, 1).beginFill(0x0a0d10, 0.85).drawRect(0, 0, w, h).endFill();
  box.addChild(bg, title);
  if (sub) box.addChild(sub);
  box.alpha = mine ? 1 : 0.6;
  box.eventMode = "none";
  return box;
}

/** Draw, change or take off a token's label (only when it changed: this runs on every token refresh). */
function sync(token) {
  const label = holophoneOn() ? hudLabelOf(token.document) : null;
  const mine = !!label && forMe(label);
  const shown = label && (mine || game.user.isGM);
  const key = shown ? JSON.stringify([label.title, label.sub, mine, token.w]) : null;
  let box = token[KEY];
  if (box?.destroyed) box = token[KEY] = null;
  if ((box?.key ?? null) === key) return;
  box?.destroy({ children: true });
  token[KEY] = null;
  if (!key) return;
  box = build(label, mine);
  box.key = key;
  box.position.set(token.w + 6, 4);
  token[KEY] = token.addChild(box);
}

export function installHudLabels() {
  Hooks.on("drawToken", sync);
  Hooks.on("refreshToken", sync);
  Hooks.on("updateToken", (doc, changes) => {
    if (changes.flags?.[MODULE_ID] && "hudLabel" in changes.flags[MODULE_ID] && doc.object) sync(doc.object);
  });
}
