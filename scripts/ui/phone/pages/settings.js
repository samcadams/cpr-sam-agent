import { dropdown } from "./dropdown.js";
import { MODULE_ID } from "../../../config.js";
import { agentsOf, INTERNAL_THEMES, isSilenced, NOTIFY_STYLES, notifyStyle, SKINS, THEMES } from "../../../model/agent.js";
import { DEFAULT_DOCK, DOCK_MAX, phoneApps } from "../../../model/apps.js";
import { appearance, EMOJI_CATALOG, parseEmoji, updateAppearance } from "../../../model/appearance.js";
import { commsOn, feature } from "../../../model/features.js";
import { defaultSound, phoneSound, SOUND_KINDS, soundOptions, soundSrc } from "../../../model/sounds.js";
import { previewSound } from "../../../util/audio.js";

/** The emoji picker's groups, with the emoji already `chosen` lit. */
export function emojiCatalog(chosen) {
  const on = new Set(chosen);
  return Object.entries(EMOJI_CATALOG).map(([name, list]) => ({ name, emoji: list.map(e => ({ e, on: on.has(e) })) }));
}

/*
 * Phone page: the Settings app on a player's phone (which Agent, its look, its reaction keyboard,
 * quick replies). The look
 * part (skin, colour palette, app bar, lock screen…) is shared with the GM Phone, where it sits in
 * the Control app (see lookData and templates/phone/parts/look-settings.hbs).
 * Methods, click actions (data-action), input handlers and dropdowns are installed onto AgentPhone.
 */

export const actions = {
  /** Play this phone's sound of a kind as it's set now (its own choice, or every phone's). */
  "sound-preview"({ kind }) {
    previewSound(phoneSound(this.context()?.settingsOwner, kind));
  },
  "toggle-silent"() {
    const ctx = this.context();
    if (ctx) this._saveSettings({ silent: !isSilenced(ctx.settingsOwner) });
  },
  /** Open or close the emoji picker (players' reaction keyboard, or the GM's set for everyone). */
  "emoji-catalog"() {
    this.emojiCatalogOpen = !this.emojiCatalogOpen;
    this.render();
  },
  /** Add an emoji from the picker, or take it out again. */
  "emoji-toggle"({ emoji }) {
    const current = this._emojiSet();
    this._setEmoji(current.includes(emoji) ? current.filter(e => e !== emoji) : [...current, emoji]);
  },
  /** Player: back to the GM's reaction emoji. */
  "emoji-reset"() {
    this._saveSettings({ emoji: [] });
  }
};

export const dropdowns = {
  skin(value) {
    this._saveSettings({ skin: value });
  },
  /** The colour palette of skins that take one. */
  theme(value) {
    this._saveSettings({ theme: value });
  },
  /** The colour palette of the Internal Agent HUD. */
  internalTheme(value) {
    this._saveSettings({ internalTheme: value });
  }
};

// This phone's sound of each kind ("sound-text", "sound-ring", …): saved, then played to hear it.
for (const kind of Object.keys(SOUND_KINDS)) {
  dropdowns[`sound-${kind}`] = function (value) {
    const ctx = this.context();
    if (!ctx) return;
    this._saveSettings({ sounds: { ...ctx.settings.sounds, [kind]: value } });
    previewSound(soundSrc(value) || defaultSound(kind));
  };
}

