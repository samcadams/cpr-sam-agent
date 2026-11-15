import { MODULE_ID } from "../../scripts/config.js";
import { playerCharacters } from "../../scripts/model/contacts.js";
import { clean, esc } from "../../scripts/util/text.js";

/*
 * ZPost: email. A mailbox is an address, not a character. Every player character has one or more
 * addresses (actor flag cpr-sam-agent.zpost = { addresses }, the first is the main one); everything else
 * is the GM's: the address book (zpostBook rows: a full address, or a whole domain written "@arasaka.com",
 * with a name and a look) and the "unclaimed" addresses nobody owns, which the GM answers as or bounces.
 * A character signs in to one address at a time (signedIn): one of their own, or an NPC's inbox the GM gave
 * them (access, a hack; a changed password locks them out). Passwords are plain text on purpose.
 * Mail rows (zpostMail, monthly) carry a box per address they went through: { folder, read }.
 * A corp's look (one of three email-client styles) is stamped on its mail at send, so players never need
 * the book.
 */

export const ZPOST_DOMAIN = "zpost.nc";
export const MAILER_DAEMON = `mailer-daemon@${ZPOST_DOMAIN}`;
export const DAEMON_NAME = "Mail Delivery System";
export const DAEMON_LOOK = { style: "terminal", accent: "#7cfc00", client: "ZPost Relay", banner: "" };

export const FOLDERS = { inbox: "Inbox", sent: "Sent", archive: "Archive", spam: "Spam" };
/** Where a thread can be moved to (zpost-move). */
export const MOVE_TO = ["inbox", "archive", "spam"];
export const LOOK_STYLES = { corporate: "Corporate", executive: "Executive", letterhead: "Letterhead", terminal: "Terminal", webmail: "Webmail" };
export const ACCENTS = { corporate: "#c0392b", executive: "#3d5a80", letterhead: "#111418", terminal: "#ff2bd6", webmail: "#e67e22" };
/** An address entry's look that says "plain ZPost, not my domain's". */
export const PLAIN_LOOK = { style: "plain" };

/** At most this many recipients (To and CC together). */
export const MAX_RECIPIENTS = 10;

/**
 * Attachments (phase 3), on a mail's `attachments`: image { src }, page (a journal page's copy, the GM's
 * handouts) { name, html }, job (a Jobs brief, Accept or Decline) { questId, name, summary, img, status, by },
 * app (an app package, Install) { app, name, installed: actorIds }. Players attach pictures; the rest is the GM's.
 */
export const MAX_ATTACHMENTS = 6;
/** What a forward carries along: the copies. Offers (jobs, app packages) were for whoever got them. */
export const FORWARDED = ["image", "page"];
/** A journal page's copy is cut at this many characters. */
export const MAX_PAGE_HTML = 30000;

const ADDRESS = /^[a-z0-9._%+-]+@([a-z0-9-]+\.)+[a-z]{2,}$/;
const DOMAIN = /^([a-z0-9-]+\.)+[a-z]{2,}$/;

export const normAddress = value => String(value ?? "").trim().toLowerCase();
export const validAddress = value => ADDRESS.test(normAddress(value));
export const domainOf = address => normAddress(address).split("@")[1] ?? "";

/** A book entry's address: a full address, or "@domain". Null if neither. */
export function bookKey(value) {
  const a = normAddress(value);
  if (a.startsWith("@")) return DOMAIN.test(a.slice(1)) ? a : null;
  return ADDRESS.test(a) ? a : null;
}

/** "a@b.com, c@d.com; e@f.com" (or a list) → lowercased, trimmed, deduped; invalid ones kept (validAddress tells). */
export function parseAddresses(value) {
  const list = Array.isArray(value) ? value : String(value ?? "").split(/[,;\s]+/);
  return [...new Set(list.map(normAddress).filter(Boolean))];
}

/** A character's new address: their name, dotted, at zpost.nc; "2", "3"… when it's taken. */
export function defaultAddress(name, taken = []) {
  const used = new Set([...taken].map(normAddress));
  const local = String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.+|\.+$/g, "") || "choom";
  for (let n = 1; ; n++) {
    const address = `${local}${n > 1 ? n : ""}@${ZPOST_DOMAIN}`;
    if (!used.has(address)) return address;
  }
}

