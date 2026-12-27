# FRC kickoff: adding BIOCORE

Kickoff is Saturday, January 9, 2027, 12:00 p.m. ET. Everything except the game itself is built. These steps only change JSON, plus one line of JavaScript at the end.

1. Download the **2027 game manual** from [firstinspires.org](https://www.firstinspires.org/resource-library/frc/competition-manual-qa-system). Use only the manual: not videos, not Chief Delphi. Write the page or table number next to every number you take.
2. In `configs/frc-2027-biocore.json`:
   - Change `version` to `2`, and give every new question `"since": 2`.
   - Delete `"waiting"`, and the `"note"` lines about January 9.
   - Add `"durationSec"` to each period.
   - Add the scoring questions with their `"points"`. A game piece is a `counter`:
     `{ "id": "thing", "type": "counter", "label": "Thing", "points": 2, "since": 2 }`.
     A climb is a `choice` whose options each have `"points"`.
   - If there's an endgame, add a section `{ "id": "end", "label": "Endgame", "fields": [...] }`.
   - Check "Starting spot": does left, middle, right still make sense on this field?
   - In `pit`, add what a robot can do in this game (what it picks up, where it scores, how it climbs).
3. In `tests/frc.test.js`, replace the "no points" checks with two matches scored by hand from the manual.
4. Run `npm test`, `npm run test:event:frc` and `npm run test:offline`. The FRC event test checks that no points show; change that line to check the totals.
5. Watch a real match video and scout it. Is every tap quick enough? Remove what nobody would use.
6. Open it to everyone: add `'FRC'` to `READY` in `js/group-rules.js`, take `"ready": false` out of `configs/index.json`, change "FRC is coming soon" in `js/screens/auth.js`, bump `VERSION` in `sw.js`.

FIRST updates the manual through the season (Team Updates). When a point value changes, change it here and raise `version`.

## Real FRC events (can be done before kickoff)

1. Ask for a free key at [frc-events.firstinspires.org/services/api/register](https://frc-events.firstinspires.org/services/api/register).
2. In the Supabase dashboard → Edge Functions → Secrets, add `FRC_API_USERNAME` and `FRC_API_TOKEN`. Never put them in the repo or a message.
3. Run `npx supabase functions deploy event-data --use-api`. FTC keeps using FTCScout.
4. Search for an FRC event in a test group and compare its schedule with [frc-events.firstinspires.org](https://frc-events.firstinspires.org).
