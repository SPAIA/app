#include "api.h"
#include "config.h"
#include "sightings.h"
#include "storage.h"
#include "voice.h"
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include <WiFi.h>
#include <atomic>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/semphr.h>
#include <freertos/task.h>

enum class JobType { Sync, Photo };

struct Job {
  JobType type;
  SessionSnapshot snap;  // Sync
  char sessionId[37];    // Photo
  uint8_t* jpg;          // Photo, owned
  size_t len;
};

struct VoiceJob {
  SessionSnapshot snap;  // which session, and its write token
  VoiceMeta meta;
  uint8_t* wav;          // owned
  size_t len;
};

struct PendingComplete {
  bool used;
  SessionSnapshot snap;
  uint32_t nextAt;
  uint16_t attempts;
};

static QueueHandle_t queue;       // syncs and photos
static QueueHandle_t voiceQueue;  // recordings
static std::atomic<int> voicePending{0};  // recordings queued or being sent
static SemaphoreHandle_t lock;    // guards the shared status below
static PhotoState photoState = PhotoState::None;
static char spotName[48] = "";
static char heard[96] = "";
static uint32_t heardAt = 0;
static uint32_t heardVer = 0;
static PendingComplete pending[4];

static constexpr uint32_t RETRY_EVERY_MS = 30000;
static constexpr uint16_t MAX_RETRIES = 100;  // ~50 minutes
static constexpr uint32_t VOICE_DRAIN_WAIT_MS = 90000;

bool netWifiUp() { return WiFi.status() == WL_CONNECTED; }
bool netClockSet() { return clockIsSet(); }

static void setPhotoState(PhotoState s) {
  xSemaphoreTake(lock, portMAX_DELAY);
  photoState = s;
  xSemaphoreGive(lock);
}

PhotoState netPhotoState() {
  xSemaphoreTake(lock, portMAX_DELAY);
  PhotoState s = photoState;
  xSemaphoreGive(lock);
  return s;
}

void netResetPhotoState() {
  xSemaphoreTake(lock, portMAX_DELAY);
  photoState = PhotoState::None;
  spotName[0] = 0;
  heard[0] = 0;
  xSemaphoreGive(lock);
}

bool netSpotName(char* out, size_t n) {
  xSemaphoreTake(lock, portMAX_DELAY);
  strlcpy(out, spotName, n);
  bool known = spotName[0] != 0;
  xSemaphoreGive(lock);
  return known;
}

bool netHeard(char* out, size_t n, uint32_t* ageMs) {
  xSemaphoreTake(lock, portMAX_DELAY);
  strlcpy(out, heard, n);
  *ageMs = millis() - heardAt;
  bool any = heard[0] != 0;
  xSemaphoreGive(lock);
  return any;
}

uint32_t netHeardVersion() { return heardVer; }

static bool ensureWifi(uint32_t timeoutMs) {
  if (netWifiUp()) return true;
  WiFi.reconnect();
  uint32_t start = millis();
  while (!netWifiUp() && millis() - start < timeoutMs) vTaskDelay(pdMS_TO_TICKS(250));
  return netWifiUp();
}

// One HTTPS request. Returns the status code (<= 0 on a transport error).
// The Origin header is required: SvelteKit rejects form-type POSTs without it.
static int request(const char* method, const String& path, const char* contentType, const uint8_t* body, size_t len,
                   String* response) {
  NetworkClientSecure client;
  client.useBuiltinCACertBundle();
  HTTPClient http;
  http.setTimeout(45000);  // the photo route waits on a vision model before it answers
  if (!http.begin(client, String(API_BASE) + path)) return -1;
  http.addHeader("Content-Type", contentType);
  http.addHeader("Origin", API_BASE);
  int code = http.sendRequest(method, const_cast<uint8_t*>(body), len);
  if (response && code > 0) *response = http.getString();
  http.end();
  return code;
}

// multipart/form-data with `head` (the text fields and the file part's headers), the file, then the closing boundary.
static int postMultipart(const String& path, const char* boundary, const String& head, const uint8_t* file,
                         size_t fileLen, String* response) {
  char tail[48];
  int tailLen = snprintf(tail, sizeof tail, "\r\n--%s--\r\n", boundary);
  size_t total = head.length() + fileLen + tailLen;
  uint8_t* body = (uint8_t*)ps_malloc(total);
  if (!body) return -1;
  memcpy(body, head.c_str(), head.length());
  memcpy(body + head.length(), file, fileLen);
  memcpy(body + head.length() + fileLen, tail, tailLen);

  char contentType[64];
  snprintf(contentType, sizeof contentType, "multipart/form-data; boundary=%s", boundary);
  int code = request("POST", path, contentType, body, total, response);
  free(body);
  return code;
}

static void newBoundary(char* out, size_t n) { snprintf(out, n, "----spaia%08lx", (unsigned long)esp_random()); }