/** A character's addresses, the main one first. */
export function addressesOf(actor) {
  const list = actor?.getFlag?.(MODULE_ID, "zpost")?.addresses ?? [];
  return (Array.isArray(list) ? list : []).map(normAddress).filter(a => ADDRESS.test(a));
}

export const mainAddress = actor => addressesOf(actor)[0] ?? null;

/**
 * A character's ZPost flag, tidied: { addresses, passwords: [{ address, password }], access: [{ address,
 * invalid }], signedIn }. Every part is a list or a value, so the host writes it whole.
 */
export function zpostFlag(actor) {
  const flag = actor?.getFlag?.(MODULE_ID, "zpost") ?? {};
  const list = v => (Array.isArray(v) ? v : []);
  return {
    addresses: addressesOf(actor),
    passwords: list(flag.passwords).filter(p => ADDRESS.test(p?.address)),
    access: list(flag.access).filter(g => ADDRESS.test(g?.address)).map(g => ({ address: g.address, invalid: !!g.invalid })),
    signedIn: flag.signedIn === undefined ? undefined : flag.signedIn ? normAddress(flag.signedIn) : null
  };
}

/** What a character can sign in to: their own addresses, then the inboxes they were given. [{ address, own, invalid, password }] */
export function accountsOf(actor) {
  const { addresses, passwords, access } = zpostFlag(actor);
  const password = a => passwords.find(p => p.address === a)?.password ?? "";
  return [
    ...addresses.map(address => ({ address, own: true, invalid: false, password: password(address) })),
    ...access.filter(g => !addresses.includes(g.address)).map(g => ({ address: g.address, own: false, invalid: g.invalid, password: "" }))
  ];
}

/** The addresses a character may read and write: their own, and the inboxes they were given whose password still works. */
export const usableAddresses = actor => accountsOf(actor).filter(a => !a.invalid).map(a => a.address);

/** Where a character is signed in, or null. Never signed in or out (before phase 2): their main address. */
export function signedInAs(actor) {
  const { signedIn } = zpostFlag(actor);
  if (signedIn === undefined) return mainAddress(actor);
  return signedIn && usableAddresses(actor).includes(signedIn) ? signedIn : null;
}

/** Every character's address: Map address → actor. */
export function pcAddresses(pcs = playerCharacters()) {
  const map = new Map();
  for (const actor of pcs) for (const a of addressesOf(actor)) if (!map.has(a)) map.set(a, actor);
  return map;
}

/** The character an address belongs to, or null. */
export const ownerOf = (address, pcs = playerCharacters()) => pcAddresses(pcs).get(normAddress(address)) ?? null;

/* ---------- the address book ---------- */

const entries = book => Object.values(book ?? {});

/** The book's entries for an address: its own, and its domain's. */
function bookEntries(address, book) {
  const a = normAddress(address);
  const list = entries(book);
  return { exact: list.find(e => e.address === a) ?? null, domain: list.find(e => e.address === `@${domainOf(a)}`) ?? null };
}

/** Is it the GM's: in the book (itself or its domain), or the Mailer-Daemon? */
export function inBook(address, book) {
  const { exact, domain } = bookEntries(address, book);
  return normAddress(address) === MAILER_DAEMON || !!(exact || domain);
}

/**
 * Where an address's look comes from: its own entry's (`own`; PLAIN_LOOK there opts out of its domain's),
 * else its domain entry's (`domain`), else none. { look (null = plain ZPost), from, domain (the "@…" entry) }.
 */
export function lookSource(address, book) {
  const { exact, domain } = bookEntries(address, book);
  const from = exact?.look ? "own" : domain?.look ? "domain" : "none";
  const look = from === "own" ? exact.look : from === "domain" ? domain.look : null;
  return { look: look?.style === "plain" ? null : look, from, domain: domain?.address ?? null };
}

/** How mail from this address looks: its own entry's look, else its domain's, else null (plain ZPost). */
export const lookFor = (address, book) => lookSource(address, book).look;

