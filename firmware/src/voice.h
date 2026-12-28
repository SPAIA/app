// Listens through the Sense board's PDM mic while a session is running, cuts
// the sound into utterances (one phrase each) and hands them to the network
// task. The mic is off the rest of the time.
#pragma once
#include <Arduino.h>
#include "config.h"
#include "session.h"

// Defaults, so a config.h written before voice existed still builds.
#ifndef VOICE_ENABLED
#define VOICE_ENABLED 1
#endif
#ifndef VOICE_LANGUAGE
#define VOICE_LANGUAGE "en"      // the app's locale; steers the speech-to-text vocabulary hint
#endif
#ifndef MIC_GAIN
#define MIC_GAIN 4               // software gain; the PDM mic is quiet
#endif
#ifndef VAD_SPEECH_RATIO
#define VAD_SPEECH_RATIO 3.0f    // a frame is speech when this much louder than the background...
#endif
#ifndef VAD_MIN_RMS
#define VAD_MIN_RMS 250          // ...and at least this loud (16-bit units, after gain)
#endif
#ifndef VAD_MIN_SPEECH_MS
#define VAD_MIN_SPEECH_MS 240    // shorter bursts are clicks and wind
#endif
#ifndef VAD_END_SILENCE_MS
#define VAD_END_SILENCE_MS 1200  // pause that closes an utterance
#endif
#ifndef VOICE_SAVE_SD
#define VOICE_SAVE_SD 1          // keep a copy of every recording on the SD card
#endif

void voiceBegin();                          // creates the capture task (idle until voiceStart)
void voiceStart(const SessionSnapshot& s);  // mic on; recordings are filed under this session
void voiceStop();                           // sends any phrase in progress, then mic off
bool voiceActive();
void voiceDebug(bool on);                   // print levels twice a second, for tuning the thresholds
