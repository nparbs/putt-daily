# Handoff: v0.9 (branch v0.9-qol, not shipped)

## Changed
- `client/marks.js` (new): result classes, share glyphs and canvas shapes. Share text now `Putt Daily #N ...`, a row of shapes, a `Key:` line, then the link.
- `client/store.js`: `exportBackup()` / `importBackup(code, today)`. Code has the nickname and, per scored day, strokes/par/best. No device id, no shot lists, no in-progress runs. Import validates everything first (format, checksum, ranges, day <= today+1), then merges: existing scored runs and better bests win. Restored days show "Restored from a backup code" and are never sent to the board.
- `client/main.js`, `index.html`, `style.css`: backup overlay (DOM textarea, Copy / Restore / Close) opened from Stats; hole picker screen (`pick`) reached from the Archive; single-hole practice (`run.mode === 'hole'`: not saved, not scored, not resumable; tap after the hole returns to the picker); hole stats fetched when the scorecard opens.
- `server/players.js`, `server.js`: `GET /api/holestats?day=N` (see docs/CONTRACT.md). No DB change.
- Tests: `test/v09.test.js`. Generator and physics untouched; frozen course hashes pass.

## Checked
Typecheck n/a (plain JS). `npm test` 37/37. Headless Chrome (touch, real taps) at 360x640 dsf2, 640x360 dsf1 and 390x844 dsf3: stats, backup overlay (bad code message), archive, picker, single-hole play and result, scorecard with Avg / Ace %; no console errors.

## Not checked
Real phones, the iOS keyboard with the backup textarea, the share sheet text in a real messaging app (emoji key line), Restore of a code from a different device, sound/feel, real players' data in holestats.
