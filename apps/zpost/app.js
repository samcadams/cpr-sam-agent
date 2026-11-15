/*
 * ZPost: email for every character; the GM writes as anyone else.
 * Its files are in this folder (see the "Apps" header in scripts/apps/manifest.js for what each one is).
 */

export default {
  id: "zpost",
  order: 48,
  name: "ZPost", icon: "fas fa-envelope",
  blurb: "Your mail, wherever you are.",
  citinet: true, offline: "browse",
  off: true,
  newApp: true,
  tables: {
    zpostMail: { monthly: true, owner: "listed" },
    zpostBook: { owner: "gm" },
    zpostTemplates: { owner: "gm" }
  },
  settings: {
    // GM: addresses left out of the Mailbox picker (hidden from Accounts or the Address book).
    zpostHidden: { scope: "world", type: Array, default: [] }
  }
};
