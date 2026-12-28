// The animals counted in each session, built from what the voice service
// names. The server only learns about them through the session snapshot (the
// utterance route just stores the recording), so the device keeps the list and
// sends all of it with every sync. The last few sessions are kept, because a
// session's final sync can land after the next one has started.
#pragma once
#include <Arduino.h>
#include "session.h"

// One thing the voice service named in a recording (a resolution "sighting").
struct VoiceSighting {
  char group[16];           // count group, e.g. "Bees"
  int count;                // how many; vague amounts arrive as 1
  bool vague;
  bool completesPrevious;   // only finishes a name begun in the previous recording
  bool hasTaxon;
  char taxonKey[24];
  char taxonName[48];
  char taxonRank[16];
};

void sightingsInit();
void sightingsBegin(const char* sessionId);

// Adds a recording's sightings, one entry per animal, timed `saidAt`. A sighting
// that completes the previous recording replaces the one it finishes, as in the app.
void sightingsAddUtterance(const char* sessionId, const char* utteranceId, const char* previousUtteranceId,
                           const char* saidAt, const VoiceSighting* v, int n);

// Per-group totals, most first. Returns how many groups.
int sightingsTotals(const char* sessionId, Detection* out, int max);

// Changes whenever any list changes, so the screen knows to redraw.
uint32_t sightingsVersion();

// Appends the JSON array's elements (no brackets). Returns false if this
// session's list is gone (evicted), in which case the caller must not sync.
bool sightingsAppendJson(const char* sessionId, String& out);
