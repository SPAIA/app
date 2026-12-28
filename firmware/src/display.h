#pragma once
#include <Arduino.h>
#include "session.h"

struct UiModel {
  bool observing;
  uint32_t elapsedMin;     // observing only
  const char* prompt;      // idle: what to do to start
  const char* footer;      // one status line along the bottom
  bool wifi;
  bool mic;                // listening: shown so people know they're being recorded
  const Detection* det;    // most-seen first
  int detCount;
};

// Checks the BUSY line before the display is started and prints what it finds,
// so a wiring fault shows up as a diagnosis rather than "Busy Timeout!".
void displayProbe();
void displayWatchBusy(int seconds);  // prints BUSY live (pull-down on) so a loose wire shows as flicker

void displayBegin();

// Two lines of text while booting or on a one-off message.
void displayMessage(const char* title, const char* detail);

// Redraws the screen. `full` flashes the panel to clear ghosting; otherwise a
// quick partial refresh. Every Nth call is forced full regardless.
void displayRender(const UiModel& m, bool full);
