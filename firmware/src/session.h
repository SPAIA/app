// Shared types between the main loop, the display, the mic and the network tasks.
#pragma once
#include <Arduino.h>
#include <sys/time.h>
#include <time.h>

struct Detection {
  char name[24];
  uint16_t count;
};
constexpr int MAX_DETECTIONS = 12;  // the app has 12 count groups

// Everything the server's SessionSnapshot needs that the device decides
// (sightings aside: those live in sightings.cpp). A plain struct so it can be
// copied through a queue.
struct SessionSnapshot {
  char id[37];            // UUID v4
  char writeToken[33];    // 32 hex chars, minted once per session
  uint32_t revision;      // bumped on every sync so the server can drop stale ones
  time_t startedAt;       // unix UTC; 0 until the clock has been set
  uint16_t durationMin;   // planned length while open, actual length once complete
  bool complete;
};

// One recorded utterance's timing, as the server wants it (ISO 8601 UTC).
struct VoiceMeta {
  char id[37];
  char audioStartedAt[28];
  char speechStartedAt[28];
  char speechEndedAt[28];
  char closedAt[28];
  char closeReason[16];  // silence_timeout | max_length | stopped
};

inline int64_t nowMs() {
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  return (int64_t)tv.tv_sec * 1000 + tv.tv_usec / 1000;
}

inline bool clockIsSet() { return time(nullptr) > 1700000000; }

// "2026-12-21T10:00:00.123Z"
inline void isoUtcMs(int64_t ms, char* out, size_t n) {
  time_t s = (time_t)(ms / 1000);
  struct tm tm;
  gmtime_r(&s, &tm);
  size_t k = strftime(out, n, "%Y-%m-%dT%H:%M:%S", &tm);
  snprintf(out + k, n - k, ".%03dZ", (int)(ms % 1000));
}

inline void makeUuid(char* out) {
  uint8_t b[16];
  esp_fill_random(b, sizeof b);
  b[6] = (b[6] & 0x0f) | 0x40;  // version 4
  b[8] = (b[8] & 0x3f) | 0x80;
  snprintf(out, 37, "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x", b[0], b[1], b[2], b[3],
           b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]);
}
