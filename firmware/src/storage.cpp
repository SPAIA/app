#include "storage.h"
#include <FS.h>
#include <SD.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>

// On the Sense expansion board the card's chip-select is GPIO21; the bus is the
// default SPI (D8-D10).
static constexpr uint8_t SD_CS = 21;
static bool ready = false;
static SemaphoreHandle_t lock;  // photos (main task) and audio (voice task) both write

bool storageBegin() {
  lock = xSemaphoreCreateMutex();
  ready = SD.begin(SD_CS);
  Serial.println(ready ? "sd: ready" : "sd: no card");
  return ready;
}

bool storageReady() { return ready; }

static bool save(const char* root, const char* ext, const uint8_t* data, size_t len, const char* tag) {
  if (!ready) return false;

  char dir[48], path[160];
  time_t now = time(nullptr);
  if (now > 1700000000) {
    struct tm t;
    localtime_r(&now, &t);
    snprintf(dir, sizeof dir, "%s/%04d-%02d-%02d", root, t.tm_year + 1900, t.tm_mon + 1, t.tm_mday);
    snprintf(path, sizeof path, "%s/%02d%02d%02d_%s.%s", dir, t.tm_hour, t.tm_min, t.tm_sec, tag, ext);
  } else {
    // Clock not set yet: keep it, name it by uptime.
    snprintf(dir, sizeof dir, "%s/no-clock", root);
    snprintf(path, sizeof path, "%s/%lu_%s.%s", dir, (unsigned long)(millis() / 1000), tag, ext);
  }

  xSemaphoreTake(lock, portMAX_DELAY);
  SD.mkdir(root);
  SD.mkdir(dir);
  File f = SD.open(path, FILE_WRITE);
  size_t written = 0;
  if (f) {
    written = f.write(data, len);
    f.close();
  }
  xSemaphoreGive(lock);

  if (!written && len) {
    Serial.printf("sd: can't write %s\n", path);
    return false;
  }
  Serial.printf("sd: saved %s (%u bytes)\n", path, (unsigned)written);
  return written == len;
}

bool storageSavePhoto(const uint8_t* jpg, size_t len, const char* tag) {
  return save("/photos", "jpg", jpg, len, tag);
}

bool storageSaveAudio(const uint8_t* wav, size_t len, const char* tag) {
  return save("/voice", "wav", wav, len, tag);
}
