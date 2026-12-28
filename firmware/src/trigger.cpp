#include "trigger.h"

static constexpr uint32_t DEBOUNCE_MS = 40;

void Trigger::begin(uint8_t pin, int mode, uint32_t releaseGraceMs) {
  pin_ = pin;
  mode_ = mode;
  graceMs_ = releaseGraceMs;
  pinMode(pin_, INPUT_PULLUP);
  delay(DEBOUNCE_MS);
  raw_ = pressed_ = digitalRead(pin_) == LOW;
  rawSince_ = millis();
}

TriggerEvent Trigger::poll(bool active) {
  const uint32_t now = millis();
  const bool reading = digitalRead(pin_) == LOW;
  if (reading != raw_) {
    raw_ = reading;
    rawSince_ = now;
  }
  const bool wasPressed = pressed_;
  if (raw_ != pressed_ && now - rawSince_ >= DEBOUNCE_MS) pressed_ = raw_;

  if (mode_ == TRIGGER_TOGGLE) {
    // Edge-triggered, so a button held down while powering on does nothing.
    if (pressed_ && !wasPressed) return active ? TriggerEvent::Stop : TriggerEvent::Start;
    return TriggerEvent::None;
  }

  // Hold: level-triggered. Someone already seated at power-up starts a session.
  if (!active) {
    releasedAt_ = 0;
    return pressed_ ? TriggerEvent::Start : TriggerEvent::None;
  }
  if (pressed_) {
    releasedAt_ = 0;
    return TriggerEvent::None;
  }
  if (releasedAt_ == 0) releasedAt_ = now;
  if (now - releasedAt_ >= graceMs_) {
    releasedAt_ = 0;
    return TriggerEvent::Stop;
  }
  return TriggerEvent::None;
}
