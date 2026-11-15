/*
 * ZPost's address book (T352), on the GM Phone: a whole domain (@…raven.test) with a corporate look, previewed
 * as it's set up (the preview follows typing); then one address at it (legal@), which starts on "Same as" the
 * domain's look and previews it; the list nests it under its domain with its tag; then it gets its own look,
 * and plain ZPost opts it out. The entries stay (lane-tagged, like the suite's other data).
 */

import { same, test } from "./lib.mjs";

test("ZPost book: a domain and an address at it, each with its look previewed; the address shares the domain's or has its own", async ({ gm, tag }) => {
  const domain = `${tag.toLowerCase().replace(/[^a-z0-9]+/g, "")}raven.test`;
  const r = await gm.run(async a => {
    if (!api.feature("app_zpost")) await api.setFeature("app_zpost", true);
    const entry = address => Object.values(store.apps.zpostBook ?? {}).find(e => e.address === address);
    const preview = () => ({ look: el(".agent-zp-preview")?.dataset.look, client: text(".agent-zp-preview .agent-zp-client-name"), note: text(".agent-zp-preview-note"), from: text(".agent-zp-preview .agent-zp-address") });
    const settled = async sel => {
      el(sel)?.blur();
      await sleep(250);
    };
    const out = {};
    await go("zpost");
    await tap('[data-action="dropdown-pick"][data-name="zpostBox"][data-value="~book"]');
    if (!el('.agent-zp-kind.active[data-kind="domain"]')) await tap('[data-action="zp-book-kind"][data-kind="domain"]');
    out.newDomain = text(".agent-zp-read .agent-zp-title");
    await fill('[data-zp-book="domain"]', a.domain);
    await settled('[data-zp-book="domain"]');
    await fill('[data-zp-book="name"]', "Raven Microcybernetics");
    await choose("zpostStyle", "corporate");
    // Typed, not redrawn: the preview follows.
    await fill('[data-zp-book="client"]', "Raven SecureMail");
    out.domainPreview = preview();
    await tap('[data-action="zp-book-save"]');
    await until(() => entry(`@${a.domain}`), "the domain entry");
    out.domainLook = entry(`@${a.domain}`).look?.style;

    // One address at it, from the domain's row: it shares the domain's look until it has its own.
    await tap(`[data-action="zp-book-under"][data-domain="@${a.domain}"]`);
    out.newAddress = text(".agent-zp-read .agent-zp-title");
    out.domainField = el('[data-zp-book="domain"]')?.value;
    out.sameAs = text('.agent-dropdown[data-name="zpostStyle"] [data-action="dropdown-toggle"]');
    out.namePlaceholder = el('[data-zp-book="name"]')?.placeholder;
    await fill('[data-zp-book="local"]', "legal");
    out.addressPreview = preview();
    await tap('[data-action="zp-book-save"]');
    const legal = `legal@${a.domain}`;
    await until(() => entry(legal), "the address entry");
    out.addressLook = entry(legal).look;
    const row = await until(() => els(".agent-zp-entry").find(li => li.textContent.includes(legal)), "the address's row");
    out.row = { under: row.classList.contains("agent-zp-entry-under"), tag: row.querySelector(".agent-zp-tag")?.textContent, line: row.querySelector(".agent-zp-address")?.textContent };

    // Its own look, then plain ZPost (not the domain's).
    await tap(`[data-action="zp-book-edit"][data-id="${entry(legal).id}"]`);
    await choose("zpostStyle", "terminal");
    out.ownPreview = preview();
    await tap('[data-action="zp-book-save"]');
    await until(() => entry(legal).look?.style === "terminal", "the address's own look");
    await tap(`[data-action="zp-book-edit"][data-id="${entry(legal).id}"]`);
    await choose("zpostStyle", "plain");
    out.plainPreview = preview();
    await tap('[data-action="zp-book-save"]');
    await until(() => entry(legal).look?.style === "plain", "the address's opt-out");
    out.plainLine = els(".agent-zp-entry").find(li => li.textContent.includes(legal))?.querySelector(".agent-zp-address")?.textContent;
    return out;
  }, { domain });

  same(r.newDomain, "New domain", "the form starts as a whole domain");
  same(r.domainPreview, { look: "corporate", client: "Raven SecureMail", note: "Its own look", from: `anyone@${domain}` }, "the domain's preview, its client name as typed");
  same(r.domainLook, "corporate", "the domain's look saved");
  same([r.newAddress, r.domainField], ["New address", domain], "New address at the domain: the domain filled in");
  same(r.sameAs, `Same as @${domain} (Corporate)`, "the address's look starts as the domain's");
  same(r.namePlaceholder, "Raven Microcybernetics", "its name falls back on the domain's");
  same(r.addressPreview, { look: "corporate", client: "Raven SecureMail", note: `Look from @${domain}`, from: `legal@${domain}` }, "the address previews the domain's look");
  same(r.addressLook, null, "the address keeps no look of its own");
  same(r.row, { under: true, tag: "Address", line: `Corporate · from @${domain} · legal@${domain}` }, "the address sits under its domain, its look from there");
  same([r.ownPreview.look, r.ownPreview.note], ["terminal", "Its own look"], "its own look previewed");
  same([r.plainPreview.look, r.plainPreview.client], ["plain", "ZPost"], "plain ZPost previewed");
  same(r.plainLine, `Plain (not @${domain}'s look) · legal@${domain}`, "the list says it's out of the domain's look");
});

