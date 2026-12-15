/*
 * The Holophone (world setting phoneType), live: the single view, folding, the shard slots, and the eyes on the token during a call. The setting is the world's, so it's only pretended on
 * this lane's two clients: other lanes' phones stay Agents. The character's sheet is put back after.
 */

import { check, same, test } from "./lib.mjs";

const CHIP = "Claude Skill Chip";

const pretend = (client, on) => client.run(a => {
  const s = game.settings;
  if (a.on && !Object.hasOwn(s, "get")) {
    const real = s.get.bind(s);
    s.get = (ns, key) => (ns === MODULE && key === "phoneType" ? "holophone" : real(ns, key));
  } else if (!a.on) delete s.get;
  return closePhone();
}, { on });

/** The character's Neuroport (or one made for the run), used as their phone, and a loose chip. */
const fit = (gm, pc) => gm.run(async a => {
  const actor = game.actors.get(a.pc.id);
  const had = new Set(actor.items.map(i => i.id));
  let port = actor.items.find(i => i.type === "cyberware" && /^neuroport( \(.+\))?$/i.test(i.name));
  if (!port) {
    [port] = await actor.createEmbeddedDocuments("Item", [{ name: "Neuroport", type: "cyberware", system: { type: "neuralWare", isFoundational: true, installedItems: { allowed: true, allowedTypes: ["cyberware"], slots: 5, usedSlots: 0, list: [] } } }]);
    await actor.installItems([port]);
  }
  await actor.createEmbeddedDocuments("Item", [{ name: a.CHIP, type: "cyberware", system: { type: "neuralWare", isFoundational: false, size: 1, installLocation: "notApplicable", humanityLoss: { roll: "1d6", static: 3 }, description: { value: '<p>Shown.</p><section class="secret">Hidden.</section>' } } }]);
  await actor.setFlag(MODULE, "phone", { ...(actor.getFlag(MODULE, "phone") ?? {}), agent: "internal" });
  return { had: [...had], humanity: actor.system.derivedStats.humanity.value };
}, { pc, CHIP });

/** Take back everything the run put on the sheet. */
const unfit = (gm, pc, was) => gm.run(async a => {
  const actor = game.actors.get(a.pc.id);
  for (const item of actor.items.filter(i => i.name === a.CHIP || !a.was.had.includes(i.id))) {
    if (item.system.isInstalled) await actor.uninstallCyberware(item.id, null, true);
    await item.delete();
  }
  await actor.update({ "system.derivedStats.humanity.value": a.was.humanity });
  await actor.setFlag(MODULE, "phone", { ...(actor.getFlag(MODULE, "phone") ?? {}), agent: "agent" });
}, { pc, was, CHIP });

