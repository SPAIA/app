// Copy this file to config.h (gitignored) and fill it in.
#pragma once

// ---- Network -------------------------------------------------------------
#define WIFI_SSID "your-wifi"
#define WIFI_PASSWORD "your-password"

// The SPAIA app, no trailing slash. Sessions and photos are sent here.
#define API_BASE "https://app.spaia.earth"

// Which spot (a row in the app's `spots` table) this station sits at.
#define SPOT_ID 1

// Shown in the session notes so station sessions are easy to tell apart.
#define DEVICE_ID "station-1"

// POSIX timezone string; the daily photo is taken by local time.
#define TZ_POSIX "GMT0BST,M3.5.0/1,M10.5.0"

// ---- Trigger -------------------------------------------------------------
// TRIGGER_TOGGLE: press to start, press again to stop.
// TRIGGER_HOLD:   the session runs while the input is held (a button, or later a
//                 bench seat sensor). Stops HOLD_RELEASE_GRACE_S after release,
//                 so someone shifting on a bench doesn't end it.
#define TRIGGER_MODE TRIGGER_TOGGLE
#define HOLD_RELEASE_GRACE_S 5

// Sessions end by themselves after this long. The server also uses it as the
// planned length while a session is open.
#define MAX_SESSION_MIN 60

// ---- Photos --------------------------------------------------------------
// One photo a day, taken at the first chance after this local hour (0-23).
#define DAILY_PHOTO_HOUR 12

// Flip if the picture comes out upside down or mirrored.
#define CAMERA_VFLIP 0
#define CAMERA_HFLIP 0

// ---- Voice ---------------------------------------------------------------
// While a session runs, the mic listens for the observer naming what they see
// ("two bumblebees") and the server turns it into counted sightings. The mic is
// off between sessions and the screen shows "Mic on" while it listens.
// Setting this to 1 is you consenting, as the owner, to recordings being sent
// to the SPAIA service. See the README before putting a station where other
// people will use it.
#define VOICE_ENABLED 1
#define VOICE_LANGUAGE "en"      // the app's locale, e.g. "en" or "de"
#define MIC_GAIN 4               // software gain; raise it if "pio device monitor" -> `mic` shows low levels
#define VAD_SPEECH_RATIO 3.0f    // speech = this much louder than the background...
#define VAD_MIN_RMS 250          // ...and at least this loud
#define VAD_MIN_SPEECH_MS 240    // shorter bursts are ignored (clicks, wind)
#define VAD_END_SILENCE_MS 1200  // a pause this long ends a phrase
#define VOICE_SAVE_SD 1          // keep a copy of every recording on the SD card (for tuning)

// ---- Display -------------------------------------------------------------
// If the screen stays blank or garbled, try another 2.9" b/w driver:
//   GxEPD2_290_T94_V2  Waveshare 2.9" V2 (SSD1680)   <- the module with the BS switch
//   GxEPD2_290_T94     GDEM029T94 / some clones (SSD1680)
//   GxEPD2_290_BS      DEPG0290BS (LILYGO boards)
//   GxEPD2_290         Waveshare 2.9" V1 (IL3820)
#define EPD_DRIVER GxEPD2_290_T94_V2

// ---- Pins (XIAO ESP32S3 header labels) ------------------------------------
// E-paper has its own SPI bus so it never fights the SD card on D8-D10.
#define PIN_EPD_BUSY D0
#define PIN_EPD_RST  D1
#define PIN_EPD_DC   D2
#define PIN_EPD_CS   D3
#define PIN_EPD_CLK  D4
#define PIN_EPD_DIN  D5

// Button between this pin and GND (internal pull-up). D6 is GPIO43.
#define PIN_TRIGGER D6
