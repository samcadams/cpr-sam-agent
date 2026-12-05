import { attachPhotoDialog, fieldsDialog, moneyDialog, pickJobDialog, scheduleDialog } from "../../dialogs/forms.js";
import { openLocation, pickLocation } from "../../location.js";
import { findContact, getContacts } from "../../../model/contacts.js";
import { getService } from "../../../model/services.js";
import { canSendImages, commsOn, feature } from "../../../model/features.js";
import { formatMoney, hasWallet } from "../../../model/money.js";
import { QUEST_LABELS } from "../../../model/quests.js";
import { store } from "../../../store.js";
import { scheduleLabel } from "../../../util/agentTime.js";
import { playPhoneSound } from "../../../util/audio.js";

/*
 * Phone page parts: the message box, attachments, quick replies, reactions and money.
 * Methods, click actions (data-action) and input handlers are installed onto AgentPhone.
 */

export const actions = {
  send() {
    this._send(this.element.find(".agent-compose textarea")[0]);
  },
  /** GM: send what's in the box later, at a time on the phones' clock (host/texts.js). */
  async schedule() {
    const key = this.draftKey;
    const typed = this.element.find(".agent-compose textarea").val()?.trim();
    if (!typed && !this.locations[key] && !this.images[key] && !this.jobs[key]) return ui.notifications.warn("Write the text to schedule first.");
    const at = await scheduleDialog();
    if (at && this.draftKey === key) this._send(this.element.find(".agent-compose textarea")[0], at);
  },
  unschedule({ scheduledId }) {
    store.request("unschedule-text", { id: scheduledId });
  },
  "text-edit"({ messageId }) {
    this._editText(messageId);
  },
  "text-delete"({ messageId }) {
    this._deleteText(messageId);
  },
  "quick-reply"({ text }) {
    this._sendMessage(text);
  },
  /** The + button left of the message box: opens or closes the attachments menu. */
  "attach-menu"(_data, event) {
    const menu = this.element.find(".agent-attach-menu")[0];
    if (!menu) return;
    menu.hidden = !menu.hidden;
    event.currentTarget.setAttribute("aria-expanded", String(!menu.hidden));
  },
  "attach-location"() {
    this._attachLocation();
  },
  "clear-location"() {
    delete this.locations[this.draftKey];
    this.render();
  },
  "open-location"(d) {
    const place = { sceneId: d.sceneId || null, noteId: d.noteId || null, x: Number(d.x), y: Number(d.y) };
    // A place on the Map (apps/map) opens there when this phone has it; else on its scene.
    if (this.mapOpen?.(place)) return;
    if (place.sceneId) openLocation(place);
  },
  "attach-photo"() {
    this._attachPhoto();
  },
  "attach-job"() {
    this._attachJob();
  },
  "clear-job"() {
    delete this.jobs[this.draftKey];
    this.render();
  },
  "job-accept"({ messageId }) {
    this._respondJob(messageId, true);
  },
  "job-decline"({ messageId }) {
    this._respondJob(messageId, false);
  },
  "job-open"({ questId }) {
    this.app = "quests";
    this.questId = questId;
    this.render();
  },
  "clear-photo"() {
    delete this.images[this.draftKey];
    this.render();
  },
  "open-photo"({ src }) {
    new ImagePopout(src, { title: "Photo", shareable: false }).render(true);
  },
  react({ messageId, emoji }) {
    this._react(messageId, emoji);
  },
  "react-open"({ messageId }, event) {
    this._openEmojiPicker(messageId, event.currentTarget);
  },
  "pick-emoji"({ emoji }) {
    const picker = this.element.find(".agent-emoji-picker")[0];
    if (picker?.dataset.messageId) this._react(picker.dataset.messageId, emoji);
    if (picker) picker.hidden = true;
    this._flush();
  },
  money() {
    this._money();
  },
  "money-pay"({ messageId }) {
    this._moneyRespond(messageId, "pay");
  },
  "money-decline"({ messageId }) {
    this._moneyRespond(messageId, "decline");
  },
  "money-cancel"({ messageId }) {
    this._moneyRespond(messageId, "cancel");
  },
  "money-transfer"({ messageId }) {
    this._moneyRespond(messageId, "transfer");
  }
};

