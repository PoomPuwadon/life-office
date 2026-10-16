# The 3D office theme

A client of the API that shows Life Office as a three-floor building (spec
§16, §17; plan `docs/PLAN.md` §18). Served at `/office/`; `?demo` or `?live`
picks the mode for one visit, otherwise it uses the mode saved by the plain
client. Demo mode has an amber frame and DEMO labels everywhere.

The installed app opens here (`start_url: /office/`, chosen 13 Oct; the plain
view is an app shortcut). The top bar's Plain view button saves the shown mode
and goes to `/`; the plain client links back with "3D office". The office
registers the service worker too. Pushes still open `/` (set by the core).

## Parts (keep them separate)

| Folder | What it is | May import |
|---|---|---|
| `data/` | the data client: `GET /state`, `GET /streaks`, the event stream, the server clock; for panels and screens `GET /agents/:id`, `/trays/:id`, `/units/:id/board`, `/memory`, `/brief/today`, `/forms`; writes `POST /mail`, `/mail/:id/actions`, `/forms/:unit/:form` | `clients/shared/api.ts`, `model.ts` |
| `layout/` | pure: manifest + places, units, trays, agents → floors, rooms, props, desks, tray spots; camera fit maths; routes (`walk.ts`), the lift (`lift.ts`), timed journeys (`journey.ts`), rest slots (`rest.ts`), quality levels and Auto's rule (`quality.ts`) | `model.ts` only |
| `scene/` | three.js only. Gets the layout, the world, cues and the server clock; and what HQ shows; sends intents (`view`, `floor`, `place`, `agent`, `screen`, `counts`) | `layout/`, `three` |
| `panels/` | DOM only: top bar, floor rail, minimap, view buttons, the side panel (`side.ts`), the activity ticker, toasts | `layout/`, `model.ts`, `clients/shared/schema-form.ts` |
| `audio.ts` | sounds made in code (Web Audio); played only by `main.ts` | nothing |
| `main.ts` | wiring: the only file that joins data to scene and panels | everything |

The scene never calls the API and never imports `data/`. Panels get actions
passed in from `main.ts`.

## The manifest (`manifest.json`)

