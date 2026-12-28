#pragma once
#include <Arduino.h>

// Takes one JPEG. The camera is powered up for the shot and shut down again
// (it runs hot and photos are rare). On success `*buf` is ps_malloc'd and the
// caller must free() it.
bool cameraCapture(uint8_t** buf, size_t* len);
