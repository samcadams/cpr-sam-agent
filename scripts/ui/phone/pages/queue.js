import { fieldsDialog, scheduleDialog } from "../../dialogs/forms.js";
import { gardenClockMode } from "../../../../apps/garden/model.js";
import { playerCharacters } from "../../../model/contacts.js";
import { commsOn } from "../../../model/features.js";
import { getService } from "../../../model/services.js";
import { displayName } from "../../../model/threads.js";
import { store } from "../../../store.js";
import { scheduleLabel } from "../../../util/agentTime.js";

/*
 * GM Phone page: every queued text, soonest first, in Messages (view kind "queue", opened from the clock in the
 * inbox bar). Two queues feed it: the texts the GM scheduled (host/texts.js `scheduled`) and the private texts of
 * approved Garden batches (`garden.queue` items with draft kind "msg", sent by the Garden's tick). Add one,
 * change its words or time, send it now, delete it, or open its conversation; a Garden text's actions go
 * through the Garden queue's own request (`garden-queue`). Scheduled ZPost mail stays in ZPost.
 * Methods and click actions (data-action) are installed onto AgentPhone.
 */

/** The scheduled texts (not mail), soonest first. */
export const scheduledTexts = () => [...store.scheduled.values()].filter(s => s.request.type !== "zpost-send").sort((a, b) => a.at - b.at);

/** Approved Garden batches' private texts still waiting in the Garden's queue. */
export const gardenTexts = () => (store.garden?.queue ?? []).filter(q => q.draft?.kind === "msg");

/** How many texts are queued, both kinds (the clock's count). */
export const queuedCount = () => scheduledTexts().length + gardenTexts().length;

/** A Garden queue item's time as a schedule ({ at, unit }): Garden time is world seconds or real seconds. */
const gardenAt = q => (gardenClockMode() === "world" ? { at: q.wt, unit: "world" } : { at: q.wt * 1000, unit: "real" });

/** Seconds from now until a schedule's time, on its own clock (to sort both kinds together). */
const secondsAway = ({ at, unit }) => (unit === "world" ? at - game.time.worldTime : (at - Date.now()) / 1000);

const gardenItem = id => gardenTexts().find(q => q.id === id) ?? null;

const nameOf = actorId => {
  const actor = game.actors.get(actorId);
  return actor ? displayName(actor) : "Someone";
};

export const actions = {
  "queue-open"() {
    this.view = { kind: "queue" };
    this.render();
  },
  "queue-new"() {
    this._queueNew();
  },
  /** Its conversation, with Back to this page. A Garden text to several characters opens the first one's. */
  "queue-go"({ id, source }) {
    const back = { kind: "queue" };
    if (source === "garden") {
      const d = gardenItem(id)?.draft;
      const actorId = d?.to.find(a => game.actors.get(a));
      if (!actorId) return;
      if (this.inbox !== "all") this.inbox = actorId;
      this.view = { kind: "direct", threadId: null, actorId, contact: d.from, hidden: false, back };
      return this.render();
    }
    const r = store.scheduled.get(id)?.request;
    if (!r) return;
    if (r.type === "group-send") this.view = { kind: "group", groupId: r.groupId, back };
    else {
      if (this.inbox !== "all") this.inbox = r.actorId;
      if (r.type === "service-reply") this.view = { kind: "service", actorId: r.actorId, serviceId: r.serviceId, back };
      else this.view = { kind: "direct", threadId: r.threadId ?? null, actorId: r.actorId, contact: r.contact, hidden: !!r.hidden, back };
    }
    this.render();
  },
  async "queue-edit"({ id, source }) {
    const garden = source === "garden";
    const r = garden ? gardenItem(id) : store.scheduled.get(id)?.request;
    if (!r) return;
    const values = await fieldsDialog({ title: "Edit scheduled text", fields: [{ name: "text", label: "Text", type: "textarea", value: r.text ?? "" }] });
    if (!values || values.text === (r.text ?? "")) return;
    if (!values.text && !r.location && !r.image && !r.job) return ui.notifications.warn("A scheduled text needs words or an attachment.");
    if (garden) store.request("garden-queue", { op: "edit", id, item: { text: values.text, image: null, tier: null, rep: null } });
    else store.request("edit-scheduled", { id, text: values.text });
  },
  async "queue-time"({ id, source }) {
    const garden = source === "garden";
    if (garden ? !gardenItem(id) : !store.scheduled.has(id)) return;
    const at = await scheduleDialog("Change send time");
    if (!at) return;
    const item = garden && gardenItem(id);
    // The Garden queue takes minutes from now (from the pause, while it's paused).
    if (item) store.request("garden-queue", { op: "edit", id, item: { text: item.text, image: null, tier: null, rep: null, minutes: secondsAway(at) / 60 } });
    else if (!garden) store.request("edit-scheduled", { id, ...at });
  },
  "queue-now"({ id, source }) {
    if (source === "garden") {
      if (gardenItem(id)) store.request("garden-queue", { op: "now", id });
      return;
    }
    if (!store.scheduled.has(id)) return;
    if (!commsOn()) ui.notifications.info("Messages are off: it goes out as soon as they're back on.");
    store.request("edit-scheduled", { id, now: true });
  },
  "queue-delete"({ id, source }) {
    const garden = source === "garden";
    if (garden ? !gardenItem(id) : !store.scheduled.has(id)) return;
    Dialog.confirm({
      title: "Delete scheduled text",
      content: "<p>Delete this scheduled text? It won't be sent.</p>",
      yes: () => (garden ? store.request("garden-queue", { op: "remove", id }) : store.request("unschedule-text", { id }))
    });
  }
};

