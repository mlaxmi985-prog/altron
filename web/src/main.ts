// Wires the CORE, VOICE, CONTROL, HUD, VAULT and SETTINGS tabs
import { api, canCloud, cloudUrl } from "./api";
import { forgetKey, newSalt, pinHash, requireSecure, useKey } from "./crypto";
import { flushOutbox, initCommands, runCommand } from "./commands";
import { AGENT_COUNT, OMEGA, SQUADS } from "./router";
import { dbAll, dbClear, log, store, STORES } from "./storage";
import { $, confirmTap, input, message, on, safe, toast } from "./ui";
import { addNote, backupJson, importBackup, renderNotes, syncVault } from "./vault";
import { listen, stopSpeaking, voiceSupport } from "./voice";
import type { LogLine } from "./types";

// ---------- Voice ----------
window.onVoiceResult = (text) => { showTab("core"); safe(() => runCommand(text)); };
window.onVoiceError = (msg) => { $("mic").textContent = "Speak a command"; toast(msg); };
window.onVoiceState = (state) => { $("mic").textContent = state === "listening" ? "Listening…" : "Speak a command"; };
window.onExportDone = (msg) => toast(msg);
on("mic", listen);
on("ttsBtn", () => { store.set("tts", !store.get("tts", false)); paint(); toast("Voice reply " + (store.get("tts", false) ? "on" : "off")); });
on("stopTts", () => { stopSpeaking(); toast("Stopped"); });

// ---------- Owner control and lockdown ----------
let verified = false;
type Pin = { salt: string; hash: string };
const savedPin = () => store.get<Pin | null>("pin", null);

function isOwner(): boolean {
  if (!savedPin() || verified) return true;
  toast("Enter the owner PIN first");
  return false;
}
on("pinBtn", async () => {
  const pin = input("pin").value, saved = savedPin();
  if (pin.length < 4) return toast("PIN needs 4+ characters");
  requireSecure();
  if (!saved) {
    const salt = newSalt();
    store.set("pin", { salt, hash: await pinHash(pin, salt) });
    verified = true; toast("Owner PIN set");
  } else {
    verified = (await pinHash(pin, saved.salt)) === saved.hash;
    toast(verified ? "Owner verified" : "Wrong PIN");
  }
  input("pin").value = ""; paint();
});
async function setLock(value: boolean): Promise<void> {
  store.set("locked", value);
  if (value) verified = false; // unlocking needs the PIN again
  paint();
  let note = "";
  if (cloudUrl() && navigator.onLine) {
    try { await api("/lockdown", { locked: value }, 15000); } catch { note = " (cloud not updated)"; }
  }
  toast((value ? "Lockdown ON" : "Control returned") + note);
  log(value ? "Lockdown ON" : "Lockdown OFF");
}
on("lockBtn", () => setLock(true));
on("unlockBtn", async () => { if (isOwner()) await setLock(false); });
document.querySelectorAll<HTMLElement>("[data-job]").forEach((b) => on(b, async () => {
  if (!isOwner()) return;
  if (store.get("locked", false)) return toast("System is locked");
  if (!canCloud()) return toast("Cloud is not available");
  await api("/automation/" + b.dataset.job, {}, 30000);
  toast("Ran " + b.dataset.job);
}));
on("syncBtn", async () => { if (isOwner()) toast("Sent " + (await flushOutbox()) + " queued command(s)"); });
on("bgBtn", () => {
  if (!isOwner()) return;
  if (!window.Android) return toast("Available only in the APK");
  const enabled = !store.get("background", false);
  if (enabled && !cloudUrl().startsWith("https://")) return toast("Save an https API URL first");
  window.Android.setBackground(enabled, cloudUrl());
  store.set("background", enabled); paint();
  toast(enabled ? "Server check runs about every 15 minutes" : "Background check off");
});