test("holophone: one view, its sections, folding, a shard slotted and ejected from the phone, and gold eyes on a call", async ({ gm, pl, pc, contact }) => {
  await gm.run(() => api.endCalls());
  const was = await fit(gm, pc);
  try {
    await pretend(gm, true);
    await pretend(pl, true);

    const home = await pl.run(async () => {
      const p = await phone(); // (it opens on the page it was left on)
      if (el(".agent-holo-bar")) await tap('.agent-holo-bar [data-app="home"]');
      await until(() => el(".agent-holo-home"), "the people list");
      return { skin: root().classList.contains("skin-holophone"), dock: !!el(".agent-dock"), eyes: text(".agent-holo-who b"), vitals: !!el(".agent-holo-vitals"), slot: text(".agent-holo-ports"), rendered: p.rendered };
    });
    same([home.skin, home.dock, home.eyes, home.vitals], [true, false, "Eyes normal", true], "the one look, no dock, the head");
    check(/Empty/.test(home.slot), `an empty slot in the ports (${home.slot})`);

    await pl.shot("holophone-home");

    const fold = await pl.run(async () => {
      const tall = root().offsetHeight;
      await tap('[data-action="holo-fold"]');
      const folded = root().offsetHeight;
      await tap('[data-action="holo-fold"]');
      await until(() => el(".agent-holo-home")?.offsetHeight, "the list again");
      return { tall, folded, back: root().offsetHeight };
    });
    check(fold.folded < 120 && fold.back === fold.tall, `folds to its head and back (${JSON.stringify(fold)})`);

    const pages = await pl.run(async () => {
      await tap('.agent-holo-vitals');
      const bio = text(".agent-holo-bar") + (el(".agent-holo-readings") ? " readings" : "");
      await tap('.agent-holo-bar [data-app="home"]');
      await until(() => el(".agent-holo-home"), "the people list");
      return bio;
    });
    same(pages, "Biomonitor readings", "the biomonitor's page");

    const slotted = await pl.run(async a => {
      const actor = game.actors.get(a.pc.id);
      const chip = () => actor.items.getName(a.CHIP);
      const before = actor.system.derivedStats.humanity.value;
      await tap(".agent-holo-ports .empty");
      await tap(`[data-action="shard-insert"][data-item-id="${chip().id}"]`);
      await press(await dialog(`Slot ${a.CHIP}`), "lose 3");
      await until(() => /Shown/.test(text(".agent-holo-chip-text") ?? ""), "the slotted chip's page");
      await until(() => actor.system.derivedStats.humanity.value === before - 3, "the Humanity loss");
      const into = actor.items.find(i => i.system.installedItems?.list?.includes(chip().id))?.name;
      const r = { into, port: text(".agent-holo-ports"), shown: text(".agent-holo-chip-text") };
      await tap('[data-action="shard-eject"]');
      await until(() => !chip().system.isInstalled, "the chip out again");
      return r;
    }, { pc, CHIP });
    same(slotted.into, "Neuroport Shard Slots", "the chip is in the slots' item, put on the sheet when it wasn't there");
    check(slotted.port.includes(CHIP), `the ports show it (${slotted.port})`);
    same(slotted.shown, "Shown.", "its text, without the GM's secret");

    await gm.run(a => api.call({ to: a.pc.id, from: a.contact }), { pc, contact });
    const eyes = await pl.run(async () => {
      await tap('[data-action="call-answer"]');
      return until(() => text(".agent-holo-who b") === "Eyes gold" && "gold", "gold eyes");
    });
    same(eyes, "gold", "gold eyes in the head");
    const onToken = await gm.run(a => until(() => [...game.actors.get(a.pc.id).effects].find(e => e.img?.includes("eyes-gold"))?.name, "the status on the character"), { pc });
    check(/Gold eyes/.test(onToken), onToken);
    await gm.run(() => api.endCalls());
    await gm.run(a => until(() => ![...game.actors.get(a.pc.id).effects].some(e => e.img?.includes("eyes-gold")), "the status to go"), { pc });
  } finally {
    await gm.run(() => api.endCalls());
    await pretend(pl, false);
    await pretend(gm, false);
    await unfit(gm, pc, was);
  }
});

