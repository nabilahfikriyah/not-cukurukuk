/*
  Konfigurasi website cukurukuk'nt
  ---------------------------------------------------------------
  1) Buat user MQTT di EMQX Cloud (Access Control > Authentication).
     Sebaiknya BUAT USER KHUSUS WEB yang hanya boleh SUBSCRIBE
     (kalau tersedia, atur lewat Authorization / ACL), karena username
     dan password di file ini terlihat oleh siapa saja yang membuka website.
  2) Ganti MQTT_USER dan MQTT_PASS di bawah.
  3) Jangan pakai user/password yang sama dengan alat (ESP32).
*/
window.CKNT_CONFIG = {
  // WebSocket over TLS (port 8084), path /mqtt
  MQTT_URL: "wss://zb1211cb.ala.asia-southeast1.emqxsl.com:8084/mqtt",
  MQTT_USER: "GANTI_USERNAME_WEB",
  MQTT_PASS: "GANTI_PASSWORD_WEB",

  // Topik: <TOPIC_ROOT>/<ID alat>/status  dan  <TOPIC_ROOT>/<ID alat>/online
  TOPIC_ROOT: "cukurukuknt",

  // Hanya untuk garis bantu di grafik (nilai asli diatur di kode alat)
  ANGLE_ON: 40
};
