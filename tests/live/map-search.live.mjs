/*
 * Map, Night City Nav filter: the search box keeps the cursor while the phone redraws. The panel draws itself
 * after the phone, so a redraw mid-typing would rebuild the box unfocused; the Map holds the redraw until the
 * box is left (apps/map/page.js busy). GM only; nothing is changed.
 */

import { check, same, test } from "./lib.mjs";

test("Map (GM): typing in the Nav search keeps the cursor through a phone redraw, which runs once the box is left", async ({ gm }) => {
  const got = await gm.run(async () => {
    if (!api.feature("app_map")) throw new Error("the map app is off in Control: switch it on to test it");
    const p = await go("map");
    const box = await until(() => el("input[name=mapfSearch]"), "the Nav search");
    await fill("input[name=mapfSearch]", "ba");
    p.refresh({ all: true });
    await sleep(400);
    const typing = { focused: document.activeElement?.name === "mapfSearch", held: p._held, same: el("input[name=mapfSearch]") === box };
    box.blur();
    await sleep(400);
    const left = { held: p._held, value: el("input[name=mapfSearch]")?.value };
    await fill("input[name=mapfSearch]", "");
    el("input[name=mapfSearch]").blur();
    return { typing, left };
  });
  check(got.typing.focused, "the search box still has the cursor after the redraw was asked for");
  check(got.typing.held && got.typing.same, "the redraw waits while typing (the box isn't rebuilt)");
  same(got.left.held, false, "the held redraw runs once the box is left");
  same(got.left.value, "ba", "the typed search survives the redraw");
}, { player: false });
