// Adds Aerie's storage page to the web UI's menu, which is rebuilt as the user
// moves around.
(() => {
  const ID = "aerie-storage-link";
  const make = () => {
    const a = document.createElement("a");
    a.id = ID;
    a.href = "/aerie/storage";
    a.title = "Storage and retention";
    a.setAttribute("aria-label", a.title);
    a.className = "flex flex-col justify-center items-center rounded-lg text-secondary-foreground bg-secondary hover:bg-muted";
    a.style.cssText = "width:36px;height:36px;flex:none";
    a.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></svg>';
    return a;
  };
  const place = () => {
    if (document.getElementById(ID)) return;
    // The group that holds the links to the pages: a side bar on computers, a
    // bottom bar on phones.
    const link = document.querySelector('a[href$="/export"]') || document.querySelector('a[href$="/explore"]');
    if (!link) return;
    let item = link;
    while (item.parentElement && item.parentElement.querySelectorAll("a[href]").length < 3) item = item.parentElement;
    const a = make();
    const style = getComputedStyle(item);
    a.style.margin = style.margin === "0px" ? "" : style.margin;
    item.after(a);
  };
  new MutationObserver(place).observe(document.documentElement, { childList: true, subtree: true });
  place();
})();
