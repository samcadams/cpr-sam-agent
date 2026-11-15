import { dropdown } from "../../scripts/ui/phone/pages/dropdown.js";
import { appBar } from "../../scripts/ui/phone/pages/home.js";
import { APP_IDS, APP_MANIFEST } from "../../scripts/apps/manifest.js";
import { getContacts, playerCharacters, shownName } from "../../scripts/model/contacts.js";
import { canSendImages, feature, needsCitinet, noSignalSince } from "../../scripts/model/features.js";
import { QUEST_LABELS } from "../../scripts/model/quests.js";
import { displayName } from "../../scripts/model/threads.js";
import { store } from "../../scripts/store.js";
import { MODULE_ID } from "../../scripts/config.js";
import { attachPhotoDialog, fieldsDialog, pickJobDialog, scheduleDialog } from "../../scripts/ui/dialogs/forms.js";
import { jobCard } from "../../scripts/ui/phone/messages.js";
import { scheduleLabel } from "../../scripts/util/agentTime.js";
import { initials } from "../../scripts/util/text.js";
import {
  ACCENTS, accountsOf, addressesOf, bookKey, bookName, boxView, carried, correspondents, defaultAddress, domainOf, findMatch, FOLDERS, forwardSubject, inBook, LOOK_STYLES, lookFor, lookSource,
  mailHtml, MAILER_DAEMON, mainAddress, MAX_ATTACHMENTS, MAX_RECIPIENTS, MOVE_TO, normAddress, parseAddresses, pcAddresses, pick, replyAll, replySubject, signedInAs, stripImages, suggest,
  threadFolder, threadLook, threadOf, unclaimed, unreadCount, usableAddresses, validAddress, withSignal, zpostFlag, ZPOST_DOMAIN
} from "./model.js";

/*
 * Phone page: ZPost (see apps/zpost/model.js). Players: register an address (the first time) or sign in to
 * one, then its mailbox (Inbox, Sent, Archive, Spam), a thread's messages, compose, reply and reply all;
 * sign out to switch. The GM's Accounts view adds, renames and removes characters' addresses and gives
 * them NPC inboxes (and changes those passwords). The GM Phone reads and writes as any mailbox
 * (a character's, the book's, one nobody owns), works the Unclaimed queue (answer as it, add it to the
 * book, bounce it) and keeps the address book: names and looks for NPC addresses and corp domains.
 * A thread is drawn in its look (the first message's that has one); plain mail in the app's own.
 * Mail carries attachments (pictures; the GM's journal page copies, job offers and app packages): a page
 * opens in place, a job is accepted and a package installed from its card. Forward sends a mail on with
 * its pictures and pages. To and CC suggest addresses as they're typed: the character's contacts' emails,
 * who they've mailed with, and (the GM) every character's and the book's. The GM schedules a mail for a time
 * on the phones' clock (host/texts.js) and keeps templates (from, subject, body, attachments) to start one from;
 * the picker's Scheduled and Templates list them.
 * Methods, click actions (data-action), inputs and dropdowns are installed onto AgentPhone.
 */

const UNCLAIMED = "~unclaimed";
const BOOK = "~book";
const ACCOUNTS = "~accounts";
const SCHEDULED = "~scheduled";
const TEMPLATES = "~templates";
/** The GM's pick for a character without an address yet: "~pc:<actorId>". */
const PC_PICK = "~pc:";

const MOVE_LABELS = { inbox: "Move to Inbox", archive: "Archive", spam: "Spam" };
const MOVE_ICONS = { inbox: "fa-inbox", archive: "fa-box-archive", spam: "fa-ban" };
/** The GM's views, also links under the folders. */
const VIEW_ICONS = { [UNCLAIMED]: "fa-circle-question", [SCHEDULED]: "fa-clock", [TEMPLATES]: "fa-file-lines", [ACCOUNTS]: "fa-users", [BOOK]: "fa-address-book" };
const FOLDER_ICONS = { inbox: "fa-inbox", sent: "fa-paper-plane", archive: "fa-box-archive", spam: "fa-ban" };

/** What the sign-in screen's password box holds for an inbox with no password of the character's own. */
const AUTOFILL = "autofilled";

const mailRows = () => Object.values(store.apps.zpostMail ?? {});
const templates = () => Object.values(store.apps.zpostTemplates ?? {}).sort((a, b) => a.name.localeCompare(b.name));
const scheduledMail = () => [...store.scheduled.values()].filter(s => s.request.type === "zpost-send").sort((a, b) => a.at - b.at);
const inBookExact = address => Object.values(store.apps.zpostBook ?? {}).some(e => e.address === address);
/** GM: the mailboxes left out of the Mailbox picker (app.js setting `zpostHidden`). */
const hiddenBoxes = () => new Set(game.settings.get(MODULE_ID, "zpostHidden") ?? []);
const emptyForm = () => ({ id: null, kind: "domain", local: "", domain: "", name: "", style: "", accent: "#c0392b", client: "", banner: "", bannerOwn: false, bannerColor: "#b91c1c", logo: "", dept: "", footer: "" });
/** A look's extras for a preview or a thread (older looks have none). */
const lookExtras = look => ({ bannerColor: look?.bannerColor ?? "", logo: look?.logo ?? "", dept: look?.dept ?? "", footer: look?.footer ?? "" });
/** The book form's own look (the host cleans it: model.js cleanLook). */
const formLook = f => ({
  style: f.style, accent: f.accent, client: f.client.trim(), banner: f.banner.trim(),
  bannerColor: f.bannerOwn ? f.bannerColor : "", logo: f.logo.trim(), dept: f.dept.trim(), footer: f.footer.trim()
});
/** A book entry's address as the form edits it: a whole domain ("@d"), or one address (local @ domain). */
const formOf = address => {
  const a = normAddress(address);
  return a.startsWith("@") ? { kind: "domain", local: "", domain: a.slice(1) } : { kind: "address", local: a.split("@")[0], domain: domainOf(a) };
};
const formDomain = form => normAddress(form.domain).replace(/^@/, "");
const formAddress = form => (form.kind === "domain" ? `@${formDomain(form)}` : `${normAddress(form.local)}@${formDomain(form)}`);
/** The book's entry for a whole domain, or null. */
const domainEntry = domain => (domain && Object.values(store.apps.zpostBook ?? {}).find(e => e.address === `@${domain}`)) || null;

const ATTACH_ICONS = { image: "fa-image", page: "fa-file-lines", job: "fa-briefcase", app: "fa-box" };

