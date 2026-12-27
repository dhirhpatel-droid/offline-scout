# Data format

Two kinds of JSON: **Game configs** (what to scout) and **Submissions** (one Scout's record of one Team in one Match). Words follow GLOSSARY.md.

## Game config (`configs/<program>-<season>-<game>.json`)

```json
{
  "id": "ftc-2026-biobuzz",
  "version": 2,
  "program": "FTC",
  "season": "2026–27",
  "game": "BIOBUZZ",
  "alliance": { "colors": ["red", "blue"], "robotsPerAlliance": 2 },
  "sections": [
    {
      "id": "auto", "label": "Auto", "title": "Auto", "durationSec": 30,
      "note": "optional line shown under the title",
      "fields": [
        { "id": "hiveTips", "type": "counter", "label": "HIVE TIPs", "points": 20 }
      ]
    }
  ]
}
```

- **sections** are the tabs (match periods). `label` is the short tab name, `title` the heading. Optional: `durationSec` (shown as the field clock on the tab, e.g. 0:30), `shortLabel` (a shorter column heading in the Teams table, e.g. "End"), `showWith` (show this section inside another section's tab instead of its own).
- **fields** have an `id` (unique within the section), a `type`, and a `label`.

| type | looks like | stored value | `points` means |
|---|---|---|---|
| `counter` | − number + | whole number ≥ 0 (and ≤ `max`, if the config gives one) | points for each one |
| `toggle` | No / Yes | `true` / `false` | points when Yes |
| `choice` | row of buttons from `options` | the option's `value` | per-option `points` (optional) |
| `rating` | buttons `min`…`max` | number | — |
| `number` | number pad | number | — |
| `position` | Red 1 / Red 2 / Blue 1… buttons, made from `alliance` | e.g. `"red1"` | — |
| `photo` | camera button (pit questions) | a small JPEG as text, at most 20,000 characters | — |
| `text` | text box | string | — |
| `notes` | big text box | string | — |

- **roles** mark the fields the app itself needs. Exactly one field each:
  `scoutName`, `matchLevel` (a choice of `qual`/`playoff`), `matchNumber`, `teamNumber`,
  `alliancePosition` (type `position`) are required; `noShow` is optional (when Yes,
  Estimated points are 0). `redScore` and `blueScore` (optional, `number`) are the final scores
  a Scout reads off the field screen; Team pages ("Won 45–30 (scouts)") and Data checks use
  them when the official scores haven't downloaded yet.
- `"width": "half"` makes a field take half a row, so two sit side by side (number fields are
  always half width).
- `"required": true` blocks saving until the field is filled in.
- `js/config.js` → `validateConfig()` checks all of this. `npm test` runs it on every
  config listed in `configs/index.json`.

**Adding a game:** copy a config, change the sections and fields, add it to
`configs/index.json` and to `APP_FILES` in `sw.js`, bump `VERSION` in `sw.js`, run `npm test`.
FRC works the same way, with `"robotsPerAlliance": 3`.

Optional parts of a config, used by the FRC one:

- `"pit": { "sections": [...] }`: the pit scouting questions, in the same format. No roles, no points.
- `"officialStats": true`: show OPR and win–loss–tie records, worked out from official scores (`js/official.js`).
- `"pickList": true`: Leads get the Pick list.
- `"waiting": "…"`: the game isn't out yet. The app shows this sentence instead of points, and
  `validateConfig()` refuses any point value while it's there, so nobody can ship a guess.
- In `configs/index.json`, `"ready": false` keeps an unfinished game out of the game chooser.

FRC 2027 step by step: [frc-kickoff.md](frc-kickoff.md).

## Pit reports and the Pick list

Both are saved as Submissions with no match (why: [adr/0005](adr/0005-pit-reports-and-pick-list-are-submissions.md)).
The end of `configId` says which: `frc-2027-biocore.pit` or `frc-2027-biocore.picks`. `kindOf()` in
`js/submissions.js` reads it, and `listSubmissions()` in `js/db.js` returns matches only.

- **Pit report:** `summary.team` is the Team; `values` are keyed `section.field` from the config's `pit`.
- **Pick list:** `values["picks.order"]` = `"188,4069"` (best first) and `values["picks.taken"]`. Its id is
  worked out from the group and Event, so every Lead's phone makes the same one.

## Submission (stored in IndexedDB, later synced to Supabase)

```json
{
  "id": "359289fc-ca51-422b-b5c4-aa511de95ae9",
  "configId": "ftc-2026-biobuzz",
  "configVersion": 2,
  "event": "Northern Ontario Qualifier",
  "values": {
    "pre.scout": "Maya", "pre.level": "qual", "pre.match": 14, "pre.team": 23810,
    "pre.position": "red1",
    "auto.leave": true, "auto.hiveTips": 2,
    "teleop.flower": 3, "teleop.defense": "some",
    "post.driverSkill": 4, "post.notes": "fast intake, tipped once"
  },
  "summary": { "scout": "Maya", "level": "qual", "match": 14, "team": 23810, "position": "red1", "alliance": "red" },
  "estimatedPoints": 51,
  "createdAt": "2026-10-17T00:27:04.120Z",
  "updatedAt": "2026-10-17T00:31:40.512Z",
  "submittedAt": "2026-10-17T00:31:40.512Z",
  "syncedAt": null,
  "groupId": "…the Scouting group's id…",
  "scoutId": "…the Scout's account id…",
  "deletedAt": null
}
```

- **id** is a UUID made on the phone, so Submissions made offline on different phones
  never collide when they sync (docs/adr/0001).
- **values** are keyed `section.field`, so Auto and Teleop HIVE TIPs never collide.
  Fields never touched are simply missing.
- **summary** and **estimatedPoints** are worked out from `values` (`js/submissions.js`
  → `refresh()`), stored so lists don't need to load the config.
- **configId + configVersion** say exactly which rules it was scouted under.
- **submittedAt** is `null` while it's still a Draft.
- **groupId / scoutId** say which group and person it belongs to. Matches made before
  an account or group existed get claimed by whoever syncs them (`claim()` in
  `js/sync-rules.js`).
- **deletedAt**: deleting only marks it, so the delete reaches the group; lists hide it.
- **syncedAt** is when the server last got this version. A Submission needs syncing when
  it's submitted and `updatedAt` is newer than `syncedAt` (`needsSync()`).
- Submissions saved by Milestone 1 were upgraded on the phone (`fromMilestone1()`): they
  keep their alliance colour (`"red"`) because the position wasn't recorded then.

## On the server (Supabase `submissions` table)

The same fields in snake_case (`group_id`, `scout_id`, `scout_name`, `match_level`,
`alliance_position`, `estimated_points`, `updated_at`, …) plus `server_updated_at`, set by
the database on every change so phones can ask "what changed since…". The phone sends
with `save_submission()`, which keeps whichever version was edited later on a phone.
Replaced versions are kept in `submission_edits`. Mapping: `toServer()` / `fromServer()`
in `js/sync-rules.js`.

Still undecided: the QR payload (QR backup is a later, optional Group setting).

## Custom questions

A group's extra questions (table `custom_questions`) are merged into the Game config on
the phone (`withCustom` in `js/custom-rules.js`). An answer is stored in the Submission's
`values` like any other, under `<section>.custom-<question id>`. Custom fields never have
`points`, so they never change Estimated points. Answer types: Yes/No, Count, Pick one,
Rating 1–5, Number (number pad, never negative) and Short note.
Leads can also hide the game's own questions for their group (Group setting `hiddenFields`, a
list of `section.field` keys; `withoutHidden` in `js/custom-rules.js`). Fields with a role or
`required` never hide, and a Submission that already answered one keeps it. A config field may also give `min`/`max`;
Data checks flag numbers outside them.

## QR backup

One Submission per QR code: `OS1:` + a JSON array with the answers in the Game config's
order (no field names, to keep codes small). Both phones must have the same config
`version`. Details and reasons: docs/adr/0004-qr-backup.md, code: `js/qr-rules.js`.

## Changing a game without breaking old matches

Phones keep matches scouted with older versions of a Game config, so:

- **Never delete a field or change its points.** Mark it `"retired": 7` (the last
  version that asked it) and add a new field with a new id. Retired fields are not
  shown in new matches, but matches that answered them keep their points and answers.
- Give a new field `"since": 8` (the first version that asks it). A counter nobody
  tapped counts as 0 in a team's average, but only in matches where it was asked.
- An unknown `configId` is refused with "update the app", never opened as another game.

## Deleted matches

Deleting a Submission sets `deletedAt` and keeps the row, so other phones hear about
the delete when they sync, and Matches → Recently deleted can restore it.
