# Say what you see

A small public experiment: how much of a spoken insect name survives speech recognition and name
matching, and does telling the software which insects live nearby help or hurt?

People choose English, German or Dutch, name five insects from photos, and read five names aloud.
They get a result card to share. The home page shows one insect for everyone who has taken part.

It's a separate app with its own Worker, database and audio bucket. The speech settings, prompt,
name matching and AI client are imported from the SPAIA app (`../../src/lib`), because those are
what we're testing. **Don't deploy a change to them here while the experiment is open**, or people
will have been scored by different software.

## Run it

```bash
npm install
npm run setup        # creates the local database
npm run dev          # http://localhost:8790
```

`.dev.vars` needs `VERDA_INFERENCE_BASE_URL`, `VERDA_INFERENCE_API_KEY` (as in the app's) and an
`ADMIN_KEY` of your choice. Speech recognition runs on Cloudflare even in local dev, so it's billed.

- `/?test` tries it out without being counted or scored. `?lang=de` opens it in German.
- `/admin` is for listening, scoring and the comparison table. Tick "Test runs" to see those.
- `npm test` and `npm run check` before a deploy.

A phone needs https for its microphone, so test on one after deploying, with `/?test`.

## What gets compared

Every recording goes through each version in `worker/variants.ts`: Whisper with no hint, with the
app's hint and with a Berlin hint; each hint with and without the list of 200 Berlin species in the
matching step; and Nova-3, a different speech model. Nova-3 only takes a vocabulary in English.

People see the result of what the app does today. The other versions run when you press "Run
comparisons" on `/admin`, one recording at a time to stay inside Verda's rate limit.

- **Names read aloud** are scored automatically. The five were chosen for which vocabularies cover
  them; the table is in `data/items.ts`.
- **Photo answers** need a listener to write down what was said. Every version is then scored
  against the animal those words name. The photo and the software's answer stay hidden until you've saved yours.

Records are kept, broader (right but less exact), too exact, wrong or missing. The app's hint and
matching rules were tuned on names including *Osmia cornuta*, so that name flatters it.

## The Berlin list

`npm run vocab` rebuilds `data/berlin.json` from iNaturalist: the 20 most recorded species within
25 km in each of ten groups, and a hint per language that fits Whisper's 223-token limit. `npm run
items` fetches the photos and looks up the taxa. Don't rerun either while the experiment is open.

## Deploy

Live since 29 December 2026 at https://say-what-you-see.playstate.workers.dev and
https://voice.spaia.earth. The second shows the spaia.earth cookie pop-up (Cloudflare Zaraz) until a
configuration rule on that domain turns Zaraz off for `voice.spaia.earth`. The page can't opt out itself:
Cloudflare rewrites its content security policy, both header and meta tag.

```bash
npx wrangler d1 migrations apply DB --remote   # only if there's a new migration
npm run build && npx wrangler deploy
```

The Worker's secrets are `VERDA_INFERENCE_BASE_URL`, `VERDA_INFERENCE_API_KEY` and `ADMIN_KEY`
(`npx wrangler secret put <name>`).

## Privacy

No names, emails, IP addresses or locations are stored. Recordings are deleted after 90 days by a
nightly job; transcripts stay. People can delete everything from their result page. If someone
writes in later with their code, it's the start of their run id:

```bash
npx wrangler d1 execute DB --remote --command "SELECT id FROM runs WHERE id LIKE '<code>%'"
```

Delete that run's files under `<run id>/` in the bucket, then its rows in `results`, `answers` and
`runs`. This repo is public: never commit recordings, transcripts or exports.

If the wording of the consent changes, change `CONSENT_VERSION` in `worker/index.ts` too.