/** A journal page as a mail carries it: its text without unrevealed secrets, or its picture. Null for other kinds. */
async function pageCopy(page) {
  const div = document.createElement("div");
  if (page.type === "text") {
    div.innerHTML = await TextEditor.enrichHTML(page.text?.content ?? "", { secrets: false, relativeTo: page, async: true });
    for (const el of div.querySelectorAll("section.secret:not(.revealed)")) el.remove();
  } else if (page.type === "image" && page.src) {
    const img = document.createElement("img");
    img.src = page.src;
    img.alt = page.image?.caption || page.name;
    div.append(img);
    if (page.image?.caption) div.append(Object.assign(document.createElement("p"), { textContent: page.image.caption }));
  } else return null;
  return div.innerHTML;
}

/** A list typed into To or CC: its addresses, or a warning naming what's wrong. */
function checkList(text) {
  const list = parseAddresses(text);
  const bad = list.find(a => !validAddress(a));
  return bad ? { error: `"${bad}" isn't an address.` } : { list };
}

export const actions = {
  /* ---------- signing in ---------- */
  "zp-register-open"() {
    Object.assign(this, { zpRegister: true, zpReg: null });
    this.render();
  },
  "zp-register-cancel"() {
    Object.assign(this, { zpRegister: false, zpReg: null });
    this.render();
  },
  "zp-register"() {
    const actor = this.zpostActor();
    const reg = this.zpReg;
    if (!actor || !reg) return;
    const address = `${normAddress(reg.name).replace(/@.*$/, "")}@${ZPOST_DOMAIN}`;
    if (!validAddress(address)) return ui.notifications.warn("ZPost: letters, numbers, dots, dashes and underscores.");
    if (pcAddresses().has(address)) return ui.notifications.warn(`ZPost: ${address} is taken.`);
    if (!String(reg.password ?? "").trim()) return ui.notifications.warn("ZPost: pick a password.");
    if (!store.request("zpost-register", { actorId: actor.id, address, password: reg.password })) return;
    Object.assign(this, { zpRegister: false, zpReg: null, zpFolder: "inbox", zpThread: null, zpCompose: null });
    this.render();
  },
  "zp-sign-in"() {
    const actor = this.zpostActor();
    const accounts = accountsOf(actor);
    const account = accounts.find(a => a.address === this.zpSignInPick) ?? accounts[0];
    if (!account) return;
    // The GM changed it: the old password doesn't work any more.
    if (account.invalid) this.zpSignInError = "Invalid password.";
    else if (store.request("zpost-sign-in", { actorId: actor.id, address: account.address })) Object.assign(this, { zpSignInError: null, zpFolder: "inbox", zpThread: null, zpCompose: null });
    this.render();
  },
  "zp-sign-out"() {
    const actor = this.zpostActor();
    if (actor && store.request("zpost-sign-out", { actorId: actor.id })) Object.assign(this, { zpSignInPick: this.zpostBox(), zpThread: null, zpCompose: null });
    this.render();
  },

  async "zp-folder"({ folder }) {
    if (!(await this._zpostDiscard())) return;
    Object.assign(this, { zpFolder: folder, zpThread: null, zpCompose: null });
    this.render();
  },
  async "zp-open"({ thread }) {
    if (!(await this._zpostDiscard())) return;
    Object.assign(this, { zpThread: thread, zpCompose: null });
    const box = this.zpostBox();
    if (box && threadOf(mailRows(), thread).some(m => m.boxes?.[box] && !m.boxes[box].read)) store.request("zpost-read", { address: box, thread }, { quiet: true });
    this.render();
  },
  "zp-back"() {
    if (this.zpCompose) this.zpCompose = null;
    else this.zpThread = null;
    this.render();
  },
  async "zp-compose"() {
    if (!(await this._zpostDiscard())) return;
    this.zpCompose = { from: this.zpostBox() ?? "", to: "", cc: "", subject: "", body: "", replyTo: null };
    this.render();
  },
  /** Reply (to the sender; to its recipients when it was this mailbox's own) or reply all, to one mail of a thread. */
  "zp-reply"({ id, all }) {
    const mail = store.apps.zpostMail?.[id];
    const box = this.zpostBox();
    if (!mail || !box) return;
    const own = mail.from.address === box;
    const { to, cc } = all === "true" ? replyAll(mail, box) : { to: own ? mail.to : [mail.from.address], cc: [] };
    this.zpCompose = { from: box, to: to.join(", "), cc: cc.join(", "), subject: replySubject(mail.subject), body: "", replyTo: id };
    this.render();
  },
  /** Forward a mail: a new one, its pictures and pages along. */
  "zp-forward"({ id }) {
    const mail = store.apps.zpostMail?.[id];
    if (!mail) return;
    this.zpCompose = { from: this.zpostBox() ?? "", to: "", cc: "", subject: forwardSubject(mail.subject), body: "", replyTo: null, forward: id, attachments: [] };
    this.render();
  },
  /** A picture for the draft: the GM picks one on the server; players upload, link or browse. */
  async "zp-attach-photo"() {
    if (!this.zpCompose || !canSendImages(game.user)) return;
    const add = src => src && this._zpostAttach({ kind: "image", src, name: src.split("/").pop() });
    if (game.user.isGM) return new FilePicker({ type: "image", callback: add }).render(true);
    add(await attachPhotoDialog({ title: "ZPost: attach a picture" }));
  },
  /** GM: a copy of a journal page (text or picture), a handout. */
  async "zp-attach-page"() {
    const pages = game.journal.contents.flatMap(e => e.pages.contents.filter(p => ["text", "image"].includes(p.type)).map(p => ({ value: p.uuid, label: `${e.name} / ${p.name}` })));
    if (!pages.length) return ui.notifications.info("ZPost: no journal pages to attach.");
    const asked = await fieldsDialog({
      title: "ZPost: attach a journal page",
      fields: [{ name: "uuid", label: "Page", type: "select", options: pages.sort((a, b) => a.label.localeCompare(b.label)), search: true }],
      label: "Attach",
      note: "They get a copy as it is now (without its secrets)."
    });
    const page = asked?.uuid ? fromUuidSync(asked.uuid) : null;
    const html = page ? await pageCopy(page) : null;
    if (html !== null) this._zpostAttach({ kind: "page", name: page.name, html });
  },
  /** GM: a job brief they can accept. */
  async "zp-attach-job"() {
    if (!feature("jobs")) return;
    const quests = [...store.quests.values()].sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
    if (!quests.length) return ui.notifications.info("No jobs yet: create one in the Jobs app first.");
    const questId = await pickJobDialog(quests.map(q => ({ id: q.id, name: q.name, status: QUEST_LABELS[q.status], hidden: q.hidden, selected: false })));
    const quest = store.quests.get(questId);
    if (quest) this._zpostAttach({ kind: "job", questId, name: quest.name });
  },
  /** GM: an app package they can install (free; charge for one in Messages). */
  async "zp-attach-app"() {
    const apps = APP_IDS.filter(id => id !== "pool").map(id => ({ value: id, label: APP_MANIFEST[id].name ?? id })).sort((a, b) => a.label.localeCompare(b.label));
    const asked = await fieldsDialog({
      title: "ZPost: attach an app package",
      fields: [{ name: "app", label: "App", type: "select", options: apps, search: true }],
      label: "Attach",
      note: "Each character it's for can install it from the mail, for free."
    });
    if (APP_MANIFEST[asked?.app]) this._zpostAttach({ kind: "app", app: asked.app, name: APP_MANIFEST[asked.app].name ?? asked.app });
  },
  "zp-attach-remove"({ index }) {
    this.zpCompose?.attachments?.splice(Number(index), 1);
    this.render();
  },
  /** Open or close a journal page carried in a mail. */
  "zp-page"({ key }) {
    this.zpPage = this.zpPage === key ? null : key;
    this.render();
  },
  "zp-job"({ id, index, accept }) {
    const box = this.zpostBox();
    if (box) store.request("zpost-job", { id, index: Number(index), address: box, accept: accept === "true" });
  },
  "zp-pkg"({ id, index }) {
    const box = this.zpostBox();
    if (box) store.request("zpost-pkg", { id, index: Number(index), address: box });
  },
  "zp-move"({ folder }) {
    const box = this.zpostBox();
    if (box && this.zpThread && store.request("zpost-move", { address: box, thread: this.zpThread, folder })) this.zpThread = null;
    this.render();
  },
  /** The open thread to chat, publicly, as this mailbox holds it (host.js _onZpostShare). */
  "zp-share"() {
    const box = this.zpostBox();
    if (box && this.zpThread) store.request("zpost-share", { address: box, thread: this.zpThread });
  },
  /** A suggested address for To or CC: it replaces what's being typed there. */
  "zp-suggest"({ field, address }) {
    if (!this.zpCompose) return;
    this.zpCompose[field] = pick(this.zpCompose[field], address);
    Object.assign(this, { zpSuggest: null, zpFocus: field });
    this.render();
  },
  "zp-send"() {
    const draft = this.zpCompose;
    const mail = this._zpostMail();
    if (!mail) return;
    const sent = store.request("zpost-send", mail);
    // No signal: the host says so, and the draft stays for later.
    const actor = this.zpostActor();
    if (!sent || (actor && !game.user.isGM && needsCitinet("zpost") && noSignalSince(actor.id))) return;
    this.zpCompose = null;
    if (!draft.replyTo) Object.assign(this, { zpFolder: "sent", zpThread: null });
    this.render();
  },

  /* ---------- GM ---------- */
  /** GM: send the draft later, when the phones' clock reaches a time. */
  async "zp-schedule"() {
    const draft = this.zpCompose;
    const mail = this._zpostMail();
    if (!mail) return;
    const at = await scheduleDialog("Schedule mail");
    if (!at || this.zpCompose !== draft) return;
    if (!store.request("schedule-text", { ...at, request: { type: "zpost-send", ...mail } })) return;
    ui.notifications.info(`ZPost: it goes out ${scheduleLabel(at)}.`);
    this.zpCompose = null;
    this.render();
  },
  "zp-unschedule"({ id }) {
    store.request("unschedule-text", { id });
  },
  /** GM: keep the draft's from, subject, body and attachments as a template (one of the same name is replaced). */
  async "zp-template-save"() {
    const draft = this.zpCompose;
    if (!draft) return;
    if (!validAddress(normAddress(draft.from))) return ui.notifications.warn("ZPost: a template needs a From address.");
    const asked = await fieldsDialog({
      title: "ZPost: save as a template",
      fields: [{ name: "name", label: "Name", value: templates().find(t => t.id === draft.template)?.name ?? draft.subject ?? "" }],
      label: "Save",
      note: "From, subject, text and attachments (not To or CC). A template of the same name is replaced."
    });
    if (!asked?.name?.trim()) return;
    store.request("zpost-template", { name: asked.name, from: draft.from, subject: draft.subject, body: draft.body, attachments: draft.attachments ?? [] });
  },
  "zp-template-delete"({ id }) {
    const template = store.apps.zpostTemplates?.[id];
    if (!template) return;
    Dialog.confirm({
      title: "ZPost",
      content: `<p>Delete the template ${foundry.utils.escapeHTML?.(template.name) ?? template.name}?</p>`,
      yes: () => store.request("zpost-template-delete", { id })
    });
  },
  "zp-make-address"({ actor }) {
    store.request("zpost-address", { actorId: actor });
  },
  /** GM: leave a mailbox out of the Mailbox picker, or put it back. */
  async "zp-hide"({ address }) {
    const hidden = hiddenBoxes();
    if (!hidden.delete(address)) hidden.add(address);
    await game.settings.set(MODULE_ID, "zpostHidden", [...hidden]);
    this.render();
  },
  async "zp-rename"({ actor: actorId, address: old }) {
    const actor = game.actors.get(actorId);
    old ||= mainAddress(actor);
    if (!actor) return;
    const asked = await fieldsDialog({
      title: `ZPost: ${displayName(actor)}'s address`,
      fields: [{ name: "address", label: "Address", value: old ?? "", placeholder: "name@zpost.nc" }],
      label: "Save",
      note: "Their mail moves to the new address. A corp's domain (name@arasaka.com) gives their mail its look."
    });
    if (!asked) return;
    const address = normAddress(asked.address);
    if (!validAddress(address)) return ui.notifications.warn("ZPost: that isn't an address.");
    if (address === old) return;
    if (this._zpostTaken(address)) return ui.notifications.warn(`ZPost: ${address} is taken.`);
    if (store.request("zpost-rename", { actorId, address, old }) && this.zpBox === old) this.zpBox = address;
  },
  /** GM: another address for a character (any domain), a mailbox of its own. */
  async "zp-add-address"({ actor: actorId }) {
    const actor = game.actors.get(actorId);
    if (!actor) return;
    const asked = await fieldsDialog({
      title: `ZPost: a new address for ${displayName(actor)}`,
      fields: [{ name: "address", label: "Address", value: "", placeholder: "name@zpost.nc or name@arasaka.com" }],
      label: "Add"
    });
    if (!asked) return;
    const address = normAddress(asked.address);
    if (!validAddress(address)) return ui.notifications.warn("ZPost: that isn't an address.");
    if (this._zpostTaken(address)) return ui.notifications.warn(`ZPost: ${address} is taken.`);
    store.request("zpost-register", { actorId, address, password: "" });
  },
  "zp-remove-address"({ actor: actorId, address }) {
    const actor = game.actors.get(actorId);
    if (!actor) return;
    Dialog.confirm({
      title: "ZPost",
      content: `<p>Take ${foundry.utils.escapeHTML?.(address) ?? address} off ${foundry.utils.escapeHTML?.(displayName(actor)) ?? displayName(actor)}? Its mail stays; new mail to it goes to Unclaimed.</p>`,
      yes: () => store.request("zpost-remove", { actorId, address })
    });
  },
  /** GM: an NPC's inbox for a character to sign in to (they hacked it). */
  async "zp-give"({ actor: actorId }) {
    const actor = game.actors.get(actorId);
    if (!actor) return;
    const asked = await fieldsDialog({
      title: `ZPost: an inbox for ${displayName(actor)}`,
      fields: [{ name: "address", label: "Address", value: "", placeholder: "hr@arasaka.com" }],
      label: "Give",
      note: "They can sign in to it, read its mail and write as it."
    });
    if (!asked) return;
    const address = normAddress(asked.address);
    if (!validAddress(address)) return ui.notifications.warn("ZPost: that isn't an address.");
    if (pcAddresses().has(address) || address === MAILER_DAEMON) return ui.notifications.warn(`ZPost: ${address} is a character's (or ZPost's own).`);
    store.request("zpost-access", { actorId, address });
  },
  /** GM: an inbox's password changed (they're locked out), or put back. */
  "zp-access"({ actor: actorId, address, invalid }) {
    store.request("zpost-access", { actorId, address, invalid: invalid === "true" });
  },
  "zp-revoke"({ actor: actorId, address }) {
    store.request("zpost-access", { actorId, address, remove: true });
  },
  "zp-unclaimed-open"({ address }) {
    Object.assign(this, { zpBox: address, zpFolder: "inbox", zpThread: null, zpCompose: null });
    this.render();
  },
  "zp-unclaimed-book"({ address }) {
    Object.assign(this, { zpBox: BOOK, zpForm: { ...emptyForm(), ...formOf(address) } });
    this.render();
  },
  "zp-bounce"({ address }) {
    Dialog.confirm({
      title: "ZPost",
      content: `<p>Bounce the mail to ${foundry.utils.escapeHTML?.(address) ?? address}? Each sender gets a Mailer-Daemon notice.</p>`,
      yes: () => store.request("zpost-bounce", { address })
    });
  },
  "zp-book-edit"({ id }) {
    const entry = store.apps.zpostBook?.[id];
    if (!entry) return;
    const look = entry.look;
    this.zpForm = {
      ...emptyForm(), id, ...formOf(entry.address), name: entry.name, style: look?.style ?? "", accent: look?.accent ?? "#c0392b", client: look?.client ?? "", banner: look?.banner ?? "",
      bannerOwn: !!look?.bannerColor, bannerColor: look?.bannerColor || "#b91c1c", logo: look?.logo ?? "", dept: look?.dept ?? "", footer: look?.footer ?? ""
    };
    this.render();
  },
  "zp-book-new"() {
    this.zpForm = emptyForm();
    this.render();
  },
  /** The form's kind: a whole domain, or one address (at a domain). The domain stays. */
  "zp-book-kind"({ kind }) {
    const form = (this.zpForm ??= emptyForm());
    form.kind = kind === "address" ? "address" : "domain";
    if (form.kind === "domain" && form.style === "plain") form.style = "";
    this.render();
  },
  /** A new address entry at a book domain (legal@ under @ravenmicro.nc). */
  "zp-book-under"({ domain }) {
    this.zpForm = { ...emptyForm(), kind: "address", domain: String(domain ?? "").replace(/^@/, "") };
    this.render();
  },
  /** GM: the book form's logo from the file picker (or upload one there). */
  "zp-book-logo"() {
    new FilePicker({
      type: "image",
      current: this.zpForm?.logo ?? "",
      callback: src => {
        (this.zpForm ??= emptyForm()).logo = src;
        this.render();
      }
    }).render(true);
  },
  "zp-book-save"() {
    const f = this.zpForm ?? emptyForm();
    const address = formAddress(f);
    if (!bookKey(address)) {
      return ui.notifications.warn(f.kind === "domain" ? "ZPost: a domain, like ravenmicro.nc." : "ZPost: a name and a domain, like legal @ ravenmicro.nc.");
    }
    const look = f.style === "plain" ? { style: "plain" } : f.style ? formLook(f) : null;
    if (store.request("zpost-book", { id: f.id, address, name: f.name, look })) this.zpForm = emptyForm();
    this.render();
  },
  "zp-book-delete"({ id }) {
    const entry = store.apps.zpostBook?.[id];
    if (!entry) return;
    Dialog.confirm({
      title: "ZPost",
      content: `<p>Take ${foundry.utils.escapeHTML?.(entry.address) ?? entry.address} out of the address book?</p>`,
      yes: () => store.request("zpost-book-delete", { id })
    });
  }
};

