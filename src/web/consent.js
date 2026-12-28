// Google Analytics, only after a visitor accepts. Nothing is asked of Google before that.
// Browsers that send Global Privacy Control or Do Not Track count as a "no" and see no question.
// In an app (data-frame), Google's script runs in a hidden page on another address, so
// the browser keeps it away from people's work. That page is told only a screen's name.
(() => {
  const me = document.currentScript, id = me?.dataset.id || "", frame = me?.dataset.frame || "";
  if (!frame && !/^G-[A-Z0-9]{4,20}$/.test(id)) return;
  const KEY = frame ? "app-analytics-choice" : "analytics-choice";
  const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const write = (v) => { try { localStorage.setItem(KEY, v); } catch { /* asked again next time */ } };
  const refuses = navigator.globalPrivacyControl || navigator.doNotTrack === "1";
  let box, loaded = false, over = false, said = "";

  // An address without what it may carry, such as an invite code or a name. Campaign tags stay.
  const clean = (address) => {
    try {
      const u = new URL(address), q = new URLSearchParams();
      for (const [k, v] of u.searchParams) if (/^utm_(source|medium|campaign|term|content)$/.test(k)) q.set(k, v);
      return u.origin + u.pathname + (q.size ? `?${q}` : "");
    } catch { return ""; }
  };

  // The first part of an address, looked up in the app's own list. Anything not on the
  // list, such as an invite or a shared link, is not counted.
  const screens = JSON.parse(me.dataset.screens || "{}");
  const screen = () => Object.hasOwn(screens, location.pathname.split("/")[1]) ? screens[location.pathname.split("/")[1]] : "";
  let page, open = false, last, heard = false;
  const waiting = [];
  const tell = (what) => page.contentWindow?.postMessage(what, new URL(frame).origin);
  function moved() {
    if (location.pathname === last) return;
    last = location.pathname;
    if (!screen()) return;
    if (loaded && open) tell(screen());
    else if (!loaded) start();
  }
  function embed() {
    loaded = true;
    page = document.createElement("iframe");
    page.hidden = true;
    page.title = "Visit counter";
    page.referrerPolicy = "no-referrer";
    page.src = frame;
    page.onload = () => { open = true; if (screen()) tell(screen()); };
    document.body.append(page);
  }

  /** Counts a screen that has no address of its own, by a name chosen in the code. */
  function view(name) {
    if (!loaded || frame || over || said === "no" || !/^[a-z-]{1,24}$/.test(name)) return;
    if (!heard) waiting.push(name);
    else window.gtag("event", "page_view", { page_location: `${location.origin}/${name}`, page_title: name, page_referrer: "", send_to: id });
  }

  function load() {
    if (loaded || over) return;
    if (frame) return embed();
    loaded = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    const about = {
      page_location: clean(location.href),
      page_referrer: clean(document.referrer),
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      // Kept to this exact address, so the signed-in app never receives these cookies.
      cookie_domain: "none",
    };
    window.gtag("consent", "default", { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "granted" });
    window.gtag("js", new Date());
    window.gtag("set", about);
    window.gtag("config", id, { ...about, send_page_view: false });
    // Google's script reports the full address by itself as it loads, whatever the
    // settings above say. So it loads muted, and then we send the page view.
    window[`ga-disable-${id}`] = true;
    const s = document.createElement("script");
    s.async = true;
    s.src = `https://www.googletagmanager.com/gtag/js?id=${id}`;
    s.onload = () => setTimeout(() => {
      if (over || said === "no") return;
      window[`ga-disable-${id}`] = false;
      window.gtag("event", "page_view", { ...about, send_to: id });
      heard = true;
      waiting.splice(0).forEach(view);
    }, 300);
    document.head.append(s);
  }

  // Stops counting until the next page load, for when a visitor moves on to something private.
  function off() {
    over = true;
    window[`ga-disable-${id}`] = true;
    delete window.siteConsent;
    close();
  }

  function close() { box?.remove(); box = null; }

  function choose(yes) {
    const had = loaded;
    said = yes ? "yes" : "no";
    write(said);
    close();
    if (yes) return load();
    if (frame) { if (open) tell("forget"); const old = page; setTimeout(() => old?.remove(), 500); page = null; loaded = open = false; return; }
    window[`ga-disable-${id}`] = true;
    for (const c of document.cookie.split("; ")) {
      const name = c.split("=")[0];
      if (/^_ga(_|$)/.test(name)) document.cookie = `${name}=; Max-Age=0; path=/`;
    }
    if (had) location.reload();
  }

  function ask() {
    if (box || over) return;
    const el = (tag, css, text = "") => { const e = document.createElement(tag); e.style.cssText = css; e.textContent = text; return e; };
    box = el("section", `position:fixed;z-index:2147483000;${/right/.test(me.dataset.side) ? "right" : "left"}:16px;${/top/.test(me.dataset.side) ? "top" : "bottom"}:16px;box-sizing:border-box;width:min(420px,calc(100vw - 32px));padding:20px;border-radius:14px;background:#fff;color:#1b1b24;box-shadow:0 10px 40px rgba(0,0,0,.28);font:16px/1.5 system-ui,sans-serif;text-align:left`);
    box.setAttribute("aria-label", "Cookie choices");
    const note = el("p", "margin:0 0 14px;color:#1b1b24;font:inherit;max-width:none", frame
      ? "May we count which screens you use? Google Analytics would set cookies and receive the screen’s name, such as “Settings”, your device type and your rough location. It never receives what is on the screen. "
      : "May we count your visit? Google Analytics would set cookies and receive the pages you see, your device type and your rough location. We use it to improve this site. ");
    if (me.dataset.privacy) {
      const a = el("a", "color:#1b1b24;text-decoration:underline", "Privacy policy");
      a.href = me.dataset.privacy;
      note.append(a);
    }
    const row = el("div", "display:flex;gap:10px");
    // Both answers look the same, so neither is pushed.
    for (const [text, yes] of [["Accept", true], ["Decline", false]]) {
      const b = el("button", "flex:1;min-height:44px;margin:0;padding:0 16px;border:1px solid #1b1b24;border-radius:9px;background:#fff;color:#1b1b24;font:600 16px system-ui,sans-serif;cursor:pointer", text);
      b.type = "button";
      b.onclick = () => choose(yes);
      row.append(b);
    }
    box.append(note, row);
    document.body.append(box);
  }

  function start() {
    if (frame && !screen()) return;
    for (const b of document.querySelectorAll("[data-cookie-choices]")) { b.hidden = false; b.onclick = ask; }
    if (read() === "yes" && !refuses) load();
    else if (!read() && !refuses) ask();
  }
  window.siteConsent = { ask, off, start, view };
  if (frame) {
    for (const f of ["pushState", "replaceState"]) { const own = history[f]; history[f] = function (...a) { const r = own.apply(this, a); moved(); return r; }; }
    addEventListener("popstate", moved);
    last = location.pathname;
  }
  // With data-manual, the page itself says when its public part is on screen.
  if ("manual" in me.dataset) return;
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", start); else start();
})();
