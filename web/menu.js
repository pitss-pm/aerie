// Joins Aerie's own parts to the web UI, which rebuilds itself as the user
// moves around: a link to the mesh page, Storage and Memory in the settings,
// and a status bar on every page.
(() => {
  if (top !== self) return; // a page shown inside the settings has no bar
  const own = location.pathname.startsWith("/aerie/");
  const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const icon = (d, size = 14) => {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [k, v] of Object.entries({ width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, v);
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", d); s.append(p); s.style.flex = "none";
    return s;
  };
  const ICONS = {
    mesh: "M12 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM5 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM10.600 7.700 6.400 16.300M13.400 7.700l4.200 8.600M8 19h8",
    storage: "M4 5c0-1.700 3.600-3 8-3s8 1.300 8 3-3.600 3-8 3-8-1.300-8-3zM4 5v14c0 1.700 3.600 3 8 3s8-1.300 8-3V5M4 12c0 1.700 3.600 3 8 3s8-1.300 8-3",
    cpu: "M6 6h12v12H6zM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4",
    net: "M7 20V4M3 8l4-4 4 4M17 4v16M13 16l4 4 4-4",
    disk: "M3 13h18v7H3zM3 13l3-9h12l3 9M7 16.500h.01",
  };

  // --- Menu ---
  function menu() {
    if (document.getElementById("aerie-mesh-link")) return;
    const links = ['a[href$="/export"]', 'a[href$="/explore"]', 'a[href$="/review"]'].flatMap(q => [...document.querySelectorAll(q)]);
    const link = links[0];
    if (!link) return;
    // The group that holds the links to the pages: a side bar on computers, a
    // bottom bar on phones.
    let item = link;
    while (item.parentElement && item.parentElement.querySelectorAll("a[href]").length < 3) item = item.parentElement;
    // Dress it like a link to a page that is not open, so that size and
    // spacing are the UI's own.
    const model = links.find(l => l.getAttribute("href") !== location.pathname) || link;
    const mesh = icon(ICONS.mesh, 20);
    mesh.setAttribute("class", model.querySelector("svg")?.getAttribute("class") || "");
    const a = el("a", { id: "aerie-mesh-link", href: "/aerie/mesh", title: "Mesh", className: model.className }, mesh);
    a.setAttribute("aria-label", "Mesh");
    item.after(a);
  }

  // --- Settings ---
  const TABS = { cameras: "Cameras", storage: "Storage", memory: "Memory" };
  let shown = null;
  function settings() {
    if (location.pathname !== "/settings") { shown = null; return; }
    const first = document.querySelector("[data-nav-item]");
    if (!first) return;
    const group = first.parentElement, page = group.closest(".size-full")?.lastElementChild;
    if (!page) return;
    if (!group.querySelector("[data-aerie-tab]")) {
      for (const [key, name] of Object.entries(TABS)) {
        const b = el("button", { type: "button", className: first.className }, el("div", { textContent: name }));
        b.dataset.aerieTab = key;
        b.onclick = () => { history.replaceState(history.state, "", "#" + key); show(key); };
        group.append(b);
      }
      group.addEventListener("click", e => {
        if (shown && e.target.closest("[data-nav-item]")) { history.replaceState(history.state, "", location.pathname); show(null); }
      }, true);
      const asked = location.hash.slice(1);
      shown = TABS[asked] ? asked : null;
    }
    const want = shown, frame = document.getElementById("aerie-settings");
    for (const b of group.querySelectorAll("[data-aerie-tab]")) {
      const on = b.dataset.aerieTab === want;
      if (b.getAttribute("aria-pressed") !== String(on)) {
        b.setAttribute("aria-pressed", on);
        b.style.background = on ? "hsl(var(--selected, 217 91% 60%))" : "";
        b.style.color = on ? "#fff" : "";
      }
    }
    const native = [...group.querySelectorAll("[data-nav-item]")];
    for (const n of native) if (n.style.opacity !== (want ? "0.6" : "")) n.style.opacity = want ? "0.6" : "";
    for (const n of native) if (n.style.background !== (want ? "transparent" : "")) n.style.background = want ? "transparent" : "";
    const host = frame?.parentElement || page;
    if (host.style.paddingBottom !== (want ? "0px" : "")) { host.style.paddingBottom = want ? "0px" : ""; host.style.minHeight = want ? "0" : ""; host.style.flex = want ? "1 1 0" : ""; host.style.height = want ? "auto" : ""; }
    for (const c of host.children) if (c.id !== "aerie-settings" && c.style.display !== (want ? "none" : "")) c.style.display = want ? "none" : "";
    if (!want) { frame?.remove(); return; }
    const src = "/aerie/settings?tab=" + want;
    if (frame?.getAttribute("src") === src) return;
    frame?.remove();
    const f = el("iframe", { id: "aerie-settings", title: TABS[want] + " settings" });
    f.setAttribute("src", src);
    f.style.cssText = "width:100%;height:100%;flex:1;border:0;background:transparent";
    page.append(f);
    group.querySelector(`[data-aerie-tab=${want}]`).scrollIntoView({ block: "nearest", inline: "end" });
  }
  function show(key) { shown = key; settings(); }

  // --- Status bar ---
  const size = b => b >= 1e12 ? (b / 1e12).toFixed(1) + " TB" : b >= 1e9 ? (b / 1e9).toFixed(0) + " GB" : Math.round(b / 1e6) + " MB";
  const rate = b => b >= 1e6 ? (b / 1e6).toFixed(1) + " MB/s" : Math.round(b / 1e3) + " KB/s";
  const bar = el("div", { id: "aerie-bar" });
  bar.setAttribute("role", "status"); bar.setAttribute("aria-live", "off"); bar.setAttribute("aria-label", "System status");
  bar.style.cssText = "display:flex;align-items:center;gap:14px;min-width:0;overflow-x:auto;scrollbar-width:none;white-space:nowrap;font-size:12px;line-height:1;font-variant-numeric:tabular-nums";
  const part = (name, href) => {
    const text = el("span");
    const p = el("a", { href }, icon(ICONS[name]), text);
    p.style.cssText = "display:flex;align-items:center;gap:5px;flex:none;color:inherit;text-decoration:none";
    bar.append(p);
    return (value, title, bad) => {
      if (text.textContent !== value) text.textContent = value;
      p.title = title; p.setAttribute("aria-label", title); p.hidden = !value; p.style.display = value ? "flex" : "none"; p.style.color = bad ? "#eb6263" : "inherit";
    };
  };
  const ownSettings = own ? "/aerie/#/settings?tab=" : "/settings#";
  const set = { storage: part("storage", ownSettings + "storage"), mem: part("cpu", ownSettings + "memory"), space: part("disk", "/aerie/mesh"), total: part("net", "/aerie/mesh"), cpu: part("cpu", "/aerie/mesh"), net: part("net", "/aerie/mesh"), disk: part("disk", "/aerie/mesh"), mesh: part("mesh", "/aerie/mesh") };
  bar.firstChild.addEventListener("click", e => { if (location.pathname === "/settings") { e.preventDefault(); show("storage"); } });

  function place() {
    const native = own ? null : document.querySelector('div[class*="bottom-0"][class*="h-8"][class*="justify-between"]');
    const root = document.getElementById("pageRoot");
    if (native) {
      if (bar.parentElement !== native) { native.prepend(bar); bar.style.position = ""; }
      if (root?.style.top) root.style.top = "";
    } else if (own || root) {
      if (bar.parentElement === document.body) return;
      document.body.append(bar);
      Object.assign(bar.style, { position: "fixed", left: 0, right: 0, zIndex: 40, height: own ? "32px" : "26px", padding: "0 12px",
        background: own ? "var(--panel)" : "hsl(var(--background-alt, 0 0% 9%))", [own ? "bottom" : "top"]: 0, [own ? "borderTop" : "borderBottom"]: own ? "1px solid var(--line)" : "1px solid #8884" });
      // Phones have no status bar of their own, so make room at the top.
      if (root && !own) root.style.top = "26px";
    }
  }

  function draw(o) {
    const tight = innerWidth < 640; // all of it has to fit on a phone
    bar.style.gap = tight ? "9px" : "14px"; bar.style.fontSize = tight ? "11px" : "12px";
    const pair = (a, b) => { const m = Math.max(a, b) >= 1e5, f = v => (v / (m ? 1e6 : 1e3)).toFixed(m ? 1 : 0); return [f(a), f(b), m ? "MB/s" : "KB/s"]; };
    const me = o.nodes.find(n => n.self) || {}, l = me.load || {}, s = o.storage;
    const share = s.total ? ` ${size(s.used)} of ${size(s.total)}` : s.bytes ? " " + size(s.bytes) : "";
    set.storage(s.error ? `${s.name}: uploads failing` : tight ? `${s.name}${s.total ? ` ${(s.used / s.total * 100).toFixed(0)}%` : share}` : `${s.name}${share} ↑ ${rate(l.upload || 0)}`,
      s.error || `Recordings go to ${s.name}${s.detail ? " (" + s.detail + ")" : ""}. ${s.recordings.toLocaleString()} recordings, ${s.queued} waiting to be sent`, !!s.error);
    set.mem(me.mem_budget ? `${tight ? "" : "Mem "}${size(l.mem_used || 0)}/${size(me.mem_budget)}` : "",
      `Video held in memory: ${size(l.mem_used || 0)} of ${size(me.mem_budget)}${l.pressure ? ". The system is short of memory" : ""}`, l.pressure);
    set.space(l.disk_total ? `${tight ? "" : "Disk "}${size(l.disk_free)} free` : "",
      `System disk: ${size(l.disk_free)} free of ${size(l.disk_total)}`, l.disk_free < l.disk_total * 0.05);
    set.total(`${tight ? "Σ" : "Total "}↓${size(l.received || 0)} ↑${size(l.sent || 0)}`, `Since Aerie started: ${size(l.received || 0)} received from cameras, ${size(l.sent || 0)} sent to storage`);
    const cpu = l.cpu >= 0 ? l.cpu : l.own;
    set.cpu(cpu >= 0 ? `${tight ? "" : "CPU "}${cpu.toFixed(0)}%` : "", l.cpu >= 0 ? `The whole machine uses ${l.cpu.toFixed(0)}% of its processor, Aerie ${Math.max(l.own, 0).toFixed(1)}%` : "Processor use by Aerie");
    const known = l.net_in >= 0, cams = Object.values(l.cameras || {}).reduce((a, b) => a + b, 0);
    const [down, up, unit] = pair(known ? l.net_in : cams, known ? l.net_out : l.upload || 0), [r, w, du] = pair(Math.max(l.disk_read, 0), Math.max(l.disk_write, 0));
    set.net(tight ? `↓${down} ↑${up} ${unit}` : `Net ↓ ${down} ↑ ${up} ${unit}`, known ? "Network traffic of the whole machine" : "Network traffic of Aerie");
    set.disk(l.disk_read >= 0 ? tight ? `R${r} W${w} ${du}` : `Disk read ${r} write ${w} ${du}` : "", "Disk traffic of the whole machine: read and written");
    set.mesh(o.mesh ? tight ? String(o.nodes.length) : `${o.nodes.length} ${o.nodes.length === 1 ? "node" : "nodes"}` : "", "Devices in the mesh");
  }
  async function poll() {
    if (!document.hidden) {
      try {
        const r = await fetch("/api/aerie/overview");
        if (r.status === 401) return;
        if (r.ok) { const o = await r.json(); draw(o); window.dispatchEvent(new CustomEvent("aerie-overview", { detail: o })); }
        else throw 0;
      } catch { set.storage("Aerie does not answer", "Trying again", true); window.dispatchEvent(new CustomEvent("aerie-overview", { detail: null })); }
    }
    setTimeout(poll, 2000);
  }

  const update = () => { if (!own) { menu(); settings(); } place(); };
  let queued = false;
  new MutationObserver(() => { if (!queued) { queued = true; setTimeout(() => { queued = false; update(); }, 30); } }).observe(document.documentElement, { childList: true, subtree: true });
  addEventListener("hashchange", () => { const k = location.hash.slice(1); if (TABS[k]) show(k); });
  update();
  poll();
})();
