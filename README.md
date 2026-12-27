# Trailspark: a treasure hunt MVP

A mobile-first web treasure hunt. An organizer builds a trail of checkpoints on a map; players solve clues, walk to each stop, unlock on-site questions with their browser location, and reveal the next stop.

## Run it

Needs Node 24 or newer.

```bash
npm install
```

```bash
npm run seed
```

```bash
npm run dev
```

- Player: http://127.0.0.1:3000
- Organizer: http://127.0.0.1:3000/admin. The key is generated on first run into `data/admin-key` (or set `ADMIN_KEY`).

`npm run dev` shows a "simulate arrival" button so you can play from your desk. `npm start` hides it.

```bash
npm test
```

`node:sqlite` prints an "experimental feature" warning on start. It is expected.

## Configuration

Copy `.env.example` to `.env` (git-ignored). All settings are optional.

| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_KEY` | generated | Organizer sign-in key |
| `HOST`, `PORT` | `127.0.0.1`, `3000` | Listen address |
| `DATABASE_PATH` | `data/hunt.db` | Hunts and player progress |
| `MAP_TILE_URL` | public OSM tiles | Any `{z}/{x}/{y}` raster tile URL |
| `MAP_ATTRIBUTION` | OSM credit | Must match your provider's terms |
| `MAP_MAX_ZOOM` | `19` | Provider's maximum zoom |
| `MAP_PLAYER_STYLE_URL` | OpenFreeMap Liberty | Vector style for players, street names only. `off` uses the raster tiles |
| `MAP_STYLE` | `playful` | `playful` (colour tint) or `plain` |
| `ALLOW_SIMULATED_LOCATION` | off | Shows the developer arrival button |

### Testing on a real phone

Browsers share location only over HTTPS or on `localhost`, so `http://<your-laptop-ip>` will not work. Put the app behind an HTTPS tunnel or a local certificate (for example mkcert with a reverse proxy). This exposes your machine, so set a strong `ADMIN_KEY` and leave simulation off.

## Map provider

Three separate layers, so any one can be swapped:

- **Library:** Leaflet 1.9, served from `node_modules` (`public/map.js`).
- **Style and tiles:** environment variables above.
- **Our UI:** markers, zones, clue cards in `public/styles.css`.

Checked by web search in December 2026. Read the current terms yourself before any public use:

