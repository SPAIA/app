// Wi-Fi, clock and the SPAIA server. All the slow, failure-prone work runs on
// background tasks so the button and screen stay responsive: callers queue a
// job and carry on. Session syncs and photos share one task; voice has its own,
// so the slow photo route (it waits on a vision model) can't hold speech up.
#pragma once
#include <Arduino.h>
#include "session.h"

enum class PhotoState { None, Pending, Sent, Failed };

void netBegin();
bool netWifiUp();
bool netClockSet();

// PUT /api/sessions/:id, with the session's sightings. A `complete` snapshot
// waits for recordings still in flight, then is retried until it lands; open
// ones are just replaced by the next heartbeat.
void netSyncSession(const SessionSnapshot& s);

// POST /api/sessions/:id/photo. Takes ownership of `jpg` (a ps_malloc buffer).
void netUploadSessionPhoto(const char* sessionId, uint8_t* jpg, size_t len);

// POST /api/voice/utterances. Takes ownership of `wav` (a ps_malloc buffer holding a whole WAV file).
// What the server names in it is added to the session's sightings.
void netUploadUtterance(const SessionSnapshot& s, const VoiceMeta& m, uint8_t* wav, size_t len);

PhotoState netPhotoState();
void netResetPhotoState();

// The spot name the server returned for the last uploaded photo, if any.
bool netSpotName(char* out, size_t n);

// What the server last heard the observer say, and how long ago. Returns false if nothing yet.
bool netHeard(char* out, size_t n, uint32_t* ageMs);
// Changes each time a recording's answer arrives.
uint32_t netHeardVersion();
