# SPAIA observation station

Firmware for a XIAO ESP32S3 Sense with a Waveshare 2.9" e-paper and one push button.

- **Press the button**: opens an observation on the SPAIA app (the same sessions the web app makes), takes a photo of the spot and uploads it, and starts listening. Say what you see ("two bumblebees", "a hoverfly") and it is counted. The e-paper shows the elapsed time, the tally and the last thing heard.
- **Press again** (or, in hold mode, let go): closes the observation.
- **Daily**: one photo a day, saved to the SD card, whatever else is going on.

## Wiring

The e-paper gets its own SPI bus on D0–D5 so it never competes with the SD card (D8–D10, on the Sense expansion board).

| E-paper pin | Wire colour in the photo | XIAO pin |
|---|---|---|
| 3.3V | red | 3V3 |
| GND | black | GND |
| DIN | blue | D5 |
| CLK | yellow | D4 |
| CS | orange | D3 |
| DC | green | D2 |
| RST | white | D1 |
| BUSY | purple | D0 |
| Button, one leg | | D6 |
| Button, other leg | | GND |

- The colours are the standard Waveshare cable. Check them against the pin labels at the connector before powering up.
- Set the **BS** switch on the display board to **0** (4-line SPI), since DC is wired.
- The XIAO has one GND pin on its headers. Use a breadboard (or a spare GND pad) to share it between the display and the button.
- The button needs no resistor: the pin uses its internal pull-up and reads LOW when pressed.

## Set up

```sh
cd firmware
cp include/config.example.h include/config.h   # gitignored; holds your Wi-Fi password
# edit include/config.h: Wi-Fi, SPOT_ID, API_BASE
pio run -t upload
pio device monitor
```

`SPOT_ID` is a row in the app's `spots` table. The station never creates spots; the photo route names a new one from the first photo.

## Config worth knowing (`include/config.h`)

| Setting | Meaning |
|---|---|
| `TRIGGER_MODE` | `TRIGGER_TOGGLE` press / press. `TRIGGER_HOLD` runs while the input is held. This is the one for a bench: wire a seat switch where the button goes. |
| `HOLD_RELEASE_GRACE_S` | Hold mode only: how long the input must be released before the session ends, so fidgeting doesn't end it. |
| `VOICE_ENABLED`, `VOICE_LANGUAGE` | Voice counting on/off, and the locale passed to speech-to-text (the app tunes its vocabulary hint per locale). |
| `MIC_GAIN`, `VAD_*` | Mic sensitivity and speech detection; see Voice counting. |
| `MAX_SESSION_MIN` | A session ends itself after this long. |
| `DAILY_PHOTO_HOUR` | Daily photo is taken at the first chance after this local hour. |
| `EPD_DRIVER` | Display driver. If the screen stays blank or garbled, try `GxEPD2_290_T94`, `GxEPD2_290_BS`, then `GxEPD2_290` (V1). On boot the serial monitor prints an `epd probe` line that says whether the BUSY wire and panel power look right. |
| `CAMERA_VFLIP`, `CAMERA_HFLIP` | If the photo is upside down or mirrored. |

## How it talks to the app

Uses existing routes only, no server changes:

- `PUT /api/sessions/:id` opens the session (`in_progress`), repeats every 30 s as a heartbeat, and closes it (`complete`). A failed completion is retried every 30 s for about 50 minutes.
- `POST /api/voice/utterances` uploads each spoken phrase; it authorizes with the session id and write token, like the app.
- `POST /api/sessions/:id/photo` uploads the start-of-session photo. The route answers only after its vision model has run, so allow up to a minute. The spot name it returns shows on the screen.

Sessions arrive anonymous (the device holds each session's write token) and are claimable by email like any other anonymous session. Every request sends an `Origin` header equal to `API_BASE`, because SvelteKit rejects form POSTs without one.

## Voice counting

The Sense board's mic (GPIO41/42, wired on the board, nothing to connect) is on only while a session runs.

1. A simple loudness-based speech detector cuts the sound into phrases. It is not the app's Silero model, and it has no turn-detection model: a phrase ends after `VAD_END_SILENCE_MS` of quiet. A name split by a pause ("Bombus ... terrestris") is stitched back together by the server.
2. Each phrase goes to `POST /api/voice/utterances` as a 16 kHz mono WAV. The server transcribes it, names the animals and returns the sightings.
3. The device adds them to the session (the same one-animal-per-count rule as the app, including "completes previous") and sends them with each sync. Totals show on the screen.
4. When a session ends, the final sync waits for recordings still being named, so the last words count.

Every recording is also kept on the server for review (the voice admin page) and, with `VOICE_SAVE_SD 1`, on the SD card under `/voice/`.

**Tuning is expected.** The thresholds are starting guesses; they have not been tried on a real mic yet. With a session running, send `mic` over serial: it prints the level, the background level and the speech threshold twice a second. Talk at your normal distance and adjust `MIC_GAIN` and `VAD_MIN_RMS` so speech clears the threshold and the quiet doesn't. Then listen to the WAVs on the SD card.

**Privacy.** This puts a microphone in a place, which matters most for the bench. Recordings are of whoever is speaking, and the app stores audio and transcripts. `consentedAt` is stamped from the session start, because the device has nobody to ask. For a station other people use, put a notice on it and settle consent and retention before leaving it running. The "Mic on" marker on the screen is there for the same reason.

If the server is slow to name a phrase (over about 15 s) it answers without sightings; the words are stored but not counted.

## Testing without the button

Over the serial monitor: `start`, `stop`, `photo` (saves a test shot to the SD card), and `mic` (toggles the mic level printout).

## Not done yet

- **Counting is voice only.** Nothing identifies insects from the camera. That would need photos sent to a model on the server.
- **Daily photos only reach the SD card.** The app has no unauthenticated, session-less photo route; `/api/media` needs a signed-in user, and `/api/device/readings` takes no photos. Uploading them needs a small new route using the `DEVICE_API_KEY` bearer that the readings route already uses.
- **No deep sleep.** The button is on D6 (GPIO43), which can't wake the chip. For battery use, move it to an RTC-capable pin (D0–D5) and give up one display pin by sharing the SD bus.
