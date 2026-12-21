import { saveMorning } from "../lib/nhl.mjs";
import { save } from "../lib/store.mjs";

// Runs by itself early every morning (Netlify scheduled function; it has no web address). Saves last night's scoring and
// the season totals, so the first visitors don't wait and Who's Hot, the halfway pot and the drop/pick have their days.
// Times are UTC: every 20 minutes from 4:00 to 5:40 AM ET in winter, 5:00 to 6:40 in summer. Several short runs, because
// a run may only take 30 seconds and the NHL allows about 50 requests at a time; once all is saved a run does nothing.
export default async () => {
  const note = (result, failed = false) => {
    console.log(`morning: ${result}`);
    return save("morning-run", { at: Date.now(), data: { result, failed } }); // shown on the Admin page
  };
  try {
    await note(await saveMorning());
  } catch (e) {
    await note(e.message, true);
    throw e;
  }
};

export const config = { schedule: "*/20 9-10 * * *" };
