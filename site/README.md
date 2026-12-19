# Project page

The write-up at **playstateprojects.com/spaia-app**: the experiments run in this app, kept as a
log. It's a static page served by a Cloudflare Worker with no script, only assets, the same
setup as `/beyond-the-picture-plane`. The route in `wrangler.jsonc` covers just `/spaia-app*`,
so the rest of playstateprojects.com stays with the landing page Worker.

```
site/
  build.py              writes the generated files below from the app's data
  wrangler.jsonc        Worker name, route, assets folder
  public/
    _headers            cache headers for images and fonts
    _redirects          / -> /spaia-app/ (only reached on workers.dev)
    spaia-app/
      index.html        the page                                     hand-written
      style.css         the homepage's look                        hand-written
      app.js            the bar chart readout and habitat timeline  hand-written
      fonts/            Inter Tight, IBM Plex Mono (OFL)             copied once, committed
      data.json         habitat timeline: counts, model reading, hand labels   generated
      img/              Kraft Pit photos, hero, card                 generated
      og.jpg            1200x630 share image                         generated
```

Generated files are committed, because their sources (`.eval/`, remote D1) aren't.

## Edit, preview, deploy

```bash
cd site
npm install                 # once: installs wrangler
npm run dev                 # http://localhost:8787/spaia-app/
npm run deploy              # wrangler deploy: publishes to the route
```

Text changes go straight into `index.html`.

## Adding to an experiment

Each experiment is a `<section class="chapter">` with an id, a row in the ledger table near the
top, and an `<ol class="log">` at its end. When a result changes:

1. Add a dated `<li>` at the top of that experiment's log. Don't rewrite old entries.
2. Update the ledger row's status and "Last entry" date, and the byline under the headline.
3. Change the text and numbers in the section if the new result replaces them.

A new experiment takes the next number: a ledger row, a card in the grid under the hero if
it's a main one, and its own section.

## When the data changes

```bash
python3 site/build.py      # from the repo root
```

It reads the Kraft Pit photos from `.eval/photos/` (cached by `npm run eval:run`), the model
run named in `MODEL_RUN` from `.eval/runs/`, and the hand labels from remote D1 with a
read-only `wrangler d1 execute`. The Kraft Pit's insect counts are typed into `build.py` from
`SPAIA/docs/citizen_science_2026/kraft_pit_vs_pankow_flower_bed.md`.

The numbers in `index.html` are written by hand: the bar chart, the model table and the stats.
Check them against their sources after a rebuild. The model table comes from scoring each run
in `.eval/runs/` against `eval_labels` with `scoreRun` from `src/lib/habitatEvalScore.ts`, the
same scorecard `npm run eval:run` prints.

`img/card.webp` is the card on the playstateprojects.com home page. Copy it to
`landingpage/src/img/spaia-app.webp` when it changes.

## Before publishing

The photos come from counts in the app. Check new ones by eye: ground and plants only, no
people, faces, number plates or house numbers. Quote voice transcripts only from the team's
own test recordings, never from volunteers'.
