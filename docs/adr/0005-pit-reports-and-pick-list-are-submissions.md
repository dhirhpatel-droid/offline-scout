# Pit reports and the Pick list are saved as Submissions

FRC needs two new things saved: what Scouts learn in the pits, and the Leads' Pick list. Both must do everything a match does: save with no signal, send later, keep every edit, come back after a delete, and fit in a backup file. That code exists and is well tested, so both are Submissions with no match, and the end of `configId` says which (`….pit`, `….picks`). No new database table, and no second sync to get wrong.

The risk is a Pit report being counted as a match. So `listSubmissions()`, which every match screen uses, returns matches only; a screen has to ask for the others by name (`listRecords('pit')`).

**One Pick list per group and Event.** Its id is worked out from the two ids, so two Leads who start it with no signal make the same record. If both change it, the later change wins, as for matches. The screen says so.

**Photos** are shrunk on the phone to at most 20,000 characters, because a record may be 32 KB. Enough to recognise a robot.

**FRC event data** comes from FIRST's own FRC Events API: official, free, and it allows this use with a link back. It needs a key, so it goes through the `event-data` server function (docs/adr/0003). The Blue Alliance also needs a key and gets its data from the same place.

## Considered Options
- **New tables:** cleaner names, but new rules, new sync and new tests for the same behaviour.
- **Photos in Supabase Storage:** sharper pictures, but a second thing to sync, and they'd be missing exactly when there's no signal.

## Consequences
- Pit reports aren't in the QR codes: they wait for signal, or travel in a backup file.
- A Scout sees only their own Pit reports unless the group lets Scouts see everything.
- In a group where Leads can't edit others' matches, only the Lead who started the Pick list can change it.