/** The book's name for this address (its own entry's, else its domain's), or "". */
export function bookName(address, book) {
  if (normAddress(address) === MAILER_DAEMON) return DAEMON_NAME;
  const { exact, domain } = bookEntries(address, book);
  return exact?.name || domain?.name || "";
}

/**
 * A look as the host keeps it, or null (none / an unknown style). PLAIN_LOOK stays (an address's opt-out).
 * bannerColor "" = the banner in the accent; logo: a picture's path (as in a body); footer keeps its line breaks.
 */
export function cleanLook(look) {
  if (look?.style === "plain") return { ...PLAIN_LOOK };
  if (!look || typeof look !== "object" || !(look.style in LOOK_STYLES)) return null;
  const text = (v, max) => String(v ?? "").trim().slice(0, max);
  const hex = v => /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : "";
  return {
    style: look.style,
    accent: hex(look.accent) || ACCENTS[look.style],
    client: text(look.client, 40),
    banner: text(look.banner, 40),
    bannerColor: hex(look.bannerColor),
    logo: imageSrc(text(look.logo, 500)) ?? "",
    dept: text(look.dept, 60),
    footer: text(String(look.footer ?? "").replace(/\r\n?/g, "\n"), 300)
  };
}

/* ---------- mail ---------- */

/** Who reads each address: Map address → actorIds (its owner, and whoever was given it). */
export function mailReaders(pcs = playerCharacters()) {
  const map = new Map();
  for (const actor of pcs) {
    for (const a of usableAddresses(actor)) map.set(a, [...(map.get(a) ?? []), actor.id]);
  }
  return map;
}

/** The characters a mail is for (its `actorIds`): whoever reads its sender or a recipient. */
export function mailActorIds(mail, readers = mailReaders()) {
  const ids = [mail.from?.address, ...(mail.to ?? []), ...(mail.cc ?? [])].flatMap(a => readers.get(a) ?? []);
  return [...new Set(ids)];
}

/**
 * What a character's phone may show while they have no signal (`since`: when it went): nothing that
 * arrived after, unless they sent it (like texts, host/core.js _forPlayer).
 */
export function withSignal(rows, since, own = []) {
  if (!since) return rows;
  return rows.filter(m => m.ts <= since || own.includes(m.from?.address));
}

const oldest = (a, b) => a.ts - b.ts;

/** A thread's messages, oldest first. */
export const threadOf = (rows, threadId) => rows.filter(m => m.thread === threadId).sort(oldest);

/** A thread's look: its first message's that has one, else null. */
export const threadLook = messages => messages.find(m => m.look)?.look ?? null;

/** The folder a thread is in for this mailbox: its latest message that isn't one it sent ("sent" if it only sent). */
export function threadFolder(messages, address) {
  const mine = messages.filter(m => m.boxes?.[address]);
  return mine.filter(m => m.boxes[address].folder !== "sent").at(-1)?.boxes[address].folder ?? "sent";
}

const snippetOf = body => plainText(body).replace(/\s+/g, " ").trim().slice(0, 80);

/**
 * A mailbox's folder: the threads (newest first) with a message in it, each with its latest message,
 * how many it has, whether any is unread, and who it's with. `nameOf(address)`: a name to show.
 */
export function boxView(rows, address, folder, nameOf = a => a) {
  const threads = new Map();
  for (const m of rows) {
    if (!m.boxes?.[address]) continue;
    if (!threads.has(m.thread)) threads.set(m.thread, []);
    threads.get(m.thread).push(m);
  }
  const out = [];
  for (const [thread, list] of threads) {
    if (!list.some(m => m.boxes[address].folder === folder)) continue;
    list.sort(oldest);
    const latest = list.at(-1);
    const sent = latest.from?.address === address;
    out.push({
      thread, id: latest.id, ts: latest.ts, time: latest.time, date: latest.date,
      subject: latest.subject, snippet: snippetOf(latest.body), count: list.length,
      unread: list.some(m => !m.boxes[address].read),
      attachments: list.some(m => m.attachments?.length),
      who: sent ? `To: ${[...latest.to, ...(latest.cc ?? [])].map(nameOf).join(", ")}` : latest.from?.name || latest.from?.address,
      look: threadLook(threadOf(rows, thread))
    });
  }
  return out.sort((a, b) => b.ts - a.ts);
}

