#include "camera.h"
#include "config.h"
#include "esp_camera.h"

// XIAO ESP32S3 Sense: the camera is wired on the board, not to the header pins.
static camera_config_t makeConfig() {
  camera_config_t c = {};
  c.ledc_channel = LEDC_CHANNEL_0;
  c.ledc_timer = LEDC_TIMER_0;
  c.pin_pwdn = -1;
  c.pin_reset = -1;
  c.pin_xclk = 10;
  c.pin_sccb_sda = 40;
  c.pin_sccb_scl = 39;
  c.pin_d7 = 48;
  c.pin_d6 = 11;
  c.pin_d5 = 12;
  c.pin_d4 = 14;
  c.pin_d3 = 16;
  c.pin_d2 = 18;
  c.pin_d1 = 17;
  c.pin_d0 = 15;
  c.pin_vsync = 38;
  c.pin_href = 47;
  c.pin_pclk = 13;
  c.xclk_freq_hz = 20000000;
  c.pixel_format = PIXFORMAT_JPEG;
  c.frame_size = FRAMESIZE_UXGA;  // 1600x1200, the largest the OV2640 does; others scale down
  c.jpeg_quality = 10;            // lower = better quality, bigger file
  c.fb_count = 2;
  c.fb_location = CAMERA_FB_IN_PSRAM;
  c.grab_mode = CAMERA_GRAB_LATEST;
  return c;
}

bool cameraCapture(uint8_t** buf, size_t* len) {
  camera_config_t cfg = makeConfig();
  esp_err_t err = esp_camera_init(&cfg);
  if (err != ESP_OK) {
    Serial.printf("camera: init failed 0x%x\n", err);
    return false;
  }

  sensor_t* s = esp_camera_sensor_get();
  if (s) {
    s->set_vflip(s, CAMERA_VFLIP);
    s->set_hmirror(s, CAMERA_HFLIP);
  }

  // The first frames are badly exposed while auto-exposure and white balance settle.
  delay(300);
  for (int i = 0; i < 6; i++) {
    camera_fb_t* warm = esp_camera_fb_get();
    if (warm) esp_camera_fb_return(warm);
    delay(100);
  }

  bool ok = false;
  camera_fb_t* fb = esp_camera_fb_get();
  if (fb && fb->format == PIXFORMAT_JPEG) {
    *buf = (uint8_t*)ps_malloc(fb->len);
    if (*buf) {
      memcpy(*buf, fb->buf, fb->len);
      *len = fb->len;
      ok = true;
    }
  }
  if (fb) esp_camera_fb_return(fb);
  esp_camera_deinit();
  if (!ok) Serial.println("camera: capture failed");
  return ok;
}
