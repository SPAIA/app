"""Writes the project page's generated files from the app's habitat data.

    python3 site/build.py            # from the repo root

Reads
    .eval/photos/<media id>     the photo cache `npm run eval:run` fills
    .eval/runs/<MODEL_RUN>.json the model run shown in the habitat timeline
    eval_labels in remote D1    the hand labels, via wrangler (read-only)

and writes, under site/public/spaia-app/:

    img/kraft-pit/MMDD-HHMM.webp  480 x 640, one per Kraft Pit count
    img/hero.webp                 960 x 720, three dates side by side
    img/card.webp                 800 x 600, the same three, for the card on
                                  playstateprojects.com: copy it to
                                  landingpage/src/img/spaia-app.webp
    og.jpg                        1200 x 630 share image
    data.json                     the timeline: features, and per count the
                                  insects counted, the model's reading and
                                  any hand labels

The insect counts are copied by hand from
SPAIA/docs/citizen_science_2026/kraft_pit_vs_pankow_flower_bed.md (per-session
table). The numbers quoted in index.html are also written by hand: check them
against data.json after a rebuild. Needs Pillow with WebP support.
"""

import json
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
PHOTOS = ROOT / ".eval" / "photos"
RUNS = ROOT / ".eval" / "runs"
OUT = ROOT / "site" / "public" / "spaia-app"
IMG = OUT / "img"

# The habitat reading shown in the timeline: DeepSeek 4.1 Flash, majority of
# three runs, scored at 88% presence agreement on the hand-labelled photos.
MODEL_RUN = "deepseek-4-1-flash-1017_majority-of-3_20261201-122155"
MODEL_NAME = "DeepSeek 4.1 Flash, majority of 3 runs"

GROUPS = ["Flies", "Ants", "Bees", "Wasps", "Butterflies", "Grasshoppers", "Beetles", "Spiders", "Bugs", "Other"]

# Kiez Café Kraft Pit (spot 17): the photo taken at the start of each of its
# 20 completed counts, Berlin time, with what that count recorded. Counts are
# in GROUPS order. 14 October has two photos a minute apart; this is the second.
#  key          media id                                minutes weather    °C    counts                          note
KRAFT_PIT = [
    ("0906-1054", "0faa15e2-2e6c-4bc1-b93c-c5e37e21f8bc", 10, "partly cloudy", 16.3, [0, 6, 3, 2, 0, 0, 1, 0, 0, 0], None),
    ("0907-0810", "ac416da1-1557-4bfd-8952-39cee115e9bb", 5, "overcast", 11.6, [3, 0, 1, 2, 0, 0, 1, 0, 0, 1], None),
    ("0910-1544", "3bdc4e83-93d9-4e76-8e74-fb906392465e", 5, "overcast", 18.6, [5, 1, 1, 0, 4, 2, 0, 0, 0, 4], None),
    ("0913-1540", "6f22a48c-cafe-48ad-8b9c-15f118395d82", 5, "overcast", 20.7, [2, 5, 0, 1, 0, 0, 0, 1, 1, 2], None),
    ("0913-1630", "4326aaf1-d846-4d3f-9dd0-07fcdc87a12a", 5, "overcast", 20.3, [1, 5, 1, 3, 1, 0, 1, 1, 1, 2], None),
    ("0914-0802", "980e2422-19a9-41eb-a72b-5e938d44bd08", 5, "overcast", 14.1, [1, 2, 0, 1, 0, 0, 1, 2, 0, 1], None),
    ("0914-1838", "8d0f5513-7dae-44b2-8cf2-9aef4b5714e5", 5, "partly cloudy", 15.4, [1, 2, 0, 0, 1, 0, 1, 0, 0, 1], None),
    ("0915-1525", "39bc6f6f-a7c6-4e48-ba2a-da79d75dfc73", 5, "overcast", 25.1, [10, 11, 0, 0, 1, 4, 1, 1, 0, 2], None),
    ("0916-1812", "6dca41cf-5312-4291-82d8-a324734fb651", 5, "overcast", 18.3, [0, 3, 0, 2, 0, 3, 0, 2, 0, 6], None),
    ("0918-1539", "607fc2ba-3eb8-4743-a3dd-2ac768d4249d", 5, "sunny", 20.2, [5, 4, 0, 0, 0, 2, 0, 0, 0, 3], None),
    ("0919-1705", "611cd117-46ed-4ab5-a611-02e42a8aeb33", 5, "overcast", 19.5, [2, 4, 1, 0, 0, 0, 1, 0, 0, 0], None),
    ("0920-1234", "a31c7aee-fe33-40d8-974c-f4c8dbf38727", 5, "overcast", 19.9, [2, 2, 1, 1, 0, 1, 0, 0, 0, 1], "The observer noted a snail trail."),
    ("0921-1438", "fe651a51-f3f7-4927-b44f-fe3b4ee5873b", 5, "overcast", 17.1, [7, 1, 0, 0, 3, 0, 0, 0, 0, 1], None),
    ("0922-1539", "0b339f8a-b224-4f1f-9ea7-5bd63344fa68", 5, "partly cloudy", 18.1, [6, 2, 3, 0, 1, 1, 0, 0, 0, 1], None),
    ("0923-1428", "ee4d2f1f-e0fe-4ccc-bffe-01bb207bba6a", 5, "overcast", 19.1, [11, 0, 3, 1, 1, 1, 0, 1, 2, 2], None),
    ("0926-1021", "4db4d32a-ff5b-4a12-b0d0-c56aa71863dc", 5, "sunny", 11.4, [5, 0, 0, 2, 2, 0, 1, 0, 0, 4], "Someone had left a plastic barrier on the patch. The observer noted dandelions killed or crushed under it."),
    ("0927-1241", "d04d50d9-7a65-4641-839b-6b5ff72737cf", 5, "sunny", 20.6, [11, 7, 1, 0, 0, 0, 0, 1, 0, 2], None),
    ("0928-1542", "b63abadf-fe74-4d17-b613-dfed6181f10c", 5, "overcast", 23.8, [8, 6, 0, 1, 0, 1, 0, 2, 0, 1], None),
    ("0929-1455", "c346ef27-a5d4-45b7-85b6-7ffbdd5281de", 5, "partly cloudy", 24.5, [7, 3, 4, 1, 1, 0, 0, 0, 0, 1], None),
    ("1014-1356", "a6623f3f-3e2a-4a59-ad43-d34d02a460bc", 5, "overcast", 15.3, [8, 0, 1, 2, 0, 1, 0, 0, 0, 0], None),
]
MEDIA = {key: media for key, media, *_ in KRAFT_PIT}