export const dropdowns = {
  /** GM: whose mailbox (an address), the Unclaimed queue or the address book. */
  zpostBox(value) {
    Object.assign(this, { zpBox: value, zpFolder: "inbox", zpThread: null, zpCompose: null });
    this.render();
  },
  /** GM: compose from a known address (or type one). */
  zpostFrom(value) {
    if (this.zpCompose && value) this.zpCompose.from = value;
    this.render();
  },
  /** The sign-in screen's account. */
  zpostAccount(value) {
    Object.assign(this, { zpSignInPick: value, zpSignInError: null });
    this.render();
  },
  /** GM: start the draft from a template (To and CC stay). */
  zpostTemplate(value) {
    const template = store.apps.zpostTemplates?.[value];
    if (this.zpCompose && template) {
      Object.assign(this.zpCompose, {
        template: value, from: template.from, subject: template.subject, body: template.body,
        attachments: foundry.utils.deepClone(template.attachments)
      });
    }
    this.render();
  },
  zpostStyle(value) {
    const form = (this.zpForm ??= emptyForm());
    // An accent still at a look's default takes the new look's.
    if (value in ACCENTS && Object.values(ACCENTS).includes(form.accent)) form.accent = ACCENTS[value];
    form.style = value;
    this.render();
  }
};