// ---- session sync --------------------------------------------------------

// false = couldn't send (retry later). A session whose sightings list has been
// evicted is skipped (reported as done): sending it would wipe them on the server.
static bool doSync(const SessionSnapshot& s) {
  JsonDocument d;
  d["id"] = s.id;
  d["writeToken"] = s.writeToken;
  d["revision"] = s.revision;
  d["spaceId"] = nullptr;
  d["spotId"] = SPOT_ID;
  d["lat"] = nullptr;
  d["lng"] = nullptr;
  if (s.startedAt > 0) {
    char iso[32];
    isoUtcMs((int64_t)s.startedAt * 1000, iso, sizeof iso);
    d["startedAt"] = iso;
  } else {
    d["startedAt"] = nullptr;
  }
  d["durationMinutes"] = s.durationMin;
  d["weather"] = nullptr;
  d["weatherObservationId"] = nullptr;
  d["condition"] = nullptr;
  d["notes"] = "Recorded by observation station " DEVICE_ID;
  d["windObserved"] = nullptr;
  d["focalArea"] = nullptr;
  d["clockOffsetMs"] = 0;
  d["creatures"].to<JsonArray>();
  d["status"] = s.complete ? "complete" : "in_progress";

  String body;
  serializeJson(d, body);
  // The sightings go in by hand: a few hundred of them would cost ArduinoJson far more heap than the text does.
  body.remove(body.length() - 1);  // the closing brace
  body += ",\"sightings\":[";
  if (!sightingsAppendJson(s.id, body)) {
    Serial.printf("net: no sightings list for %s, not syncing\n", s.id);
    return true;
  }
  body += "]}";

  int code = request("PUT", String("/api/sessions/") + s.id, "application/json", (const uint8_t*)body.c_str(),
                     body.length(), nullptr);
  Serial.printf("net: sync %s rev %u %s -> %d\n", s.id, (unsigned)s.revision, s.complete ? "complete" : "open", code);
  return code == 200;
}

static bool doPhoto(const char* sessionId, const uint8_t* jpg, size_t len) {
  char boundary[32];
  newBoundary(boundary, sizeof boundary);
  String head = String("--") + boundary + "\r\nContent-Disposition: form-data; name=\"spot_id\"\r\n\r\n" + SPOT_ID +
                "\r\n--" + boundary +
                "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"photo.jpg\"\r\n"
                "Content-Type: image/jpeg\r\n\r\n";

  String response;
  int code = postMultipart(String("/api/sessions/") + sessionId + "/photo", boundary, head, jpg, len, &response);
  Serial.printf("net: photo %u bytes -> %d\n", (unsigned)len, code);
  if (code != 200) return false;

  JsonDocument filter;
  filter["spot"]["name"] = true;
  JsonDocument doc;
  if (!deserializeJson(doc, response, DeserializationOption::Filter(filter))) {
    const char* name = doc["spot"]["name"] | "";
    xSemaphoreTake(lock, portMAX_DELAY);
    strlcpy(spotName, name, sizeof spotName);
    xSemaphoreGive(lock);
  }
  return true;
}

static void rememberComplete(const SessionSnapshot& s) {
  PendingComplete* slot = nullptr;
  for (auto& p : pending) {
    if (p.used && strcmp(p.snap.id, s.id) == 0) slot = &p;
  }
  for (auto& p : pending) {
    if (!slot && !p.used) slot = &p;
  }
  if (!slot) slot = &pending[0];  // all busy: overwrite the oldest slot
  *slot = {true, s, millis() + RETRY_EVERY_MS, 1};
}

static void handle(Job& job) {
  if (job.type == JobType::Sync) {
    // The last words of a session are still being transcribed when it ends;
    // their sightings must be in the list before it is closed on the server.
    if (job.snap.complete) {
      uint32_t start = millis();
      while (voicePending > 0 && millis() - start < VOICE_DRAIN_WAIT_MS) vTaskDelay(pdMS_TO_TICKS(200));
    }
    if (ensureWifi(15000) && doSync(job.snap)) return;
    if (job.snap.complete) rememberComplete(job.snap);
    return;
  }

  bool ok = false;
  if (ensureWifi(15000)) {
    for (int attempt = 0; attempt < 2 && !ok; attempt++) ok = doPhoto(job.sessionId, job.jpg, job.len);
  }
  free(job.jpg);
  setPhotoState(ok ? PhotoState::Sent : PhotoState::Failed);
}

static void retryPending() {
  for (auto& p : pending) {
    if (!p.used || (int32_t)(millis() - p.nextAt) < 0) continue;
    if (netWifiUp() && doSync(p.snap)) {
      p.used = false;
    } else if (++p.attempts >= MAX_RETRIES) {
      Serial.printf("net: giving up on session %s\n", p.snap.id);
      p.used = false;
    } else {
      p.nextAt = millis() + RETRY_EVERY_MS;
    }
  }
}

