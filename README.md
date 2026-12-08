# stash-plugins

Plugins for [Stash](https://github.com/stashapp/stash).

## Plugins

### inz-vr-generate — *INZ VR Generated Content*

Stash builds every generated artifact from the whole video frame. For a VR file that frame is a
stereo pair, so the scene card, the hover preview and the scrubber all show a squashed double
image. This plugin generates the same files from **one eye, centre-cropped to 16:9**:

| Artifact          | File                                               |
| ----------------- | -------------------------------------------------- |
| Scene cover       | blob store, written through `sceneUpdate`          |
| Preview video     | `<generated>/screenshots/<hash>.mp4`               |
| Animated preview  | `<generated>/screenshots/<hash>.webp`              |
| Scrubber sprite   | `<generated>/vtt/<hash>_sprite.jpg`, `_thumbs.vtt` |

Every command mirrors the one Stash builds in `pkg/scene/generate`, so the results sit next to
the ones it generated for the rest of the library and behave identically in the UI.

It has no settings, and does nothing a normal generation does not — apart from asking which VR
format the video is in.

#### Requirements

**Stash v0.31.1 or newer.** Generation settings change between releases, so the plugin
introspects the schema on startup and asks only for the settings the server actually has;
anything missing falls back to what that version hardcoded.

**Python 3**, found by Stash rather than by the plugin: it looks for `python3`, then `python`, then
whatever *Settings → System → Python executable path* is set to. Nothing beyond the standard library
is needed — no pip packages. Same for `ffmpeg` and `ffprobe`: the plugin resolves them exactly as
Stash does, so it encodes with the binaries the rest of the library was generated with.

The official `stashapp/stash` image is Alpine with `ffmpeg` but **no Python**, so add it:

```dockerfile
FROM stashapp/stash:latest
RUN apk add --no-cache python3
```

`docker exec stash apk add --no-cache python3` works too, but does not survive recreating the
container.

Windows and bare-metal Linux installations work the same way; on Windows, a Python that is not on
`PATH` only needs the executable path filled in under Settings → System.

#### Running it

Three ways, all of which look like Stash's own generation.

**From a selection in the scene list.** Select scenes, open the `…` menu, and pick *Generate as
VR…* — it sits directly under *Generate…*.

**From one scene.** The same entry in that scene's own `…` menu.

**From Settings → Tasks → Plugin Tasks.** The *VR Generated Content* block (the INZ prefix is
left off here, it only groups the plugins on the Plugins page) is shaped like the
**Generated Content** section above it: *Generate* covers the whole library, *Selective
Generate…* opens the folder picker first, and the switches underneath apply to both.

A folder means that folder and what is inside it, nothing else. Stash's path filter is a
substring of the whole path and, unquoted, is split on whitespace and OR'd word by word — so
`/d/My Videos` would come back as everything matching `%my%` or `%videos%`, which for most
libraries is all of it. The criterion is sent quoted, and what comes back is checked against the
folder before anything is encoded; anything the server matched that turns out to sit elsewhere is
counted in one log line. Symlinked and bind-mounted folders still work: a path that does not
match directly is compared again resolved.

The folders are the **server's** — as Stash sees them, which for a container means the paths
inside it, the ones the picker offers. A path typed by hand that no scene sits under ends the run
with a message saying so rather than quietly doing nothing.

The dialog is Stash's Generate dialog with the parts this plugin does not do left out. Transcodes,
video perceptual hashes and interactive heatmaps are absent — they read the whole frame anyway,
so run Stash's own Generate for those. Marker previews, marker animated previews and marker
screenshots are not implemented and not shown.

A first run offers previews, scrubber sprites and the side-by-side format — the two artifacts a
squashed stereo frame ruins most visibly, and the layout most VR files are in. After that it
offers whatever was last used: the switches are remembered the way Stash remembers its own, in the
server's UI config, so they follow the library rather than the browser and both the dialog and the
tasks page always agree. *Override preview generation options* is the one exception and is asked
for fresh each time, since it describes a single run.

While a run is going, the job queue names it — *Generate as VR for 12 scenes* — and the plugin's
own block on the Tasks page lists what each worker is on, a line per scene, the same wording
Stash's generation uses. That readout is rebuilt from the log stream because a plugin cannot write
into the job row itself, so treat it as a status light: the progress bar is the accurate measure
and the log is the accurate record.

#### Which format

`auto` reads the format out of the filename, matching the naming conventions DeoVR and HereSphere
understand. Tokens may be separated by underscores, dots, dashes or spaces — `Studio.Title.MKX200.mp4`
and `Studio-Title-MKX200.mp4` are both recognised.

| Format                                | Eye        | Filename tokens                                       |
| ------------------------------------- | ---------- | ----------------------------------------------------- |
| Side-by-side, 180°                    | left half  | `LR` `SBS` `3DH` `180_SBS` `180x180_3dh`              |
| Over/under, 180°                      | top half   | `TB` `OU` `OVERUNDER` `TOPBOTTOM` `3DV` `180x180_3dv` |
| Side-by-side, 360°                    | left half  | `360_SBS` `360_LR` `360x180_3dh`                      |
| Over/under, 360°                      | top half   | `360_TB` `360_OU` `360x180_3dv`                       |
| Fisheye 190°, side-by-side            | left half  | `FISHEYE190` `RF52`                                   |
| Fisheye 200°, side-by-side            | left half  | `MKX200`                                              |
| Fisheye 220°, side-by-side            | left half  | `MKX220` `VRCA220`                                    |
| Mono — 180° or 360°, no stereo pair   | whole frame| `MONO` `180_MONO` `360_MONO`                          |

The same table is on each option's tooltip in the format select.

A scene whose filename carries none of these is **left alone** under `auto`, with a line in the
log saying so — this plugin exists for VR files, and a 2D file that slipped into the selection
should not have half its frame cropped away. Choosing a format explicitly instead of `auto`
applies it to every scene in the run, filename or not.

Only the eye matters to what is generated: the projection in a format's name is there to route
the tokens and to say what the file is, and the fisheye variants produce the same output as plain
side-by-side. Nothing is reprojected.

#### What the frame ends up as

The eye is centre-cropped to 16:9, keeping as much of it as that shape allows — the full width of
a tall eye, the full height of a wide one:

| Source              | Eye         | Result      |
| ------------------- | ----------- | ----------- |
| 3840×1920 side-by-side | 1920×1920 | 1920×1080 |
| 3840×2160 over/under   | 3840×1080 | 1920×1080 |

Wide-angle distortion is left alone. Nothing is zoomed beyond what the aspect change forces.

#### Overwriting

The same rule Stash applies: each artifact is skipped when it already exists, unless *Overwrite
existing files* is on. So a VR scene Stash has already generated keeps its squashed preview until
a run with overwrite replaces it.

Covers are the one exception and are always rebuilt when *Scene covers* is ticked. There is no way
to ask over GraphQL whether a scene has a cover, and a scene that has one has the squashed cover
Stash made — which is the thing being fixed.

#### Notes

- Covers are capped at 1920 wide. Stash uses native resolution, which for the cropped eye of an
  8K file is still 3840 — a multi-megabyte still for a thumbnail.
- The sprite montage is built with ffmpeg's `tile` filter over piped raw frames; Stash does it in
  Go with `imaging`. Visually equivalent, not byte-identical.
- The animated preview is encoded from the video preview on disk, which is what Stash does too,
  and like Stash it is only generated alongside it — that is why the switch is a sub-setting and
  is disabled when *Previews* is off.
- Stash stops plugins with SIGKILL, so everything is written to a temporary file beside its
  destination and moved into place atomically. Anything a kill leaves behind carries
  `*.inzvrgen.tmp*` in its name and is swept by the next run, once it is a day old.
- The preview is retried with slow seek when fast seek fails, and switches to `-vsync 2` for a
  file reporting a nonsense frame rate — both of which Stash's own preview task does, and without
  which a handful of files that Stash can preview would come back as failures here.
- Scenes are processed as many at a time as the server's **Parallel Tasks** setting allows, with
  four ffmpeg threads each — the same budget Stash spends on its own generation.
- Stash gives a plugin task no way to ask for anything, so the dialogs and the menu entries are a
  UI script shipped inside the same plugin. Nothing depends on it: with the UI half disabled the
  plain **Generate** task still works, and generates everything for every scene.
- The UI reuses Stash's own wording wherever Stash has some. The strings that are this plugin's
  own — the title, the format select and its options, the tasks-page blurb — are English, but each
  has a message id under `inzVrGenerate.`, so a `custom-locales.json` entry with the same id
  replaces it exactly as it would one of Stash's. The ids are the keys of the `TEXT` table at the
  top of [index.tsx](inzVrGenerate/src/index.tsx). The job-queue description is
  deliberately left out: the plugin recognises its own jobs by it.

### inz-records — *INZ Download Records*

Imports the metadata the site userscripts (`site-scripts`, a neighbouring repository) collect
while downloading. The userscript sends the page's record to this plugin on every download; once
the file is scanned into Stash, one click puts title, date, code, details, URL, studio,
performers and tags on the scene or gallery, and links the scene to the gallery of the same page.

Records are matched to entities **by file name**: a file's `basename` against the record's
`downloads[].xName` and `savedName` (the name a hand-edited download landed under).

#### Where

- **Scene / gallery `…` menu → *Import from records…*** — directly under *Generate…*. From a
  scene, the galleries of the same record are handled in the same pass, and the other way round.
- **Scene and gallery lists → `…` → *Import from records…*** for a selection, across sites.
- **The records page** `/inz-records` — the icon next to the settings cog (with the number of
  records ready to import), or *Settings → Plugins → INZ Download Records*. It is not under
  `/plugin/`: the server serves plugin assets there, so a reload of such a page would be its 404.

#### The dialog

Every entity gets a row; expanded, it lists every field laid out like Stash's *Scrape Results*
dialog: the field name, the entity's value under *Existing*, the record's under *From record*.
The ✓/✗ button in front of each side picks which one is kept; the record's side is picked by
default. Fields the record leaves alone are shown too, empty ones included, so a scene that is
already up to date can still be corrected here.

- Title, code, date, details and URLs (one per line) are **editable** on the record's side;
  typing picks that side, ↺ puts the record's value back.
- Performers and tags: the record's side lists the entity's ones plus each one the record adds;
  a click on an added one leaves it out, the row's ✓/✗ switches all of them.
- `custom_fields.source` (the direct file link) has a switch too, and goes along with other
  changes, never on its own. The plugin setting *Leave the source field off* starts it switched
  off. A `blob:` link always starts switched off: it only works inside the browser tab that made
  it.
- The entity's name opens it in a new tab; *record* opens the record on the records page.
- With several entities: filters by state (*ready*, *up to date*, *no record*, *conflicting*) and
  *Expand all*.

- *up to date* — nothing to change; a repeated import is a no-op.
- *no record* — no record names any of the entity's files.
- *N records match* — the same file name is in several records. When only one of them actually
  downloaded the file (the others just list its name among the page's links), that one is taken
  and the select stays to switch; otherwise pick one, or it is skipped. Each option shows the
  file kind, date, title or performers, when it was saved and the record's address.
- *Link gallery …* — a gallery of the same record that is not linked yet; the link is written on
  the scene (`gallery_ids`, topped up). Its own fields expand under the same row.

Studios, performers and tags are matched by name and alias (letters and digits only) and nothing
is created by the import itself. What is not found is listed under *Not in Stash* with a
*Create* button (a performer gets the record's profile link); an ambiguous name lists its
candidates instead. After a create the preview is rebuilt.

The field logic is a port of the stash CLI (`stash/ops/records.mjs`, `ops/lookup.mjs`) in
[records.ts](inzRecords/src/records.ts) and behaves the same. The CLI keeps the substitution rules
(abbywinters); entities that need them are better imported with `records --rules` there.

#### The records page

Records, files and sites received, and when the last record arrived (a click shows it). Every
record is in one of three states — *ready to import* (a downloaded file is in Stash, the entity
does not have the record's URL yet), *not in Stash yet* (no scene or gallery carries the file
name: not scanned, or renamed on disk) and *imported* — or *deleted*. The four counters filter
the table, which opens on *Ready to import*; with none pressed it shows every record that is not
deleted. *Import all ready* opens the dialog on everything that is ready.

- **Sites**: counts per site; a site name filters, *select* adds its records to the selection,
  *delete…* deletes all of them (in the *Deleted* view: *restore* and *delete permanently…*).
- **The table**: search (title, URL, studio, file names) and a site picker with the ready count
  of each site, both Stash's own controls; sorting by record, site, state or arrival. A row opens
  to the record itself — fields, performers, tags, description and every download with the scene
  or gallery it landed in — with *Import* (its entities, imported or not) and *Delete…*.
- **Selection**: checkboxes, Shift+click for a range. *Import N* opens the dialog on the selected
  records' entities; the ones it went through for drop out of the selection. *Delete N…* deletes
  them after a confirmation.
- **Deleting** touches only the store, and is remembered: a push from the userscript updates a
  deleted record but leaves it deleted, so it never comes back as ready to import. Deleted
  records are listed under *Deleted*, with *Restore* and *Delete permanently…*; only the latter
  forgets them, after which a push sends the record again as a new one. *Import from records…*
  in Stash's menus still finds deleted records.
- `/inz-records?site=…&key=…` opens on one record — the dialog's *record* link.

The badge in the navbar shows the ready count from the last check, refreshed at most every 10
minutes.

#### Storage

`<Stash config dir>/inzRecords/records.sqlite`, outside the plugin directory so reinstalling the
plugin keeps it. One row per record (`site` + record key), plus an index of its file names. The
backend is [backend.py](inzRecords/src/backend.py), Python 3 standard library only (`sqlite3`),
called through `runPluginOperation`:

| `op`      | args                  | returns                                     |
| --------- | --------------------- | ------------------------------------------- |
| `put`     | `site`, `key`, `record` | upserts the record, re-indexes its names  |
| `lookup`  | `names`               | every record holding a file of that name    |
| `get`     | `site`, `key`         | one record, or `null`                       |
| `delete`  | `records: [{site, key}]`, or `site` | marks records deleted; a `put` keeps them so |
| `restore` | same as `delete`      | clears the mark                             |
| `purge`   | same as `delete`      | drops deleted records and their names       |
| `stats`   | —                     | record counts per site                      |
| `summary` | —                     | per-record digest for the records page      |

#### Settings

| Setting | Effect |
| --- | --- |
| Leave the source field off | The dialog starts with `custom_fields.source` switched off |

#### Requirements

**Stash v0.32.0 or newer** and Python 3, found the same way as for inz-vr-generate above.

### inz-lightbox — *INZ Lightbox*

Makes the image lightbox comfortable for photos. UI only, no backend.

Every switch in the plugin settings is on by default: *Aim at the upper part*, *Auto
fullscreen*, *Show bars on hover*, *Swipe to change photos*, *Comfort fit*, *Preload*,
*Remember zoom and position*, *Smooth zoom* and *Zoom indicator*. Stash shows a setting never set as off,
so the plugin writes them on once, when it first loads; one turned off stays off. The values of
the earlier *Disable preload*, *Do not remember zoom*, *Disable smooth zoom* and *Hide zoom
indicator* carry over.

- **Zoom and position are remembered per photo** (*Remember zoom and position*, in the plugin
  settings and the lightbox options) for the rest of the browser tab's session (sessionStorage):
  back on a photo, it shows the same zoom and the same spot, even after the window or fullscreen
  changed size. A photo seen for the first time opens the way Stash's display mode says (not
  at the previous photo's zoom), but **centred** — *Original* and *Fit horizontally* no longer
  open at the top edge. On a portrait screen *Fit horizontally* fills the height instead: there,
  fitting the width is the same as fitting the screen for almost every photo.
- **Comfort fit** (`V`, or the display mode in the lightbox options): a display mode of the plugin's own, over
  Stash's. A photo shaped like the screen fills its long side — on a landscape screen a
  landscape photo reaches the side edges; any other photo is fit to screen plus 10%. `Z` `X`
  `C` or picking a display mode leave it.
- **Aim at the upper part** (plugin settings and the lightbox options): a photo that overflows the screen — `Z`, `C`, `V`,
  `Space`, and the view a photo opens with — is placed with the middle of its second fifth
  from the top (30% down, centred across) in the middle of the screen, where faces usually
  are, rather than with its own middle. Once the photo has been dragged, panned or zoomed by
  hand, the keys zoom about what is in view instead; `X` or `V` start over.
- **The wheel zooms towards the cursor** and animates; a trackpad or a free-spinning wheel zooms
  directly. Wheel and `↑` / `↓` **stop at 100%** on the way through it. Shift swaps zoom and pan as in Stash, but **the wheel never changes the photo** —
  neither in *Pan Y* at the top or bottom edge nor with Shift held.
- **Dragging never changes the photo.** A click (under 4 px and 250 ms from the press) does,
  left or right half; Stash counted a fast drag as a click. The mouse moves the photo anywhere,
  past the screen edges too, as Stash's own drag does, but a strip of it (10% of the screen,
  at least 64 px) always stays in view, also after zooming or resizing, so it can be grabbed
  back. The wheel pans only up to the photo's edges.
  On touch the photo stays within the screen and centred on the axis where it fits.
- **No jump on arrival:** the neighbouring photos already wait at the zoom and spot they will
  open with (remembered or the display mode's), so they slide in as they will stay.
- **Preloading:** two photos ahead and one behind are loaded and decoded in advance (both
  counts are settings), and the neighbouring slides are rendered off screen, so a slide no
  longer comes in black. Stash's own `content-visibility: auto` on the slides deferred that.
  Turning *Preload* off leaves loading to Stash.
- **A zoom percentage** shows in the middle of the screen while zooming (not on touch devices).
- **Auto fullscreen** on open, switched in the plugin settings or in the lightbox options; both
  are the same setting. A browser that refuses fullscreen without a fresh click gets it on the
  first click or key inside the lightbox. With it on, `Esc` closes the lightbox in one press
  instead of only leaving fullscreen; the fullscreen button still just leaves it. On a phone,
  Back in fullscreen closes the lightbox in one go, with or without auto fullscreen.
- **Show bars on hover** (plugin settings, mouse only): the photo
  takes the whole screen; the header, footer and side arrows lie over it and fade in only
  while the mouse is on them. The header stays while the options popover is open.
- **The options popover** keeps Stash's options on top and the plugin's below them, under
  *INZ Lightbox*: its own *Display mode*, with *Comfort fit* among Stash's modes, then, in the
  plugin settings' order, *Aim at the upper part*, *Auto fullscreen*, *Swipe to change photos*
  (touch only) and *Remember zoom and position*. Stash's *Display mode* stays, greyed out, showing Stash's own mode
  (the one under comfort fit). Stash's *Reset zoom level when changing image* is greyed out
  while *Remember zoom and position* is on, since it does nothing then (hover either for why).
  The popover closes on a click or tap beside it — that press does nothing else —
  and when the photo changes.
- **Touch:** the header and footer lie over the photo and can be hidden; in fullscreen they
  keep clear of the screen edges, where Android's own gestures are. Shown bars stay visible
  even under custom CSS that reveals them only on hover (on a phone hover sticks to the last
  touched bar). One finger moves the
  photo, pinch zooms towards the point between the fingers, and lifting one finger no longer
  makes the photo jump to the other. Fast taps no longer select text or raise Firefox's copy
  bar. Two ways to change the photo, switched by *Swipe to change photos* in the plugin
  settings or the lightbox options (shown on touch devices only):
  - **Tap zones** (default): a tap on the left 30% of the screen goes back, on the right 30%
    forward, in the middle it hides or shows the bars.
  - **Swipe**: a quick flick changes the photo at any zoom, and the next one slides in from
    where the finger let go. A slower drag only moves the photo: past its edge the next one
    peeks in and springs back. A flick does not keep the move it made, so the photo is
    remembered as it was. A tap hides or shows the bars; a double tap zooms in towards the
    tap, and back out.

#### Keys

| Default     | Action                                                                 |
| ----------- | ---------------------------------------------------------------------- |
| `Space`     | Cycle fit: fill the screen; again: 100%; a third time: back to where it started — a step that would change nothing is skipped |
| `↑` / `↓`   | Zoom in / out by 15%, animated                                         |
| `Z`         | Display mode *Original*                                                |
| `X`         | Display mode *Fit to screen*                                           |
| `C`         | Display mode *Fit horizontally*                                        |
| `V`         | Comfort fit                                                            |

`Z` `X` `C` switch Stash's own display mode, as the lightbox options do: it is kept, and photos
not zoomed yet open in it; `V` does the same for comfort fit. The current photo takes the new
mode's size in place. `Space` and the arrows act on the current photo only. All of them zoom
about the middle of the visible part of the photo, so it stays where it was moved — or, with
*Aim at the upper part* and a photo not moved by hand, place it at the aim. Each key
is a setting, all of them in one *Keys* dialog in the plugin settings, each field showing its
default greyed out: a `KeyboardEvent.code` (`Space`, `ArrowUp`, `KeyZ`, `NumpadAdd`), a letter or
digit (`Z`, `5`), or several separated by commas; empty restores the default, `none` turns the
action off. Codes are physical keys, so they work under any keyboard layout. `←` `→` `Esc` and
`d d` stay Stash's.

#### How it hooks in

Stash's `Lightbox` and `LightboxImage` are not patchable components, so the plugin works on the
DOM: capture listeners on `window` take wheel, mouse, pointer and touch input on the lightbox
photos before React sees it, the current photo's wrapper and its neighbours' are placed through
CSS variables applied with `!important` over React's inline transform, and navigation is handed
back to Stash as `ArrowLeft`/`ArrowRight` keydowns; a swipe only adds a transform on top of
Stash's carousel position and takes up Stash's own move when it comes. The options popover is
closed through its own cog button. Stash's own options are read from the hidden inline copy of
its options form. It depends on these class names: `Lightbox`, `Lightbox-display`,
`Lightbox-carousel`, `Lightbox-carousel-image`, `Lightbox-carousel-image-wrapper`,
`Lightbox-header`, `Lightbox-footer`, `Lightbox-header-options-inline`,
`Lightbox-header-options-icon`, `popover`. Preloading beyond the mounted neighbours reads the `images`
prop of Stash's Lightbox component from React's fiber; if that ever changes, only the extra
preloading stops. Stash's *Reset zoom* button no longer appears, since Stash's
own zoom stays at 1; `Z` and `X` take its place.

#### Requirements

**Stash v0.32.0 or newer.**

### inz-videoplayer — *INZ Videoplayer*

PotPlayer's mouse zoom and pan and a fit mode button for the scene player, and on phones
and tablets an MX Player-style layer: buttons in a bar at the top, crop on opening, fullscreen
that keeps the orientation, a rotate button and swipe to seek. UI only, no backend.

Formerly *INZ Video Zoom* (`inzVideoZoom`). The id changed with the name, so Stash sees a
new plugin: uninstall INZ Video Zoom and install INZ Videoplayer, not both. The fit mode
remembered by the old one is carried over.

| Gesture                              | Effect                                                         |
| ------------------------------------ | -------------------------------------------------------------- |
| `Ctrl` + drag right and down         | Zoom into the rectangle                                        |
| `Ctrl` + drag up or left (any part)  | Reset zoom and position to the fit mode                        |
| `Alt` + drag                         | Move the video, at any zoom, off screen too                    |
| Swipe left or right (mobile)         | Seek, right forward, 180 seconds per player width              |

- The rectangle is fitted **by its larger side**: all of it stays visible, centred. A
  rectangle drawn on a zoomed video zooms further, until one video pixel covers 8×8
  screen pixels; a low-res video still goes to 4× of the fit. Hitting a limit says
  *Max zoom*. One thinner than 8 px is ignored. While dragging, the outline turns dashed
  when releasing would reset.
- **Hard limit:** the zoomed player is never larger than 16384 device pixels on its long
  side (D3D11's largest texture). The GPU is handed the whole scaled video, clipped or
  not, and an 8K video zoomed to ~60000 px reset the NVIDIA driver (TDR). The limit
  depends on the player's size, so it is checked on every change of the view, size and
  stream: entering fullscreen with a zoomed view scales it down to fit. For 8K this
  caps zoom at about 2× its own pixels (853% of the fit on a 1080p screen, 427% on 4K).
- While zoomed, the player also clips the video (`contain: paint`): in fullscreen it is
  out of `.video-wrapper`'s clip.
- `Alt` moves the video with no limits; `Ctrl` + a drag up or left brings it back.
- A drag never pauses or plays the video. A `Ctrl` / `Alt` click without movement is an
  ordinary click. Releasing `Alt` after a drag does not open the browser menu.
- The view survives fullscreen and resizing, and a stream switch within the scene (the
  source selector, transcode fallback). Another scene starts in the fit mode, unzoomed.
- Only the picture moves: subtitles and the controls stay put, and gestures do not
  start on the control bar. Nothing happens in VR mode or while casting.

#### Fit mode button

| Button     | Cycles through                                                                    |
| ---------- | --------------------------------------------------------------------------------- |
| Fit mode   | *Fit to screen* (Stash's own) → *Crop* (fills the player, edges cut off) → *100%* |

With a mouse it sits in the control bar next to the fullscreen button. The icon is MX
Player's for the current mode: a rounded frame with arrows out of the centre (fit), with a
filled inset (crop), or with a square inset (100%).

- *100%* is one video pixel per physical screen pixel (`devicePixelRatio` included): a 4K
  video on a 1080p screen is shown at 200% of the fit, and the message on switching says
  so. A video smaller than the screen ends up smaller than the fit.
- The fit mode follows resizes, fullscreen and rotation until a gesture moves the view; a
  reset returns to it.
- With a mouse the choice is remembered in the browser (localStorage) for every scene.

#### Mobile

On a phone or tablet (`pointer: coarse`) the control bar has no room to spare, so the fit
mode button and the rotate button sit in a bar at the **top right** of the player, shown
and hidden together with the control bar (a tap), as in MX Player.

- **Crop on opening.** Every scene opens in *Crop*; the fit mode button changes the
  current scene only. With *Open in Crop on mobile* off, the last mode picked applies to
  every scene, as with a mouse.
- **Fullscreen keeps the orientation.** Stash turns a landscape video to landscape on
  entering fullscreen. Here entering fullscreen locks the orientation the screen is in, so
  a phone held upright stays upright (and with *Crop*, the picture fills it). Turning the
  phone to landscape while playing still enters fullscreen in landscape, as in Stash.
  Stash's own *Disable auto-rotate for mobile media* only skips the landscape lock; the
  screen still turns with the phone.
- **Rotate button.** Turns the screen 90° and back: it locks the orientation opposite the
  current one. Outside fullscreen it enters fullscreen in that orientation, so one tap
  gives landscape fullscreen. The lock lasts until fullscreen is left; the icon is blue
  while it holds. If something else turns the screen meanwhile (the browser on starting
  or pausing a video, mobile-ui at the end of one), it is turned back. Shown only where
  the browser can lock the orientation: Android Chrome and the like. iOS cannot, and has
  no button.
- **Swipe to seek.** Always on. A horizontal swipe anywhere on the picture seeks: right
  forward, left back, 180 seconds for the full width of the player. The picture and the
  sound stop for the swipe; the middle of the player shows the target time and below it
  the change, `[+01:30]`. Hours show only where they are needed: in the time for a video
  of an hour or more, in the change from an hour on. The seek happens once, on release,
  and a video that was playing plays on from there. A vertical swipe scrolls the page, a
  tap still shows or hides the controls, a second finger cancels.
  The stop is playback rate 0, not a pause: pausing and playing again are what make the
  browser turn the screen in fullscreen, and a swipe should not.
- **Seek preview.** While swiping, the picture of the target time from the scene's
  scrubber sprite (the one Stash shows over the seek bar) takes the video's place: the
  whole frame, with the video's proportions, fit mode and zoom, so crop stays crop. The
  sprite is low resolution, so the picture is soft. Without a generated sprite only the
  time shows.

#### Settings

All under Settings → Plugins, and all about phones and tablets; a mouse is not affected.

| Setting                              | Default |
| ------------------------------------ | ------- |
| Open in Crop on mobile               | on      |
| Fullscreen keeps the orientation     | on      |
| Seek preview                         | on      |

Stash shows a setting that was never saved as off, so the ones on by default are written
once when the plugin first loads.

#### How it hooks in

Same approach as inz-lightbox: capture listeners on `window` take mouse and finger gestures
before video.js does, and the `<video>` is placed through CSS variables on the player. The
position is a fraction of the player box, so `translate()` percentages carry it through any
resize. The buttons are plain DOM: inserted into the control bar before
`.vjs-fullscreen-control`, or into a bar of the plugin's own appended to the player, whose
visibility repeats video.js's rules for the control bar. Seeking goes through the video.js
player object (`element.player`), since Stash's transcodes reload the stream from an
offset. It depends on these class names: `VideoPlayer`, `video-js`, `vjs-tech`,
`vjs-control-bar`, `vjs-fullscreen-control`, `vjs-has-started`, `vjs-user-inactive`,
`vjs-playing`, `vjs-menu`, `vjs-modal-dialog`, `vjs-button`, `vjs-big-button-group`. The
scene is recognised by the `/scene/<id>/` part of the stream URL. The sprite's VTT is read
from `/scene/<id>/vtt/thumbs` next to it; it names its image `<hash>_sprite.jpg`, which
Stash serves from `/scene/`, where its own VTT URL (`/scene/<hash>_thumbs.vtt`) puts it.
The preview is a sibling of `vjs-tech` with the same transform.

Orientation: videojs-mobile-ui locks landscape on entering fullscreen and leaves
fullscreen when the phone turns upright. While the plugin holds an orientation in
fullscreen, `screen.orientation.lock` is wrapped so mobile-ui's calls lock that one
instead (the screen never turns there and back), and its `screen.orientation.onchange`
handler is held off. When the screen leaves the held orientation anyway
(`screen.orientation` `change`, `loadstart`, `loadedmetadata`) the lock is set again, and
after `ended`, which mobile-ui answers with an unlock. A lock that would change nothing is
not requested.

#### Requirements

**Stash v0.32.0 or newer.**

## Development

```
npm run check      # type-check sources and tests
npm test           # <plugin>/test: *.test.ts under node:test, test_*.py under unittest
npm run build      # each plugin into <plugin>/dist/<id>/; `npm run build -- inzRecords` for one
npm run package    # zip every dist package and write pages/index.yml
```

CI runs check, test, build and package on every push to master.

Each plugin's UI is one bundle: esbuild starts at `src/index.tsx` (or `.ts`), follows its imports
and wraps the result in an IIFE, so nothing lands on `window` and the plugin yml lists a single
script. React, react-bootstrap and the rest are not dependencies: the code borrows Stash's copies
through `PluginApi` (`react` in devDependencies is only for the tests). The build also compiles
`src/*.scss`, copies `src/*.css`, `*.py` and the yml, writes the manifest's `files` from what
landed in dist, and fails when the manifest and the yml disagree on name, version or
description.

[shared/](shared/) holds what more than one plugin uses; each bundle gets its own copy, so two
plugins built at different times never share state or step on each other's version:

| File | What |
|---|---|
| `stash.ts` | `PluginApi` and its libraries, typed as far as the plugins use them |
| `text.ts` | UI strings through Stash's catalogue, with English defaults per plugin |
| `tree.ts` | finding and editing a … menu in a rendered tree; `safely` around a patch |
| `config.ts` | plugin settings: read, watch, save one value |
| `signal.ts` | module state that components re-render on |
| `storage.ts` | guarded JSON in local/session storage |
| `util.ts` | plain helpers, no Stash or DOM |

Not to be confused with `shared/` of the pc tree, which holds the record format.

Logic worth testing lives in modules that import nothing from Stash (inzRecords `plan.ts`,
`status.ts`, `records.ts`; inzLightbox `geometry.ts`, `settings.ts`; inzVideoplayer `seek.ts`,
`settings.ts`), so the tests import them directly.

`npm run check:graphql` validates every query inzVrGenerate and inzRecords can send against
Stash's real schema — each plugin's oldest supported release and whatever the checkout is on —
including the variables, so a wrong field in `SceneUpdateInput` fails too. It reads the SDL out of
a Stash source checkout, `../../../libs/stash` by default (`../stash` is the CLI, not the sources):

```
STASH_SRC=/path/to/stash npm run check:graphql
```

Without a checkout it reports a skip and exits 0, so it never blocks a build. Worth running after
touching anything in [vrstash.py](inzVrGenerate/src/vrstash.py) — Stash returns HTTP 422 for an
unknown field, which surfaces as a plugin-wide failure rather than a missing value.

[tasks/](tasks/) holds the build plan for inz-vr-generate, and
[tasks/00-reference.md](tasks/00-reference.md) the Stash 0.31.1 internals it is built on — which
patch points really exist, how the two `…` menus are reached, and which encoder parameters have
to be matched.
