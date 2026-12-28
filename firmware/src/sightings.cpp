#include "sightings.h"
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <atomic>

#ifndef MAX_SIGHTINGS
#define MAX_SIGHTINGS 300
#endif
static constexpr int MAX_VOICE_COUNT = 100;  // more than this in one breath is a mishearing (as in the app)
static constexpr int KEEP_SESSIONS = 3;
static constexpr int MAX_PER_UTTERANCE = 16;

struct Item {
  char id[37];
  char group[16];
  char tappedAt[28];
  char utteranceId[37];
  uint16_t index;  // which sighting of its recording
  bool vague;
  bool hasTaxon;
  char taxonKey[24];
  char taxonName[48];
  char taxonRank[16];
};

struct Store {
  char sessionId[37];
  Item* items;
  uint16_t n;
  uint32_t seq;
};

static Store stores[KEEP_SESSIONS];
static SemaphoreHandle_t lock;
static uint32_t seqCounter = 0;
static std::atomic<uint32_t> version{0};

struct Guard {
  Guard() { xSemaphoreTake(lock, portMAX_DELAY); }
  ~Guard() { xSemaphoreGive(lock); }
};

static Store* find(const char* sessionId) {
  for (auto& s : stores)
    if (s.sessionId[0] && strcmp(s.sessionId, sessionId) == 0) return &s;
  return nullptr;
}

void sightingsInit() { lock = xSemaphoreCreateMutex(); }

uint32_t sightingsVersion() { return version; }

void sightingsBegin(const char* sessionId) {
  Guard g;
  Store* t = find(sessionId);
  if (!t) {
    for (auto& s : stores)
      if (!t && !s.sessionId[0]) t = &s;
  }
  if (!t) {
    t = &stores[0];
    for (auto& s : stores)
      if (s.seq < t->seq) t = &s;
  }
  if (!t->items) t->items = (Item*)ps_malloc(sizeof(Item) * MAX_SIGHTINGS);
  strlcpy(t->sessionId, sessionId, sizeof t->sessionId);
  t->n = 0;
  t->seq = ++seqCounter;
  version++;
}

// Removes the previous recording's sightings that `v` finishes: the one whose
// taxon name `v`'s own starts with ("Bombus" for "Bombus terrestris"), or
// failing that one the service couldn't name. Mirrors supersededBy() in the app.
static void supersede(Store* s, const char* previousId, const VoiceSighting* v, int n) {
  struct Prev { uint16_t index; const char* taxon; bool replaced; } prev[MAX_PER_UTTERANCE];
  int count = 0;
  for (int i = 0; i < s->n; i++) {
    const Item& it = s->items[i];
    if (strcmp(it.utteranceId, previousId) != 0) continue;
    bool seen = false;
    for (int k = 0; k < count; k++) seen |= prev[k].index == it.index;
    if (!seen && count < MAX_PER_UTTERANCE) prev[count++] = {it.index, it.hasTaxon ? it.taxonName : nullptr, false};
  }
  // Same order the previous recording said them in.
  for (int a = 1; a < count; a++)
    for (int b = a; b > 0 && prev[b].index < prev[b - 1].index; b--) std::swap(prev[b], prev[b - 1]);

  bool any = false;
  for (int j = 0; j < n; j++) {
    if (!v[j].completesPrevious || !v[j].hasTaxon) continue;
    int hit = -1;
    for (int k = 0; k < count && hit < 0; k++) {
      if (prev[k].replaced || !prev[k].taxon) continue;
      size_t len = strlen(prev[k].taxon);
      if (strncasecmp(v[j].taxonName, prev[k].taxon, len) == 0 && v[j].taxonName[len] == ' ') hit = k;
    }
    for (int k = 0; k < count && hit < 0; k++)
      if (!prev[k].replaced && !prev[k].taxon) hit = k;
    if (hit >= 0) {
      prev[hit].replaced = true;
      any = true;
    }
  }
  if (!any) return;
  int w = 0;
  for (int i = 0; i < s->n; i++) {
    const Item& it = s->items[i];
    bool drop = false;
    if (strcmp(it.utteranceId, previousId) == 0)
      for (int k = 0; k < count; k++) drop |= prev[k].replaced && prev[k].index == it.index;
    if (!drop) s->items[w++] = s->items[i];
  }
  s->n = w;
}