/** Unread threads in a mailbox's inbox. */
export const unreadCount = (rows, address) => boxView(rows, address, "inbox").filter(t => t.unread).length;

/**
 * Addresses mail went to that nobody owns and the book doesn't know: [{ address, count, unread }]
 * (count: messages still in their inbox).
 */
export function unclaimed(rows, pcs, book) {
  const owned = new Set(pcs instanceof Map ? pcs.keys() : pcs);
  const out = new Map();
  for (const m of rows) {
    for (const [address, box] of Object.entries(m.boxes ?? {})) {
      if (box.folder !== "inbox" || owned.has(address) || inBook(address, book)) continue;
      const row = out.get(address) ?? { address, count: 0, unread: 0 };
      row.count += 1;
      if (!box.read) row.unread += 1;
      out.set(address, row);
    }
  }
  return [...out.values()].sort((a, b) => a.address.localeCompare(b.address));
}

/** "Re: " once. */
export const replySubject = subject => (/^re:/i.test(String(subject ?? "").trim()) ? String(subject).trim() : `Re: ${String(subject ?? "").trim()}`);

/** "Fwd: " once. */
export const forwardSubject = subject => (/^fwd?:/i.test(String(subject ?? "").trim()) ? String(subject).trim() : `Fwd: ${String(subject ?? "").trim()}`);

/** What forwarding this mail carries: its pictures and pages. */
export const carried = mail => (mail?.attachments ?? []).filter(a => FORWARDED.includes(a.kind));

/** Reply all: To the sender and the other recipients, CC the rest, never the address replying. */
export function replyAll(mail, self) {
  self = normAddress(self);
  const to = parseAddresses([mail.from?.address, ...(mail.to ?? [])]).filter(a => a !== self);
  const cc = parseAddresses(mail.cc ?? []).filter(a => a !== self && !to.includes(a));
  return { to, cc };
}

/* ---------- To and CC suggestions (phase 4) ---------- */

/** At most this many suggestions under To or CC. */
export const MAX_SUGGESTIONS = 6;

/** The addresses these mailboxes wrote to or heard from, the latest first; never themselves or the Mailer-Daemon. */
export function correspondents(rows, boxes) {
  const mine = new Set(boxes);
  const out = new Set();
  for (const m of [...rows].sort((a, b) => b.ts - a.ts)) {
    if (!Object.keys(m.boxes ?? {}).some(a => mine.has(a))) continue;
    for (const a of [m.from?.address, ...(m.to ?? []), ...(m.cc ?? [])]) if (a && !mine.has(a) && a !== MAILER_DAEMON) out.add(a);
  }
  return [...out];
}

const parts = text => String(text ?? "").split(/[,;]/);

/** What's being typed in a To or CC list: the part after the last comma. */
export const typing = text => normAddress(parts(text).at(-1));

/** A search box's match: every word typed is in one of these texts (case aside); nothing typed matches all. */
export function findMatch(query, ...texts) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const hay = texts.join(" ").toLowerCase();
  return words.every(w => hay.includes(w));
}

/**
 * Suggestions for a To or CC list: the candidates ({ address, name }, in order of preference) whose address or
 * name has what's being typed in it (those starting with it first), not already in the list nor typed out whole.
 */
export function suggest(text, candidates, max = MAX_SUGGESTIONS) {
  const q = typing(text);
  if (!q) return [];
  const listed = new Set(parseAddresses(parts(text).slice(0, -1)));
  const seen = new Set();
  const found = [];
  for (const c of candidates) {
    const name = String(c.name ?? "").toLowerCase();
    if (seen.has(c.address) || listed.has(c.address) || c.address === q) continue;
    seen.add(c.address);
    if (c.address.includes(q) || name.includes(q)) found.push({ ...c, starts: c.address.startsWith(q) || name.startsWith(q) });
  }
  return found.sort((a, b) => b.starts - a.starts).slice(0, max).map(({ starts, ...c }) => c);
}

