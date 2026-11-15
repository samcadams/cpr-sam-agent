/*
 * ZPost's compose preview (apps/zpost/page.js _zpostDraftPreview): the GM writes as a book corp; the preview
 * stays hidden until there's text, then follows what's typed without a redraw (the caret stays in the body), in
 * the corp's look, the Markdown and an ![inline picture](…) drawn. The player reads it with the picture in the
 * text. Without picture rights the player's preview (and what's sent) has the picture's alt text instead.
 * The book entry and mail stay (lane-tagged, like the suite's other data).
 */

import { check, same, test } from "./lib.mjs";

const PICTURE = "icons/svg/mystery-man.svg";

test("ZPost: the compose preview follows the text in the sender's look, with inline pictures", async ({ gm, pl, pc, tag }) => {
  const corp = `${tag.toLowerCase().replace(/[^a-z0-9]+/g, "")}preview.test`;
  const hr = `hr@${corp}`;
  const subject = `${tag} preview`;
  const was = await gm.run(async a => {
    if (!api.feature("app_zpost")) await api.setFeature("app_zpost", true);
    if (api.pool?.on() && !api.pool.has(a.pc.id, "zpost")) await api.pool.grant({ actor: a.pc.id, app: "zpost" });
    store.request("zpost-book", { address: a.hr, name: "Preview HR", look: { style: "corporate", accent: "#1f6feb", client: "Preview SecureMail", banner: "Internal" } });
    await until(() => Object.values(store.apps.zpostBook ?? {}).some(e => e.address === a.hr), "the book entry");
    return { images: api.feature("images"), playerImages: api.feature("playerImages") };
  }, { pc, hr });

  const address = await pl.run(async () => {
    await go("zpost");
    await until(() => el('[data-action="zp-register"], [data-action="zp-sign-in"], .agent-zp-head'), "ZPost's first screen");
    if (el('[data-action="zp-register"]')) {
      await fill('[data-zp-reg="password"]', "pw");
      await tap('[data-action="zp-register"]');
    } else if (el('[data-action="zp-sign-in"]')) await tap('[data-action="zp-sign-in"]');
    return until(() => text(".agent-zp-head .agent-zp-address"), "the address on screen");
  });

  try {
    await gm.run(async () => { await api.setFeature("images", true); });
    const gmSide = await gm.run(async a => {
      await go("zpost");
      await choose("zpostBox", a.hr);
      await tap('[data-action="zp-compose"]');
      const wrap = await until(() => el(".agent-zp-draft-preview"), "the preview");
      const hiddenAtFirst = wrap.hidden;
      await fill('[data-zp="to"]', a.address);
      await fill('[data-zp="subject"]', a.subject);
      const body = el('[data-zp="body"]');
      await fill('[data-zp="body"]', `**Welcome** aboard.\n- badge\n\n![your badge photo](${a.picture})`);
      const preview = el(".agent-zp-draft-preview .agent-zp-preview");
      const img = preview.querySelector(".agent-zp-body img.agent-zp-inline-image");
      return {
        hiddenAtFirst, shown: !wrap.hidden, sameBox: el('[data-zp="body"]') === body, focused: document.activeElement === body,
        look: preview.dataset.look, accent: preview.style.getPropertyValue("--zp-accent").trim(),
        client: preview.querySelector(".agent-zp-client-name")?.textContent, banner: preview.querySelector(".agent-zp-banner")?.textContent,
        name: preview.querySelector(".agent-zp-name")?.textContent, subject: preview.querySelector(".agent-zp-card-subject")?.textContent,
        strong: preview.querySelector(".agent-zp-body strong")?.textContent, item: preview.querySelector(".agent-zp-body li")?.textContent,
        img: img ? { src: img.getAttribute("src"), alt: img.alt } : null
      };
    }, { hr, address, subject, picture: PICTURE });
    same(gmSide.hiddenAtFirst, true, "an empty draft has no preview");
    same(gmSide.shown, true, "typing shows it");
    check(gmSide.sameBox && gmSide.focused, "the preview follows the text without a redraw: the same textarea keeps the caret");
    same(gmSide.look, "corporate", "in the sender's look");
    same(gmSide.accent, "#1f6feb", "with its accent");
    same(gmSide.client, "Preview SecureMail", "its client name");
    same(gmSide.banner, "Internal", "and banner");
    same(gmSide.name, "Preview HR", "from the book's name");
    same(gmSide.subject, subject, "the subject as typed");
    same(gmSide.strong, "Welcome", "Markdown: **bold**");
    same(gmSide.item, "badge", "and a list");
    same(gmSide.img, { src: PICTURE, alt: "your badge photo" }, "the inline picture");

    await gm.run(async () => {
      await tap('[data-action="zp-send"]');
      await until(() => !el(".agent-zp-compose"), "the draft sent");
    });

    const read = await pl.run(async a => {
      await go("zpost");
      const item = await until(() => els(".agent-zp-item").find(i => i.textContent.includes(a.subject)), "the mail in the inbox");
      hit(item);
      const img = await until(() => el(".agent-zp-thread .agent-zp-card .agent-zp-body img.agent-zp-inline-image"), "the picture in the text");
      return { src: img.getAttribute("src"), action: img.dataset.action, snippet: item.querySelector(".agent-zp-snippet")?.textContent ?? "" };
    }, { subject });
    same(read.src, PICTURE, "the player reads the mail with the picture in its text");
    same(read.action, "open-photo", "tap to enlarge");
    check(!read.snippet.includes("!["), `the list's snippet drops the picture's marks (${read.snippet})`);

    // A player without picture rights: the preview shows what will be sent, the alt text.
    await gm.run(async () => { await api.setFeature("playerImages", false); });
    const noRights = await pl.run(async a => {
      await tap('[data-action="zp-compose"]');
      await fill('[data-zp="to"]', a.hr);
      await fill('[data-zp="body"]', `See ![my badge](${a.picture})`);
      const body = el(".agent-zp-draft-preview .agent-zp-body");
      const out = { img: !!body?.querySelector("img"), text: body?.textContent };
      await tap('[data-action="zp-send"]');
      await until(() => !el(".agent-zp-compose"), "the draft sent");
      const sent = Object.values(store.apps.zpostMail ?? {}).filter(m => m.to.includes(a.hr)).sort((x, y) => y.ts - x.ts)[0];
      return { ...out, stored: sent?.body };
    }, { hr, picture: PICTURE });
    same(noRights.img, false, "no picture rights: no picture in the preview");
    same(noRights.text, "See my badge", "its alt text instead");
    same(noRights.stored, "See my badge", "and that's what's sent");
  } finally {
    await gm.run(async a => {
      await api.setFeature("images", a.images);
      await api.setFeature("playerImages", a.playerImages);
    }, was);
  }
});