export const inputs = {
  // GM: Accounts' and the Address book's search. The list is drawn again with only what matches (so its
  // "Show all" counts those), and the caret comes back to the box (the render hook).
  ".agent-zpost [data-zp-find]": {
    input(event) {
      const { value, dataset } = event.currentTarget;
      (this.zpFind ??= {})[dataset.zpFind] = value;
      this.zpFindFocus = dataset.zpFind;
      this._redraw();
    }
  },
  // What's typed is kept, so a redraw (new mail arriving) doesn't lose it.
  ".agent-zpost [data-zp]": {
    input(event) {
      if (!this.zpCompose) return;
      const field = event.currentTarget.dataset.zp;
      this.zpCompose[field] = event.currentTarget.value;
      // The preview follows the text without a redraw (which would take the caret away).
      const preview = event.currentTarget.closest(".agent-zp-compose")?.querySelector(".agent-zp-preview");
      if (preview) paintPreview(preview, this._zpostDraftPreview());
      // Typing in To or CC redraws its suggestions; elsewhere they go. (Debounced: a draw already under
      // way would drop a second one, and the keys typed meanwhile with it.)
      const list = field === "to" || field === "cc" ? field : null;
      if (list || this.zpSuggest) {
        this.zpSuggest = list;
        this._redraw();
      }
    }
  },
  ".agent-zpost [data-zp-reg]": {
    input(event) {
      (this.zpReg ??= { name: "", password: "" })[event.currentTarget.dataset.zpReg] = event.currentTarget.value;
    }
  },
  ".agent-zpost [data-zp-book]": {
    input(event) {
      const form = (this.zpForm ??= emptyForm());
      const field = event.currentTarget;
      form[field.dataset.zpBook] = field.type === "checkbox" ? field.checked : field.value;
      // Picking a banner colour gives the banner its own.
      if (field.dataset.zpBook === "bannerColor") {
        form.bannerOwn = true;
        const own = field.closest(".agent-zp-form")?.querySelector('[data-zp-book="bannerOwn"]');
        if (own) own.checked = true;
      }
      // The preview follows what's typed without a redraw (which would take the caret away).
      const preview = event.currentTarget.closest(".agent-zpost")?.querySelector(".agent-zp-preview");
      if (preview) paintPreview(preview, this._zpostPreview(form));
    },
    // A new address or domain: the "Same as @domain" choice and the help line change with it.
    change(event) {
      if (["local", "domain"].includes(event.currentTarget.dataset.zpBook)) this._redraw();
    }
  }
};