/** A To or CC list with what's being typed replaced by `address`, ready for the next one. */
export function pick(text, address) {
  return `${[...parts(text).slice(0, -1).map(s => s.trim()).filter(Boolean), address].join(", ")}, `;
}

/* ---------- the GM's templates (phase 5) ---------- */

/**
 * A template as the host keeps it (zpostTemplates): { id, name, from, subject, body, attachments }, the
 * attachments as a draft holds them (a job by its id, an app by its id), so each use makes a fresh offer.
 * Null without a name or a From address.
 */
export function cleanTemplate({ name, from, subject, body, attachments } = {}) {
  name = clean(name, 60);
  from = normAddress(from);
  if (!name || !validAddress(from)) return null;
  const kept = [];
  for (const a of Array.isArray(attachments) ? attachments : []) {
    if (a?.kind === "image" && typeof a.src === "string") kept.push({ kind: "image", src: a.src, name: clean(a.name, 100) });
    else if (a?.kind === "page" && typeof a.html === "string") kept.push({ kind: "page", name: clean(a.name, 100) || "Document", html: a.html.slice(0, MAX_PAGE_HTML) });
    else if (a?.kind === "job" && typeof a.questId === "string") kept.push({ kind: "job", questId: a.questId, name: clean(a.name, 100) });
    else if (a?.kind === "app" && typeof a.app === "string") kept.push({ kind: "app", app: a.app, name: clean(a.name, 100) });
  }
  return { name, from, subject: clean(subject, 200), body: clean(body, 8000), attachments: kept.slice(0, MAX_ATTACHMENTS) };
}

/* ---------- Markdown in mail bodies ---------- */

/*
 * A mail body is stored as typed and shown as a small Markdown: paragraphs (a single newline is a line break),
 * # to ### headings, - * + and 1. lists, > quotes, --- rules, ``` code blocks, | tables | (a header row, then
 * |---|:---:| for each column's alignment), and inline **bold**, *italic*
 * (or _ _), ~~struck~~, `code`, [links](https://…) (http, https and mailto only) and ![pictures](path)
 * (a web link or a path on the server, as attached pictures; tap to enlarge). Everything is escaped first,
 * so no HTML anyone types gets through.
 */

const HR = /^ {0,3}([-*_])( *\1){2,} *$/;
const HEADING = /^ {0,3}(#{1,3}) +(.*?) *#* *$/;
const BULLET = /^ {0,3}[-*+] +(.*)$/;
const NUMBERED = /^ {0,3}\d{1,9}[.)] +(.*)$/;
const QUOTED = /^ {0,3}> ?(.*)$/;
const FENCE = /^ {0,3}```/;
const IMAGE = /!\[([^\]\n]*)\]\(([^\s)]+)\)/g;
const TABLE_ROW = /^ {0,3}\|/;
const TABLE_RULE = /^ {0,3}\|?( *:?-+:? *\|)*( *:?-+:? *)\|? *$/;
const cellsOf = line => line.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());

/** A picture's path in a body: a web link or a path on the server (as host/validate.js imagePath), else null. */
const imageSrc = src => src.length <= 500 && (/^https?:\/\//i.test(src) || !/^[a-z][a-z0-9+.-]*:/i.test(src)) ? src : null;

/** A body with its ![pictures](…) as their alt text: what's kept for a sender who can't send pictures. */
export const stripImages = text => String(text ?? "").replace(IMAGE, "$1");

/** Inline Markdown of one line or paragraph, escaped. */
function inlineHtml(text) {
  const kept = [];
  const keep = html => `\u0000${kept.push(html) - 1}\u0000`;
  const emphasis = s => esc(s)
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|\W)__(?=\S)(.+?)(?<=\S)__(?!\w)/g, "$1<strong>$2</strong>")
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "<s>$1</s>")
    .replace(/(^|[^*])\*(?=[^\s*])(.+?)(?<=[^\s*])\*(?!\*)/g, "$1<em>$2</em>")
    .replace(/(^|\W)_(?=[^\s_])(.+?)(?<=[^\s_])_(?!\w)/g, "$1<em>$2</em>");
  const out = String(text)
    .replace(/`([^`\n]+)`/g, (_, code) => keep(`<code>${esc(code)}</code>`))
    .replace(IMAGE, (whole, alt, src) => imageSrc(src)
      ? keep(`<img class="agent-zp-inline-image" src="${esc(src)}" alt="${esc(alt)}" data-action="open-photo" data-src="${esc(src)}">`)
      : whole)
    .replace(/\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/g, (_, label, url) =>
      keep(`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${emphasis(label)}</a>`));
  // Twice: a link's label can hold a code span.
  const restore = s => s.replace(/\u0000(\d+)\u0000/g, (_, n) => kept[n]);
  return restore(restore(emphasis(out)));
}