// ---------- Vault ----------
on("passBtn", async () => {
  if (input("pass").value.length < 6) return toast("Use 6+ characters");
  try { await useKey(input("pass").value); }
  catch (e) { return toast(e instanceof DOMException && e.name === "OperationError" ? "Wrong passphrase" : message(e)); }
  input("pass").value = "";
  await renderNotes(); toast("Encryption unlocked");
  safe(flushOutbox);
});
on("saveNote", async () => {
  const box = $<HTMLTextAreaElement>("note"), text = box.value.trim();
  if (!text) return toast("Note is empty");
  if (store.get("locked", false)) return toast("System is locked");
  await addNote(text); box.value = ""; toast("Note saved");
});
input("search").addEventListener("input", () => safe(renderNotes));
on("exportBtn", async () => {
  if (!isOwner()) return;
  const json = await backupJson(); // encrypted notes stay encrypted
  if (window.Android) return window.Android.saveFile("altron-vault.json", json);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  a.download = "altron-vault.json"; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast("Export started");
});
on("importBtn", () => { if (isOwner()) input("file").click(); });
input("file").addEventListener("change", () => safe(async () => {
  const file = input("file").files?.[0];
  if (!file) return;
  try { toast("Imported " + (await importBackup(await file.text())) + " note(s)"); }
  finally { input("file").value = ""; }
}));
on("cloudSync", async () => {
  if (!isOwner()) return;
  toast("Syncing…");
  toast("Synced " + (await syncVault()) + " note(s)");
});

// ---------- Settings ----------
function saveCloud(): boolean {
  const url = input("url").value.trim().replace(/\/+$/, "");
  if (url && !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url)) { toast("URL must start with https://"); return false; }
  store.set("url", url); store.set("token", input("token").value.trim()); paint();
  return true;
}
on("saveUrl", () => { if (isOwner() && saveCloud()) { toast("Settings saved"); safe(flushOutbox); } });
on("ping", async () => {
  if (!isOwner() || !saveCloud()) return;
  if (!cloudUrl()) return toast("Enter the API URL first");
  toast("Testing… a sleeping server can take a minute");
  const start = performance.now();
  try {
    const s = await api<{ ai: boolean; database: boolean }>("/status", undefined, 70000);
    store.set("latency", Math.round(performance.now() - start));
    toast(`Connected · AI ${s.ai ? "ready" : "key missing"} · database ${s.database ? "on" : "off"}`);
  } catch (e) { toast("Failed: " + message(e)); }
});
on("theme", () => { store.set("minimal", !store.get("minimal", false)); paint(); toast("Theme changed"); });
function clearScreen(): void {
  $("feed").textContent = ""; $("cloudLogs").textContent = "No data yet.";
}
on("clearCache", async (el) => {
  if (!isOwner() || !confirmTap(el)) return;
  for (const s of ["history", "outbox", "logs"] as const) await dbClear(s);
  clearScreen(); store.set("latency", null);
  toast("Cache cleared (Vault kept)");
});
on("reset", async (el) => {
  // Works without the PIN (in case it is forgotten) because it erases this phone's data
  if (!confirmTap(el)) return;
  window.Android?.setBackground(false, "");
  for (const s of STORES) await dbClear(s);
  store.clear(); forgetKey(); verified = false;
  input("url").value = input("token").value = "";
  clearScreen(); paint(); await renderNotes(); toast("App reset");
});

