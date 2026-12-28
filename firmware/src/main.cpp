// SPAIA observation station.
//
// Button (or bench sensor) starts an observation: a session is opened on the
// SPAIA server, a photo of the spot is taken and uploaded, and the mic listens
// for the observer naming what they see ("two bumblebees"). The server turns
// speech into counted sightings; the e-paper shows the time and the tally.
// Ending the session closes it on the server.
// One photo a day is also taken to the SD card, whatever else is happening.

#include <Arduino.h>
#include <Preferences.h>
#include "api.h"
#include "camera.h"
#include "config.h"
#include "display.h"
#include "session.h"
#include "sightings.h"
#include "storage.h"
#include "trigger.h"
#include "voice.h"

static constexpr uint32_t HEARTBEAT_MS = 30000;    // keeps the server's "last active" fresh
static constexpr uint32_t MIN_REDRAW_MS = 4000;    // e-paper is slow; don't thrash it
static constexpr uint32_t DAILY_RETRY_MS = 600000;

static Trigger trigger;
static Preferences prefs;

static bool observing = false;
static SessionSnapshot session;
static uint32_t startMs = 0;
static uint32_t lastHeartbeat = 0;

static Detection detections[MAX_DETECTIONS];
static int detectionCount = 0;
static uint32_t drawnSightings = 0;
static uint32_t drawnHeard = 0;
static constexpr uint32_t HEARD_SHOWN_MS = 20000;  // how long the last phrase stays in the footer

static char idleNote[40] = "";
static int lastDailyYmd = 0;
static uint32_t nextDailyCheck = 0;

static bool dirty = true;
static uint32_t lastDraw = 0;
static uint32_t drawnMinute = 0;
static bool drawnWifi = false;
static PhotoState drawnPhoto = PhotoState::None;

// ---- ids -----------------------------------------------------------------

static void makeToken(char* out) {
  uint8_t b[16];
  esp_fill_random(b, sizeof b);
  for (int i = 0; i < 16; i++) snprintf(out + i * 2, 3, "%02x", b[i]);
}

// ---- display -------------------------------------------------------------

static uint32_t elapsedMin() { return (millis() - startMs) / 60000; }

static void render(bool full) {
  char footer[112] = "";
  char heardText[96];
  uint32_t heardAge = 0;
  if (observing && netHeard(heardText, sizeof heardText, &heardAge) && heardAge < HEARD_SHOWN_MS) {
    snprintf(footer, sizeof footer, "Heard: %s", heardText);
  } else if (observing) {
    char spot[48];
    switch (netPhotoState()) {
      case PhotoState::Pending: strlcpy(footer, "Sending photo...", sizeof footer); break;
      case PhotoState::Sent:
        if (netSpotName(spot, sizeof spot)) snprintf(footer, sizeof footer, "Photo sent: %s", spot);
        else strlcpy(footer, "Photo sent", sizeof footer);
        break;
      case PhotoState::Failed:
        strlcpy(footer, storageReady() ? "Photo saved, not sent" : "Photo not sent", sizeof footer);
        break;
      default: break;
    }
  } else if (idleNote[0]) {
    strlcpy(footer, idleNote, sizeof footer);
  } else if (!storageReady()) {
    strlcpy(footer, "No SD card: photos not kept", sizeof footer);
  }

  UiModel m{};
  m.observing = observing;
  m.elapsedMin = observing ? elapsedMin() : 0;
  m.prompt = TRIGGER_MODE == TRIGGER_HOLD ? "Sit down to observe" : "Press to observe";
  m.footer = footer;
  m.wifi = netWifiUp();
  m.mic = voiceActive();
  m.det = detections;
  m.detCount = detectionCount;
  displayRender(m, full);

  dirty = false;
  lastDraw = millis();
  drawnMinute = m.elapsedMin;
  drawnWifi = m.wifi;
  drawnPhoto = netPhotoState();
  drawnSightings = sightingsVersion();
  drawnHeard = netHeardVersion();
}

// Redraws when something on screen is stale, at most every MIN_REDRAW_MS.
static void refreshDisplay() {
  if (netWifiUp() != drawnWifi || netPhotoState() != drawnPhoto) dirty = true;
  if (observing && sightingsVersion() != drawnSightings) {
    detectionCount = sightingsTotals(session.id, detections, MAX_DETECTIONS);
    dirty = true;
  }
  if (observing && netHeardVersion() != drawnHeard) dirty = true;
  if (observing && elapsedMin() != drawnMinute) dirty = true;
  if (dirty && millis() - lastDraw >= MIN_REDRAW_MS) render(false);
}

// ---- photos --------------------------------------------------------------

// Takes a photo and saves it to the SD card. On success the caller owns *buf.
static bool takePhoto(const char* tag, uint8_t** buf, size_t* len) {
  if (!cameraCapture(buf, len)) return false;
  storageSavePhoto(*buf, *len, tag);
  return true;
}