static void netTask(void*) {
  for (;;) {
    Job job;
    if (xQueueReceive(queue, &job, pdMS_TO_TICKS(5000)) == pdTRUE) handle(job);
    retryPending();
  }
}

// ---- voice ---------------------------------------------------------------

static void appendUtteranceMeta(String& out, const VoiceJob& j) {
  JsonDocument d;
  d["id"] = j.meta.id;
  d["sessionId"] = j.snap.id;
  d["writeToken"] = j.snap.writeToken;
  d["audioStartedAt"] = j.meta.audioStartedAt;
  d["speechStartedAt"] = j.meta.speechStartedAt;
  d["speechEndedAt"] = j.meta.speechEndedAt;
  d["closedAt"] = j.meta.closedAt;
  d["closeReason"] = j.meta.closeReason;
  d["turnChecks"].to<JsonArray>();  // the app asks a model whether the speaker has finished; the device only waits out a pause
  JsonObject c = d["captureConfig"].to<JsonObject>();
  c["vadModel"] = "energy-rms";
  c["device"] = DEVICE_ID;
  c["micGain"] = MIC_GAIN;
  c["speechRatio"] = VAD_SPEECH_RATIO;
  c["minRms"] = VAD_MIN_RMS;
  c["minSpeechMs"] = VAD_MIN_SPEECH_MS;
  c["endSilenceMs"] = VAD_END_SILENCE_MS;
  if (strlen(VOICE_LANGUAGE)) d["language"] = VOICE_LANGUAGE;
  else d["language"] = nullptr;
  // The owner switched voice on in config.h; the session start is when it took effect.
  char consent[28];
  if (j.snap.startedAt > 0) isoUtcMs((int64_t)j.snap.startedAt * 1000, consent, sizeof consent);
  else strlcpy(consent, j.meta.audioStartedAt, sizeof consent);
  d["consentedAt"] = consent;
  serializeJson(d, out);
}

// 0 = stored, 1 = try again, 2 = give up.
static int sendUtterance(const VoiceJob& j, String* response) {
  char boundary[32];
  newBoundary(boundary, sizeof boundary);
  String head = String("--") + boundary + "\r\nContent-Disposition: form-data; name=\"meta\"\r\n\r\n";
  appendUtteranceMeta(head, j);
  head += String("\r\n--") + boundary + "\r\nContent-Disposition: form-data; name=\"audio\"; filename=\"" + j.meta.id +
          ".wav\"\r\nContent-Type: audio/wav\r\n\r\n";

  int code = postMultipart("/api/voice/utterances", boundary, head, j.wav, j.len, response);
  Serial.printf("net: voice %s %u bytes -> %d\n", j.meta.id, (unsigned)j.len, code);
  if (code == 200) return 0;
  if (code == 409 || code >= 500 || code <= 0) return 1;  // session not on the server yet, or a bad moment
  return 2;
}

static void takeAnswer(const VoiceJob& j, const String& response) {
  JsonDocument filter;
  filter["transcript"] = true;
  filter["resolution"]["previous_utterance_id"] = true;
  filter["resolution"]["sightings"][0]["count"] = true;
  filter["resolution"]["sightings"][0]["group"] = true;
  filter["resolution"]["sightings"][0]["completes_previous"] = true;
  filter["resolution"]["sightings"][0]["taxon"]["key"] = true;
  filter["resolution"]["sightings"][0]["taxon"]["name"] = true;
  filter["resolution"]["sightings"][0]["taxon"]["rank"] = true;
  JsonDocument doc;
  if (deserializeJson(doc, response, DeserializationOption::Filter(filter))) return;

  const char* transcript = doc["transcript"] | "";
  Serial.printf("voice: heard \"%s\"\n", transcript);

  VoiceSighting found[12];
  int count = 0;
  const char* previous = nullptr;
  if (doc["resolution"].is<JsonObject>()) {
    previous = doc["resolution"]["previous_utterance_id"] | (const char*)nullptr;
    JsonArray named = doc["resolution"]["sightings"].as<JsonArray>();
    for (JsonObject s : named) {
      if (count == 12) break;
      VoiceSighting& v = found[count];
      memset(&v, 0, sizeof v);
      strlcpy(v.group, s["group"] | "Other", sizeof v.group);
      v.vague = s["count"].isNull();  // "lots of ants": one animal, flagged vague
      v.count = v.vague ? 1 : (int)s["count"].as<int>();
      v.completesPrevious = s["completes_previous"] | false;
      JsonObject t = s["taxon"];
      if (!t.isNull()) {
        v.hasTaxon = true;
        strlcpy(v.taxonKey, t["key"] | "", sizeof v.taxonKey);
        strlcpy(v.taxonName, t["name"] | "", sizeof v.taxonName);
        strlcpy(v.taxonRank, t["rank"] | "", sizeof v.taxonRank);
        for (char* p = v.taxonRank; *p; p++) *p = tolower(*p);  // the app stores ranks lower-case
      }
      count++;
    }
  } else if (transcript[0]) {
    Serial.println("voice: heard words but the server named nothing (slow or none found)");
  }
  sightingsAddUtterance(j.snap.id, j.meta.id, previous, j.meta.speechStartedAt, found, count);

  xSemaphoreTake(lock, portMAX_DELAY);
  strlcpy(heard, transcript, sizeof heard);
  heardAt = millis();
  heardVer++;
  xSemaphoreGive(lock);
}

