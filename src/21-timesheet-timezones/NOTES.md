# Notes

## Why it happened

The README says a timesheet day is a day *where the employee lives* (`User.timeZone`), but the
server never used the time zone:

- `dayOf()` in `src/server/weeks.ts` used `toISOString().slice(0, 10)`, i.e. the **UTC** date.
  Reni's Monday 00:30 in Sofia (UTC+2) is Sunday 22:30Z, so it went under Sunday 15 in the
  previous week. Her Wednesday 00:15 start went under Tuesday. Anyone ahead of UTC with an early
  start (Sofia, Sydney) lands on the day before. Anyone behind UTC with an evening start (e.g.
  Los Angeles) lands on the day after.
- `weekRange()` cut the week at **UTC** Monday midnight, so the week's edges were wrong in the same
  way, and an entry on a Sunday night or Monday morning could fall into the wrong week.
  This is what made Reni's week look short and the week before look like it had a Sunday shift.
  Payroll sums these totals, so both weeks were wrong.
- On the page, `formatTime()` formatted entry times in the **viewer's browser zone**. A manager in
  New York opening Reni's sheet saw different clock times from Reni's, which don't match the day
  heading they're listed under. (The day buckets come from the server, so Max saw the same wrong
  days as Reni; the times were wrong in a different way.)

## The fix

- `dayOf(instant, timeZone)` now returns the calendar date in the given IANA zone
  (`Intl.DateTimeFormat` with `timeZone`, so DST is handled by the zone database).
- `getTimesheet` uses the **owner's** `timeZone` (not the viewer's) to place each entry. The
  UTC `weekRange` pre-filter is removed: an entry belongs to the week if its local date is one of
  that week's seven dates. `weekRange` was unused afterwards and is deleted.
- The API now returns `timeZone` on the timesheet, and `formatTime(instant, timeZone)` uses it, so
  listed times match the day they sit under whoever is looking.
- Rule kept: an entry counts on the day it *starts*, in the employee's zone.

## How I checked it

- The supplied failing Wednesday test now passes.
- Added tests for every situation in the bug report. They **fail on the original code and pass
  now** (10 of the 15 that apply fail on the starter; all 39 pass after the fix):
  - Reni's Monday 00:30 (Sunday 22:30Z) is on Monday, and the week before has no Sunday shift.
  - Her Wednesday 00:15 start, seen by Reni and by Max in New York.
  - A full week of early starts in Sofia, seen by Reni and by Max; a full week of mornings in
    Sydney; the 00:30-02:30 entry's start, length and `timeZone`.
  - Sydney (ahead of UTC) and Los Angeles (behind it).
  - A Sunday-night/Monday-morning week edge in Sofia.
  - A page test: a manager in New York sees entry times in the employee's zone (00:30 under Monday).
- **New York employee viewing their own timesheet:** evening entries stay on their own day (behind
  UTC), Sunday night stays in its own week, and both clock-change Sundays (see below).
- **DST** (Sofia, Sydney, New York): for each zone, 23:59 and 00:00 either side of each
  clock-change day are on the right date (15 assertions on `dayOf`), and a timesheet test per
  clock-change Sunday checks that the 23- or 25-hour day is one day and that Monday starts the
  next week. Sofia: 29 Mar and 25 Oct 2026. Sydney: 5 Apr and 4 Oct 2026. New York: 8 Mar and
  1 Nov 2026.
- Ran the whole suite under `TZ=UTC`, `America/New_York`, `Australia/Sydney` and `Europe/Sofia`
  so nothing depends on the machine's own zone: 39/39 pass in each. `npm run typecheck` is clean.
- The machine had Node 22.14, which this repo doesn't support (needs 22.22.2+), so I ran the
  tests on Node 24.15.0.
- Not checked: real browsers (the page tests run in jsdom), and start times inside the skipped or
  repeated hour of a clock change (stored as UTC, so unambiguous).

## Remaining edge cases that could still put hours on the wrong date

Most likely to matter for payroll:

1. **A profile time zone change re-dates old entries.** Days are computed from the zone on the
   profile *now*, so after someone moves (say Sofia to Sydney), past weeks that were already
   paid shift. Safer: store the zone on each entry when it is created (needs a schema change,
   which is outside this repo).
2. **An entry that crosses midnight counts wholly on the day it starts** (a 22:00-06:00 shift is
   all on the first day). This follows the README rule; payroll should confirm it is what they
   want.
3. **"Where the employee lives" means the profile zone**, not where they are working that day, so a
   traveller or a stale profile is bucketed by the profile zone.

Input and robustness:

4. **A bad `startedAt`.** A string without `Z` or an offset is read as the server's local time,
   which would bring the bug back. An invalid string makes the formatter throw. Entry creation
   is not in this repo and should require UTC with `Z`.
5. **An invalid `timeZone` on a user** throws a `RangeError` (500 for that person's timesheet).
6. **Out-of-date zone data.** `Intl` uses the tzdata in Node and in each browser. If a government
   changes its DST rules, an old runtime gives wrong offsets, and the server and a browser could
   briefly disagree.

Pre-existing, not changed:

7. `mondayOf` does not validate week numbers: `2026-W60` returns dates instead of a 400, and
   `W53` in a 52-week year spills into January.
8. Year-boundary weeks (e.g. W01 starting on 29 Dec) use the same date-string logic but are not
   tested.
9. `getTimesheet` filters every entry once per day (seven times). This is a performance concern at
   scale, not correctness.