export const methods = {
  /** The character in hand (none on the GM Phone). */
  zpostActor(ctx = this.context()) {
    return ctx?.perspective === "gm" ? null : ctx?.subject?.actor ?? null;
  },

  /** The mailbox on screen: where the character is signed in, or the GM's pick when it's an address. */
  zpostBox(ctx = this.context()) {
    if (ctx?.perspective !== "gm") return signedInAs(this.zpostActor(ctx));
    return validAddress(this.zpBox) ? this.zpBox : null;
  },

  /** Before the reading pane leaves a draft: true when there's nothing typed or attached to lose, or they say so. */
  async _zpostDiscard() {
    const draft = this.zpCompose;
    if (!draft || (!draft.body?.trim() && !draft.attachments?.length)) return true;
    return !!(await Dialog.confirm({ title: "ZPost", content: "<p>Discard this draft?</p>" }));
  },

  zpostData(ctx) {
    const gm = ctx.perspective === "gm";
    const bar = appBar("zpost", { owner: gm ? null : ctx.subject?.name });
    const book = store.apps.zpostBook ?? {};
    const pcs = pcAddresses();
    let rows = mailRows();
    // Names to show: characters', the book's, and whatever senders signed with.
    const signed = new Map(rows.map(m => [m.from.address, m.from.name]));
    const nameOf = a => (pcs.get(a) ? displayName(pcs.get(a)) : bookName(a, book) || signed.get(a) || a);

    let picker = null;
    let box;
    if (gm) {
      picker = this._zpostPicker(rows, pcs, book);
      if (this.zpBox === UNCLAIMED) return { bar, gm, picker, unclaimed: { list: unclaimed(rows, pcs, book) } };
      if (this.zpBox === BOOK) return { bar, gm, picker, book: this._zpostBook(book), find: this.zpFind?.book ?? "" };
      if (this.zpBox === ACCOUNTS) return { bar, gm, picker, accounts: this._zpostAccounts(), find: this.zpFind?.accounts ?? "" };
      if (this.zpBox === SCHEDULED) {
        const list = scheduledMail().map(s => ({ id: s.id, when: scheduleLabel(s), from: s.request.from, to: [...s.request.to, ...(s.request.cc ?? [])].map(nameOf).join(", "), subject: s.request.subject }));
        return { bar, gm, picker, scheduled: { list } };
      }
      if (this.zpBox === TEMPLATES) return { bar, gm, picker, templates: { list: templates().map(t => ({ ...t, count: t.attachments.length })) } };
      if (this.zpBox?.startsWith(PC_PICK)) {
        const actor = game.actors.get(this.zpBox.slice(PC_PICK.length));
        return { bar, gm, picker, noAddress: actor ? { actorId: actor.id, name: displayName(actor) } : null };
      }
      box = this.zpBox;
    } else {
      const actor = this.zpostActor(ctx);
      if (!actor) return { bar, gm, none: true };
      // A character's first look: they register. Signed out: they sign in.
      const accounts = accountsOf(actor);
      if (!accounts.length || this.zpRegister) return { bar, gm, register: this._zpostRegister(actor, accounts) };
      box = signedInAs(actor);
      if (!box) return { bar, gm, signIn: this._zpostSignIn(accounts) };
      rows = withSignal(rows, noSignalSince(actor.id), usableAddresses(actor));
    }

    const owner = pcs.get(box) ?? null;
    const head = {
      address: box, name: nameOf(box),
      rename: gm && owner ? owner.id : null,
      signOut: !gm,
      unclaimed: gm && !owner && !inBook(box, book)
    };
    // The folders and the list stay beside whatever the reading pane holds (a thread or a draft).
    const folder = this.zpFolder in FOLDERS ? this.zpFolder : "inbox";
    const unread = unreadCount(rows, box);
    const base = {
      bar, gm, picker, head,
      tabs: Object.entries(FOLDERS).map(([id, label]) => ({ id, label, icon: FOLDER_ICONS[id], active: id === folder, count: id === "inbox" ? unread : 0 })),
      folder, folderLabel: FOLDERS[folder],
      list: boxView(rows, box, folder, nameOf).map(t => ({ ...t, accent: t.look?.accent ?? null, more: t.count > 1, active: t.thread === this.zpThread }))
    };

    if (this.zpCompose) return { ...base, reading: true, compose: this._zpostCompose(rows, pcs, book, nameOf) };

    const messages = this.zpThread ? threadOf(rows, this.zpThread).filter(m => m.boxes?.[box]) : [];
    if (messages.length) {
      const look = threadLook(messages);
      const latest = messages.at(-1);
      const folder = threadFolder(messages, box);
      return {
        ...base,
        reading: true,
        thread: {
          subject: messages[0].subject,
          look, style: look?.style ?? "plain",
          cards: messages.map((m, i) => ({
            id: m.id, initials: initials(m.from.name || m.from.address), name: m.from.name || m.from.address, address: m.from.address,
            to: m.to.map(nameOf).join(", "), cc: (m.cc ?? []).map(nameOf).join(", "),
            time: m.time, date: m.date, body: mailHtml(m.body), quote: mailHtml(m.quote),
            forwarded: m.forwarded ? { ...m.forwarded, from: m.forwarded.from.name || m.forwarded.from.address, to: m.forwarded.to.map(nameOf).join(", ") } : null,
            attachments: this._zpostCards(m, box, gm),
            subject: i > 0 && m.subject !== messages[i - 1].subject ? m.subject : null,
            latest: m === latest
          })),
          moves: folder === "sent" ? [] : MOVE_TO.filter(f => f !== folder).map(f => ({ folder: f, label: MOVE_LABELS[f], icon: MOVE_ICONS[f] }))
        }
      };
    }
    this.zpThread = null;
    return base;
  },

  /** GM: the mailbox dropdown. Characters, the GM's addresses (the book's, and any mail under a book domain), Unclaimed, the book. */
  _zpostPicker(rows, pcs, book) {
    const options = [];
    // Hidden mailboxes (Accounts, Address book) aren't offered at all.
    const hidden = hiddenBoxes();
    for (const actor of playerCharacters()) {
      const list = addressesOf(actor);
      if (!list.length) options.push({ value: `${PC_PICK}${actor.id}`, label: `${displayName(actor)} (no address yet)` });
      for (const a of list) if (!hidden.has(a)) options.push({ value: a, label: `${displayName(actor)} · ${a}` });
    }
    const seen = new Set(rows.flatMap(m => [m.from.address, ...m.to, ...(m.cc ?? [])]));
    const theirs = new Set([...Object.values(book).map(e => e.address).filter(a => !a.startsWith("@")), ...[...seen].filter(a => !pcs.has(a) && inBook(a, book))]);
    for (const a of [...theirs].sort()) if (!hidden.has(a)) options.push({ value: a, label: `${bookName(a, book) || domainOf(a)} · ${a}` });
    // An unclaimed address opened from the queue.
    if (validAddress(this.zpBox) && !hidden.has(this.zpBox) && !options.some(o => o.value === this.zpBox)) options.push({ value: this.zpBox, label: `${this.zpBox} (unclaimed)` });
    // The GM's views are only the links under the folders, not options of the dropdown.
    const views = [
      { value: UNCLAIMED, label: `Unclaimed (${unclaimed(rows, pcs, book).length})` },
      { value: SCHEDULED, label: `Scheduled (${scheduledMail().length})` },
      { value: TEMPLATES, label: `Templates (${templates().length})` },
      { value: ACCOUNTS, label: "Accounts" },
      { value: BOOK, label: "Address book" }
    ].map(v => ({ ...v, icon: VIEW_ICONS[v.value], selected: v.value === this.zpBox }));
    const inView = views.some(v => v.selected);
    if (!inView && !options.some(o => o.value === this.zpBox)) this.zpBox = options[0]?.value ?? UNCLAIMED;
    for (const o of options) o.selected = o.value === this.zpBox;
    const extra = { title: "Mailbox", cls: "agent-wide", search: true, views };
    // On a view, the dropdown names no mailbox.
    if (inView) extra.current = { label: "Pick a mailbox…" };
    return dropdown("zpostBox", options, extra);
  },

  _zpostCompose(rows, pcs, book, nameOf) {
    const draft = this.zpCompose;
    const gm = game.user.isGM;
    const original = draft.replyTo ? store.apps.zpostMail?.[draft.replyTo] : null;
    let from = null;
    if (gm) {
      const known = [...new Set([...pcs.keys(), ...Object.values(book).map(e => e.address).filter(a => !a.startsWith("@")), ...rows.map(m => m.from.address)])].sort();
      from = dropdown("zpostFrom", [{ value: "", label: "Pick an address…" }, ...known.map(a => ({ value: a, label: `${nameOf(a)} · ${a}`, selected: a === draft.from }))], { title: "From", cls: "agent-wide", search: known.length > 8 });
    }
    const fwd = draft.forward ? store.apps.zpostMail?.[draft.forward] : null;
    const chip = (a, i, remove) => ({ index: i, remove, icon: ATTACH_ICONS[a.kind], name: a.kind === "image" ? a.name || "Picture" : a.name });
    const along = carried(fwd).map((a, i) => chip(a, i, false));
    const field = this.zpSuggest;
    const added = (draft.attachments ?? []).map((a, i) => chip(a, i, true));
    const list = gm ? templates() : [];
    return {
      ...draft, fromPicker: from, gm,
      templatePicker: list.length ? dropdown("zpostTemplate", [{ value: "", label: "None" }, ...list.map(t => ({ value: t.id, label: t.name, selected: t.id === draft.template }))], { title: "Template", cls: "agent-wide", search: list.length > 8 }) : null,
      title: draft.replyTo ? "Reply" : fwd ? "Forward" : "New mail",
      quote: mailHtml((original ?? fwd)?.body), quoteFrom: original ? nameOf(original.from.address) : "",
      forwarded: fwd ? { from: fwd.from.name || fwd.from.address, address: fwd.from.address, to: fwd.to.map(nameOf).join(", "), subject: fwd.subject, time: fwd.time, date: fwd.date } : null,
      chips: [...along, ...added],
      preview: this._zpostDraftPreview(),
      suggest: field ? { [field]: suggest(draft[field], this._zpostCandidates(rows, pcs, book, nameOf)).map(c => ({ ...c, field })) } : null,
      attach: along.length + added.length < MAX_ATTACHMENTS ? { photo: canSendImages(game.user), gm, job: gm && feature("jobs") } : null
    };
  },

  /** The draft as it will arrive: in the sender's look, its Markdown and pictures drawn (as the host keeps them). */
  _zpostDraftPreview() {
    const draft = this.zpCompose;
    const book = store.apps.zpostBook ?? {};
    const pcs = pcAddresses();
    const nameOf = a => (pcs.get(a) ? displayName(pcs.get(a)) : bookName(a, book) || a);
    const from = normAddress(draft.from);
    const known = validAddress(from);
    const look = known ? lookFor(from, book) : null;
    const name = known ? nameOf(from) : "From…";
    const pictures = canSendImages(game.user);
    const fwd = draft.forward ? store.apps.zpostMail?.[draft.forward] : null;
    const images = pictures ? [...carried(fwd), ...(draft.attachments ?? [])].filter(a => a.kind === "image").map(a => a.src) : [];
    const to = [...parseAddresses(draft.to), ...parseAddresses(draft.cc)].map(nameOf).join(", ");
    return {
      style: look?.style ?? "plain", accent: look?.accent ?? "", client: look?.client || "ZPost", banner: look?.banner ?? "", ...lookExtras(look),
      name, address: known ? from : "", initials: initials(name),
      to: `To: ${to || "…"}`, subject: draft.subject?.trim() || "(no subject)",
      body: mailHtml(pictures ? draft.body : stripImages(draft.body)), images,
      empty: !draft.body?.trim() && !images.length
    };
  },

  /**
   * Who To and CC suggest, best first: the sender's character's contacts with an email (by the name on that
   * phone), whoever this mailbox mailed with (latest first) and, for the GM, every character and the book.
   */
  _zpostCandidates(rows, pcs, book, nameOf) {
    const from = normAddress(this.zpCompose.from);
    const gm = game.user.isGM;
    const actor = gm ? pcs.get(from) : this.zpostActor();
    const contacts = getContacts(actor).filter(c => c.email).map(c => ({ address: c.email, name: gm ? c.name : shownName(actor, c.name) }));
    const mine = gm ? [from] : [from, ...addressesOf(actor)];
    const more = gm ? [...pcs.keys(), ...Object.values(book).map(e => e.address).filter(a => !a.startsWith("@"))] : [];
    const list = [...contacts, ...[...correspondents(rows, mine), ...more].map(address => ({ address, name: nameOf(address) }))];
    return list.filter(c => !mine.includes(c.address) && c.address !== MAILER_DAEMON);
  },

  /** The draft as a zpost-send request, or null (and a warning saying what's wrong). */
  _zpostMail() {
    const draft = this.zpCompose;
    if (!draft) return null;
    const from = normAddress(draft.from);
    const to = checkList(draft.to);
    const cc = checkList(draft.cc);
    const error = !validAddress(from) ? "send from an address (name@domain.com)." : to.error ?? cc.error ?? (!to.list.length ? "Who is it to?" : to.list.length + cc.list.length > MAX_RECIPIENTS ? `At most ${MAX_RECIPIENTS} recipients.` : null);
    if (error) {
      ui.notifications.warn(`ZPost: ${error}`);
      return null;
    }
    return {
      from, to: to.list, cc: cc.list, subject: draft.subject, body: draft.body, replyTo: draft.replyTo,
      forward: draft.forward ?? null, attachments: draft.attachments ?? []
    };
  },

  /** Add an attachment to the draft (at most MAX_ATTACHMENTS, the forwarded ones counted). */
  _zpostAttach(attachment) {
    const draft = this.zpCompose;
    if (!draft) return;
    const along = draft.forward ? carried(store.apps.zpostMail?.[draft.forward]).length : 0;
    if (along + (draft.attachments ??= []).length >= MAX_ATTACHMENTS) return ui.notifications.warn(`ZPost: at most ${MAX_ATTACHMENTS} attachments.`);
    draft.attachments.push(attachment);
    this.render();
  },

  /**
   * A mail's attachments as cards. A job or package answers only for a character's mailbox it came to:
   * a job until someone answers it, a package until this character installed it.
   */
  _zpostCards(mail, box, gm) {
    const recipient = !gm && [...mail.to, ...(mail.cc ?? [])].includes(box) && mail.from.address !== box;
    const actorId = this.zpostActor()?.id;
    return (mail.attachments ?? []).map((a, index) => {
      const base = { index, id: mail.id, [a.kind]: true, name: a.name };
      if (a.kind === "image") return { ...base, src: a.src };
      if (a.kind === "page") {
        const key = `${mail.id}:${index}`;
        return { ...base, key, html: a.html, open: this.zpPage === key };
      }
      if (a.kind === "job") return { ...base, card: jobCard({ job: a }, recipient && feature("jobs")) };
      const installed = (a.installed ?? []).includes(actorId);
      const count = (a.installed ?? []).length;
      return { ...base, installed, canInstall: recipient && !installed, statusLabel: installed ? "Installed" : gm && count ? `Installed by ${count}` : "App package" };
    });
  },

  /** GM: is this address taken (a character's, an inbox given out, the book's own, ZPost's)? */
  _zpostTaken(address) {
    const given = playerCharacters().some(a => zpostFlag(a).access.some(g => g.address === address));
    return pcAddresses().has(address) || given || address === MAILER_DAEMON || inBookExact(address);
  },

  /** The first-run (and "another address") screen: a name at zpost.nc and a password. */
  _zpostRegister(actor, accounts) {
    const reg = (this.zpReg ??= { name: defaultAddress(displayName(actor), pcAddresses().keys()).split("@")[0], password: "" });
    return { ...reg, domain: ZPOST_DOMAIN, back: accounts.length > 0 };
  },

  /** Signed out: pick an account; its password fills itself in. */
  _zpostSignIn(accounts) {
    const pick = accounts.find(a => a.address === this.zpSignInPick) ?? accounts[0];
    return {
      picker: dropdown("zpostAccount", accounts.map(a => ({ value: a.address, label: a.own ? a.address : `${a.address} (saved login)`, selected: a === pick })), { title: "Account", cls: "agent-wide" }),
      password: pick.password || AUTOFILL,
      error: this.zpSignInError ?? null
    };
  },

  /** GM: every character's addresses and the inboxes they were given. */
  _zpostAccounts() {
    const hidden = hiddenBoxes();
    const find = this.zpFind?.accounts ?? "";
    return playerCharacters().map(actor => {
      const flag = zpostFlag(actor);
      const on = signedInAs(actor);
      return {
        actorId: actor.id, name: displayName(actor), miss: !findMatch(find, displayName(actor), ...flag.addresses, ...flag.access.map(g => g.address)),
        addresses: flag.addresses.map((address, i) => ({ address, main: i === 0, on: address === on, hidden: hidden.has(address) })),
        access: flag.access.map(g => ({ ...g, on: g.address === on }))
      };
    });
  },

  /** GM: the address book. Domains first with their addresses under them; the form (domain or address) and its preview. */
  _zpostBook(book) {
    const form = this.zpForm ??= emptyForm();
    const hidden = hiddenBoxes();
    const find = this.zpFind?.book ?? "";
    const list = Object.values(book);
    const order = e => [e.address.startsWith("@") ? e.address.slice(1) : domainOf(e.address), e.address.startsWith("@") ? "" : e.address];
    const domain = formDomain(form);
    const parent = form.kind === "address" ? domainEntry(domain) : null;
    const styles = Object.entries(LOOK_STYLES).map(([value, label]) => ({ value, label }));
    const options = form.kind === "domain"
      ? [{ value: "", label: "None (plain ZPost)" }, ...styles]
      : [
        parent?.look ? { value: "", label: `Same as @${domain} (${LOOK_STYLES[parent.look.style] ?? "Plain"})` } : { value: "", label: "None (plain ZPost)" },
        ...(parent?.look || form.style === "plain" ? [{ value: "plain", label: `Plain ZPost (not @${domain}'s look)` }] : []),
        ...styles
      ];
    return {
      entries: list.sort((a, b) => {
        const [x, y] = [order(a), order(b)];
        return x[0].localeCompare(y[0]) || x[1].localeCompare(y[1]);
      }).map(e => {
        const isDomain = e.address.startsWith("@");
        const src = isDomain ? null : lookSource(e.address, book);
        const lookLabel = isDomain ? LOOK_STYLES[e.look?.style] ?? "Plain"
          : src.from === "domain" ? `${LOOK_STYLES[src.look.style]} · from ${src.domain}`
            : src.from === "own" && !src.look ? `Plain (not ${src.domain ?? "its domain"}'s look)`
              : LOOK_STYLES[src.look?.style] ?? "Plain";
        return {
          ...e, isDomain, under: !isDomain && !!list.find(d => d.address === `@${domainOf(e.address)}`), lookLabel,
          accent: (isDomain ? e.look : src.look)?.accent ?? null, editing: !!form.id && e.id === form.id,
          // Only an address is a mailbox to hide; the search goes by name and address.
          hidden: !isDomain && hidden.has(e.address), miss: !findMatch(find, e.name, e.address)
        };
      }),
      form: {
        ...form, domain, isDomain: form.kind === "domain", own: !!form.style && form.style !== "plain",
        parent: parent ? { address: parent.address, name: parent.name } : null,
        placeholder: parent?.name || (form.kind === "domain" ? "Raven Microcybernetics" : "Raven Micro Legal"),
        stylePicker: dropdown("zpostStyle", options.map(o => ({ ...o, selected: o.value === form.style })), { title: "Look", cls: "agent-wide" }),
        preview: this._zpostPreview(form)
      }
    };
  },

  /** What a mail from the form's entry would look like: its own look, its domain's, or plain ZPost. */
  _zpostPreview(form) {
    const domain = formDomain(form) || "example.nc";
    const parent = form.kind === "address" ? domainEntry(formDomain(form)) : null;
    const own = form.style && form.style !== "plain";
    const look = own ? { ...formLook(form), accent: form.accent || ACCENTS[form.style] }
      : !form.style && parent?.look?.style in LOOK_STYLES ? parent.look : null;
    const address = form.kind === "domain" ? `anyone@${domain}` : `${normAddress(form.local) || "name"}@${domain}`;
    const name = form.name.trim() || parent?.name || (form.kind === "domain" ? `Someone at ${domain}` : address);
    return {
      style: look?.style ?? "plain", accent: look?.accent ?? "", client: look?.client || "ZPost", banner: look?.banner ?? "", ...lookExtras(look),
      name, address, initials: initials(name),
      note: own ? "Its own look" : look ? `Look from ${parent.address}` : "Plain ZPost"
    };
  }
};