static void handleVoice(VoiceJob& j) {
#if VOICE_SAVE_SD
  storageSaveAudio(j.wav, j.len, "utt");
#endif
  static const uint32_t backoff[] = {3000, 8000, 20000, 45000};
  for (int attempt = 0; attempt <= 4; attempt++) {
    if (ensureWifi(15000)) {
      String response;
      int r = sendUtterance(j, &response);
      if (r == 0) {
        takeAnswer(j, response);
        break;
      }
      if (r == 2) break;
    }
    if (attempt == 4) break;
    vTaskDelay(pdMS_TO_TICKS(backoff[attempt]));
  }
  free(j.wav);
  voicePending--;
}

static void voiceTask(void*) {
  for (;;) {
    VoiceJob job;
    if (xQueueReceive(voiceQueue, &job, portMAX_DELAY) == pdTRUE) handleVoice(job);
  }
}

// ---- public --------------------------------------------------------------

void netBegin() {
  lock = xSemaphoreCreateMutex();
  queue = xQueueCreate(6, sizeof(Job));
  voiceQueue = xQueueCreate(6, sizeof(VoiceJob));
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.onEvent([](arduino_event_id_t ev, arduino_event_info_t info) {
    if (ev == ARDUINO_EVENT_WIFI_STA_DISCONNECTED)
      Serial.printf("wifi: disconnected, reason %d\n", info.wifi_sta_disconnected.reason);
    else if (ev == ARDUINO_EVENT_WIFI_STA_GOT_IP)
      Serial.printf("wifi: connected, ip %s, rssi %d\n", WiFi.localIP().toString().c_str(), WiFi.RSSI());
  });
  // One-off scan so the log shows whether the network is visible at all (and on 2.4 GHz).
  int n = WiFi.scanNetworks();
  bool seen = false;
  for (int i = 0; i < n; i++) {
    if (WiFi.SSID(i) == WIFI_SSID) { seen = true; Serial.printf("wifi: found \"%s\" ch %d rssi %d auth %d\n", WIFI_SSID, (int)WiFi.channel(i), (int)WiFi.RSSI(i), (int)WiFi.encryptionType(i)); }
  }
  if (!seen) Serial.printf("wifi: \"%s\" not visible among %d networks (2.4 GHz only; check the name and case)\n", WIFI_SSID, n);
  WiFi.scanDelete();
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  configTzTime(TZ_POSIX, "pool.ntp.org", "time.cloudflare.com");
  // Core 0 keeps TLS and uploads off the core running the button, screen and mic.
  xTaskCreatePinnedToCore(netTask, "net", 16384, nullptr, 1, nullptr, 0);
  xTaskCreatePinnedToCore(voiceTask, "netvoice", 16384, nullptr, 1, nullptr, 0);
}

void netSyncSession(const SessionSnapshot& s) {
  Job job = {};
  job.type = JobType::Sync;
  job.snap = s;
  // A completion must not be lost, so it waits for room; heartbeats just skip.
  if (xQueueSend(queue, &job, s.complete ? pdMS_TO_TICKS(3000) : 0) != pdTRUE) {
    Serial.println("net: queue full, dropped sync");
  }
}

void netUploadSessionPhoto(const char* sessionId, uint8_t* jpg, size_t len) {
  Job job = {};
  job.type = JobType::Photo;
  strlcpy(job.sessionId, sessionId, sizeof job.sessionId);
  job.jpg = jpg;
  job.len = len;
  setPhotoState(PhotoState::Pending);
  if (xQueueSend(queue, &job, 0) != pdTRUE) {
    free(jpg);
    setPhotoState(PhotoState::Failed);
  }
}

void netUploadUtterance(const SessionSnapshot& s, const VoiceMeta& m, uint8_t* wav, size_t len) {
  VoiceJob job = {};
  job.snap = s;
  job.meta = m;
  job.wav = wav;
  job.len = len;
  voicePending++;
  if (xQueueSend(voiceQueue, &job, 0) != pdTRUE) {
    Serial.println("net: voice queue full, dropped a recording");
    free(wav);
    voicePending--;
  }
}
