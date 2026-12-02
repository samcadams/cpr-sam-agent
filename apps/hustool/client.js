import { PCLIFE } from "../../scripts/util/pclife.js";

/* HusTool's Foundry hooks (main.js installs every app's client.js when the module loads). */

export function install({ store }) {
  // PC Life fires this on the settling GM's client, which needn't be the host: the host reads the schedules itself.
  Hooks.on(`${PCLIFE}.downtimeSettled`, (round, actors) => store.request("hustool-settled", { roundId: round.id, actorIds: actors.map(a => a.id) }));
}