/** A mail body (Markdown) as safe HTML. Empty for an empty body. */
export function mailHtml(text) {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  const html = [];
  let i = 0;
  const until = (test, from) => {
    const taken = [];
    for (i = from; i < lines.length && test(lines[i], i); i++) taken.push(lines[i]);
    return taken;
  };
  const tableAt = at => TABLE_ROW.test(lines[at]) && TABLE_ROW.test(lines[at + 1] ?? "") && TABLE_RULE.test(lines[at + 1]);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (FENCE.test(line)) {
      const code = until(l => !FENCE.test(l), i + 1);
      i++; // the closing fence (or the end)
      html.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
    } else if (HR.test(line)) {
      html.push("<hr>");
      i++;
    } else if (HEADING.test(line)) {
      const [, marks, title] = line.match(HEADING);
      html.push(`<h${marks.length + 2}>${inlineHtml(title)}</h${marks.length + 2}>`);
      i++;
    } else if (QUOTED.test(line)) {
      html.push(`<blockquote>${mailHtml(until(l => QUOTED.test(l), i).map(l => l.match(QUOTED)[1]).join("\n"))}</blockquote>`);
    } else if (tableAt(i)) {
      const align = cellsOf(lines[i + 1]).map(c => c.endsWith(":") ? c.startsWith(":") ? "center" : "right" : c.startsWith(":") ? "left" : "");
      const width = align.length;
      const row = (l, tag) => `<tr>${cellsOf(l).slice(0, width).map((c, n) =>
        `<${tag}${align[n] ? ` style="text-align: ${align[n]}"` : ""}>${inlineHtml(c)}</${tag}>`).join("")}</tr>`;
      const head = row(line, "th");
      const rows = until(l => TABLE_ROW.test(l), i + 2).map(l => row(l, "td"));
      html.push(`<table><thead>${head}</thead>${rows.length ? `<tbody>${rows.join("")}</tbody>` : ""}</table>`);
    } else if (BULLET.test(line) || NUMBERED.test(line)) {
      const kind = BULLET.test(line) ? BULLET : NUMBERED;
      const items = until(l => kind.test(l), i).map(l => `<li>${inlineHtml(l.match(kind)[1])}</li>`);
      html.push(kind === BULLET ? `<ul>${items.join("")}</ul>` : `<ol>${items.join("")}</ol>`);
    } else {
      const block = until((l, at) => l.trim() && ![FENCE, HR, HEADING, QUOTED, BULLET, NUMBERED].some(r => r.test(l)) && !tableAt(at), i);
      html.push(`<p>${block.map(inlineHtml).join("<br>")}</p>`);
    }
  }
  return html.join("");
}