export const inputs = {
  ".agent-compose textarea": {
    input(event) {
      this.drafts[this.draftKey] = event.currentTarget.value;
    },
    keydown(event) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        this._send(event.currentTarget);
      }
    }
  },
  // Clicking anywhere else closes the emoji picker and the phone-line list; any click but the + closes the attach menu.
  ".agent-phone": {
    click(event) {
      for (const [popover, opener] of [[".agent-emoji-picker", "react-open"], [".agent-line-picker", "service-call"]]) {
        const el = this.element.find(popover)[0];
        if (el && !el.hidden && !event.target.closest(`${popover}, [data-action=${opener}]`)) el.hidden = true;
      }
      const attach = this.element.find(".agent-attach-menu")[0];
      if (attach && !attach.hidden && !event.target.closest("[data-action=attach-menu]")) {
        attach.hidden = true;
        this.element.find("[data-action=attach-menu]").attr("aria-expanded", "false");
      }
      this._flush();
    }
  }
};

export const methods = {
  /** Open the conversation with one of `actorId`'s contacts, `text` typed in the box (DataPool's "Send to…"). */
  composeTo(actorId, contact, text) {
    if (!commsOn()) return ui.notifications.warn("Messages are off right now.");
    this.view = { kind: "direct", threadId: null, actorId, contact, hidden: false };
    this.app = "messages";
    this.locked = false;
    this.notesOpen = false;
    this.drafts[this.draftKey] = text;
    this.render(true);
  },

  _send(textarea, at = null) {
    if (this._sendMessage(textarea?.value.trim() ?? "", at) && textarea) {
      textarea.value = "";
      delete this.drafts[this.draftKey];
    }
  },

  /**
   * Send text plus whatever location/photo is attached. Returns true if it went out. GM: `at` (from
   * scheduleDialog) schedules it instead.
   */
  _sendMessage(text, at = null) {
    const key = this.draftKey;
    const location = this.locations[key] ?? null;
    const image = this.images[key] ?? null;
    const job = this.jobs[key] ?? null;
    const ctx = this.context();
    if ((!text && !location && !image && !job) || !this.view || !ctx) return false;
    let sent = false;
    const v = this.view;
    const go = (type, data) => (at ? store.request("schedule-text", { ...at, request: { ...data, type } }) : store.request(type, data));
    if (v.kind === "direct") {
      const thread = this.resolveDirect();
      sent = go("send", { threadId: thread?.id, actorId: v.actorId, contact: v.contact, hidden: v.hidden, text, location, image, job });
    } else if (v.kind === "group") {
      const as = this.groupSpeaker(ctx, store.threads.get(v.groupId));
      if (as) sent = go("group-send", { groupId: v.groupId, as, text, location, image, job });
    } else if (v.kind === "service" && this.isGM) {
      const thread = store.findServiceThread(v.actorId, v.serviceId);
      sent = go("service-reply", { threadId: thread?.id, actorId: v.actorId, serviceId: v.serviceId, text, location, image, job });
    } else if (v.kind === "service") {
      sent = store.request("service-send", { actorId: v.actorId, serviceId: v.serviceId, text, location, image });
    }
    if (sent && (location || image || job)) {
      delete this.locations[key];
      delete this.images[key];
      delete this.jobs[key];
      this.render();
    }
    return sent;
  },

  /** The open conversation's thread (direct, group or service), if it has one yet. */
  _openThread() {
    const v = this.view;
    if (v?.kind === "direct") return this.resolveDirect();
    if (v?.kind === "service") return store.findServiceThread(v.actorId, v.serviceId);
    if (v?.kind === "group") return store.threads.get(v.groupId) ?? null;
    return null;
  },

  /** GM: change a sent text's words on every phone that has it (host/texts.js). */
  async _editText(messageId) {
    const thread = this._openThread();
    const message = thread?.messages.find(m => m.id === messageId);
    if (!message) return;
    const values = await fieldsDialog({ title: "Edit text", fields: [{ name: "text", label: "Text", type: "textarea", value: message.text ?? "" }] });
    if (values?.text && values.text !== message.text) store.request("edit-text", { threadId: thread.id, messageId, text: values.text });
  },

  /** GM: take a sent text off every phone that has it. */
  _deleteText(messageId) {
    const thread = this._openThread();
    if (!thread?.messages.some(m => m.id === messageId)) return;
    Dialog.confirm({
      title: "Delete text",
      content: "<p>Delete this text from every phone? This can't be undone.</p>",
      yes: () => store.request("delete-text", { threadId: thread.id, messageId })
    });
  },

  /** GM: the texts scheduled in the open conversation (host/texts.js), soonest first. */
  _scheduledHere() {
    const v = this.view;
    if (!this.isGM || !v) return [];
    const thread = this._openThread();
    const here = r => {
      if (v.kind === "direct") return r.type === "send" && (r.threadId ? r.threadId === thread?.id : r.actorId === v.actorId && r.contact === (thread?.contact ?? v.contact));
      if (v.kind === "group") return r.type === "group-send" && r.groupId === v.groupId;
      return v.kind === "service" && r.type === "service-reply" && r.actorId === v.actorId && r.serviceId === v.serviceId;
    };
    return [...store.scheduled.values()].filter(s => here(s.request)).sort((a, b) => a.at - b.at).map(s => ({
      id: s.id,
      text: s.request.text || (s.request.image ? "Photo" : s.request.location ? "Location" : "Job offer"),
      when: scheduleLabel(s)
    }));
  },

  /** Toggle my reaction on a message in the open conversation. */
  _react(messageId, emoji) {
    const ctx = this.context();
    const v = this.view;
    if (!ctx || !v) return;
    let threadId;
    let as;
    if (v.kind === "direct") threadId = this.resolveDirect()?.id;
    else if (v.kind === "service") threadId = store.findServiceThread(v.actorId, v.serviceId)?.id;
    else if (v.kind === "group") {
      threadId = v.groupId;
      as = this.groupSpeaker(ctx, store.threads.get(v.groupId));
      if (!as) return;
    }
    if (threadId) store.request("react", { threadId, messageId, emoji, as });
  },

  _openEmojiPicker(messageId, button) {
    const picker = this.element.find(".agent-emoji-picker")[0];
    const phone = this.element.find(".agent-phone")[0];
    if (!picker || !phone) return;
    if (!picker.hidden && picker.dataset.messageId === messageId) {
      picker.hidden = true;
      return;
    }
    picker.dataset.messageId = messageId;
    picker.hidden = false;
    const box = phone.getBoundingClientRect();
    const at = button.getBoundingClientRect();
    const top = Math.min(at.bottom - box.top + 4, box.height - picker.offsetHeight - 8);
    picker.style.top = `${Math.max(8, top)}px`;
  },

  /** The wallet this phone pays from in the open conversation: the PC, or (GM) the contact's linked sheet. */
  _myWallet() {
    const ctx = this.context();
    const v = this.view;
    if (!ctx || !v) return null;
    if (ctx.perspective === "pc") return game.actors.get(ctx.actorId);
    if (v.kind !== "direct") return null;
    const thread = this.resolveDirect();
    const actor = game.actors.get(v.actorId);
    const id = thread?.contactActorId ?? findContact(getContacts(actor), thread?.contact ?? v.contact)?.actorId;
    return id ? game.actors.get(id) : null;
  },

  /** Send or request money in the open conversation. */
  async _money() {
    const v = this.view;
    if (!v || !["direct", "service"].includes(v.kind)) return;
    const mine = this._myWallet();
    const wallet = hasWallet(mine) ? mine : null;
    const balance = wallet?.system.wealth.value ?? null;
    // The GM says who it's paying as, and whose sheet the money comes from (if any).
    let as = null;
    if (this.isGM) as = v.kind === "service" ? getService(v.serviceId)?.name ?? null : this.resolveDirect()?.contact ?? v.contact;
    // A Holophone's eyes go blue for it (pages/holophone.js).
    if (this.context()?.holo) return this._holoPay(() => this._sendMoney(wallet, as, balance));
    return this._sendMoney(wallet, as, balance);
  },

  /** Ask how much, and send or request it. True once money is on its way. */
  async _sendMoney(wallet, as, balance) {
    const v = this.view;
    const result = await moneyDialog(wallet, as);
    if (!result || !(result.amount > 0)) return;
    if (result.kind === "send" && balance !== null && balance < result.amount) {
      return ui.notifications.warn(`Not enough funds: ${formatMoney(balance)} available.`);
    }
    const target = v.kind === "service"
      ? { actorId: v.actorId, serviceId: v.serviceId }
      : { threadId: this.resolveDirect()?.id, actorId: v.actorId, contact: v.contact, hidden: v.hidden };
    return !!store.request("money-send", { ...target, ...result }) && result.kind === "send";
  },

  _moneyRespond(messageId, action) {
    const v = this.view;
    const thread = v?.kind === "service" ? store.findServiceThread(v.actorId, v.serviceId) : this.resolveDirect();
    const message = thread?.messages.find(m => m.id === messageId);
    if (!message?.money) return;
    if (action === "pay") {
      const wallet = this._myWallet();
      if (hasWallet(wallet) && wallet.system.wealth.value < message.money.amount) {
        return ui.notifications.warn(`Not enough funds: ${formatMoney(wallet.system.wealth.value)} available.`);
      }
    }
    if (store.request("money-respond", { threadId: thread.id, messageId, action }) && action === "transfer") {
      playPhoneSound("money", this.context()?.settingsOwner); // cash sound as the funds land
    }
  },

  /** Pick a photo to attach to the next message: from the server (GM), or upload / link / server (players). */
  async _attachPhoto() {
    const key = this.draftKey;
    if (!canSendImages(game.user) || !key) return;
    const attach = path => {
      if (!path) return;
      this.images[key] = path;
      this.render();
    };
    if (this.isGM) return new FilePicker({ type: "image", callback: attach }).render(true);
    attach(await attachPhotoDialog());
  },

  /** Pick a map pin (Note) to attach to the next message. */
  /** GM: choose a job to offer with the next message. */
  async _attachJob() {
    const key = this.draftKey;
    if (!key || !feature("jobs")) return;
    const quests = [...store.quests.values()].sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
    if (!quests.length) return ui.notifications.info("No jobs yet: create one in the Jobs app first.");
    const questId = await pickJobDialog(quests.map(q => ({
      id: q.id, name: q.name, status: QUEST_LABELS[q.status], hidden: q.hidden, selected: q.id === this.jobs[key]
    })));
    if (!questId) return;
    this.jobs[key] = questId;
    this.render();
  },

  /** Player: accept or decline a job offered in the open conversation. */
  _respondJob(messageId, accept) {
    const ctx = this.context();
    const v = this.view;
    let threadId = null;
    let as = null;
    if (v?.kind === "direct") threadId = this.resolveDirect()?.id;
    else if (v?.kind === "service") threadId = store.findServiceThread(v.actorId, v.serviceId)?.id;
    else if (v?.kind === "group") {
      threadId = v.groupId;
      as = this.groupSpeaker(ctx, store.threads.get(v.groupId));
    }
    if (threadId) store.request("job-respond", { threadId, messageId, accept, as });
  },

  async _attachLocation() {
    const key = this.draftKey;
    if (!feature("locations")) return;
    const ctx = this.context();
    const token = ctx?.perspective === "pc" ? ctx.subject.token : null;
    const current = token?.scene
      ? { sceneId: token.scene.id, sceneName: token.scene.navName || token.scene.name, noteId: null, x: token.center.x, y: token.center.y, label: "My Current Location" }
      : null;
    const picked = await pickLocation(current);
    if (!picked || !key) return;
    this.locations[key] = picked;
    this.render();
  }
};