test("holophone step 2: a GM's data shard read in a slot, a link's ask allowed, a virtu and waking up, subtitles and talking out loud", async ({ gm, pl, pc, contact, prefix }) => {
  await gm.run(() => api.endCalls());
  const was = await fit(gm, pc);
  const device = `${prefix}Front desk`;
  try {
    await pretend(gm, true);
    await pretend(pl, true);

    // The GM's Holophones page: a data shard for the character.
    const page = await gm.run(async a => {
      await phone();
      await tap('[data-action="app"][data-app="holos"]');
      await until(() => el(".agent-holo-gm"), "the Holophones page");
      const peek = text(".agent-holo-peek");
      await tap(`[data-action="holo-gm-shard"][data-actor-id="${a.pc.id}"]`);
      const d = await dialog("A shard for");
      inDialog(d, "[name=title]", "Delivery note");
      inDialog(d, "[name=text]", "Case 4 of 6.\nHand it to the driver.");
      await press(d, "Give it");
      await until(() => game.actors.get(a.pc.id).items.getName("Memory Chip: Delivery note"), "the shard on the sheet");
      const devices = game.settings.get(MODULE, "holoDevices");
      await game.settings.set(MODULE, "holoDevices", { ...devices, claude: { id: "claude", name: a.device, text: "Visitor log", img: null, asks: [{ id: "a0", label: "Unlock the loading door" }], actorIds: [a.pc.id] } });
      return { peek, skin: root().classList.contains("skin-holophone"), head: text(".agent-holo-who b") };
    }, { pc, device });
    same([page.skin, page.head], [true, "GM Phone"], "the GM Phone in the Holophone's look");
    check(page.peek.includes(pc.name), `the page peeks at the character (${page.peek})`);

    const read = await pl.run(async () => {
      await phone();
      if (el(".agent-holo-bar [data-app]")) await tap('.agent-holo-bar [data-app="home"]');
      await tap(".agent-holo-ports .empty");
      const shard = await until(() => els('[data-action="shard-insert"]').find(b => b.closest(".agent-holo-chip").textContent.includes("Delivery note")), "the shard in the list");
      hit(shard);
      await until(() => el(".agent-holo-data"), "the shard's page");
      const r = { title: text(".agent-holo-data b"), lines: els(".agent-holo-data p").map(p => p.textContent), port: text(".agent-holo-ports") };
      await tap('[data-action="shard-eject"]');
      await until(() => !el(".agent-holo-data"), "the shard out");
      return r;
    });
    same([read.title, read.lines], ["Delivery note", ["Case 4 of 6.", "Hand it to the driver."]], "the shard's title and its two lines");
    check(read.port.includes("Delivery note"), `the ports show it (${read.port})`);

    // The Personal Link: plug in, ask, the GM allows it.
    const asked = await pl.run(async () => {
      await tap('[data-action="holo-link"]');
      await tap('[data-action="link-plug"][data-device-id="claude"]');
      await until(() => el(".agent-holo-device"), "plugged in");
      await tap('[data-action="link-ask"]');
      return until(() => /Waiting for the GM/.test(text(".agent-holo-ask") ?? "") && text(".agent-holo-who b"), "the ask waiting");
    });
    same(asked, "Eyes blue", "blue eyes while plugged in");
    await gm.run(async a => {
      const card = await until(() => store.apps.gmCards[`holo-ask:${a.pc.id}:claude:a0`], "the GM's card");
      store.request(card.actions[0].request, card.actions[0].data);
    }, { pc });
    const allowed = await pl.run(async () => {
      const label = await until(() => /: Done$/.test(text(".agent-holo-ask") ?? "") && text(".agent-holo-ask"), "the ask allowed");
      await tap('[data-action="link-unplug"]');
      await until(() => el('[data-action="link-plug"]'), "unplugged");
      return label;
    });
    same(allowed, "Unlock the loading door: Done", "the GM allowed it");

    // A virtu the GM starts, and waking up.
    await gm.run(a => {
      const actor = game.actors.get(a.pc.id);
      return actor.setFlag(MODULE, "holo", { ...(actor.getFlag(MODULE, "holo") ?? {}), virtu: { title: "Braindance preview", text: "Rain on neon.", img: null, video: null, game: null, by: "gm", ts: Date.now() } });
    }, { pc });
    const virtu = await pl.run(async () => {
      const shown = await until(() => el(".agent-holo-virtu") && { title: text(".agent-holo-virtu-screen b"), ports: !!el(".agent-holo-ports") }, "the virtu");
      await tap('[data-action="holo-wake"]');
      await until(() => !el(".agent-holo-virtu"), "awake");
      return shown;
    });
    same(virtu, { title: "Braindance preview", ports: false }, "the virtu fills the view, no ports");

    // A call: the GM's subtitles on the player's screen, and Out loud on the GM's card and the token.
    await gm.run(a => api.call({ to: a.pc.id, from: a.contact }), { pc, contact });
    await pl.run(() => tap('[data-action="call-answer"]'));
    const card = await gm.run(async () => {
      await phone();
      await until(() => el(".agent-gm-subs"), "the subtitle box");
      await fill("[name=subText]", "Eleven o'clock. Don't be late.");
      await tap('[data-action="call-sub"]');
      return true;
    });
    check(card, "the GM sent a line");
    const call = await pl.run(async () => {
      const line = await until(() => text(".agent-holo-subs p"), "the subtitle");
      await tap('[data-action="call-voice"][data-aloud="1"]');
      const head = await until(() => text(".agent-holo-who small") === "On a call, out loud" && "aloud", "out loud");
      return { line, head };
    });
    check(/Eleven o'clock\. Don't be late\./.test(call.line), `the subtitle (${call.line})`);
    same(call.head, "aloud", "out loud in the head");
    const gmSide = await gm.run(async a => ({
      voice: await until(() => text(".agent-gm-voice") === "Out loud" && "Out loud", "Out loud on the call card"),
      effect: await until(() => [...game.actors.get(a.pc.id).effects].find(e => /out loud/.test(e.name ?? ""))?.name, "the status on the character")
    }), { pc });
    same(gmSide.voice, "Out loud", "the GM's call card");
    check(/talking out loud/.test(gmSide.effect), gmSide.effect);
    await pl.shot("holophone-call-subs");
  } finally {
    await gm.run(() => api.endCalls());
    await gm.run(async a => {
      const { claude, ...rest } = game.settings.get(MODULE, "holoDevices");
      await game.settings.set(MODULE, "holoDevices", rest);
      await game.actors.get(a.pc.id).unsetFlag(MODULE, "holo");
    }, { pc });
    await pretend(pl, false);
    await pretend(gm, false);
    await unfit(gm, pc, was);
  }
});