void sightingsAddUtterance(const char* sessionId, const char* utteranceId, const char* previousUtteranceId,
                           const char* saidAt, const VoiceSighting* v, int n) {
  Guard g;
  Store* s = find(sessionId);
  if (!s || !s->items) return;  // the session has gone: the recording is still stored server-side
  for (int i = 0; i < s->n; i++)
    if (strcmp(s->items[i].utteranceId, utteranceId) == 0) return;  // already counted

  if (previousUtteranceId && previousUtteranceId[0]) supersede(s, previousUtteranceId, v, n);

  for (int i = 0; i < n; i++) {
    int taps = min(v[i].count, MAX_VOICE_COUNT);
    for (int t = 0; t < taps && s->n < MAX_SIGHTINGS; t++) {
      Item& it = s->items[s->n++];
      memset(&it, 0, sizeof it);
      makeUuid(it.id);
      strlcpy(it.group, v[i].group, sizeof it.group);
      strlcpy(it.tappedAt, saidAt, sizeof it.tappedAt);
      strlcpy(it.utteranceId, utteranceId, sizeof it.utteranceId);
      it.index = i;
      it.vague = v[i].vague;
      it.hasTaxon = v[i].hasTaxon;
      if (v[i].hasTaxon) {
        strlcpy(it.taxonKey, v[i].taxonKey, sizeof it.taxonKey);
        strlcpy(it.taxonName, v[i].taxonName, sizeof it.taxonName);
        strlcpy(it.taxonRank, v[i].taxonRank, sizeof it.taxonRank);
      }
    }
  }
  version++;
}

int sightingsTotals(const char* sessionId, Detection* out, int max) {
  Guard g;
  Store* s = find(sessionId);
  int count = 0;
  if (!s || !s->items) return 0;
  for (int i = 0; i < s->n; i++) {
    int k = 0;
    while (k < count && strcmp(out[k].name, s->items[i].group) != 0) k++;
    if (k == count) {
      if (count == max) continue;
      strlcpy(out[k].name, s->items[i].group, sizeof out[k].name);
      out[k].count = 0;
      count++;
    }
    out[k].count++;
  }
  for (int a = 1; a < count; a++)
    for (int b = a; b > 0 && out[b].count > out[b - 1].count; b--) std::swap(out[b], out[b - 1]);
  return count;
}

static void appendString(String& out, const char* s) {
  out += '"';
  for (; *s; s++) {
    if (*s == '"' || *s == '\\') {
      out += '\\';
      out += *s;
    } else if ((uint8_t)*s >= 0x20) {
      out += *s;
    }
  }
  out += '"';
}

static void appendStringOrNull(String& out, bool present, const char* s) {
  if (present) appendString(out, s);
  else out += "null";
}

bool sightingsAppendJson(const char* sessionId, String& out) {
  Guard g;
  Store* s = find(sessionId);
  if (!s || !s->items) return false;
  out.reserve(out.length() + (size_t)s->n * 260);
  for (int i = 0; i < s->n; i++) {
    const Item& it = s->items[i];
    if (i) out += ',';
    out += "{\"id\":";
    appendString(out, it.id);
    out += ",\"insectName\":";
    appendString(out, it.group);
    out += ",\"tappedAt\":";
    appendString(out, it.tappedAt);
    out += ",\"voice\":{\"utteranceId\":";
    appendString(out, it.utteranceId);
    out += ",\"sighting\":";
    out += it.index;
    out += ",\"taxonKey\":";
    appendStringOrNull(out, it.hasTaxon, it.taxonKey);
    out += ",\"taxonName\":";
    appendStringOrNull(out, it.hasTaxon, it.taxonName);
    out += ",\"taxonRank\":";
    appendStringOrNull(out, it.hasTaxon, it.taxonRank);
    out += ",\"vague\":";
    out += it.vague ? "true" : "false";
    out += "}}";
  }
  return true;
}
