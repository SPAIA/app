#pragma once
#include <Arduino.h>
#include <time.h>

bool storageBegin();
bool storageReady();

// /photos/YYYY-MM-DD/HHMMSS_<tag>.jpg. Returns false without a card.
bool storageSavePhoto(const uint8_t* jpg, size_t len, const char* tag);

// /voice/YYYY-MM-DD/HHMMSS_<tag>.wav
bool storageSaveAudio(const uint8_t* wav, size_t len, const char* tag);