/** Puts preview data on the form's preview (as typed, without a redraw). */
function paintPreview(el, p) {
  el.dataset.look = p.style;
  if (p.accent) el.style.setProperty("--zp-accent", p.accent);
  else el.style.removeProperty("--zp-accent");
  if (p.bannerColor) el.style.setProperty("--zp-banner", p.bannerColor);
  else el.style.removeProperty("--zp-banner");
  const set = (css, text) => text !== undefined && el.querySelectorAll(css).forEach(n => (n.textContent = text));
  set(".agent-zp-dept", p.dept);
  set(".agent-zp-footer", p.footer);
  el.querySelectorAll(".agent-zp-dept, .agent-zp-footer").forEach(n => (n.hidden = !n.textContent));
  const logo = el.querySelector(".agent-zp-logo");
  if (logo) {
    if (p.logo) logo.src = p.logo;
    logo.hidden = !p.logo;
  }
  set(".agent-zp-client-name", p.client);
  set(".agent-zp-name", p.name);
  set(".agent-zp-avatar", p.initials);
  set(".agent-zp-address", p.address);
  set(".agent-zp-preview-note", p.note);
  const banner = el.querySelector(".agent-zp-banner");
  if (banner) {
    banner.textContent = p.banner;
    banner.hidden = !p.banner;
  }
  // A draft's preview (compose): its subject, recipients and text too; hidden while there's nothing to show.
  if (p.body === undefined) return;
  set(".agent-zp-card-subject", p.subject);
  set(".agent-zp-meta", p.to);
  const body = el.querySelector(".agent-zp-body");
  if (body) body.innerHTML = p.body;
  const wrap = el.closest(".agent-zp-preview-wrap");
  if (wrap) wrap.hidden = p.empty;
}

export const phone = {
  /** After a suggestion's picked: back to typing in its field, at the end. */
  render(html) {
    // Typing in Accounts' or the Address book's search: still typing there.
    const find = this.zpFindFocus && html.querySelector(`.agent-zpost [data-zp-find="${this.zpFindFocus}"]`);
    this.zpFindFocus = null;
    if (find) {
      find.focus();
      find.setSelectionRange(find.value.length, find.value.length);
    }
    const input = this.zpFocus && html.querySelector(`.agent-zpost [data-zp="${this.zpFocus}"]`);
    this.zpFocus = null;
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  },
  /** Tapping ZPost again: back to the inbox. */
  retap(app) {
    if (app !== "zpost") return;
    Object.assign(this, { zpFolder: "inbox", zpThread: null, zpCompose: null, zpSuggest: null });
  }
};
