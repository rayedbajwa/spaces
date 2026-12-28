// Google Analytics, only after a visitor accepts. Nothing is asked of Google before that.
// Browsers that send Global Privacy Control or Do Not Track count as a "no" and see no question.
(() => {
  const me = document.currentScript, id = me?.dataset.id || "";
  if (!/^G-[A-Z0-9]{4,20}$/.test(id)) return;
  const KEY = "analytics-choice";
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

  function load() {
    if (loaded || over) return;
    loaded = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    const view = {
      page_location: clean(location.href),
      page_referrer: clean(document.referrer),
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      // Kept to this exact address, so the signed-in app never receives these cookies.
      cookie_domain: "none",
    };
    window.gtag("consent", "default", { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "granted" });
    window.gtag("js", new Date());
    window.gtag("set", view);
    window.gtag("config", id, { ...view, send_page_view: false });
    // Google's script reports the full address by itself as it loads, whatever the
    // settings above say. So it loads muted, and then we send the page view.
    window[`ga-disable-${id}`] = true;
    const s = document.createElement("script");
    s.async = true;
    s.src = `https://www.googletagmanager.com/gtag/js?id=${id}`;
    s.onload = () => setTimeout(() => {
      if (over || said === "no") return;
      window[`ga-disable-${id}`] = false;
      window.gtag("event", "page_view", { ...view, send_to: id });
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
    box = el("section", `position:fixed;z-index:2147483000;left:16px;${me.dataset.side === "top" ? "top" : "bottom"}:16px;box-sizing:border-box;width:min(420px,calc(100vw - 32px));padding:20px;border-radius:14px;background:#fff;color:#1b1b24;box-shadow:0 10px 40px rgba(0,0,0,.28);font:16px/1.5 system-ui,sans-serif;text-align:left`);
    box.setAttribute("aria-label", "Cookie choices");
    const note = el("p", "margin:0 0 14px;color:#1b1b24;font:inherit;max-width:none", "May we count your visit? Google Analytics would set cookies and receive the pages you see, your device type and your rough location. We use it to improve this site. ");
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

  const start = () => {
    for (const b of document.querySelectorAll("[data-cookie-choices]")) { b.hidden = false; b.onclick = ask; }
    if (read() === "yes" && !refuses) load();
    else if (!read() && !refuses) ask();
  };
  window.siteConsent = { ask, off, start };
  // With data-manual, the page itself says when its public part is on screen.
  if ("manual" in me.dataset) return;
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", start); else start();
})();
