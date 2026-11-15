import { cleanImage, gm } from "../../scripts/host/validate.js";
import { APP_MANIFEST } from "../../scripts/apps/manifest.js";
import { MODULE_ID } from "../../scripts/config.js";
import { isPlayerCharacter } from "../../scripts/model/agent.js";
import { playerCharacters } from "../../scripts/model/contacts.js";
import { canSendImages, feature, noSignalSince } from "../../scripts/model/features.js";
import { displayName } from "../../scripts/model/threads.js";
import { agentTimestamp } from "../../scripts/util/agentTime.js";
import { clean } from "../../scripts/util/text.js";
import {
  accountsOf, addressesOf, bookKey, bookName, carried, cleanLook, cleanTemplate, DAEMON_LOOK, DAEMON_NAME, defaultAddress, domainOf, inBook, lookFor,
  MAILER_DAEMON, mailActorIds, mailReaders, MAX_ATTACHMENTS, MAX_PAGE_HTML, MAX_RECIPIENTS, MOVE_TO, normAddress, parseAddresses, pcAddresses, shareCard, stripImages, threadOf,
  usableAddresses, validAddress, withSignal, zpostFlag, ZPOST_DOMAIN
} from "./model.js";

/*
 * Host: ZPost (see apps/zpost/model.js). Players write from their characters' addresses; the GM from
 * any address (the book's, an unclaimed one, a character's). Mail lands in every recipient's inbox and
 * the sender's Sent; each mailbox reads and files its own copy. The GM keeps the address book, renames
 * a character's address and bounces mail to addresses nobody owns (the Mailer-Daemon answers).
 * Players register addresses at zpost.nc and sign in to one at a time; the GM adds any domain's (a corp's
 * for its people, whose mail then takes the corp's look) and gives characters NPC inboxes (a hack).
 * Mail can carry attachments (players: pictures; the GM: journal page copies, job offers, app packages) and
 * be forwarded with its pictures and pages; a recipient accepts a job or installs a package from it.
 * The GM keeps templates (from, subject, body, attachments) and schedules mail for a time on the phones' clock
 * (a scheduled "zpost-send", host/texts.js).
 * Any mailbox shares a thread to chat, publicly, as it holds it: a card that opens the thread (model.js shareCard, client.js).
 * Players' pushes are the mail their characters are on (model/apps.js appsFor, owner "listed").
 * Methods run on the store (`this`); see host/index.js.
 */

export const requests = {
  "zpost-address": "_onZpostAddress",
  "zpost-send": "_onZpostSend",
  "zpost-read": "_onZpostRead",
  "zpost-move": "_onZpostMove",
  "zpost-register": "_onZpostRegister",
  "zpost-sign-in": "_onZpostSignIn",
  "zpost-sign-out": "_onZpostSignOut",
  "zpost-job": "_onZpostJob",
  "zpost-pkg": "_onZpostPkg",
  "zpost-share": "_onZpostShare",
  "zpost-book": gm("_onZpostBook"),
  "zpost-book-delete": gm("_onZpostBookDelete"),
  "zpost-rename": gm("_onZpostRename"),
  "zpost-bounce": gm("_onZpostBounce"),
  "zpost-remove": gm("_onZpostRemove"),
  "zpost-access": gm("_onZpostAccess"),
  "zpost-template": gm("_onZpostTemplate"),
  "zpost-template-delete": gm("_onZpostTemplateDelete")
};

const owns = (user, actor) => !!actor && (user.isGM || actor.testUserPermission(user, "OWNER"));