export const methods = {
  /** The Scheduled page's rows: who it's to and from, its words and what it carries, when it goes. */
  queueData() {
    const scheduled = scheduledTexts().map(s => {
      const r = s.request;
      let to;
      let from;
      if (r.type === "group-send") {
        const group = store.threads.get(r.groupId);
        to = group?.name ?? "A group";
        from = group?.members.find(m => m.key === r.as)?.name ?? "";
      } else if (r.type === "service-reply") {
        to = nameOf(r.actorId);
        from = getService(r.serviceId)?.name ?? store.threads.get(r.threadId)?.name ?? "A service";
      } else {
        to = nameOf(r.actorId);
        from = r.contact ?? store.threads.get(r.threadId)?.contact ?? "";
      }
      const extras = [r.image && "Photo", r.location && "Location", r.job && "Job offer"].filter(Boolean);
      return {
        id: s.id,
        source: "texts",
        away: secondsAway(s),
        when: scheduleLabel(s),
        to,
        from,
        group: r.type === "group-send",
        service: r.type === "service-reply",
        hidden: !!r.hidden,
        text: r.text ?? "",
        extras: extras.join(" · ")
      };
    });
    const paused = !!store.garden?.paused;
    const garden = gardenTexts().map(q => {
      const at = gardenAt(q);
      return {
        id: q.id,
        source: "garden",
        garden: true,
        paused,
        away: secondsAway(at),
        when: scheduleLabel(at),
        to: q.draft.to.map(nameOf).join(", "),
        from: q.draft.from,
        text: q.text ?? "",
        extras: ""
      };
    });
    const list = [...scheduled, ...garden].sort((a, b) => a.away - b.away);
    return { list, canNew: this.online && playerCharacters().length > 0 };
  },

  /**
   * GM: schedule a new text to a character, from any name (their contact, made if they don't have it, unless the
   * caller ID is hidden). Starts on the character and NPC the pickers are on. Group and service texts are
   * scheduled from their conversation's + menu.
   */
  async _queueNew() {
    const pcs = playerCharacters();
    if (!pcs.length) return;
    const pick = pcs.some(a => a.id === this.inbox) ? this.inbox : pcs[0].id;
    const values = await fieldsDialog({
      title: "Schedule a text",
      label: "Next",
      fields: [
        { name: "actorId", label: "To", type: "select", options: pcs.map(a => ({ value: a.id, label: displayName(a) })), value: pick },
        { name: "contact", label: "From", value: this.persona?.name ?? "", placeholder: "Who sends it, as their phone shows it" },
        { name: "hidden", label: "Hide caller ID", type: "checkbox" },
        { name: "text", label: "Text", type: "textarea" }
      ]
    });
    if (!values) return;
    if (!values.contact) return ui.notifications.warn("Say who the text is from.");
    if (!values.text) return ui.notifications.warn("Write the text to schedule first.");
    const at = await scheduleDialog();
    if (!at) return;
    store.request("schedule-text", { ...at, request: { type: "send", actorId: values.actorId, contact: values.contact, hidden: values.hidden, text: values.text } });
  }
};
