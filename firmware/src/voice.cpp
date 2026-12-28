#include "voice.h"
#include <ESP_I2S.h>
#include <math.h>
#include "api.h"

// The Sense board's PDM mic: clock on GPIO42, data on GPIO41 (not on the headers).
static constexpr int PIN_PDM_CLK = 42;
static constexpr int PIN_PDM_DATA = 41;

static constexpr int RATE = 16000;  // the server only accepts 16 kHz
static constexpr int FRAME_MS = 20;
static constexpr int FRAME = RATE * FRAME_MS / 1000;  // 320 samples
static constexpr int PREROLL_MS = 500;                // kept from before speech is noticed
static constexpr int TAIL_MS = 400;                   // silence kept after the last word
static constexpr int MAX_MS = 20000;                  // the server's cap per utterance
static constexpr int MAX_SAMPLES = RATE / 1000 * MAX_MS;
static constexpr int MIN_LOUD_FRAMES = (VAD_MIN_SPEECH_MS + FRAME_MS - 1) / FRAME_MS;
static constexpr int RING_FRAMES = PREROLL_MS / FRAME_MS + MIN_LOUD_FRAMES + 2;

static I2SClass i2s;
static volatile bool wantOn = false;
static volatile bool running = false;
static volatile bool debug = false;
static SessionSnapshot session;

static int16_t* work = nullptr;  // the utterance being recorded
static int16_t ring[RING_FRAMES][FRAME];
static int ringHead = 0, ringFill = 0;

static float noiseFloor = 0;
static float prevIn = 0, prevOut = 0;
static bool inSpeech = false;
static int loudRun = 0, silentFrames = 0;
static int n = 0, speechStart = 0, lastLoud = 0;

static void put16(uint8_t* p, uint16_t v) { p[0] = v; p[1] = v >> 8; }
static void put32(uint8_t* p, uint32_t v) { put16(p, v); put16(p + 2, v >> 16); }

static void writeWavHeader(uint8_t* h, uint32_t dataBytes) {
  memcpy(h, "RIFF", 4);
  put32(h + 4, 36 + dataBytes);
  memcpy(h + 8, "WAVEfmt ", 8);
  put32(h + 16, 16);
  put16(h + 20, 1);  // PCM
  put16(h + 22, 1);  // mono
  put32(h + 24, RATE);
  put32(h + 28, RATE * 2);
  put16(h + 32, 2);
  put16(h + 34, 16);
  memcpy(h + 36, "data", 4);
  put32(h + 40, dataBytes);
}

static void resetState() {
  ringHead = ringFill = 0;
  inSpeech = false;
  loudRun = silentFrames = 0;
  n = 0;
  prevIn = prevOut = 0;
}

// Ends the utterance in progress and queues it for upload.
static void closeUtterance(const char* reason) {
  inSpeech = false;
  loudRun = silentFrames = 0;
  int total = n;
  n = 0;

  // Keep a short tail after the last word, not the whole wait for the pause to run out.
  int end = !strcmp(reason, "silence_timeout") ? min(total, lastLoud + RATE / 1000 * TAIL_MS) : total;
  if (!clockIsSet()) {
    Serial.println("voice: clock not set, dropping recording");
    return;
  }

  uint8_t* wav = (uint8_t*)ps_malloc(44 + (size_t)end * 2);
  if (!wav) return;
  writeWavHeader(wav, (uint32_t)end * 2);
  memcpy(wav + 44, work, (size_t)end * 2);

  // Sample 0 is when the audio began; everything else is an offset from it.
  VoiceMeta m = {};
  makeUuid(m.id);
  int64_t closed = nowMs();
  int64_t audioStart = closed - total * 1000LL / RATE;
  isoUtcMs(audioStart, m.audioStartedAt, sizeof m.audioStartedAt);
  isoUtcMs(audioStart + speechStart * 1000LL / RATE, m.speechStartedAt, sizeof m.speechStartedAt);
  isoUtcMs(audioStart + lastLoud * 1000LL / RATE, m.speechEndedAt, sizeof m.speechEndedAt);
  isoUtcMs(closed, m.closedAt, sizeof m.closedAt);
  strlcpy(m.closeReason, reason, sizeof m.closeReason);

  Serial.printf("voice: utterance %.1f s (%s)\n", end / (float)RATE, reason);
  netUploadUtterance(session, m, wav, 44 + (size_t)end * 2);  // takes ownership of wav
}