# The three dates in the hero, card and share image.
TRIPTYCH = ["0906-1054", "0926-1021", "1014-1356"]


# ------------------------------------------------------------------ images

def photo(key: str) -> Image.Image:
    path = PHOTOS / MEDIA[key]
    if not path.exists():
        sys.exit(f"Missing {path}. `npm run eval:run` caches eval photos there.")
    return Image.open(path).convert("RGB")


def cover(im: Image.Image, w: int, h: int) -> Image.Image:
    """Scales to fill w x h and crops the overflow evenly from both sides."""
    scale = max(w / im.width, h / im.height)
    im = im.resize((round(im.width * scale), round(im.height * scale)), Image.LANCZOS)
    left, top = (im.width - w) // 2, (im.height - h) // 2
    return im.crop((left, top, left + w, top + h))


def triptych(w: int, h: int, rule: int = 2) -> Image.Image:
    """Three photos side by side with black rules between them, as in the page's image grids."""
    canvas = Image.new("RGB", (w, h), "black")
    panel = (w - 2 * rule) / 3
    x = 0.0
    for key in TRIPTYCH:
        pw = round(x + panel) - round(x)
        canvas.paste(cover(photo(key), pw, h), (round(x), 0))
        x += panel + rule
    return canvas


def images() -> None:
    (IMG / "kraft-pit").mkdir(parents=True, exist_ok=True)
    for key in MEDIA:
        cover(photo(key), 480, 640).save(IMG / "kraft-pit" / f"{key}.webp", quality=58, method=6)
    triptych(960, 720).save(IMG / "hero.webp", quality=60, method=6)
    triptych(800, 600).save(IMG / "card.webp", quality=50, method=6)
    og = triptych(1200, 630)
    ImageDraw.Draw(og).rectangle((0, 0, 1199, 629), outline="black", width=2)
    og.save(OUT / "og.jpg", quality=76, optimize=True, progressive=True)


# ------------------------------------------------------------------ data

def hand_labels() -> list[dict]:
    """The reviewers' labels on the Kraft Pit photos, read from remote D1."""
    ids = ", ".join(f"'{m}'" for m in MEDIA.values())
    sql = f"SELECT media_id, feature_id, presence, feature_revision FROM eval_labels WHERE media_id IN ({ids})"
    try:
        out = subprocess.run(
            ["npx", "wrangler", "d1", "execute", "bugmeister", "--remote", "--json", "--command", sql],
            cwd=ROOT, capture_output=True, text=True, check=True,
        ).stdout
        return json.loads(out)[0]["results"]
    except (subprocess.CalledProcessError, json.JSONDecodeError, KeyError) as e:
        sys.exit(f"Couldn't read eval_labels from D1 ({e}). Is wrangler logged in?")


def data() -> None:
    run = json.loads((RUNS / f"{MODEL_RUN}.json").read_text())
    features = json.loads(run["run"]["taxonomy_snapshot"])
    revision = {f["id"]: f["revision"] for f in features}
    readings = {p["media_id"]: json.loads(p["parsed"]) for p in run["predictions"] if p["parsed"]}

    labels: dict[str, dict[str, str]] = {}
    for l in hand_labels():
        # A label made under another wording of the feature answered a different question.
        if l["feature_revision"] == revision.get(l["feature_id"]):
            labels.setdefault(l["media_id"], {})[l["feature_id"]] = l["presence"]

    counts = []
    for key, media, minutes, weather, temp, groups, note in KRAFT_PIT:
        reading = readings[media]["features"]
        counts.append({
            "key": key,
            "date": f"2026-{key[:2]}-{key[2:4]}",
            "time": f"{key[5:7]}:{key[7:9]}",
            "minutes": minutes,
            "weather": weather,
            "temp": temp,
            "groups": groups,
            "note": note,
            "scene": readings[media]["scene"],
            "model": {f: [r["presence"], r.get("condition"), r.get("evidence")] for f, r in reading.items()},
            "labels": labels.get(media),
        })

    out = {
        "model": MODEL_NAME,
        "groups": GROUPS,
        "features": [{"id": f["id"], "label": f["label"], "group": f["group_name"], "definition": f["definition"]} for f in features],
        "counts": counts,
    }
    (OUT / "data.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    labelled = sum(1 for c in counts if c["labels"])
    print(f"data.json: {len(counts)} counts, {labelled} with hand labels")


if __name__ == "__main__":
    images()
    data()
    print(f"Wrote images and data under {OUT}")