export const methods = {
  _zpMail() {
    return (this.apps.zpostMail ??= {});
  },

  _zpBook() {
    return (this.apps.zpostBook ??= {});
  },

  _zpTemplates() {
    return (this.apps.zpostTemplates ??= {});
  },

  /** Addresses nobody else may take: every character's, the inboxes given out, the book's own, the Mailer-Daemon. */
  _zpTaken(except = null) {
    const pcs = [...pcAddresses()].filter(([, actor]) => actor !== except).map(([a]) => a);
    const given = playerCharacters().flatMap(a => zpostFlag(a).access.map(g => g.address));
    return new Set([...pcs, ...given, ...Object.values(this._zpBook()).map(e => e.address), MAILER_DAEMON]);
  },

  /** The user's character that may use this address (their own, or an inbox they were given), or null. */
  _zpUser(user, address) {
    return playerCharacters().find(a => owns(user, a) && usableAddresses(a).includes(address)) ?? null;
  },

  /** May this user read and file this mailbox: their character's address or given inbox, or any for the GM. */
  _zpMay(user, address) {
    return user.isGM ? validAddress(address) : !!this._zpUser(user, address);
  },

  /** A character's flag, written whole (lists and values, so Foundry's merge replaces each part). */
  async _zpWrite(actor, change) {
    const { signedIn, ...rest } = { ...zpostFlag(actor), ...change };
    await actor.setFlag(MODULE_ID, "zpost", signedIn === undefined ? rest : { ...rest, signedIn });
  },

  /** Mail on these addresses: who it's for, again (an address changed hands). */
  _zpRelist(addresses) {
    const set = new Set(addresses);
    const readers = mailReaders();
    for (const m of Object.values(this._zpMail())) {
      if ([m.from.address, ...m.to, ...m.cc, ...Object.keys(m.boxes ?? {})].some(a => set.has(a))) m.actorIds = mailActorIds(m, readers);
    }
  },

  /**
   * The GM's flavour recipients: addresses no character has or was given, the book doesn't know and no
   * mail sits in. They show on the mail but get no box, so they never wait in Unclaimed.
   */
  _zpFlavor(addresses) {
    const taken = this._zpTaken();
    const book = this._zpBook();
    const used = new Set(Object.values(this._zpMail()).flatMap(m => Object.keys(m.boxes ?? {})));
    return addresses.filter(a => !taken.has(a) && !inBook(a, book) && !used.has(a));
  },

  /**
   * Save a new mail: a box for its sender (Sent) and each recipient (Inbox, unread) but those in `noBox`.
   * Returns the row.
   */
  _zpDeliver({ from, to, cc = [], subject, body, quote = "", look = null, thread = null, attachments = [], forwarded = null, noBox = [] }) {
    const id = foundry.utils.randomID();
    const boxes = { [from.address]: { folder: "sent", read: true } };
    for (const a of [...to, ...cc]) if (!noBox.includes(a)) boxes[a] = { folder: "inbox", read: false };
    const mail = { id, thread: thread ?? id, ts: Date.now(), ...agentTimestamp(), from, to, cc, subject, body, quote, look, boxes };
    if (attachments.length) mail.attachments = attachments;
    if (forwarded) mail.forwarded = forwarded;
    mail.actorIds = mailActorIds(mail);
    this._zpMail()[id] = mail;
    return mail;
  },

  /**
   * What a sender attached, as kept: pictures (players need the photos feature), and the GM's journal page
   * copies, job offers (while Jobs is on) and app packages. Anything else is dropped.
   */
  _zpAttachments(user, list) {
    const out = [];
    for (const a of Array.isArray(list) ? list : []) {
      if (a?.kind === "image") {
        const src = cleanImage(a.src, user);
        if (src) out.push({ kind: "image", src });
      } else if (!user.isGM) continue;
      else if (a.kind === "page" && typeof a.html === "string") {
        out.push({ kind: "page", name: clean(a.name, 100) || "Document", html: a.html.slice(0, MAX_PAGE_HTML) });
      } else if (a.kind === "job") {
        const job = this._jobOffer(user, a.questId);
        if (job) out.push({ kind: "job", ...job });
      } else if (a.kind === "app" && APP_MANIFEST[a.app] && a.app !== "pool") {
        out.push({ kind: "app", app: a.app, name: APP_MANIFEST[a.app].name ?? a.app, installed: [] });
      }
    }
    return out.slice(0, MAX_ATTACHMENTS);
  },

  /** The user's character reading this mail as one of its recipients (`address`, to or CC), or null. Not the GM. */
  _zpRecipient(user, mail, address) {
    address = normAddress(address);
    if (user.isGM || !mail || ![...mail.to, ...mail.cc].includes(address) || mail.from.address === address) return null;
    return this._zpUser(user, address);
  },

  /** Tell each recipient character with a signal (not the one who sent it). Returns the alert ids. */
  _zpAlerts(mail) {
    const pcs = pcAddresses();
    const sender = pcs.get(mail.from.address);
    const told = new Set();
    for (const a of [...mail.to, ...mail.cc]) {
      const actor = pcs.get(a);
      if (actor && actor !== sender && !noSignalSince(actor.id)) told.add(actor.id);
    }
    return [...told].map(id => this._alert(id, { kind: "mail", text: mail.subject, from: mail.from.name, app: "zpost" }));
  },

  /* ---------- everyone ---------- */

  /** A character's first address (their name at zpost.nc), made when their phone first opens ZPost. */
  async _onZpostAddress(user, { actorId }) {
    const actor = game.actors.get(actorId);
    if (!owns(user, actor) || !isPlayerCharacter(actor) || addressesOf(actor).length) return;
    await actor.setFlag(MODULE_ID, "zpost", { addresses: [defaultAddress(displayName(actor), this._zpTaken())] });
  },

  /** Send a mail: players from their character's address or a given inbox (with a signal), the GM from any. */
  _onZpostSend(user, { from, to, cc, subject, body, replyTo, forward, attachments }) {
    from = normAddress(from);
    if (!validAddress(from)) return;
    const pcs = pcAddresses();
    const owner = pcs.get(from) ?? null;
    const actor = user.isGM ? owner : this._zpUser(user, from);
    if (!user.isGM && (!actor || !this._citinet(actor, "zpost"))) return;
    to = parseAddresses(to).filter(validAddress);
    cc = parseAddresses(cc).filter(a => validAddress(a) && !to.includes(a));
    if (!to.length || to.length + cc.length > MAX_RECIPIENTS) return;
    const book = this._zpBook();
    // A reply joins its thread and quotes what it answers (only mail this mailbox has).
    const original = replyTo ? this._zpMail()[replyTo] : null;
    const answers = original?.boxes?.[from] ? original : null;
    // A forward (from a mailbox that has it) starts its own thread and carries the original's pictures and pages.
    const fwd = !answers && forward ? this._zpMail()[forward] : null;
    const forwarded = fwd?.boxes?.[from] || (user.isGM && fwd) ? fwd : null;
    const mail = this._zpDeliver({
      from: { address: from, name: owner ? displayName(owner) : bookName(from, book) || from },
      to, cc,
      subject: clean(subject, 200) || "(no subject)",
      // ![pictures](…) in the text follow the same rule as attached ones.
      body: canSendImages(user) ? clean(body, 8000) : stripImages(clean(body, 8000)),
      quote: (answers ?? forwarded)?.body ?? "",
      // A corp's look on its domain, a character's address there too (zpost.nc has none).
      look: lookFor(from, book),
      thread: answers?.thread ?? null,
      attachments: [...this._zpAttachments(user, attachments), ...carried(forwarded).map(a => ({ ...a }))].slice(0, MAX_ATTACHMENTS),
      forwarded: forwarded ? { from: { ...forwarded.from }, to: [...forwarded.to], subject: forwarded.subject, time: forwarded.time, date: forwarded.date } : null,
      noBox: user.isGM ? this._zpFlavor([...to, ...cc]) : []
    });
    // A player wrote to the GM's side (the book, or an address nobody owns) or as an NPC: the GM hears of it.
    if (!user.isGM && (actor !== owner || [...to, ...cc].some(a => !pcs.has(a)))) {
      const who = actor === owner ? mail.from.name : `${displayName(actor)} as ${from}`;
      this._gmCard({ title: "ZPost", body: `${who} → ${to.join(", ")}: ${mail.subject}`, icon: "fa-envelope", open: { app: "zpost" } });
    }
    this._pushApps(this._zpAlerts(mail).filter(Boolean));
    return mail.id;
  },

  /**
   * A recipient answers a job offered in a mail (attachment `index`): the first answer counts. Accepting
   * makes the job visible and In Progress, as in Messages (host/quests.js); the GM hears either way.
   */
  _onZpostJob(user, { id, index, address, accept }) {
    const mail = this._zpMail()[id];
    const job = mail?.attachments?.[index];
    const actor = this._zpRecipient(user, mail, address);
    if (job?.kind !== "job" || job.status !== "offered" || !feature("jobs") || !this._citinet(actor, "zpost")) return;
    Object.assign(job, { status: accept ? "accepted" : "declined", by: displayName(actor) });
    this._gmCard({ title: "ZPost", body: `${job.by} ${accept ? "accepted" : "declined"} the job "${job.name}"`, icon: "fa-briefcase", open: { app: "zpost" } });
    this._pushApps();
    const quest = accept ? this.quests.get(job.questId) : null;
    if (quest) {
      Object.assign(quest, { hidden: false, status: "active", updated: Date.now() });
      this.save();
      this._pushQuests({ title: "Job started", body: quest.name, questId: quest.id, status: "active" }, actor.id);
    }
  },

  /** A recipient installs an app package from a mail (attachment `index`), once per character. Free: the GM charges in Messages. */
  _onZpostPkg(user, { id, index, address }) {
    const mail = this._zpMail()[id];
    const pkg = mail?.attachments?.[index];
    const actor = this._zpRecipient(user, mail, address);
    if (pkg?.kind !== "app" || !actor || pkg.installed.includes(actor.id) || !this._citinet(actor, "zpost")) return;
    pkg.installed.push(actor.id);
    this._poolInstallFrom(actor.id, pkg.app, { source: "sideload", text: `${pkg.name} installed from ${mail.from.name || mail.from.address}'s mail.` });
  },

  /** A mailbox read a thread. */
  _onZpostRead(user, { address, thread }) {
    address = normAddress(address);
    if (!this._zpMay(user, address)) return;
    let changed = false;
    for (const m of Object.values(this._zpMail())) {
      const box = m.thread === thread ? m.boxes?.[address] : null;
      if (box && !box.read) changed = box.read = true;
    }
    if (changed) this._pushApps();
  },

  /**
   * A mailbox shares a thread to chat, publicly: the mail it holds (a player's, only what came while they had
   * a signal), built here from the stored mail. Spoken as the character (players) or the mailbox's name (the GM).
   */
  async _onZpostShare(user, { address, thread }) {
    address = normAddress(address);
    if (!this._zpMay(user, address)) return;
    const actor = user.isGM ? null : this._zpUser(user, address);
    let rows = Object.values(this._zpMail());
    if (actor) rows = withSignal(rows, noSignalSince(actor.id), usableAddresses(actor));
    const messages = threadOf(rows, thread).filter(m => m.boxes?.[address]);
    if (!messages.length) return;
    const pcs = pcAddresses();
    const book = this._zpBook();
    const nameOf = a => (pcs.get(a) ? displayName(pcs.get(a)) : bookName(a, book) || a);
    const alias = actor ? displayName(actor) : nameOf(address);
    const card = shareCard({ messages, sharer: alias, address, nameOf });
    await ChatMessage.create({
      speaker: { alias },
      content: card.chat,
      style: CONST.CHAT_MESSAGE_STYLES?.OTHER ?? 0,
      flags: { [MODULE_ID]: { sharedMail: { thread, address, userId: user.id, subject: messages[0].subject, html: card.page } } }
    });
  },

  /** A mailbox files a thread (Inbox, Archive, Spam); what it sent stays in Sent. */
  _onZpostMove(user, { address, thread, folder }) {
    address = normAddress(address);
    if (!MOVE_TO.includes(folder) || !this._zpMay(user, address)) return;
    let changed = false;
    for (const m of Object.values(this._zpMail())) {
      const box = m.thread === thread ? m.boxes?.[address] : null;
      if (box && box.folder !== "sent" && box.folder !== folder) {
        box.folder = folder;
        changed = true;
      }
    }
    if (changed) this._pushApps();
  },

  /**
   * A new address for a character, a mailbox of its own: players register at zpost.nc (and are signed in
   * to it), the GM adds any domain's. Mail that went there before is theirs now. Returns whether it worked.
   */
  async _onZpostRegister(user, { actorId, address, password }) {
    const actor = game.actors.get(actorId);
    address = normAddress(address);
    if (!owns(user, actor) || !isPlayerCharacter(actor) || !validAddress(address)) return false;
    if (!user.isGM && domainOf(address) !== ZPOST_DOMAIN) return false;
    password = clean(password, 40);
    if (!user.isGM && !password) return false;
    if (this._zpTaken().has(address)) {
      if (!user.isGM) this._alertNow(actor.id, { kind: "system", app: "zpost", text: `ZPost: ${address} is taken.` });
      return false;
    }
    const flag = zpostFlag(actor);
    await this._zpWrite(actor, {
      addresses: [...flag.addresses, address],
      passwords: [...flag.passwords, { address, password }],
      ...(user.isGM ? {} : { signedIn: address })
    });
    this._zpRelist([address]);
    this._pushApps();
    return true;
  },

  /** Sign in to one of the character's accounts (not one whose password changed). */
  async _onZpostSignIn(user, { actorId, address }) {
    const actor = game.actors.get(actorId);
    address = normAddress(address);
    if (!owns(user, actor) || !accountsOf(actor).some(a => a.address === address && !a.invalid)) return;
    await this._zpWrite(actor, { signedIn: address });
  },

  async _onZpostSignOut(user, { actorId }) {
    const actor = game.actors.get(actorId);
    if (owns(user, actor)) await this._zpWrite(actor, { signedIn: null });
  },

  /* ---------- the GM ---------- */

  /** GM: add or change an address book entry ({ id?, address, name, look }). Returns its id. */
  _onZpostBook(user, { id, address, name, look }) {
    address = bookKey(address);
    // Not a character's address, nor ZPost's own domain (that's the characters').
    if (!address || pcAddresses().has(address) || address === MAILER_DAEMON || address === `@${ZPOST_DOMAIN}`) return;
    const book = this._zpBook();
    const old = book[id] ?? Object.values(book).find(e => e.address === address) ?? null;
    if (Object.values(book).some(e => e.address === address && e !== old)) return;
    const entry = { id: old?.id ?? foundry.utils.randomID(), address, name: clean(name, 60), look: cleanLook(look) };
    book[entry.id] = entry;
    this._pushApps();
    return entry.id;
  },

  _onZpostBookDelete(user, { id }) {
    if (!this._zpBook()[id]) return;
    delete this._zpBook()[id];
    this._pushApps();
  },

  /**
   * GM: one of a character's addresses (`old`, else the main one), changed (and changed in the mail it's
   * on). Any domain, a corp's in the book too; refused if it's taken (the book's own addresses included).
   */
  async _onZpostRename(user, { actorId, address, old }) {
    const actor = game.actors.get(actorId);
    address = normAddress(address);
    if (!actor || !isPlayerCharacter(actor) || !validAddress(address) || this._zpTaken(actor).has(address)) return false;
    const flag = zpostFlag(actor);
    old = old ? normAddress(old) : flag.addresses[0];
    if (old === address) return true;
    if (flag.addresses.includes(address) || (old && !flag.addresses.includes(old))) return false;
    const swap = a => (a === old ? address : a);
    await this._zpWrite(actor, {
      addresses: old ? flag.addresses.map(swap) : [address],
      passwords: flag.passwords.map(p => ({ ...p, address: swap(p.address) })),
      ...(flag.signedIn === old && old ? { signedIn: address } : {})
    });
    const readers = mailReaders();
    for (const m of Object.values(this._zpMail())) {
      const on = old && (m.from.address === old || m.to.includes(old) || m.cc.includes(old) || m.boxes[old]);
      if (on) {
        m.from.address = swap(m.from.address);
        m.to = m.to.map(swap);
        m.cc = m.cc.map(swap);
        if (m.boxes[old]) {
          m.boxes[address] = m.boxes[old];
          delete m.boxes[old];
        }
      }
      // Mail that went to the new address before it was theirs is theirs now.
      if (on || m.boxes[address]) m.actorIds = mailActorIds(m, readers);
    }
    this._pushApps();
    return true;
  },

  /** GM: an address taken off a character (signed out of it). Its mail stays; what comes next is unclaimed. */
  async _onZpostRemove(user, { actorId, address }) {
    const actor = game.actors.get(actorId);
    address = normAddress(address);
    const flag = zpostFlag(actor);
    if (!actor || !flag.addresses.includes(address)) return;
    await this._zpWrite(actor, {
      addresses: flag.addresses.filter(a => a !== address),
      passwords: flag.passwords.filter(p => p.address !== address),
      ...(flag.signedIn === address || (flag.signedIn === undefined && flag.addresses[0] === address) ? { signedIn: null } : {})
    });
    this._zpRelist([address]);
    this._pushApps();
  },

  /**
   * GM: an NPC's inbox (any address that's no character's) given to a character to sign in to (a hack), its
   * password changed (`invalid`: they can't sign in and are signed out) or put back, or taken away (`remove`).
   */
  async _onZpostAccess(user, { actorId, address, invalid = false, remove = false }) {
    const actor = game.actors.get(actorId);
    address = normAddress(address);
    if (!actor || !isPlayerCharacter(actor) || !validAddress(address) || address === MAILER_DAEMON || pcAddresses().has(address)) return false;
    const flag = zpostFlag(actor);
    const rest = flag.access.filter(g => g.address !== address);
    const at = flag.access.findIndex(g => g.address === address);
    const access = remove ? rest : at < 0 ? [...rest, { address, invalid: !!invalid }] : flag.access.map(g => (g.address === address ? { address, invalid: !!invalid } : g));
    await this._zpWrite(actor, { access, ...((remove || invalid) && flag.signedIn === address ? { signedIn: null } : {}) });
    this._zpRelist([address]);
    this._pushApps();
    return true;
  },

  /** GM: save a template ({ name, from, subject, body, attachments }); one of the same name is replaced. Returns its id. */
  _onZpostTemplate(user, data) {
    const template = cleanTemplate(data);
    if (!template) return;
    const all = this._zpTemplates();
    const id = Object.values(all).find(t => t.name.toLowerCase() === template.name.toLowerCase())?.id ?? foundry.utils.randomID();
    all[id] = { id, ...template };
    this._pushApps();
    return id;
  },

  _onZpostTemplateDelete(user, { id }) {
    if (!this._zpTemplates()[id]) return;
    delete this._zpTemplates()[id];
    this._pushApps();
  },

  /** GM: mail to an address nobody owns bounces: the Mailer-Daemon tells each sender, in the same thread. */
  _onZpostBounce(user, { address }) {
    address = normAddress(address);
    if (pcAddresses().has(address) || inBook(address, this._zpBook())) return;
    const alerts = [];
    for (const m of Object.values(this._zpMail())) {
      const box = m.boxes?.[address];
      if (box?.folder !== "inbox") continue;
      Object.assign(box, { folder: "bounced", read: true });
      const notice = this._zpDeliver({
        from: { address: MAILER_DAEMON, name: DAEMON_NAME },
        to: [m.from.address],
        subject: clean(`Undeliverable: ${m.subject}`, 200),
        body: `Your message to ${address} couldn't be delivered. The address does not exist.`,
        quote: m.body, look: { ...DAEMON_LOOK }, thread: m.thread
      });
      alerts.push(...this._zpAlerts(notice));
    }
    this._pushApps(alerts.filter(Boolean));
  }
};