export const inputs = {
  /** Which sections of Settings and Control are open (kept across redraws). */
  "details[data-section]": {
    toggle(event) {
      this.sectionsOpen()[event.currentTarget.dataset.section] = event.currentTarget.open;
    }
  },
  "textarea[name=phoneEmoji]": {
    change(event) {
      this._setEmoji(parseEmoji(event.currentTarget.value));
    }
  },
  "textarea[name=quickReplies]": {
    change(event) {
      const quickReplies = event.currentTarget.value.split("\n").map(l => l.trim()).filter(Boolean).slice(0, 12);
      this._saveSettings({ quickReplies });
    }
  },
  /** Getting around: a dock, or a home screen and a Home button. */
  "input[name=navigation]": {
    change(event) {
      const navigation = event.currentTarget.value === "home" ? "home" : "dock";
      this._saveSettings({ navigation });
    }
  },
  /** How a new text shows up on this phone when its conversation isn't open. */
  "input[name=notifyStyle]": {
    change(event) {
      const notify = event.currentTarget.value;
      if (notify in NOTIFY_STYLES) this._saveSettings({ notify });
    }
  },
  "input[name=agentChoice]": {
    change(event) {
      this._saveSettings({ agent: event.currentTarget.value });
    }
  },
  /** On/off settings of this phone. "dock" is the app bar: down the side when on. */
  "input[data-phone-setting]": {
    change(event) {
      const { phoneSetting } = event.currentTarget.dataset;
      const on = event.currentTarget.checked;
      this._saveSettings({ [phoneSetting]: phoneSetting === "dock" ? (on ? "side" : "bottom") : on });
    }
  },
  /** An app on the dock, or off it (then it's on the home screen). */
  "input[data-dock-app]": {
    change(event) {
      const ctx = this.context();
      if (!ctx) return;
      const id = event.currentTarget.dataset.dockApp;
      const current = new Set(ctx.settings.dockApps ?? DEFAULT_DOCK);
      if (event.currentTarget.checked) current.add(id);
      else current.delete(id);
      // Kept in the phone's own app order.
      const ids = phoneApps({ gm: ctx.perspective === "gm", internal: ctx.internal, installed: this.installedApps(ctx) }).map(a => a.id).filter(a => current.has(a));
      this._saveSettings({ dockApps: ids.slice(0, DOCK_MAX) });
    }
  },
  "input[name=hudOpacity]": {
    "input change"(event) {
      const value = Number(event.currentTarget.value);
      this.element[0].style.setProperty("--hud-alpha", value);
      if (event.type === "change") game.settings.set(MODULE_ID, "hudOpacity", value);
    }
  },
  /** Text size: previewed while dragging, saved on release. */
  "input[name=fontScale]": {
    "input change"(event) {
      const value = Number(event.currentTarget.value);
      this.element[0].style.setProperty("--agent-font-scale", value);
      const label = event.currentTarget.parentElement.querySelector(".agent-font-scale-value");
      if (label) label.textContent = `${Math.round(value * 100)}%`;
      if (event.type === "change") game.settings.set(MODULE_ID, "fontScale", value);
    }
  },
  /** Phone and in-world volume (this user's own): the label follows while dragging, saved on release. */
  "input[data-volume]": {
    "input change"(event) {
      const input = event.currentTarget;
      const label = input.parentElement.querySelector(".agent-range-value");
      if (label) label.textContent = `${Math.round(Number(input.value) * 100)}%`;
      if (event.type === "change") game.settings.set(MODULE_ID, input.dataset.volume, Number(input.value));
    }
  }
};

