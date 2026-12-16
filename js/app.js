/* cukurukukn't - aplikasi dashboard
   Akun dan riwayat pada versi ini disimpan di browser (mode demo).
   Format MQTT yang diterima fleksibel: {"angle": 25, "posture":"bad"}
   atau {"angle":25,"flex":120,"posture":"good"}.
*/
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const cfg = window.CKNT_CONFIG || {};
  const STORAGE_USERS = "cknt_users";
  const STORAGE_SESSION = "cknt_session";
  const STORAGE_DATA = "cknt_data";
  const ranks = [
    { name: "Kucing Rebahan", emoji: "😽", min: 0, desc: "Mulai bangun kebiasaan postur baik." },
    { name: "Kucing Siaga", emoji: "🐱", min: 100, desc: "Kamu mulai konsisten menjaga leher." },
    { name: "Kucing Aktif", emoji: "😺", min: 300, desc: "Postur semakin terjaga!" },
    { name: "Kucing Sehat", emoji: "😻", min: 600, desc: "Kebiasaan baikmu makin kuat." },
    { name: "Raja Cukurukuk", emoji: "👑", min: 1000, desc: "Keren! Kamu jadi panutan postur." }
  ];
  const tips = [
    "Naikkan layar sejajar dengan mata dan rilekskan bahu.",
    "Tarik dagu sedikit ke belakang, jangan menekuk leher terlalu lama.",
    "Duduk dengan punggung tersangga dan kedua kaki menapak.",
    "Istirahat sejenak dan lakukan peregangan leher secara perlahan."
  ];

  let currentUser = null;
  let client = null;
  let chart = null;
  let bleDevice = null;
  let bleCharacteristic = null;
  let lastBad = false;
  let badStartedAt = null;
  let muted = false;
  let toastTimer = null;
  let simTimer = null;
  let audioContext = null;
  
  const alarmAudio = new Audio("assets/audio/alarm.mpeg");
  alarmAudio.preload = "auto";
  alarmAudio.volume = 1;

  function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
    catch (_) { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); }
    catch (_) { toast("Penyimpanan browser penuh atau tidak tersedia."); }
  }
  function dataForUser() {
    const all = read(STORAGE_DATA, {});
    const key = currentUser ? currentUser.email : "guest";
    if (!all[key]) all[key] = { xp: 0, goodMs: 0, badMs: 0, episodes: [], history: [], streakMs: 0, bestMs: 0, samples: [] };
    return { all, key, data: all[key] };
  }
  function saveUserData(data) {
    const state = dataForUser();
    state.all[state.key] = data;
    write(STORAGE_DATA, state.all);
  }
  function toast(message) {
    const el = $("toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }
  function setText(id, value) { const el = $(id); if (el) el.textContent = value; }
  function showView(name) {
    document.querySelectorAll(".view").forEach(v => v.hidden = true);
    const view = $("view-" + name);
    if (view) view.hidden = false;
    document.querySelectorAll("[data-nav]").forEach(a => a.classList.toggle("active", a.dataset.nav === name));
    if (name === "dash" && currentUser) renderDashboard();
    if (name === "dash" && currentUser) connectMqtt();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  function route() {
    const path = location.hash.replace(/^#\/?/, "").split("/")[0];
    if (path === "tentang") showView("home");
    else if (path === "masuk") showView("auth");
    else if (path === "dashboard") currentUser ? showView("dash") : showView("auth");
    else showView("home");
  }
  function updateNav() {
    if ($("navDash")) $("navDash").hidden = !currentUser;
    if ($("navLogin")) $("navLogin").hidden = !!currentUser;
    if ($("navLogout")) $("navLogout").hidden = !currentUser;
  }
  function switchTab(tab) {
    $("formLogin").hidden = tab !== "login";
    $("formRegister").hidden = tab !== "register";
    document.querySelectorAll("[data-tab]").forEach(b => {
      const active = b.dataset.tab === tab;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", String(active));
    });
  }
  function loadSession() {
    const session = read(STORAGE_SESSION, null);
    const users = read(STORAGE_USERS, []);
    currentUser = session ? users.find(u => u.email === session.email) || null : null;
    updateNav();
  }
  function register(event) {
    event.preventDefault();
    const name = $("regName").value.trim();
    const email = $("regEmail").value.trim().toLowerCase();
    const pass = $("regPass").value;
    const device = $("regDevice").value.trim();
    const error = $("regError");
    error.textContent = "";
    if (!name || !email || pass.length < 6 || !/^[a-z0-9_-]+$/.test(device)) {
      error.textContent = "Periksa nama, email, kata sandi (min. 6 karakter), dan ID alat.";
      return;
    }
    const users = read(STORAGE_USERS, []);
    if (users.some(u => u.email === email)) {
      error.textContent = "Email ini sudah terdaftar. Silakan masuk.";
      return;
    }
    users.push({ name, email, pass, device });
    write(STORAGE_USERS, users);
    currentUser = users[users.length - 1];
    write(STORAGE_SESSION, { email });
    updateNav();
    location.hash = "#/dashboard";
    toast("Akun demo berhasil dibuat!");
  }
  function login(event) {
    event.preventDefault();
    const email = $("loginEmail").value.trim().toLowerCase();
    const pass = $("loginPass").value;
    const user = read(STORAGE_USERS, []).find(u => u.email === email && u.pass === pass);
    if (!user) { $("loginError").textContent = "Email atau kata sandi belum sesuai."; return; }
    $("loginError").textContent = "";
    currentUser = user;
    write(STORAGE_SESSION, { email });
    updateNav();
    location.hash = "#/dashboard";
    toast("Berhasil masuk. Hai, " + user.name + "!");
  }
  function logout() {
    currentUser = null;
    write(STORAGE_SESSION, null);
    disconnectBle();
    disconnectMqtt();
    updateNav();
    location.hash = "#/";
    toast("Kamu sudah keluar.");
  }
  function duration(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    if (sec < 60) return sec + " dtk";
    const min = Math.floor(sec / 60);
    if (min < 60) return min + " mnt";
    return Math.floor(min / 60) + " jam " + (min % 60) + " mnt";
  }
  function renderRanks() {
    const home = $("homeRanks");
    if (home) home.innerHTML = ranks.map(r => `<div class="rank-item"><span>${r.emoji}</span><b>${r.name}</b><small>${r.min} XP</small></div>`).join("");
    const list = $("rankList");
    if (list) list.innerHTML = ranks.map(r => `<li>${r.emoji} ${r.name} — ${r.min} XP</li>`).join("");
  }
  function renderDashboard() {
    if (!currentUser) return;
    setText("dashName", currentUser.name);
    setText("chipId", currentUser.device);
    if ($("setDevice")) $("setDevice").value = currentUser.device;
    const d = dataForUser().data;
    setText("stGood", duration(d.goodMs));
    setText("stBad", duration(d.badMs));
    setText("stEpisodes", d.episodes.length);
    setText("stStreak", duration(d.streakMs));
    setText("stBest", duration(d.bestMs));
    setText("scoreNum", (d.goodMs + d.badMs) ? Math.round(d.goodMs / (d.goodMs + d.badMs) * 100) : "--");
    setText("scoreLabel", (d.goodMs + d.badMs) ? "Berdasarkan data sesi tersimpan" : "Belum ada data hari ini");
    if ($("scoreBar")) $("scoreBar").style.width = (d.goodMs + d.badMs ? Math.round(d.goodMs / (d.goodMs + d.badMs) * 100) : 0) + "%";
    const rank = [...ranks].reverse().find(r => d.xp >= r.min) || ranks[0];
    const next = ranks.find(r => r.min > d.xp);
    setText("rankEmoji", rank.emoji);
    setText("rankName", rank.name);
    setText("rankDesc", rank.desc);
    setText("rankXp", d.xp);
    setText("rankNext", next ? "Berikutnya: " + next.name + " (" + next.min + " XP)" : "Rank tertinggi!");
    if ($("rankBar")) $("rankBar").style.width = (next ? Math.min(100, (d.xp - rank.min) / (next.min - rank.min) * 100) : 100) + "%";
    renderHistory(d);
    initChart();
  }
  function renderHistory(d) {
    const body = $("historyBody");
    if (!body) return;
    body.innerHTML = "";
    [...d.history].reverse().slice(0, 12).forEach(item => {
      const tr = document.createElement("tr");
      [new Date(item.time).toLocaleString("id-ID"), item.duration, item.angle + "°"].forEach(value => {
        const td = document.createElement("td"); td.textContent = value; tr.appendChild(td);
      });
      body.appendChild(tr);
    });
    if ($("historyEmpty")) $("historyEmpty").hidden = d.history.length > 0;
  }
  function initChart() {
    const canvas = $("chartAngle");
    if (!canvas || !window.Chart || chart) return;
    const d = dataForUser().data;
    chart = new Chart(canvas, {
      type: "line",
      data: { labels: d.samples.map(s => new Date(s.time).toLocaleTimeString("id-ID")), datasets: [{ label: "Sudut leher", data: d.samples.map(s => s.angle), borderColor: "#f2478a", backgroundColor: "rgba(242,71,138,.12)", fill: true, tension: .3, pointRadius: 2 }] },
      options: { responsive: true, maintainAspectRatio: false, animation: false, scales: { y: { beginAtZero: true, title: { display: true, text: "Derajat (°)" } } } }
    });
  }
  function updateChart(angle) {
    const d = dataForUser().data;
    d.samples.push({ time: Date.now(), angle });
    d.samples = d.samples.slice(-40);
    saveUserData(d);
    if (!chart) initChart();
    if (chart) {
      chart.data.labels.push(new Date().toLocaleTimeString("id-ID"));
      chart.data.datasets[0].data.push(angle);
      while (chart.data.labels.length > 40) { chart.data.labels.shift(); chart.data.datasets[0].data.shift(); }
      chart.update("none");
    }
  }
  function setChip(id, text, state) {
    const el = $(id); if (!el) return;
    el.dataset.s = state;
    const label = $(id + "Text"); if (label) label.textContent = text;
  }
  function normalizePayload(payload) {
    if (typeof payload === "string") {
      try { payload = JSON.parse(payload); }
      catch (_) { const n = Number(payload); payload = Number.isFinite(n) ? { angle: n } : {}; }
    }
    if (typeof payload === "number") payload = { angle: payload };
    const angle = Number(payload.angle ?? payload.angle_deg ?? payload.tilt ?? payload.sudut);
    if (!Number.isFinite(angle)) return null;
    let bad;
    const posture = String(payload.posture ?? payload.status ?? payload.state ?? "").toLowerCase();
    if (["bad", "bending", "membungkuk", "warning", "poor"].includes(posture)) bad = true;
    else if (["good", "normal", "tegak", "safe"].includes(posture)) bad = false;
    else bad = angle >= Number(cfg.ANGLE_ON || 40);
    return { angle, bad, raw: payload };
  }
  function playAlarm() {
     if (muted || !$("setSound")?.checked) return;

     alarmAudio.pause();
     alarmAudio.currentTime = 0;

     alarmAudio.play().catch(error => {
       console.warn("Audio gagal diputar:", error);
  });
}
  function notifyBad(angle) {
    $("alertBanner").hidden = false;
    setText("alertAdvice", tips[0]);
    if (!muted && "Notification" in window && Notification.permission === "granted") {
      try { new Notification("cukurukuk'nt: postur perlu diperbaiki", { body: "Sudut leher " + angle.toFixed(1) + "°. Coba tegakkan leher." }); } catch (_) {}
    }
    playAlarm();
  }
  function processReading(reading) {
    if (!reading || !currentUser) return;
    const now = Date.now();
    const d = dataForUser().data;
    const angle = reading.angle;
    setText("angleText", angle.toFixed(1));
    setText("statusTitle", reading.bad ? "Postur membungkuk!" : "Postur baik! 🐱");
    setText("statusDesc", reading.bad ? "Coba tegakkan kepala dan rilekskan bahu." : "Pertahankan posisi leher yang nyaman.");
    setText("metaLine", "Data diterima: " + new Date(now).toLocaleTimeString("id-ID"));
    if ($("statusCard")) $("statusCard").dataset.state = reading.bad ? "bad" : "good";
    if ($("gaugeVal")) $("gaugeVal").style.strokeDasharray = Math.min(100, Math.max(0, Math.abs(angle) / 90 * 100)) + " 100";
    if (reading.bad !== lastBad) {
      if (reading.bad) {
        badStartedAt = now;
        notifyBad(angle);
        d.episodes.push({ time: now, angle });
        d.episodes = d.episodes.slice(-100);
      } else {
        $("alertBanner").hidden = true;
        if (badStartedAt) {
          const elapsed = now - badStartedAt;
          d.history.push({ time: now, duration: duration(elapsed), angle: angle });
          d.history = d.history.slice(-50);
          d.badMs += elapsed;
          d.streakMs = 0;
          badStartedAt = null;
        }
      }
      lastBad = reading.bad;
    }
    if (!reading.bad) {
      d.goodMs += 1000;
      d.streakMs += 1000;
      d.bestMs = Math.max(d.bestMs, d.streakMs);
      d.xp += 1;
    }
    saveUserData(d);
    updateChart(angle);
    setText("stGood", duration(d.goodMs));
    setText("stBad", duration(d.badMs));
    setText("stEpisodes", d.episodes.length);
    setText("stStreak", duration(d.streakMs));
    setText("stBest", duration(d.bestMs));
    setText("scoreNum", Math.round(d.goodMs / Math.max(1, d.goodMs + d.badMs) * 100));
    if ($("scoreBar")) $("scoreBar").style.width = Math.round(d.goodMs / Math.max(1, d.goodMs + d.badMs) * 100) + "%";
    setText("rankXp", d.xp);
    renderHistory(d);
    renderDashboardRank(d.xp);
  }
  function renderDashboardRank(xp) {
    const rank = [...ranks].reverse().find(r => xp >= r.min) || ranks[0];
    const next = ranks.find(r => r.min > xp);
    setText("rankEmoji", rank.emoji); setText("rankName", rank.name); setText("rankDesc", rank.desc);
    setText("rankXp", xp); setText("rankNext", next ? "Berikutnya: " + next.name + " (" + next.min + " XP)" : "Rank tertinggi!");
    if ($("rankBar")) $("rankBar").style.width = (next ? Math.min(100, (xp - rank.min) / (next.min - rank.min) * 100) : 100) + "%";
  }
   
// ================= BLUETOOTH BLE =================

const BLE_SERVICE_UUID =
  "6e400001-b5a3-f393-e0a9-e50e24dcca9e";

const BLE_TX_UUID =
  "6e400003-b5a3-f393-e0a9-e50e24dcca9e";

async function connectBle() {
  if (!navigator.bluetooth) {
    toast("Browser belum mendukung Web Bluetooth. Gunakan Chrome.");
    return;
  }

  if (!currentUser) {
    toast("Silakan masuk terlebih dahulu.");
    return;
  }

  try {
    setText("bleStatus", "Bluetooth: mencari perangkat...");

    bleDevice = await navigator.bluetooth.requestDevice({
      filters: [{ name: "CUKURUKUK_BLE" }],
      optionalServices: [BLE_SERVICE_UUID]
    });

    bleDevice.addEventListener(
      "gattserverdisconnected",
      () => {
        setText("bleStatus", "Bluetooth: terputus");
        setChip("chipDevice", "Alat: offline", "off");
        $("btnBleConnect").disabled = false;
        $("btnBleDisconnect").disabled = true;
      }
    );

    const server = await bleDevice.gatt.connect();

    const service =
      await server.getPrimaryService(BLE_SERVICE_UUID);

    bleCharacteristic =
      await service.getCharacteristic(BLE_TX_UUID);

    await bleCharacteristic.startNotifications();

    bleCharacteristic.addEventListener(
      "characteristicvaluechanged",
      handleBleData
    );

    setText("bleStatus", "Bluetooth: terhubung");
    $("btnBleConnect").disabled = true;
    $("btnBleDisconnect").disabled = false;

    toast("Bluetooth berhasil terhubung!");
  } catch (error) {
    console.error("BLE error:", error);
    setText("bleStatus", "Bluetooth: gagal terhubung");
    toast("Gagal menghubungkan Bluetooth: " + error.message);
  }
}

// Menerima data BLE dan meneruskannya ke EMQX
function handleBleData(event) {
  const raw = new TextDecoder().decode(
    event.target.value
  );

  console.log("Data BLE:", raw);

  let payload;

  try {
    payload = JSON.parse(raw);
  } catch (error) {
    console.warn("Data BLE belum berbentuk JSON:", raw);
    return;
  }

  if (payload.angle === undefined) {
    console.warn("Data belum memiliki nilai angle.");
    return;
  }

  if (!client || !client.connected) {
    setText("bleStatus", "BLE terhubung, MQTT belum siap");
    return;
  }

  const deviceId = currentUser.device;

  const topic =
    `${cfg.TOPIC_ROOT}/${deviceId}/status`;

  client.publish(
    topic,
    JSON.stringify(payload),
    { qos: 0, retain: false },
    (error) => {
      if (error) {
        console.error("Gagal publish MQTT:", error);
        return;
      }

      console.log("Data diteruskan ke EMQX:", payload);
      setText("bleStatus", "Bluetooth: terhubung • Data terkirim");
    }
  );
}

function disconnectBle() {
  if (bleDevice && bleDevice.gatt.connected) {
    bleDevice.gatt.disconnect();
  }

  bleDevice = null;
  bleCharacteristic = null;

  setText("bleStatus", "Bluetooth: belum terhubung");

  if ($("btnBleConnect")) {
    $("btnBleConnect").disabled = false;
  }

  if ($("btnBleDisconnect")) {
    $("btnBleDisconnect").disabled = true;
  }
}

  function connectMqtt() {
    if (client || !currentUser || $("setSim")?.checked) return;
    if (!window.mqtt || !cfg.MQTT_URL || !cfg.MQTT_USER || cfg.MQTT_USER.startsWith("GANTI_")) {
      setChip("chipMqtt", "MQTT: isi akun web di config.js", "off"); return;
    }
    const id = currentUser.device;
    setText("chipId", id);
    setChip("chipMqtt", "MQTT: menghubungkan…", "off");
    try {
      client = window.mqtt.connect(cfg.MQTT_URL, {
        username: cfg.MQTT_USER, password: cfg.MQTT_PASS,
        reconnectPeriod: 3000, connectTimeout: 10000,
        clean: true
      });
      client.on("connect", () => {
        setChip("chipMqtt", "MQTT: terhubung", "on");
        client.subscribe(`${cfg.TOPIC_ROOT || "cukurukuknt"}/${id}/#`, { qos: 0 });
      });
      client.on("message", (topic, message) => {
        const text = message.toString();
        if (topic.endsWith("/online")) {
          const online = ["1", "true", "online", "on"].includes(text.toLowerCase());
          setChip("chipDevice", online ? "Alat: online" : "Alat: offline", online ? "on" : "off");
          return;
        }
        const reading = normalizePayload(text);
        if (reading) {
          setChip("chipDevice", "Alat: mengirim data", "on");
          processReading(reading);
        }
      });
      client.on("reconnect", () => setChip("chipMqtt", "MQTT: menghubungkan ulang…", "off"));
      client.on("error", () => setChip("chipMqtt", "MQTT: periksa koneksi/akun", "off"));
      client.on("close", () => setChip("chipMqtt", "MQTT: terputus", "off"));
    } catch (err) {
      setChip("chipMqtt", "MQTT: gagal terhubung", "off");
    }
  }
  function disconnectMqtt() {
    if (client) { try { client.end(true); } catch (_) {} client = null; }
    clearInterval(simTimer); simTimer = null;
    if (chart) { chart.destroy(); chart = null; }
  }
  function startSimulation() {
    disconnectMqtt();
    setChip("chipMqtt", "Mode simulasi", "on");
    setChip("chipDevice", "Alat: simulasi", "on");
    simTimer = setInterval(() => {
      const angle = 12 + Math.random() * 48;
      processReading({ angle, bad: angle >= Number(cfg.ANGLE_ON || 40) });
    }, 2000);
   }
   function bindEvents() {
  // Tombol koneksi Bluetooth
     $("btnBleConnect")?.addEventListener("click", connectBle);
     $("btnBleDisconnect")?.addEventListener("click", disconnectBle);

  // Aktivasi audio alarm
     $("btnEnableAudio")?.addEventListener("click", async () => {
       try {
         alarmAudio.muted = true;
         await alarmAudio.play();
         alarmAudio.pause();
         alarmAudio.currentTime = 0;
         alarmAudio.muted = false;

      $("audioHint").hidden = true;
         toast("Audio siap.");
       } catch (error) {
         alarmAudio.muted = false;
         toast("Audio belum bisa diaktifkan. Coba klik kembali.");
       }
     });

     
    $("btnBleDisconnect")?.addEventListener("click", disconnectBle);
    document.querySelectorAll("[data-tab]").forEach(b => b.addEventListener("click", () => switchTab(b.dataset.tab)));
    $("formLogin")?.addEventListener("submit", login);
    $("formRegister")?.addEventListener("submit", register);
    $("navLogout")?.addEventListener("click", logout);
    $("burger")?.addEventListener("click", () => {
      const nav = $("nav"); const open = nav.classList.toggle("open");
      $("burger").setAttribute("aria-expanded", String(open));
    });
    $("btnMute")?.addEventListener("click", () => { muted = !muted; $("btnMute").textContent = muted ? "🔊 Nyalakan alarm" : "🔇 Diamkan"; });
    $("btnAdvice")?.addEventListener("click", () => setText("alertAdvice", tips[Math.floor(Math.random() * tips.length)]));
    $("btnEnableAudio")?.addEventListener("click", () => {
      try { audioContext = new (window.AudioContext || window.webkitAudioContext)(); audioContext.resume(); $("audioHint").hidden = true; toast("Audio siap."); } catch (_) {}
    });
    $("btnNotif")?.addEventListener("click", async () => {
      if (!("Notification" in window)) return toast("Browser ini belum mendukung notifikasi.");
      const permission = await Notification.requestPermission();
      toast(permission === "granted" ? "Notifikasi berhasil diaktifkan." : "Izin notifikasi belum diberikan.");
    });
    $("setSound")?.addEventListener("change", e => { muted = false; if (e.target.checked) $("audioHint").hidden = false; });
    $("setSim")?.addEventListener("change", e => {
      if (e.target.checked) startSimulation();
      else { disconnectMqtt(); connectMqtt(); }
    });
    $("formDevice")?.addEventListener("submit", e => {
      e.preventDefault();
      const id = $("setDevice").value.trim();
      if (!/^[a-z0-9_-]+$/.test(id)) return toast("ID alat hanya boleh huruf kecil, angka, - dan _.");
      const users = read(STORAGE_USERS, []);
      const user = users.find(u => u.email === currentUser.email);
      if (user) { user.device = id; write(STORAGE_USERS, users); currentUser = user; }
      disconnectMqtt(); setText("chipId", id); connectMqtt(); toast("ID alat berhasil disimpan.");
    });
    $("btnClear")?.addEventListener("click", () => {
      if (!confirm("Hapus riwayat dan XP akun ini?")) return;
      const state = dataForUser();
      state.all[state.key] = { xp: 0, goodMs: 0, badMs: 0, episodes: [], history: [], streakMs: 0, bestMs: 0, samples: [] };
      write(STORAGE_DATA, state.all);
      renderDashboard(); toast("Riwayat dan XP sudah direset.");
    });
    window.addEventListener("hashchange", route);
  }

  document.addEventListener("DOMContentLoaded", () => {
    loadSession();
    bindEvents();
    renderRanks();
    route();
  });
})();
