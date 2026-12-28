#include "display.h"
#include "config.h"
#include <GxEPD2_BW.h>
#include <SPI.h>
#include <Fonts/FreeSans9pt7b.h>
#include <Fonts/FreeSansBold12pt7b.h>
#include <Fonts/FreeSansBold18pt7b.h>

using Panel = EPD_DRIVER;

static SPIClass epdSpi(HSPI);
static GxEPD2_BW<Panel, Panel::HEIGHT> epd(Panel(PIN_EPD_CS, PIN_EPD_DC, PIN_EPD_RST, PIN_EPD_BUSY));

// Partial refreshes leave ghosts behind; flash the whole panel now and then.
static constexpr int FULL_EVERY = 15;
static int partialsSinceFull = 0;

void displayProbe() {
  // A connected, powered panel drives BUSY itself; a loose wire just follows whichever pull resistor we pick.
  // Sample several times: a real output reads the same every time, a floating wire flickers.
  auto sample = [](uint8_t mode) {
    pinMode(PIN_EPD_BUSY, mode);
    delay(30);
    int ones = 0;
    for (int i = 0; i < 8; i++) { ones += digitalRead(PIN_EPD_BUSY); delay(5); }
    return ones;  // 0..8
  };
  int up = sample(INPUT_PULLUP);
  int down = sample(INPUT_PULLDOWN);
  pinMode(PIN_EPD_BUSY, INPUT);

  // A reset pulse makes a working panel raise BUSY for a moment, then drop it.
  pinMode(PIN_EPD_RST, OUTPUT);
  digitalWrite(PIN_EPD_RST, HIGH);
  delay(20);
  digitalWrite(PIN_EPD_RST, LOW);
  delay(10);
  digitalWrite(PIN_EPD_RST, HIGH);
  delay(5);
  int soon = digitalRead(PIN_EPD_BUSY);
  delay(500);
  int later = digitalRead(PIN_EPD_BUSY);

  Serial.printf("epd probe: BUSY highs out of 8 with pull-up=%d pull-down=%d, after reset=%d, 0.5 s later=%d\n", up, down, soon, later);
  if (up != down || (up != 0 && up != 8)) Serial.println("epd probe: BUSY is floating: wire not connected, or the panel has no power. (Some panels also float BUSY while asleep, so only worry if refreshes time out.)");
  else if (later) Serial.println("epd probe: BUSY stuck high: panel isn't starting. Check RST, 3.3V, the BS switch (0) and the driver in config.h");
  else Serial.println("epd probe: BUSY looks alive");
}

void displayWatchBusy(int seconds) {
  pinMode(PIN_EPD_BUSY, INPUT_PULLDOWN);
  int last = -1;
  uint32_t end = millis() + seconds * 1000UL;
  while ((int32_t)(end - millis()) > 0) {
    int v = digitalRead(PIN_EPD_BUSY);
    if (v != last) { Serial.printf("busy=%d\n", v); last = v; }
    delay(2);
  }
  Serial.println("busy watch done");
  pinMode(PIN_EPD_BUSY, INPUT);
}

void displayBegin() {
  epdSpi.begin(PIN_EPD_CLK, -1, PIN_EPD_DIN, PIN_EPD_CS);
  epd.epd2.selectSPI(epdSpi, SPISettings(4000000, MSBFIRST, SPI_MODE0));
  epd.init(0, true, 2, false);
  epd.setRotation(1);  // landscape: 296 x 128
  epd.setTextColor(GxEPD_BLACK);
}

// Shortens `s` with ".." until it fits `maxW` pixels in the current font.
static void fit(char* out, size_t n, const char* s, int maxW) {
  strlcpy(out, s, n);
  int16_t x, y;
  uint16_t w, h;
  for (;;) {
    epd.getTextBounds(out, 0, 0, &x, &y, &w, &h);
    size_t len = strlen(out);
    if (w <= maxW || len <= 3) return;
    out[len - 3] = '.';
    out[len - 2] = '.';
    out[len - 1] = 0;
  }
}

static void text(int x, int y, const GFXfont* font, const char* s, int maxW = 0) {
  epd.setFont(font);
  char buf[48];
  if (maxW > 0) {
    fit(buf, sizeof buf, s, maxW);
    s = buf;
  }
  epd.setCursor(x, y);
  epd.print(s);
}

static void textRight(int rightX, int y, const GFXfont* font, const char* s) {
  epd.setFont(font);
  int16_t x, ty;
  uint16_t w, h;
  epd.getTextBounds(s, 0, 0, &x, &ty, &w, &h);
  epd.setCursor(rightX - w - x, y);
  epd.print(s);
}

static void paint(bool full, void (*draw)(const void*), const void* arg) {
  if (!full && ++partialsSinceFull >= FULL_EVERY) full = true;
  if (full) {
    epd.setFullWindow();
    partialsSinceFull = 0;
  } else {
    epd.setPartialWindow(0, 0, epd.width(), epd.height());
  }
  epd.firstPage();
  do {
    epd.fillScreen(GxEPD_WHITE);
    draw(arg);
  } while (epd.nextPage());
}

struct Message { const char* title; const char* detail; };

static void drawMessage(const void* p) {
  const Message* m = (const Message*)p;
  text(12, 58, &FreeSansBold18pt7b, m->title, 272);
  text(12, 92, &FreeSans9pt7b, m->detail, 272);
}

void displayMessage(const char* title, const char* detail) {
  Message m{title, detail};
  paint(true, drawMessage, &m);
}

static void drawModel(const void* p) {
  const UiModel& m = *(const UiModel*)p;
  const int W = epd.width();

  if (!m.observing) {
    text(10, 26, &FreeSansBold12pt7b, "SPAIA");
    textRight(W - 10, 26, &FreeSans9pt7b, m.wifi ? "Wi-Fi" : "offline");
    epd.drawFastHLine(10, 36, W - 20, GxEPD_BLACK);
    text(10, 78, &FreeSansBold12pt7b, m.prompt, W - 20);
    text(10, 116, &FreeSans9pt7b, m.footer, W - 20);
    return;
  }

  // Observing: filled dot + label, elapsed time on the left, what's been seen on the right.
  epd.fillCircle(18, 17, 7, GxEPD_BLACK);
  text(34, 26, &FreeSansBold12pt7b, "OBSERVING");
  textRight(W - 10, 26, &FreeSans9pt7b, m.mic ? (m.wifi ? "Mic on  Wi-Fi" : "Mic on  offline") : (m.wifi ? "Wi-Fi" : "offline"));
  epd.drawFastHLine(10, 36, W - 20, GxEPD_BLACK);

  char buf[24];
  snprintf(buf, sizeof buf, "%lu", (unsigned long)m.elapsedMin);
  text(10, 84, &FreeSansBold18pt7b, buf);
  text(10, 104, &FreeSans9pt7b, m.elapsedMin == 1 ? "minute" : "minutes");

  const int colX = 140;
  epd.drawFastVLine(colX - 10, 44, 62, GxEPD_BLACK);
  if (m.detCount == 0) {
    text(colX, 66, &FreeSans9pt7b, "Nothing seen yet");
  } else {
    for (int i = 0; i < m.detCount && i < 3; i++) {
      char row[48];
      snprintf(row, sizeof row, "%s  x%u", m.det[i].name, m.det[i].count);
      text(colX, 62 + i * 22, &FreeSans9pt7b, row, W - colX - 8);
    }
  }
  text(10, 122, &FreeSans9pt7b, m.footer, W - 20);
}

void displayRender(const UiModel& m, bool full) { paint(full, drawModel, &m); }