- **OpenStreetMap public tiles** (default): fine for light local development. No bulk or offline downloading, attribution and a `Referer` header required, no availability guarantee. Not a production plan. [Tile policy](https://operations.osmfoundation.org/policies/tiles/).
- **MapTiler Cloud:** the free plan is limited to non-commercial use and R&D, with monthly caps. [Terms](https://www.maptiler.com/terms/cloud/), [pricing](https://www.maptiler.com/cloud/pricing/).
- **Google Maps:** not wired in. It cannot be used by changing the tile URL; it needs its own API or tile session. Not re-checked.

A tile key in `MAP_TILE_URL` stays out of source control but **is visible to every browser**. Restrict it by domain at the provider.

## How the game works

1. Optional starting clues and puzzle reveal the first stop.
2. **Puzzle (optional):** if a stop has a location puzzle, the player sees only the travel clue and the puzzle. Solving it puts the stop on the map.
2. **Travel:** the player sees the current stop's location, headline and travel clue.
3. **Check location:** an accepted fix unlocks the on-site clues and questions. It stays unlocked if GPS drifts afterwards.
4. Correct answers reveal the next stop. After the last one, a completion screen appears.

The server owns these rules. Accepted answers, and later stops' names, clues and coordinates, are never sent to players. A stop's private name appears only after it is solved.

**Location rule** (`GPS_POLICY` in `public/shared/geo.js`): reject fixes older than 60 s or vaguer than ±100 m; otherwise accept within `radius + min(accuracy, 30 m)`. The browser watches for up to 12 s and keeps the most accurate reading.

**Arrival codes** are the fallback when location is blocked or broken. A stop with a code shows the player a code box, which opens after a failed location check. Codes ignore case, spaces and punctuation, and need at least 4 letters or numbers. Guesses are limited to 5 a minute per session, 30 a minute per address and 60 a minute per stop. A code unlocks the stop from anywhere, so it is only as private as the people it is given to.

**Hints** are optional per question and are sent only after two wrong answers to that question.

**Rehearsal:** "Save and rehearse" in the organizer plays the saved hunt, draft or published, with a "pretend I'm there" button. It needs a hunt that is complete enough to publish. Saving a published hunt changes it for current players.

**Player map:** players get a vector map with street names only, so place labels do not give answers away. It comes from [OpenFreeMap](https://openfreemap.org) (no key, no uptime guarantee; check its terms). If it cannot load, the labelled raster map is shown instead. The organizer map keeps all labels.

**Answers** ignore case, accents, punctuation and a leading "the/a/an". There is no typo tolerance, so list the variants you accept.

## Organizer guide

- Add stops by clicking the map, dragging markers, or pasting/uploading `lat,lng,name` lines or GeoJSON points.
- Optionally set an arrival code per stop under "If GPS fails" (or press Generate code). The sample hunt ships without codes, since anything in this repository is public to whoever can read it.
- Reorder with Up/Down. Apply a template, then replace every `[CAPITALS]` placeholder.
- A location puzzle is optional per stop. The travel clue is shown with it, so neither should name the place.
- Drafts may be incomplete. Publishing requires a name, travel clue and answered question for every stop.
- Unpublishing pauses players and keeps their progress. Deleting removes it.

## Sample hunt (DRAFT, not field-tested)

Plaza de César Chávez → Circle of Palms → San José Museum of Art.

- **The plaza has been renamed.** News reports say the San José City Council renamed it **Plaza de San José** in October 2026 ([KQED](https://www.kqed.org/news/12106589/san-joses-plaza-de-cesar-chavez-will-be-renamed-plaza-de-san-jose), [KTVU](https://www.ktvu.com/news/san-jose-renames-historic-downtown-plaza-plaza-de-san-jose)). The sample accepts both names. Check which signs are actually there.
- Coordinates come from web listings, and stops 2 and 3 were adjusted to match labels on the OSM map. None were measured on site.
- Stops 2 and 3 are about 40 m apart, so GPS cannot reliably tell them apart. The questions carry that step.
- Signs, the state seal, access, opening hours and safe crossings across Market Street are all unverified.

## Hosted on Docklets

Live at https://adi-chills.docklets.dev/hunt/ (public). The organizer screen is at `/hunt/admin.html`; its key is in `data/admin-key-live` on the machine that built it. Keep a copy, since only its hash is uploaded.

```bash
node deploy/docklets/build.mjs
```

The build writes `deploy/docklets/out/`:

- `hunt/`: static screens, published to the `hunt` docklet.
- `hunt-api/`: a worker sharing the Node server's routes and rules, published to the `hunt-api` docklet. It needs the account's worker lane.

Publishing is done through the Docklets connector. Differences from running locally: data lives in the worker's SQLite database (20 MB), player sessions expire after 60 idle days and are capped at 3000 (when full, the oldest sessions that never progressed are dropped), one address can join 300 times a day, simulation is off, Leaflet loads from unpkg with an integrity check, and map tiles are the public OpenStreetMap ones, which suit light use only. Rebuilding with a new `data/admin-key-live` and republishing `worker.js` rotates the organizer key.

## Why this stack

The project folder held only the requirements, so there was nothing to fit into. Node's built-in HTTP server, SQLite and test runner, plus plain ES modules, mean few dependencies (Leaflet, plus MapLibre for the player map) and no build step. Shared modules in `public/shared/` run in the browser, server and tests, so location and coordinate rules exist once. A larger product would likely want a web framework, TypeScript and a hosted database.

```
src/     server, rules (progression.js), validation, storage, sample hunt
public/  player (play.js), organizer (admin.js), map, styles, shared rules
test/    rules, answers, location edge cases, coordinate import, API
```

## Assumptions

- One organizer, with one shared key. No organizer accounts.
- Players are anonymous. Progress is tied to a token in that browser's local storage, with one session per hunt per device.
- Teams share one phone. No scores, timers or leaderboards.
- Edits to a published hunt apply to players already playing. Progress follows stop IDs, so reordering keeps solved stops solved, and a newly inserted unsolved stop becomes their next one.

## Limitations

- **Browser GPS is not tamper-proof.** Anyone can fake a position, including by calling the API directly. An accepted fix does not prove someone was there.
- A player without working location can pass a stop only if the organizer set an arrival code for it and can get it to them. The game does not record which players used a code.
- No password reset, organizer audit log, backups or multi-organizer separation.
- Rate limits are in memory and per process, keyed by address. Behind a proxy all users share one address.
- No offline support. Map tiles and every action need a connection.
- The map opens on downtown San José until a hunt has a revealed stop.
- Accessibility: labelled controls, keyboard focus, status announcements and reduced motion are in place, but no screen-reader or WCAG audit has been done. Dragging markers has a keyboard alternative (latitude/longitude fields).
- No automated browser tests; the UI was checked by hand.

## Next steps

1. Walk the sample route and correct coordinates, radii, clues and answers.
2. Test on real iOS and Android phones over HTTPS.
3. Choose a production tile provider and confirm its terms.
4. Add browser end-to-end tests, organizer accounts and backups before hosting it.