/** A body as plain text for the list's one-line snippet: the Markdown marks dropped. */
export function plainText(text) {
  return String(text ?? "")
    .replace(/^ {0,3}\|.*$/gm, l => TABLE_RULE.test(l) ? "" : cellsOf(l).join(" · "))
    .replace(/^ {0,3}(#{1,3}|>|[-*+]|\d{1,9}[.)]) +/gm, "")
    .replace(/!?\[([^\]\n]*)\]\([^)\s]+\)/g, "$1")
    .replace(/\*\*|__|~~|`|(?<=^|\W)[*_](?=\S)|(?<=\S)[*_](?=\W|$)/g, "");
}

/* ---------- share to chat ---------- */

const ATTACHED_NOTE = { page: ["fa-file-lines", "Page"], job: ["fa-briefcase", "Job"], app: ["fa-box", "App"] };

/**
 * "Share to chat": a thread as a short chat card and the whole thread for its window (client.js), both in the
 * thread's look (host.js _onZpostShare builds them from the stored mail, so nobody can fake a mail).
 * `messages`: the mail the sharing mailbox holds, oldest first; `sharer`: who shared it (the tag line);
 * `nameOf(address)`: a name to show. `chat`: the head, who wrote, and a "Read the thread" button; `page`: every
 * mail. A reply's quote is left out (what it quotes is in the thread already); a forward's stays, it's the
 * forwarded mail. Pictures show; a page, a job or a package is a one-line note.
 */
export function shareCard({ messages, sharer, address, nameOf = a => a }) {
  const look = threadLook(messages);
  const style = look?.style in LOOK_STYLES ? look.style : "plain";
  const accent = /^#[0-9a-f]{6}$/i.test(look?.accent) ? ` style="--zp-accent: ${look.accent}"` : "";
  const names = list => (list ?? []).map(a => esc(nameOf(a))).join(", ");
  const mails = messages.map((m, i) => {
    const subject = i > 0 && m.subject !== messages[i - 1].subject ? `<div class="agent-zp-chat-subject-line">${esc(m.subject)}</div>` : "";
    const fwd = m.forwarded
      ? `<blockquote class="agent-zp-chat-quote"><small>Forwarded message · From ${esc(m.forwarded.from.name || m.forwarded.from.address)} · ${esc(m.forwarded.time ?? "")} ${esc(m.forwarded.date ?? "")}</small>${mailHtml(m.quote)}</blockquote>`
      : "";
    const attached = (m.attachments ?? []).map(a => {
      if (a.kind === "image") return `<img class="agent-zp-chat-image" src="${esc(a.src)}" alt="Picture">`;
      const [icon, label] = ATTACHED_NOTE[a.kind] ?? ["fa-paperclip", "Attachment"];
      return `<span class="agent-zp-chat-note"><i class="fas ${icon}"></i> ${label}: ${esc(a.name ?? "")}</span>`;
    }).join("");
    return (
      `<article class="agent-zp-chat-mail">` +
      `<div class="agent-zp-chat-from"><b>${esc(m.from.name || m.from.address)}</b> <span class="agent-zp-chat-address">${esc(m.from.address)}</span></div>` +
      `<div class="agent-zp-chat-meta">To: ${names(m.to)}${m.cc?.length ? ` · CC: ${names(m.cc)}` : ""} · <time>${esc(m.time ?? "")}${m.date ? ` · ${esc(m.date)}` : ""}</time></div>` +
      subject +
      `<div class="agent-zp-chat-body agent-zp-md">${mailHtml(m.body)}</div>${fwd}` +
      (attached ? `<div class="agent-zp-chat-attached">${attached}</div>` : "") +
      `</article>`
    );
  });
  const count = messages.length;
  const head =
    `<div class="agent-zp-chat-tag"><i class="fas fa-envelope"></i> ${count} mail${count === 1 ? "" : "s"} · from ${esc(sharer)}'s ZPost (${esc(address)})</div>` +
    `<header class="agent-zp-chat-client">${esc(look?.client || "ZPost")}</header>` +
    (look?.banner ? `<div class="agent-zp-chat-banner">${esc(look.banner)}</div>` : "") +
    `<div class="agent-zp-chat-subject">${esc(messages[0]?.subject ?? "")}</div>`;
  const writers = [...new Set(messages.map(m => m.from.name || m.from.address))].map(esc).join(", ");
  const last = messages.at(-1);
  return {
    chat:
      `<div class="agent-zp-chat" data-look="${style}"${accent}>${head}` +
      `<div class="agent-zp-chat-meta">${writers} · <time>${esc(last?.time ?? "")}${last?.date ? ` · ${esc(last.date)}` : ""}</time></div>` +
      `<div class="agent-zp-chat-open"><button type="button" data-zp-shared><i class="fas fa-envelope-open-text"></i> Read the thread</button></div></div>`,
    page: `<div class="agent-zp-chat agent-zp-chat-page" data-look="${style}"${accent}>${head}${mails.join("")}</div>`
  };
}