- `floors` top to bottom, each `cols` × `rows` cells (`cell` metres). Rows are
  1 or 2; the hall runs between them (or in front of one row) and leads west
  to the glass lift, which is in the same spot on every floor. `row_depth`
  makes a floor's rows deeper (HQ is 14 m); its first row then reaches further
  back so the hall and lift still line up. `col_width` makes its columns
  wider (the office floor's are 11 m). `view: {az, el}` (degrees) is the
  angle home view leans towards (HQ looks from the front, at its screens).
- `places` by place id (`hq`, `archive`, `lounge`, `gym`, `unit:<id>`):
  `floor`, `rect` [col, row, cols, rows] (fractions allowed), optional
  `inside` (a glass room inside another place), `finish`, `walls` (`solid`,
  `glass`, `curtain` = the sketch's dark base, glass panes, posts and top rail,
  or `none`), `sides` (a different wall per side, e.g. glass facing the hall),
  `glow` (a thin light in the place's colour along its back wall), `border` (a
  dark band round the floor's edge), `door`, `label`, `color`, `work`, `rest`,
  and `props`.
- A prop is a name from `scene/props.ts`, or `{type, at: [fx, fz], rot, y,
  size, color ('unit' = the unit's colour), station, tray, screen, wall,
  finish}`. `finish` is for patches of floor (`floor_zone`).
  `y` raises it (my console and tray stand on HQ's platform).
  `wall: 'n'|'s'|'e'|'w'` stands it flush against that wall facing in (its
  depth comes from `layout/footprints.ts`). `station: true` is a desk an
  agent works at. An unknown prop name draws a crate.
- `agents` by unit id: how that unit's agents look: `hat`, `item` (right
  hand), `item2` (left hand), `neck`, `outfit` (`shirt`, `jacket`, `suit`,
  `tracksuit`, `tee`, `polo`, `tank`), `legs: "shorts"`, `glasses`, `tie`,
  `wristband`, `build: "athletic"`, `color` (default: the unit's). A unit not
  listed gets `defaults.agent` in its own colour.
- `defaults.kinds` by place kind gives the look for places the manifest does
  not name; they go on overflow floors (`defaults.overflow`, "Annex"), one
  cell each, below the others. A new unit folder or rest place therefore
  shows up with no theme change, in its own API colour.
- Every agent gets a desk (extra desks are added if a room has too few), and
  every tray gets a spot (near the door if the manifest gives none).
- `checkManifest()` lists mistakes; the tests fail on any.

## Screens

`screen_wall` is a fixed set of five screens: my mail, then four board
screens. Every department (each unit with a tray, except HQ) is shared out
over the four boards in order (`shareOut` in `layout/layout.ts`), each as a
tile in its colour with its name, so a new unit appears with no theme change.
The hologram's floating panels stand for today's brief. Real content comes in
step (d).

## Look

The office floor (22 m wide, 9 m rows, dark-capped walls with glass to the
hall, a name sign and a glow in each room's colour, its own floor per room):
Finance (8 m) has a trading desk in front and a vault door and deposit boxes
at the back, with a ticker and charts; the supply room (14 m) is the brain, a
data store with four aisles of racks, a pulsing core with light lines carrying
packets of data to it, glass memory cases and the browse terminal; Education
(11 m) is a library around an exam war room: a deadline wall of sticky notes
between tall shelves with a rolling ladder, my study desk buried in work, a
long reading table with banker's lamps, Exams and Grades boards (placeholders
with no numbers, so nothing looks like real data) and a reading nook;
Extracurricular (11 m) a studio with art and music corners and a project
table.

The Health floor (30 m wide, 9 m rows, light walls with dark caps, glass to
the hall, name signs and glows): the gym across the front follows a reference image (12 Oct): grey
polished concrete, a bright turf centrepiece with white markings (agility
ladder, dots, hexagon), plyo boxes, a sled, kettlebells and mats on it;
weights back left (mirror, dumbbells, power racks on platforms, benches, a
cable machine), a boxing ring and punch bags front left, cardio on the right
under a row of TVs, and a red lane stripe along the front; the coach's glass office is inside it
(training-plan board, desk, trophies); the lounge has a café (espresso bar,
pastry case, pendant lights, tables) and a games side (arcades, ping-pong,
sofas round a TV, bean bags, a nap pod); the nutritionist has a clinic-style
office (consultation desk, calorie and protein boards with no numbers, food
pyramid, exam couch, clinic scale, fruit). Rest spots: the gym lift, run,
stretch, chat; the lounge sit, sip, play, nap, chat (acted out in step c).

Built to the sketch's look (in new code): narrow-angle perspective, soft
bright light with blurred shadows, neutral tone mapping, chunky props. HQ has
the sketch's pale tiles with a dark edge band and an amber guide line, glass
curtain walls, a lit round platform, a hologram, dense server racks, a couch
corner on the right and the chief's warm corner office. Glows (screens, rims, LEDs) ignore tone mapping. Small motions
(blinking server lights, the turning hologram) stop when the system asks for
reduced motion.

## Characters (step b)

Agents are "big-head mini" chibis (`scene/characters.ts`), chosen 12 Oct from
a lineup of five styles: a big round head with shiny eyes on a small body, in
the unit's colour with its hat, items and outfit. Finance wears a suit, tie
and glasses; the fitness coach is a personal trainer (headband, tank top,
shorts, whistle, clipboard, stopwatch). Carriers are tall delivery pods with
a mail locker (`scene/robots.ts`), mail riding on top. `scene/people.ts`
places everyone from the world the data client hands over: working agents at
their desk, resting ones at a free spot in their rest place
(`layout.restSpots`, clear of furniture), carriers at the tray they are
heading for or in HQ's dock (`layout.dock`). Anyone on a trip shows where it
ends until step (c) adds walking. Everyone has idle motion (breathing,
glancing, blinking; robots' flags and lights) and a name tag; the tag button
hides all tags.

## Behaviour (step c)

`scene/people.ts` drives everyone from the world plus cues (`main.ts` turns
`agent.called`, `job.started`, `job.finished` and `job.failed` events into
`Cue`s; the scene never sees raw events). It uses the server clock.

- **Trips:** a trip becomes a `Journey` along a route from `layout/walk.ts`
  (a 0.5 m grid inside rooms that keeps clear of furniture, out through
  doors, along the hall's middle line, and to the lift door). It is timed to
  the trip's start and arrival. A cue near the trip's start gives the first
  1.1 s to a beat (cheer, slump, or hop under the announcement). A new trip
  starts from where the walker is. One that comes while the walker is still
  finishing its last walk (late after a lift wait) waits its turn, then lasts
  as long as the core's trip from that moment, so nobody jumps ahead; only a
  turned-back trip applies at once. An agent that reaches its desk after the
  core has already finished the job works there for 1.5 s, then leaves.
  Agents' trips come straight from `agent.moved` events (a `moved` cue), not
  only from the next `GET /state`; a trip learned late starts from when it is
  learned. A stale world's older trip is ignored, and a figure that is not
  where the world says walks there instead of jumping. Nothing ever teleports
  except on page load.
- **Calls wait for the mail** (13 Oct, your request): the core calls an agent
  the moment it delivers, but the robot on screen can still be on its way.
  `main.ts` passes each `mail.delivered` to the scene (`delivered`); a call to
  an agent whose tray has a delivery the robot has not yet brought (it is not
  yet standing there with its letters out) waits, announcement and walk home
  included, until it has, or 20 s at most. A call not about mail (a schedule, a
  demo job) goes out at once. Robots that set off late (letters at the last
  tray, a queued leg) drive up to 1.6× faster to arrive when the core says.
- **The lift** (`layout/lift.ts`): one car, served in the order riders reach
  it, picking up riders on the way who are going the same direction (4
  aboard at most). Waiting makes a rider late (agreed, plan §18). Riders show
  in the car; the car shows when it is near the floor on screen.
- **Work:** at the desk while the agent has a job, posed by the room's `work`
  (`type`, `monitor`, `stamp`, `read`, `plan`; `chop` and `clipboard`
  standing). The room's desk monitors light up while someone works there
  (always lit in HQ).
- **Rest:** `layout/rest.ts` ties each kind of rest in a place's `rest` list to
  props (treadmill, bike and rower = run; bench, racks, cable machine and
  punch bags = lift; yoga mat and rollers = stretch; sofa, armchair and bean
  bag = sit; café tables, bar stools, coffee machine and water cooler = sip;
  arcades and ping-pong = play; nap pod = nap). Chatting, and any kind with
  no prop, uses free spots; chatters face each other. Agents spread over the
  kinds of rest and never share a slot.
- **Markers:** a beacon under each agent (`scene/markers.ts`): green working,
  blue resting, amber needs me (slow pulse), red error (fast pulse).
- **The announcement** (`scene/announce.ts`): on `agent.called`, the rest
  place's speaker sends out rings under a "Calling <name>" banner, every screen
  in the room flashes the unit's colour (big ones show the name), and a
  spotlight follows the agent during its beat.
- **Robots:** carriers drive their trips (to the tray they use). When idle they
  roam, one per floor where they can (HQ first, then floors with the most
  trays). A floor with no carrier gets a helper cart (`makeHelper`, lilac,
  never carries mail), which shrinks away when a carrier comes to roam there.
- **Floor rail:** agent counts per floor, and a dot on a floor's button for a
  call or a failure there while another floor shows.

## Stepping inside and the side panel (step d)

Choices of 13 Oct. Click an agent (its figure or name tag): the camera glides
to it and follows it (until I pan), and a floating card opens beside it (now,
next, recent). ⤢ turns the card into the panel on the right with everything
(steps and tools, queue, history, model); ⤡ turns it back. Click a room (its
floor or its sign): the camera dives in, a dark sheet dims the rest of the
floor (`scene/inside.ts`), and the room opens in the right panel (who works
there or rests there, its tray, its board). The supply room (or its browse
terminal) opens the memory browser instead: search, unit, kind and period
filters, the list and a full entry; its memory cases glow in the colours of
the units listed and the terminal pulses. Clicking an HQ screen opens what it
shows: my tray (read-only until step e) or that screen's departments' full
boards. Esc closes; home view also steps out. On a phone the card and the
panel are a sheet from the bottom. `main.ts` keeps what is open up to date
from events (an agent on its own events, memory on `memory.written`).

HQ's screens (style α, `scene/boards.ts`): screen 1 my tray (how many wait,
those needing an answer in amber, the newest subjects), screens 2–5 every
department's real board widgets drawn small, shared out as before; the
hologram's panels show today's brief. Drawn when the building is built, then
again after events while HQ is shown, at most every 10 s.

The screen view (13 Oct): on HQ a screen-wall button in the view buttons
looks at all five screens in first person, from above and behind my console
(the raised stand, chosen 13 Oct; `screenWallStand` in `layout/view.ts`).
Pan and zoom are off; Esc, home or the button again step back out, and so do
changing floor or stepping into a room. The field of view fits the wall to
the free part of the screen and the picture is centred there; if it cannot
fit within 72°, the stand steps back (never out of HQ) and widens up to 85°
(`fitStand`). Figures within 2.2 m of the eye are hidden. Clicking a screen
still opens it in the panel. HQ's screens are raised (bottom 1 m up,
`SCREEN_WALL_BASE`, 1.6 m tall) so they clear the console's monitors, and
they and the brief are drawn at twice the resolution.

Walls that props build (the chief's corner office, a glass room) are known to
the layout (`propWalls` in `layout/footprints.ts`), so walkers use their
doors instead of walking through them.

Fonts are the sketch's (13 Oct): Chakra Petch for headings, labels and
numbers, IBM Plex Sans Thai for text (Google Fonts, as in the admin panel),
everywhere including screens in 3D; the data client starts once they load (at
most 2.5 s). Seated agents sit 14 cm towards the front of the seat with legs
hanging down (sitting 2, 13 Oct). The 3D stage is its own stacking context,
so name tags never draw over panels.

## Mail, the activity log, streaks and sound (step e)

Choices of 13 Oct, from a lineup:
- **Robots carry mail in their locker** (style B): at a tray the door swings
  open and letters fly in or out one by one; a lit count on the door says how
  many are aboard, and a green light on top blinks while it carries any. The
  scene sees pickups and deliveries as changes in a carrier's load, and plays
  each one only when the robot is at that tray: a robot the core has already
  moved on drives to the tray first, then sets off on its next trip
  (`people.ts`, `noteLoad`/`letters`). Tray piles grow with the real counts.
- **Writing mail:** Write (in the mail panel) opens a form: to the chief of
  staff (the office) or a unit, subject, text, message or request, urgency.
  Sending (`POST /mail`) puts it in my tray's outgoing pile and shows HQ,
  where a robot comes to collect it.
- **The mail panel** opens from the "Mail for you" card, HQ's mail screen or
  my console: what needs an answer first; a mail shows its text, its actions
  as buttons or small forms (the shared form builder), Dismiss and Reply
  (`POST /mail/:id/actions`). My tray is kept from the last fetch so it opens
  at once.
- **Activity:** a ticker along the bottom shows the latest steps live; clicking
  it opens the log (`GET /activity`) filterable by unit and agent, with older
  steps on demand.
- **Streaks:** the Level card opens levels, XP, streaks (at risk in amber) and
  badges (earned lit, the rest dimmed). Moments (style 3 with confetti,
  `scene/moments.ts`): a rosette pins to the back wall of the unit's room
  (HQ for the overall level), the wall top glows and confetti bursts, orange
  for a streak, gold for a badge, violet for a level; a broken streak is grey
  and drooping with a red glow and no confetti. A toast says so when it
  happens on another floor.
- **Sound** (retro bleeps, set B): mail arriving in my tray, the call, a job
  done, an error, streak extended or broken, badge, level. Silent until the
  first click or key press; the speaker button mutes and shows a volume
  slider; both are remembered on this device.

## Reduced motion (step f)

Follows the system's setting unless the adjust panel's Motion row (System,
Full, Reduced; remembered on this device) says otherwise; `main.ts` sets it on
the scene and puts `calm` on `<html>` for the CSS. Walks, lift rides and mail
going in and out of lockers still move (they show real state). Everything else
stills: the camera cuts instead of gliding and stops chasing a followed agent
until it changes floor, no idle motion, blinking or hologram, no confetti, the
call shows its banner, steady screens and a still beam (no rings), idle robots
stop roaming, and panel animations and transitions are off.

## Quality (step f)

The adjust panel's Quality row: Auto, Low, Med, High (remembered on this
device). Levels (`layout/quality.ts`, `QUALITY`): High = sharpness up to 2×,
2048 shadow map; Medium = 1.5×, 1024; Low = 1×, no shadows, idle motion every
other frame, and name tags only for the agent I tapped (the tag button, shown
dashed, then cycles: tapped only → all → none). Antialiasing stays on at every
level (changing it means a new renderer). Only the shown floor is drawn at any
level. Auto starts at Medium on a touch device with a short side under 820 px,
else High; it steps down a level when frames average slower than 25 ms over
3 s, and back up (never above where it started) after 30 s averaging under
18.2 ms; a step up undone within 15 s stops it stepping up. Hidden-tab gaps
and the first frames after a rebuild don't count. The row's note says
"Auto: Medium" etc.

## Camera

Narrow-angle perspective (30°). Pan (drag), zoom (wheel, pinch). Home view fits
the shown floor into the part of the screen the panels leave free, choosing
the angle that suits the screen shape (`layout/view.ts`). The adjust panel
sets angle, tilt and zoom by hand; that, and any pan or zoom, stays until home
view (the home button turns amber). Walls facing the camera are cut low;
glass is never cut. PageUp/PageDown change floor, H is home view.

## Testing

- `node --test "themes/office3d/test/*.test.ts"` (also part of `npm test`):
  layout, overflow, deeper rows, wall-flush props, sharing departments over
  screens, camera fit; routes clear of furniture, the lift's order and
  shared rides, journeys on time (or late after a lift wait), rest slots.
  `test/fixture.ts` is the shared state-shaped input.
- `npm run typecheck` covers the theme (`themes/office3d/tsconfig.json`).
- To look at it: `npm run build`, then the `life-office-web` dev server, then
  `http://localhost:8787/office/?demo`.

## Status

Phase 6 step (a) built: building, stations, top bar, minimap, camera. On
11 Oct I asked for the sketch's look: HQ restyled (glass curtain walls, the
sketch's floor, couch corner on the right) and approved on 12 Oct. A
split-level version was tried and reverted. 12 Oct: the office floor rebuilt
(sizes, themed rooms, the brain); Finance, the supply room and Extracurricular
approved, Education redone as a library plus exam war room and approved;
Health rebuilt (modern gym, café plus games lounge, clinic), waiting for my
check; then step (b). Steps (b) to (f) follow
(plan §18). 12 Oct: the look pass was approved (gym redone from a reference
image), and step (b) built: characters and robots placed from live state with
idle motion and name tags. Step (c) built 12 Oct (walks and lift rides, desk
work, rest at props, beacon markers, the announcement, roaming robots and
helper carts), approved 12 Oct. 13 Oct: step (d) built (choices from a
lineup: sitting 2, the floating card that expands to the right panel, memory
i, HQ screens α, the sketch’s fonts), approved 13 Oct. 13 Oct: step (e)
built (mail in the robots' lockers, writing and answering mail, the activity
ticker and log, streak moments, sound), approved 13 Oct. 13 Oct: step (f) built (reduced motion, quality, the app
opens here, phone top bar on its own row, calls wait for the robot's delivery),
done check passed locally; approved 13 Oct, phase 6 done.
17 Oct: a room's panel shows its unit's forms (Finance's Log spending) above
its board, drawn by the shared form builder; saving posts the form at once and
the panel does not refresh while I am typing in one (`side.editing`).
Left for later: the demo's mail and problems pile up; on a phone the floor
fills only a band; the Annex floor is far bigger than its rooms; push taps open
`/`.