static void startUtterance() {
  // The ring holds the quiet before the speech plus the frames that tripped the detector.
  int first = (ringHead - ringFill + RING_FRAMES) % RING_FRAMES;
  n = 0;
  for (int i = 0; i < ringFill; i++) {
    memcpy(work + n, ring[(first + i) % RING_FRAMES], FRAME * 2);
    n += FRAME;
  }
  speechStart = n - loudRun * FRAME;
  lastLoud = n;
  silentFrames = 0;
  inSpeech = true;
}

static void processFrame(int16_t* f) {
  // Gain, then a high-pass to drop the PDM mic's DC offset and low rumble.
  double sum = 0;
  for (int i = 0; i < FRAME; i++) {
    float x = f[i] * (float)MIC_GAIN;
    float y = x - prevIn + 0.995f * prevOut;
    prevIn = x;
    prevOut = y;
    f[i] = (int16_t)constrain(y, -32768.f, 32767.f);
    sum += (double)f[i] * f[i];
  }
  float rms = sqrtf(sum / FRAME);
  float threshold = max(noiseFloor * VAD_SPEECH_RATIO, (float)VAD_MIN_RMS);
  bool loud = rms > threshold;

  static uint32_t lastPrint = 0;
  if (debug && millis() - lastPrint > 500) {
    lastPrint = millis();
    Serial.printf("mic: rms %5.0f  floor %5.0f  threshold %5.0f  %s\n", rms, noiseFloor, threshold,
                  inSpeech ? "SPEECH" : loud ? "loud" : "");
  }

  if (!inSpeech) {
    memcpy(ring[ringHead], f, FRAME * 2);
    ringHead = (ringHead + 1) % RING_FRAMES;
    if (ringFill < RING_FRAMES) ringFill++;
    if (loud) {
      loudRun++;
    } else {
      loudRun = 0;
      noiseFloor = noiseFloor == 0 ? rms : noiseFloor * 0.98f + rms * 0.02f;  // follows the background
    }
    if (loudRun >= MIN_LOUD_FRAMES) startUtterance();
    return;
  }

  memcpy(work + n, f, FRAME * 2);
  n += FRAME;
  if (loud) {
    silentFrames = 0;
    lastLoud = n;
  } else {
    silentFrames++;
  }
  if (n + FRAME > MAX_SAMPLES) closeUtterance("max_length");
  else if (silentFrames * FRAME_MS >= VAD_END_SILENCE_MS) closeUtterance("silence_timeout");
}

static void micTask(void*) {
  work = (int16_t*)ps_malloc((size_t)MAX_SAMPLES * 2);
  for (;;) {
    if (!wantOn) {
      if (running) {
        if (inSpeech) closeUtterance("stopped");
        i2s.end();
        running = false;
      }
      vTaskDelay(pdMS_TO_TICKS(50));
      continue;
    }
    if (!running) {
      i2s.setPinsPdmRx(PIN_PDM_CLK, PIN_PDM_DATA);
      if (!work || !i2s.begin(I2S_MODE_PDM_RX, RATE, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO)) {
        Serial.println("voice: mic failed to start");
        wantOn = false;
        continue;
      }
      resetState();
      running = true;
      Serial.println("voice: listening");
    }
    int16_t frame[FRAME];
    if (i2s.readBytes((char*)frame, sizeof frame) == sizeof frame) processFrame(frame);
    else vTaskDelay(1);  // a failed read must not spin the core
  }
}

void voiceBegin() {
  // Above the main loop (priority 1) so a slow screen refresh can't starve the mic's DMA buffers.
  xTaskCreatePinnedToCore(micTask, "mic", 8192, nullptr, 3, nullptr, 1);
}

void voiceStart(const SessionSnapshot& s) {
  if (!VOICE_ENABLED) return;
  session = s;
  wantOn = true;
}

void voiceStop() {
  wantOn = false;
  for (int i = 0; i < 100 && running; i++) delay(20);  // wait for the last phrase to be sent on
}

bool voiceActive() { return running; }
void voiceDebug(bool on) { debug = on; }