test("ZPost book: Executive and Letterhead looks with a department, logo, footer and banner colour; a | table | in a mail", async ({ gm, tag }) => {
  const t = tag.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const exec = `${t}exec.test`;
  const memo = `${t}memo.test`;
  const desk = `desk@${memo}`;
  const logo = "icons/svg/mystery-man.svg";
  const r = await gm.run(async a => {
    if (!api.feature("app_zpost")) await api.setFeature("app_zpost", true);
    const entry = address => Object.values(store.apps.zpostBook ?? {}).find(e => e.address === address);
    const out = {};
    await go("zpost");
    await tap('[data-action="dropdown-pick"][data-name="zpostBox"][data-value="~book"]');
    if (!el('.agent-zp-kind.active[data-kind="domain"]')) await tap('[data-action="zp-book-kind"][data-kind="domain"]');
    await fill('[data-zp-book="domain"]', a.exec);
    el('[data-zp-book="domain"]').blur();
    await sleep(250);
    await fill('[data-zp-book="name"]', "Raven Executive");
    await choose("zpostStyle", "executive");
    // The new fields, typed: the preview follows without a redraw.
    await fill('[data-zp-book="client"]', "Raven Microcybernetics");
    await fill('[data-zp-book="dept"]', "Office of Internal Affairs");
    await fill('[data-zp-book="logo"]', a.logo);
    await fill('[data-zp-book="banner"]', "Confidential");
    await fill('[data-zp-book="footer"]', "Raven Microcybernetics\nCorporate Plaza");
    const color = el('[data-zp-book="bannerColor"]');
    color.value = "#b91c1c";
    color.dispatchEvent(new Event("input", { bubbles: true }));
    const p = el(".agent-zp-preview");
    out.preview = {
      look: p.dataset.look, dept: text(".agent-zp-preview .agent-zp-dept"), footer: el(".agent-zp-preview .agent-zp-footer").textContent,
      logo: !el(".agent-zp-preview .agent-zp-logo").hidden, banner: p.style.getPropertyValue("--zp-banner"), own: el('[data-zp-book="bannerOwn"]').checked
    };
    await tap('[data-action="zp-book-save"]');
    await until(() => entry(`@${a.exec}`), "the executive domain");
    out.saved = entry(`@${a.exec}`).look;

    store.request("zpost-book", { address: `@${a.memo}`, name: "Raven Memo", look: { style: "letterhead", client: "Raven Microcybernetics", dept: "Office of Internal Affairs", banner: "Confidential · Internal", footer: "Records Policy 7.2" } });
    store.request("zpost-book", { address: a.desk, name: "Raven Desk", look: null });
    await until(() => entry(a.desk), "the desk address");
    const table = "Findings:\n\n| Item | Finding |\n|:---|:---:|\n| Access | **Denied** |";
    store.request("zpost-send", { from: `ceo@${a.exec}`, to: [a.desk], subject: `${a.tag} exec`, body: `### 1. Summary\n${table}`, attachments: [] });
    store.request("zpost-send", { from: `ia@${a.memo}`, to: [a.desk], subject: `${a.tag} memo`, body: `### 1. Summary\n${table}`, attachments: [] });
    await choose("zpostBox", a.desk);
    const read = async subject => {
      const item = await until(() => els(".agent-zp-item").find(i => i.textContent.includes(subject)), `${subject} in the desk's inbox`);
      hit(item);
      const thread = await until(() => text(".agent-zp-thread .agent-zp-subject") === subject && el(".agent-zp-thread"), subject);
      return {
        look: thread.dataset.look, banner: thread.style.getPropertyValue("--zp-banner"), dept: text(".agent-zp-thread .agent-zp-dept"),
        logo: el(".agent-zp-thread .agent-zp-logo")?.getAttribute("src") ?? null, footer: el(".agent-zp-thread .agent-zp-footer")?.textContent ?? null,
        th: els(".agent-zp-body th").map(th => th.textContent), cell: el(".agent-zp-body td strong")?.textContent, h5: text(".agent-zp-body h5"),
        bannerBg: getComputedStyle(el(".agent-zp-thread .agent-zp-banner")).backgroundColor
      };
    };
    out.exec = await read(`${a.tag} exec`);
    out.memo = await read(`${a.tag} memo`);
    return out;
  }, { exec, memo, desk, logo, tag });

  same(r.preview, { look: "executive", dept: "Office of Internal Affairs", footer: "Raven Microcybernetics\nCorporate Plaza", logo: true, banner: "#b91c1c", own: true },
    "the preview paints the department, footer, logo and banner colour as typed; picking a colour ticks Own banner colour");
  same(r.saved, { style: "executive", accent: "#3d5a80", client: "Raven Microcybernetics", banner: "Confidential", bannerColor: "#b91c1c", logo, dept: "Office of Internal Affairs", footer: "Raven Microcybernetics\nCorporate Plaza" }, "the saved look");
  same([r.exec.look, r.exec.banner, r.exec.dept, r.exec.logo, r.exec.footer, r.exec.bannerBg], ["executive", "#b91c1c", "Office of Internal Affairs", logo, "Raven Microcybernetics\nCorporate Plaza", "rgb(185, 28, 28)"], "the executive thread: its own banner colour, department, logo and footer");
  same([r.exec.th, r.exec.cell, r.exec.h5], [["Item", "Finding"], "Denied", "1. Summary"], "a ### heading and a | table | in the body");
  same([r.memo.look, r.memo.banner, r.memo.logo, r.memo.footer], ["letterhead", "", null, "Records Policy 7.2"], "the letterhead thread: no logo, the banner in the accent");
});
