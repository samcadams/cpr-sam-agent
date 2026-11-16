import { AgentPhone } from "./phone/AgentPhone.js";
import { APP_MANIFEST } from "../apps/manifest.js";
import { phoneApps } from "../model/apps.js";

/*
 * One phone app drawn inside another module's element (api.apps.mount), e.g. DataPool or The Garden on
 * a landing page. It is the app's real page: the same data, actions and live redraws as on this user's
 * phone (the GM Phone for GMs, else their character's Agent), without the phone around it (no status
 * bar, dock or notifications) and without calls.
 *
 * It stays on its one app. Anything that would switch app (Garden's "message them" opens Messages)
 * opens this user's own phone there instead.
 *
 * `display: true` is the big-screen version (a hub's Garden, DataPool or Map): no app header and never the GM's
 * side. The app reads `ctx.display`; on a GM's client it shows what everyone sees (no GM tabs, tools or GM-only
 * pins), on a player's what their phone shows.
 */
let count = 0;

export class MountedApp extends AgentPhone {
  /** Can this user's phone open this app now (it exists, is switched on, is installed on their Agent)? */
  static canMount(appId) {
    if (!APP_MANIFEST[appId] || appId === "pool") return false;
    const probe = Object.create(this.prototype); // only reads: no window needed
    const ctx = probe.context();
    if (!ctx) return false;
    return phoneApps({ gm: ctx.perspective === "gm", internal: ctx.internal, installed: probe.installedApps(ctx) }).some(a => a.id === appId);
  }

  /** Draw `appId` into `host` (an HTMLElement). null when this user's phone can't open it. */
  static mount(host, appId, { display = false } = {}) {
    if (!(host instanceof HTMLElement)) throw new Error("apps.mount: give it an HTMLElement to draw into.");
    if (!this.canMount(appId)) return null;
    const app = new this(appId, host, { display });
    AgentPhone.popouts.set(app.id, app); // so store changes, settings and the clock reach it
    app.render(true);
    return app;
  }

  constructor(appId, host, { display = false } = {}) {
    super("mount", { id: `ctp-mount-${appId}-${++count}`, popOut: false });
    this.mountedApp = appId;
    this.app = appId;
    this.host = host;
    this.mounted = true;
    this.display = !!display;
  }

  static get defaultOptions() {
    return foundry.utils.mergeObject(super.defaultOptions, { popOut: false, resizable: false, minimizable: false, dragDrop: [] });
  }

  /** Whose phone it shows: the same as this user's own (see AgentPhone.context). */
  context() {
    const ctx = AgentPhone.prototype.context.call({ mode: game.user.isGM ? "console" : "token" });
    return ctx && this.display ? { ...ctx, display: true } : ctx;
  }

  getData() {
    if (this.app !== this.mountedApp) this._handOff();
    const data = super.getData();
    // The app was switched off (or uninstalled) since: show nothing rather than the Apps page.
    if (this.app !== this.mountedApp) {
      this.app = this.mountedApp;
      data.page = { none: true };
      data.appPartial = null;
    }
    delete data.dock;
    delete data.homeButton;
    data.shade = null;
    data.shadeCount = null;
    return data;
  }

  /** Another app was asked for: open this user's phone on it, and stay on this one. */
  _handOff() {
    if (this.app !== "home") {
      const phone = AgentPhone.primary();
      phone.app = this.app;
      phone.view = this.view;
      if (this.persona) phone.persona = this.persona;
      phone.locked = false;
      phone.render(true);
    }
    this.app = this.mountedApp;
    this.view = null;
  }

  /** The same layout as the phone window's (.ctp-phone-app > .window-content > page), so its styles apply. */
  _injectHTML(html) {
    const root = $(`<div id="${this.id}" class="ctp-phone-app ctp-app-mount${this.display ? " ctp-app-display" : ""} app-${this.mountedApp}"><div class="window-content"></div></div>`);
    root.children().append(html);
    this.host.append(root[0]);
    this._element = root;
  }

  _replaceHTML(element, html) {
    const kept = this._keepFields();
    element.children(".window-content").empty().append(html);
    this._restoreFields(kept);
  }

  async _render(force, options) {
    await super._render(force, options);
    if (!this.rendered) return;
    // Only the phone's colours: a skin's case and bezel don't belong in someone else's panel.
    const html = this.element[0];
    for (const cls of [...html.classList]) if (/^(skin|dock)-/.test(cls)) html.classList.remove(cls);
  }

  /** Take it out of the host element for good, at once (hidden first: no window slide-up). */
  async destroy() {
    AgentPhone.popouts.delete(this.id);
    this.element?.hide();
    await this.close();
  }

  // Not a phone: nobody takes it out or puts it away, it has no dock, and the phone buttons leave it be.
  _stateChanged() {}

  _patchDock() {}

  setPosition() {}
}
