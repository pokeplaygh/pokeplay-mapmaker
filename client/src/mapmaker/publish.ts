// Map Maker: the "Publish" dialog. Shows what differs from the live game and runs tools/publish.sh
// (check only, or the real release: pictures, live, then live checks), with its log.
import { api, type Pending, type PublishJob } from "./api";
import type { App } from "./main";
import { clear, confirmBox, h, modal, toast } from "./ui";

const WHAT = { new: ["🆕", "New map"], changed: ["✏️", "Changed"], removed: ["🗑️", "Removed"] } as const;

export async function publishDialog(app: App) {
  if (!(await app.guardUnsaved())) return;
  const body = h("div", { class: "pub" }, h("p", { class: "note" }, "Comparing your maps with the live game…"));
  let open = true;
  let timer = 0;
  const close = modal("Publish to the live game", body, [{ label: "Close", value: "close" }], { wide: true, onOpen: (root) => root.classList.add("pub-modal") }).then(() => { open = false; clearTimeout(timer); });

  let nothing = true;
  const logBox = h("pre", { class: "pub-log" });
  const state = h("div", { class: "pub-state" });
  const actions = h("div", { class: "pub-actions" });

  const render = (p: Pending) => {
    clear(body);
    const list = h("div", { class: "pub-list" });
    for (const c of p.changes) {
      const [icon, label] = WHAT[c.what];
      list.append(h("div", { class: `pub-row ${c.what}` }, h("span", {}, icon), h("b", {}, c.name || `map #${c.number}`), h("span", { class: "meta" }, `${label} · #${c.number}`)));
    }
    if (p.pictures.length) list.append(h("div", { class: "pub-row" }, h("span", {}, "🖼️"), h("b", {}, `New pictures for ${p.pictures.length} map${p.pictures.length > 1 ? "s" : ""}`), h("span", { class: "meta" }, p.pictures.map((n) => `#${n}`).join(", "))));
    if (p.wild) list.append(h("div", { class: "pub-row" }, h("span", {}, "🌿"), h("b", {}, "Wild Pokémon"), h("span", { class: "meta" }, "changed")));
    nothing = !p.changes.length && !p.pictures.length && !p.wild;
    body.append(
      h("h3", {}, nothing ? "Everything is already live" : "What will go live"),
      nothing ? h("p", { class: "note" }, "Your maps match the live game. Nothing to publish.") : list,
      h("div", { class: "pub-how" },
        h("b", {}, "How publishing works"),
        h("ol", {},
          h("li", {}, "Your map pictures are uploaded and checked first. If that fails, nothing goes live."),
          h("li", {}, "Then your maps go to the live game (about 2 minutes)."),
          h("li", {}, "Afterwards it checks that every map picture loads on live and that the game answers.")),
        p.changes.some((c) => c.what === "changed" && c.number < 10000)
          ? h("p", { class: "warn" }, "⚠ You changed maps that players already use. Players on those maps see the new version the next time they enter them.") : null),
      actions, state, logBox);
    clear(actions).append(
      h("button", { class: "btn", title: "Run every check, change nothing", on: { click: () => run(true) } }, "🔍 Check only"),
      h("button", { class: "btn primary", disabled: nothing, on: { click: () => run(false) } }, "🚀 Publish to live"));
    show(p.job);
    if (p.job.running) poll();
  };

  // on opening, an old "Check only" run is not shown again (a running job or the last real publish is)
  let ranHere = false;
  const show = (j: PublishJob & { log?: string }) => {
    if (!ranHere && !j.running && j.check) j = { ...j, started: 0, log: "" };
    if (j.log !== undefined) { logBox.textContent = j.log; logBox.scrollTop = logBox.scrollHeight; }
    logBox.style.display = j.started ? "" : "none";
    for (const b of actions.querySelectorAll<HTMLButtonElement>("button")) b.disabled = j.running || (b.classList.contains("primary") && nothing);
    clear(state);
    if (!j.started) return;
    const secs = Math.round(((j.ended || Date.now()) - j.started) / 1000);
    const time = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
    if (j.running) state.append(h("div", { class: "pub-badge run" }, h("span", { class: "spin" }), j.check ? `Checking… ${time}` : `Publishing… ${time} (you can close this window; it keeps going)`));
    else if (j.code === 0) state.append(h("div", { class: "pub-badge ok" }, j.check ? "✅ Check passed: ready to publish" : `✅ Published! Your maps are live (${time}).`));
    else state.append(h("div", { class: "pub-badge err" }, j.check ? "⛔ The check found a problem (see below). Nothing was changed."
      : /live NOT deployed|Nothing was published/.test(j.log ?? "") ? "⛔ Stopped before the live game: live was not changed. See below."
      : "⚠ Something failed after the live step. Read the log below and tell Claude."));
  };

  const poll = async () => {
    if (!open) return;
    const j = await api.publishStatus().catch(() => null);
    if (!j || !open) return;
    show(j);
    if (j.running) timer = window.setTimeout(poll, 1500);
    else if (!j.check && j.code === 0) { toast("Published to the live game.", "ok", 6000); void refresh(); }
  };

  const run = async (check: boolean) => {
    if (!check && !(await confirmBox("Publish to the live game?",
      "Your maps go to the live game in about 2 minutes, and players will see them. A check runs afterwards.", "Publish"))) return;
    ranHere = true;
    const r = await api.publish(check);
    if (!r.ok) { toast(r.error ?? "Could not start.", "err"); return; }
    poll();
  };

  const refresh = async () => {
    try { const p = await api.pending(); if (!open) return; render(p); const j = await api.publishStatus(); show(j); }
    catch (e) { clear(body).append(h("p", { class: "warn" }, `Could not compare with the live game: ${(e as Error).message}`)); }
  };
  void refresh();
  await close;
}