// ---------- HUD, tabs and status ----------
function paint(): void {
  const locked = store.get("locked", false);
  document.body.classList.toggle("minimal", store.get("minimal", false));
  $("netBadge").textContent = locked ? "LOCKED" : canCloud() ? "CLOUD" : "OFFLINE";
  $("netBadge").style.color = locked ? "var(--bad)" : canCloud() ? "var(--ok)" : "var(--dim)";
  $("modeBtn").textContent = "Mode: " + (store.get("offline", false) ? "Offline" : "Auto");
  $("ttsBtn").textContent = "Voice reply: " + (store.get("tts", false) ? "On" : "Off");
  $("bgBtn").textContent = "Background check: " + (store.get("background", false) ? "On" : "Off");
  $("pinBtn").textContent = !savedPin() ? "Set PIN" : verified ? "Verified" : "Verify";
  $("lockBtn").classList.toggle("on", locked);
  $("voiceInfo").textContent = voiceSupport();
}
function paintDevice(): void {
  if (!window.Android) return;
  try {
    const d = JSON.parse(window.Android.deviceInfo());
    $("device").textContent = `${d.model} · Android ${d.android}\nBattery: ${d.battery}%\nMicrophone permission: ${d.microphone ? "granted" : "not granted"}\nSpeech service: ${d.speech ? "available" : "missing"}\nBackground check: ${d.lastCheck}`;
  } catch (e) { $("device").textContent = message(e); }
}
async function paintHud(): Promise<void> {
  paintDevice();
  $("stats").textContent = `Active: ${$("squadBadge").textContent}\nNetwork: ${navigator.onLine ? "online" : "offline"}\nSystem: ${store.get("locked", false) ? "locked" : "ready"}\nLatency: ${store.get("latency", null) ?? "–"} ms\nQueued: ${(await dbAll("outbox")).length}\nAgents: ${AGENT_COUNT}`;
  $("localLogs").textContent = (await dbAll("logs")).slice(-20).reverse()
    .map((l: LogLine) => new Date(l.time).toLocaleTimeString() + "  " + l.message).join("\n") || "No logs yet.";
}
let fetching = false;
async function fetchLogs(): Promise<void> {
  if (!canCloud()) { $("cloudLogs").textContent = "Cloud not available."; return; }
  if (fetching) return;
  fetching = true;
  try {
    const start = performance.now();
    const res = await api<{ logs: { time: string; level: string; message: string }[] }>("/logs?limit=30", undefined, 20000);
    store.set("latency", Math.round(performance.now() - start));
    $("cloudLogs").textContent = res.logs.reverse().map((l) => `${new Date(l.time).toLocaleTimeString()} ${l.level}  ${l.message}`).join("\n") || "No logs yet.";
  } catch (e) { $("cloudLogs").textContent = message(e); }
  finally { fetching = false; }
}
const refreshHud = async () => { await paintHud(); await fetchLogs(); await paintHud(); };
function showTab(id: string): void {
  document.querySelectorAll("section").forEach((s) => s.classList.toggle("on", s.id === id));
  document.querySelectorAll<HTMLElement>("nav button").forEach((b) => b.classList.toggle("on", b.dataset.tab === id));
  if (id === "hud") safe(refreshHud);
  if (id === "vault") safe(renderNotes);
}
document.querySelectorAll<HTMLElement>("nav button").forEach((b) => on(b, () => showTab(b.dataset.tab!)));
on("refresh", async () => { await refreshHud(); toast("Refreshed"); });
on("modeBtn", () => {
  store.set("offline", !store.get("offline", false)); paint();
  toast(store.get("offline", false) ? "Offline mode" : "Auto mode");
  safe(flushOutbox);
});
async function send(): Promise<void> {
  const v = input("cmd").value; input("cmd").value = "";
  await runCommand(v);
}
on("send", send);
input("cmd").addEventListener("keydown", (e) => { if (e.key === "Enter") safe(send); });

// ---------- Start ----------
initCommands({ showTab, setLock });
const squadList = $<HTMLSelectElement>("squad");
[OMEGA.squad, ...Object.keys(SQUADS)].forEach((s) => squadList.add(new Option(s, s)));
input("url").value = cloudUrl();
input("token").value = store.get("token", "");
addEventListener("online", () => { paint(); safe(flushOutbox); });
addEventListener("offline", paint);
setInterval(() => {
  paint(); safe(flushOutbox);
  if ($("hud").classList.contains("on") && !document.hidden) safe(refreshHud);
}, 30000);
paint();
safe(flushOutbox);