static void maybeDailyPhoto() {
  if (observing || !storageReady() || !netClockSet()) return;
  if ((int32_t)(millis() - nextDailyCheck) < 0) return;
  nextDailyCheck = millis() + 10000;

  struct tm t;
  time_t now = time(nullptr);
  localtime_r(&now, &t);
  if (t.tm_hour < DAILY_PHOTO_HOUR) return;
  int ymd = (t.tm_year + 1900) * 10000 + (t.tm_mon + 1) * 100 + t.tm_mday;
  if (ymd == lastDailyYmd) return;

  uint8_t* jpg = nullptr;
  size_t len = 0;
  if (!takePhoto("daily", &jpg, &len)) {
    nextDailyCheck = millis() + DAILY_RETRY_MS;
    return;
  }
  free(jpg);
  lastDailyYmd = ymd;
  prefs.putInt("daily", ymd);
  snprintf(idleNote, sizeof idleNote, "Daily photo %02d:%02d", t.tm_hour, t.tm_min);
  dirty = true;
}

// ---- session -------------------------------------------------------------

static void pushSync(bool complete) {
  session.complete = complete;
  session.durationMin = complete ? max<uint32_t>(1, (millis() - startMs + 59999) / 60000) : MAX_SESSION_MIN;
  netSyncSession(session);
  session.revision++;
  lastHeartbeat = millis();
}

static void startSession() {
  memset(&session, 0, sizeof session);
  makeUuid(session.id);
  makeToken(session.writeToken);
  session.startedAt = netClockSet() ? time(nullptr) : 0;
  startMs = millis();
  observing = true;
  detectionCount = 0;
  netResetPhotoState();
  idleNote[0] = 0;
  Serial.printf("session: start %s\n", session.id);

  sightingsBegin(session.id);
  pushSync(false);
  voiceStart(session);  // before the photo, so nothing said straight after the press is lost
  render(true);         // show it started before the slow bit

  uint8_t* jpg = nullptr;
  size_t len = 0;
  if (takePhoto("session", &jpg, &len)) {
    netUploadSessionPhoto(session.id, jpg, len);  // takes ownership of jpg
  } else {
    drawnPhoto = PhotoState::None;
  }
  dirty = true;
}

static void stopSession() {
  uint32_t mins = max<uint32_t>(1, (millis() - startMs + 59999) / 60000);
  voiceStop();  // sends the last phrase; the final sync waits for it to be named
  pushSync(true);
  observing = false;
  Serial.printf("session: stop %s after %lu min\n", session.id, (unsigned long)mins);
  snprintf(idleNote, sizeof idleNote, "Saved: %lu min session", (unsigned long)mins);
  render(true);
}

// ---- bench helpers over USB serial ---------------------------------------
//   start | stop | photo | mic   (mic = print the mic level and speech threshold, for tuning)

static void handleSerial() {
  static char line[48];
  static size_t n = 0;
  while (Serial.available()) {
    char c = Serial.read();
    if (c != '\n' && c != '\r') {
      if (n < sizeof line - 1) line[n++] = c;
      continue;
    }
    line[n] = 0;
    n = 0;
    if (!strcmp(line, "start") && !observing) startSession();
    else if (!strcmp(line, "stop") && observing) stopSession();
    else if (!strcmp(line, "busy")) displayWatchBusy(20);
    else if (!strcmp(line, "photo")) {
      uint8_t* jpg = nullptr;
      size_t len = 0;
      if (takePhoto("test", &jpg, &len)) free(jpg);
    } else if (!strcmp(line, "mic")) {
      static bool on = false;
      voiceDebug(on = !on);
    }
  }
}

// ---- Arduino -------------------------------------------------------------

void setup() {
  Serial.begin(115200);
  displayProbe();
  displayBegin();
  displayMessage("SPAIA", "Starting...");

  storageBegin();
  prefs.begin("spaia");
  lastDailyYmd = prefs.getInt("daily", 0);
  sightingsInit();
  netBegin();
  voiceBegin();
  trigger.begin(PIN_TRIGGER, TRIGGER_MODE, HOLD_RELEASE_GRACE_S * 1000UL);

  render(true);
}

void loop() {
  switch (trigger.poll(observing)) {
    case TriggerEvent::Start:
      if (!observing) startSession();
      break;
    case TriggerEvent::Stop:
      if (observing) stopSession();
      break;
    default: break;
  }

  if (observing) {
    // The clock usually arrives after a session has started: back-date the start.
    if (session.startedAt == 0 && netClockSet()) session.startedAt = time(nullptr) - (millis() - startMs) / 1000;
    if (millis() - startMs >= MAX_SESSION_MIN * 60000UL) stopSession();
    else if (millis() - lastHeartbeat >= HEARTBEAT_MS) pushSync(false);
  }

  maybeDailyPhoto();
  handleSerial();
  refreshDisplay();
  delay(10);
}