export const methods = {
  settingsData(ctx) {
    const agents = agentsOf(ctx.subject.actor);
    return {
      owner: ctx.subject.name,
      agentChoice: agents.internal && agents.agent ? { internal: ctx.internal } : null,
      look: this.lookData(ctx),
      open: this.sectionsOpen()
    };
  },

  /**
   * The reaction keyboard this phone edits: a player's own (their phone's settings, starting from
   * the GM's set), or on the GM Phone the set every phone gets by default (Control).
   */
  _emojiSet(ctx = this.context()) {
    if (ctx?.perspective === "pc" && ctx.settings.emoji?.length) return ctx.settings.emoji;
    return appearance().emoji;
  },

  _setEmoji(list) {
    const emoji = parseEmoji(list.join(" "));
    if (this.context()?.perspective === "pc") return this._saveSettings({ emoji });
    return updateAppearance(look => (look.emoji = emoji));
  },

  /** How this phone looks and behaves: shown in Settings (players) and Control (GM). */
  lookData(ctx) {
    const s = ctx.settings;
    const holo = ctx.look.skin === "holophone"; // (a player's Holophone, or the GM Phone in a Holophone world)
    const { hud, skin, forced } = ctx.look;
    const info = SKINS[skin] ?? {}; // (a Holophone has one look, which isn't a skin)
    const fontScale = game.settings.get(MODULE_ID, "fontScale");
    const options = (table, current) => Object.entries(table).map(([value, label]) => ({ value, label, selected: value === current }));
    let palette = null;
    if (hud && !holo) palette = dropdown("internalTheme", options(INTERNAL_THEMES, ctx.look.theme), { title: "HUD colours", cls: "agent-wide" });
    else if (info.palettes) palette = dropdown("theme", options(THEMES, ctx.look.theme), { title: "Colour palette", cls: "agent-wide" });
    return {
      hud,
      holo,
      subs: holo && s.holoSubs !== false,
      // A forced Internal Agent picks among the HUDs only.
      skin: holo ? null : dropdown("skin", Object.entries(SKINS).filter(([, k]) => !forced || k.hud).map(([value, k]) => ({ value, label: k.name, selected: value === skin })), { title: "Skin", cls: "agent-wide" }),
      blurb: holo ? null : forced ? `Your Internal Agent projects a HUD over your eyes. ${info.blurb}` : info.blurb,
      palette,
      canDockSide: !!info.dockSide,
      dockSide: ctx.look.dockSide,
      freeInternal: ctx.internal && !ctx.holo && feature("freeInternal") ? { on: !!s.freeInternal } : null,
      dock: holo && ctx.perspective === "pc" ? null : this._dockChoices(ctx),
      homeNavigation: this.homeNavigation(ctx),
      hudOpacity: hud ? game.settings.get(MODULE_ID, "hudOpacity") : null,
      opacityLabel: "HUD opacity",
      fontScale: { value: fontScale, percent: Math.round(fontScale * 100) },
      // This phone's sounds; a WatchBox alarm only for a character's Agent (an Internal Agent has none).
      sounds: Object.entries(SOUND_KINDS)
        .filter(([kind]) => kind !== "alarm" || (ctx.perspective === "pc" && !ctx.internal))
        .map(([kind, { label }]) => ({ kind, label, picker: dropdown(`sound-${kind}`, soundOptions(kind, s.sounds?.[kind] ?? "", { phone: true }), { title: label, cls: "agent-wide" }) })),
      volumes: [
        { key: "volume", label: "Phone volume" },
        { key: "worldVolume", label: "In-world volume" }
      ].map(v => {
        const value = game.settings.get(MODULE_ID, v.key);
        return { ...v, value, percent: Math.round(value * 100) };
      }),
      notify: Object.entries(NOTIFY_STYLES).map(([value, label]) => ({ value, label, checked: value === notifyStyle(ctx.settingsOwner) })),
      lockScreen: !!s.lockScreen,
      // Messages' own: new-text notifications, split view and SIM tiles (while Communications are on).
      comms: commsOn(),
      split: !!s.split,
      simTiles: ctx.perspective === "gm" ? { on: !!s.simTiles } : null
    };
  },

  /** Settings' and Control's sections, open or closed: the first few start open. */
  sectionsOpen() {
    return (this.openSections ??= { agent: true, look: true, characters: true, apps: true });
  },

  /** The dock checklist: every app this phone has, ticked if it's on the dock (at most DOCK_MAX). */
  _dockChoices(ctx) {
    const { dock } = this.dockSplit(ctx);
    const on = new Set(dock.map(a => a.id));
    const full = on.size >= DOCK_MAX;
    const apps = phoneApps({ gm: ctx.perspective === "gm", internal: ctx.internal, installed: this.installedApps(ctx) });
    return { apps: apps.map(a => ({ ...a, on: on.has(a.id), disabled: full && !on.has(a.id) })), max: DOCK_MAX };
  }
};
