// The push button (or, later, a bench seat sensor) that starts and stops an observation.
#pragma once
#include <Arduino.h>

#define TRIGGER_TOGGLE 0
#define TRIGGER_HOLD 1

enum class TriggerEvent { None, Start, Stop };

class Trigger {
 public:
  // Input is active-low: switch between the pin and GND, internal pull-up.
  void begin(uint8_t pin, int mode, uint32_t releaseGraceMs);

  // Call every loop. `active` is whether a session is currently running.
  TriggerEvent poll(bool active);

 private:
  uint8_t pin_ = 0;
  int mode_ = TRIGGER_TOGGLE;
  uint32_t graceMs_ = 0;

  bool raw_ = false;        // last raw reading (true = pressed)
  bool pressed_ = false;    // debounced state
  uint32_t rawSince_ = 0;   // when raw_ last changed
  uint32_t releasedAt_ = 0; // hold mode: when the input was let go (0 = still held)
};
