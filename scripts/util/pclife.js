/** Sam's CPR PC Lifestyle Mechanics (cpr-sam-pclife): Downtime and Lifestyle & Housing, moved from CPR HQ. */
export const PCLIFE = "cpr-sam-pclife";

/** Its API, if it's on. */
export function pclifeApi() {
  const mod = game.modules?.get(PCLIFE);
  return mod?.active ? mod.api ?? null : null;
}
