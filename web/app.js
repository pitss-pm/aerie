"use strict";
// Aerie's own pages: live cameras, kept events and links to the mesh and
// settings. It uses only the browser and Aerie's JSON API.

const $ = (id) => document.getElementById(id);
const size = (b) => (b >= 1e9 ? (b / 1e9).toFixed(1) + " GB" : b >= 1e6 ? (b / 1e6).toFixed(1) + " MB" : Math.round(b / 1e3) + " KB");
const count = (n, one) => `${n} ${n === 1 ? one : one + "s"}`;

async function api(path, opts) {
  const r = await fetch(path, opts);
  if (r.status === 401) {
    location.href = "/login";
    throw new Error("Signed out");
  }
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error((data && data.message) || r.statusText);
  return data;
}

// --- Live view ---------------------------------------------------------------
// The server sends fragmented MP4 over a websocket; the browser plays it with
// MSE. It reconnects on its own when the camera or the network drops.
function play(video, camera, onstate) {
  let stopped = false;
  const open = () => {
    if (stopped) return;
    const ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/live/mse/api/ws?src=" + encodeURIComponent(camera));
    ws.binaryType = "arraybuffer";
    let source = null;
    let buffer = null;
    let queue = [];
    const push = () => {
      if (!buffer || buffer.updating || !queue.length) return;
      try {
        buffer.appendBuffer(queue.shift());
      } catch (e) {
        if (e.name === "QuotaExceededError") queue = queue.slice(-2);
        else if (e.name !== "InvalidStateError") console.warn(e);
      }
    };
    // Keep only the last half minute buffered, or the buffer grows forever.
    const trim = () => {
      if (!buffer || buffer.updating || video.buffered.length === 0) return;
      const end = video.buffered.end(video.buffered.length - 1);
      if (end - video.currentTime > 30) {
        try {
          buffer.remove(video.currentTime - 3, end - 20);
        } catch (e) { /* removed at the next chance */ }
      }
    };
    ws.onopen = () => ws.send(JSON.stringify({ type: "mse", value: "avc1,hvc1" }));
    ws.onmessage = (e) => {
      if (typeof e.data === "string") {
        const m = JSON.parse(e.data);
        if (m.type === "mse") {
          source = new MediaSource();
          video.src = URL.createObjectURL(source);
          source.addEventListener("sourceopen", () => {
            buffer = source.addSourceBuffer(m.value);
            buffer.addEventListener("updateend", () => { push(); trim(); });
            video.play().catch(() => {});
            onstate("live");
            push();
          }, { once: true });
        } else if (m.type === "error") {
          onstate(m.value);
        }
        return;
      }
      queue.push(new Uint8Array(e.data));
      push();
    };
    ws.onclose = () => {
      onstate("reconnecting");
      if (!stopped) setTimeout(open, 2000);
    };
    ws.onerror = () => ws.close();
  };
  open();
  return () => { stopped = true; };
}

async function loadCameras() {
  const cameras = await api("/api/cameras");
  const box = $("cameras");
  box.replaceChildren();
  let shown = 0;
  for (const c of cameras) {
    const tile = document.createElement("figure");
    tile.className = "camera";
    const caption = document.createElement("figcaption");
    if (!c.running_here) {
      caption.textContent = `${c.name} · on ${c.owner || "another device"}`;
      tile.append(caption);
      box.append(tile);
      continue;
    }
    shown++;
    const video = document.createElement("video");
    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;
    caption.textContent = c.name;
    tile.append(video, caption);
    play(video, c.name, (s) => { caption.textContent = `${c.name} · ${s}`; });
    box.append(tile);
  }
  $("no-cameras").hidden = shown > 0;
}

// --- Events ------------------------------------------------------------------
function openEvent(e) {
  $("view-title").textContent = `${e.camera} · ${e.label} · ${new Date(e.start_time * 1000).toLocaleString()}`;
  $("view-video").src = `/api/events/${e.id}/clip.mp4`;
  $("view").showModal();
}

async function loadEvents() {
  const list = await api("/api/events?limit=100");
  $("no-events").hidden = list.length > 0;
  const head = document.createElement("tr");
  for (const h of ["Time", "Picture", "Camera", "Label", "Score", "State", ""]) head.append(Object.assign(document.createElement("th"), { textContent: h }));
  const rows = list.map((e) => {
    const tr = document.createElement("tr");
    const img = new Image(96, 54);
    img.className = "thumb";
    img.loading = "lazy";
    img.alt = "";
    img.src = `/api/events/${e.id}/thumbnail.jpg`;
    const picCell = document.createElement("td");
    picCell.append(img);
    picCell.style.cursor = "pointer";
    picCell.onclick = () => openEvent(e);
    const view = Object.assign(document.createElement("button"), { textContent: "View" });
    view.onclick = () => openEvent(e);
    const del = Object.assign(document.createElement("button"), { textContent: "Delete", className: "danger" });
    del.onclick = async () => {
      if (!confirm("Delete this event? The recordings stay.")) return;
      await api(`/api/events/${e.id}`, { method: "DELETE" });
      loadEvents();
    };
    const cell = (text) => Object.assign(document.createElement("td"), { textContent: text });
    const actions = document.createElement("td");
    actions.append(view, del);
    tr.append(cell(new Date(e.start_time * 1000).toLocaleString()), picCell, cell(e.camera), cell(e.label),
      cell(((e.top_score || e.score) * 100).toFixed(0) + "%"), cell(e.end_time ? "ended" : "going"), actions);
    return tr;
  });
  $("event-rows").replaceChildren(head, ...rows);
}

// --- Tabs --------------------------------------------------------------------
function show() {
  const events = location.hash === "#events";
  $("live").hidden = events;
  $("events").hidden = !events;
  $("tab-live").toggleAttribute("aria-current", !events);
  $("tab-events").toggleAttribute("aria-current", events);
}

async function start() {
  show();
  try {
    await loadCameras();
    await loadEvents();
    $("state").hidden = true;
  } catch (e) {
    $("state").textContent = e.message;
  }
}
addEventListener("hashchange", () => { show(); if (location.hash === "#events") loadEvents().catch((e) => { $("state").textContent = e.message; $("state").hidden = false; }); });
$("view-close").onclick = () => { $("view-video").pause(); $("view-video").removeAttribute("src"); $("view").close(); };
start();
