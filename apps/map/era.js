import { MODULE_ID } from "../../scripts/config.js";
import { holophoneOn } from "../../scripts/model/holophone.js";
import { mapFolder2077 } from "../../scripts/model/content.js";
import { patchSetting } from "../../scripts/util/settings.js";
import { mapConfig } from "./model.js";

/*
 * Holophone worlds (world setting phoneType, "Ruleset") use the 2077 map (the content folder's 2077-map/), with its own pins. A Holophone world whose Map
 * is still the 2045 default (a world copied from a 2045 one) asks a GM once: switch to the 2077 map (request
 * map-era, host.js _onMapEra: the 2077 pins replace the 2045 ones), or keep it (mapConfig.seeded.eraAsked "no",
 * never asked again). Closing the dialog asks again on the next load.
 */

let asking = false;

/** Whether this world should be asked: Holophones, the 2045 default Map, not answered "no", a 2077 map to switch to. */
export function wantsEra(cfg = mapConfig(), holo = holophoneOn(), folder = mapFolder2077()) {
  const seeded = cfg?.seeded;
  return !!(holo && folder && seeded?.defaults && seeded.era !== "2077" && seeded.eraAsked !== "no");
}

/** GM: ask about switching to the 2077 map, once. */
export async function askEra(store) {
  if (asking || !game.user.isGM || !wantsEra()) return;
  asking = true;
  try {
    const folder = mapFolder2077();
    const there = await fetch(encodeURI(foundry.utils.getRoute(`${folder}/config.json`)), { cache: "no-cache" }).then(r => r.ok).catch(() => false);
    if (!there) return console.warn(`${MODULE_ID} | Map: no 2077 map at ${folder}/config.json (the content folder's 2077-map/)`);
    const answer = await Dialog.wait({
      title: "Map: use the 2077 map?",
      content: `<p>Players have Holophones, but the Map is still the 2045 Night City (${mapConfig().seeded.pins ?? "its"} pins).</p>
        <p>Switch to the 2077 map? Its own pins replace the 2045 ones, and planned routes and the crew's spot are cleared.</p>`,
      buttons: {
        yes: { icon: '<i class="fas fa-map"></i>', label: "Switch to 2077", callback: () => "yes" },
        no: { icon: '<i class="fas fa-xmark"></i>', label: "Keep the 2045 map", callback: () => "no" }
      },
      default: "yes",
      close: () => "later"
    }, { width: 480 });
    // (another GM may have answered meanwhile)
    if (answer === "later" || !wantsEra()) return;
    if (answer === "no") return await patchSetting("mapConfig", c => {
      if (c.seeded) c.seeded.eraAsked = "no";
    });
    store.request("map-era", {});
  } finally {
    asking = false;
  }
}
