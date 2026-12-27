// Command pipeline: route, try the cloud, fall back to offline, queue for later
import { api, ApiError, canCloud, cloudUrl } from "./api";
import { pack, unpack } from "./crypto";
import { BLOCKED, route } from "./router";
import { dbAll, dbDel, dbPut, log, store, trim, uid } from "./storage";
import type { LocalResult, Route, RunResult } from "./types";
import { $, card, message, toast } from "./ui";
import { addNote } from "./vault";
import { speak } from "./voice";

export interface Hooks { showTab(id: string): void; setLock(value: boolean): Promise<void> }
let hooks: Hooks;
export const initCommands = (h: Hooks) => { hooks = h; };

const NOTE = /^(?:note|save note|remember|yaad rakh)\s*[:\-]?\s+([\s\S]+)/i;
const isLocal = (c: string) => NOTE.test(c) || /^(help|commands|show notes|list notes|status|lock|lockdown)$/i.test(c);

async function localRun(command: string, r: Route): Promise<LocalResult> {
  const t = command.toLowerCase();
  const note = command.match(NOTE);
  if (note) { await addNote(note[1]); return { reply: "Saved to Vault.", done: true }; }
  if (/^(help|commands)$/.test(t)) return { reply: "Offline commands:\nnote: <text>\nshow notes\ntime\nstatus\nlockdown\nOther requests are queued for the cloud AI.", done: true };
  if (/^(show|list) notes$/.test(t)) { hooks.showTab("vault"); return { reply: "Vault opened.", done: true }; }
  if (/^(time|date|what time is it)\??$/.test(t)) return { reply: new Date().toLocaleString(), done: true };
  if (t === "status") return { reply: `Network: ${navigator.onLine ? "online" : "offline"}\nCloud: ${cloudUrl() ? "set" : "not set"}\nQueued: ${(await dbAll("outbox")).length}`, done: true };
  if (/^(lock|lockdown)$/.test(t)) { await hooks.setLock(true); return { reply: "Lockdown activated.", done: true }; }
  return { reply: `Offline: routed to ${r.squad} / ${r.agent}. I cannot answer this without the cloud AI.`, done: false };
}

async function saveHistory(command: string, reply: string, r: Route): Promise<void> {
  await dbPut("history", { id: uid(), time: Date.now(), squad: r.squad, agent: r.agent, ...await pack(JSON.stringify({ command, reply })) });
  await trim("history", 200);
}
async function recentTurns(): Promise<{ command: string; reply: string }[]> {
  const turns: { command: string; reply: string }[] = [];
  for (const h of (await dbAll("history")).slice(-6)) {
    const raw = await unpack(h);
    if (raw) { const x = JSON.parse(raw); turns.push({ command: x.command.slice(0, 4000), reply: x.reply.slice(0, 8000) }); }
  }
  return turns;
}

export async function runCommand(raw: string): Promise<void> {
  const command = raw.trim().slice(0, 4000);
  if (!command) return toast("Type a command first");
  if (store.get("locked", false)) return toast("Locked. Use CONTROL to unlock.");
  const override = $<HTMLSelectElement>("squad").value;
  let r = route(command, override);
  $("squadBadge").textContent = r.squad + " · " + r.agent;
  const view = card($("feed"), "You → " + r.squad + " / " + r.agent, command + "\n\n…");
  const finish = (source: string, reply: string) => {
    view.firstChild!.textContent = `${source} · ${r.squad} / ${r.agent}`;
    view.lastChild!.textContent = command + "\n\n" + reply;
    view.scrollIntoView({ block: "end" });
    if (store.get("tts", false)) speak(reply);
  };
  try {
    if (BLOCKED.test(command)) { finish("GUARD", "Guard firewall blocked this destructive command."); return log("Blocked a destructive command"); }
    let why = "";
    if (!isLocal(command) && canCloud()) {
      try {
        const res = await api<RunResult>("/run", { command, squad: override || null, history: await recentTurns() });
        r = { squad: res.squad, agent: res.agent };
        finish("CLOUD", res.reply);
        if (!res.blocked) await saveHistory(command, res.reply, r);
        return log("Cloud: " + r.squad + "/" + r.agent);
      } catch (e) {
        why = e instanceof ApiError ? e.message : "Server unreachable";
        toast(why + " – using offline mode");
      }
    }
    const out = await localRun(command, r);
    let reply = out.reply;
    if (!out.done) {
      await dbPut("outbox", { id: uid(), time: Date.now(), squad: override, ...await pack(command) });
      reply += "\nQueued; it will be sent when the cloud is reachable.";
    }
    finish("LOCAL", why ? why + ".\n" + reply : reply);
    if (!isLocal(command)) await saveHistory(command, reply, r);
    log("Local: " + r.squad + "/" + r.agent);
  } catch (e) {
    finish("ERROR", message(e));
  }
}

let flushing = false;
export async function flushOutbox(): Promise<number> {
  if (flushing || !canCloud() || store.get("locked", false)) return 0;
  flushing = true;
  let sent = 0;
  try {
    for (const item of await dbAll("outbox")) {
      const command = await unpack(item);
      if (!command) continue; // encrypted: waits for the passphrase
      const res = await api<RunResult>("/run", { command, squad: item.squad || null });
      if (res.blocked && /lockdown/i.test(res.reply)) break;
      await dbDel("outbox", item.id);
      card($("feed"), `SYNCED · ${res.squad} / ${res.agent}`, command + "\n\n" + res.reply);
      await saveHistory(command, res.reply, res);
      sent++;
    }
  } catch (e) { log("Sync paused: " + message(e)); }
  finally { flushing = false; }
  return sent;
}
