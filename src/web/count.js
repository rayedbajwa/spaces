// Runs in a hidden page inside an app that lives at another address. The browser keeps
// this page away from the app's, so Google's script can't read it. It is told only a
// screen's name, after the person has accepted.
(() => {
  const { id, app } = document.currentScript.dataset;
  if (!/^G-[A-Z0-9]{4,20}$/.test(id || "") || !app || parent === window) return;
  let ready = false, begun = false;
  // On another site than the app's, browsers keep only cookies marked for use inside that site.
  const site = (host) => host.split(".").slice(-2).join(".");
  const flags = site(new URL(app).hostname) === site(location.hostname) ? "" : "SameSite=None; Secure; Partitioned";
  const queue = [], mute = `ga-disable-${id}`;
  const send = (name) => window.gtag("event", "page_view", { page_location: `${app}/${name}`, page_title: name, page_referrer: "", send_to: id });
  function begin() {
    begun = true;
    const about = { page_location: `${app}/`, page_title: "app", page_referrer: "", allow_google_signals: false, allow_ad_personalization_signals: false, cookie_domain: "none", ...(flags && { cookie_flags: flags }) };
    window.dataLayer = [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag("consent", "default", { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "granted" });
    window.gtag("js", new Date());
    window.gtag("set", about);
    window.gtag("config", id, { ...about, send_page_view: false });
    window[mute] = true;
    const s = document.createElement("script");
    s.src = `https://www.googletagmanager.com/gtag/js?id=${id}`;
    s.onload = () => setTimeout(() => { if (!begun) return; ready = true; window[mute] = false; queue.splice(0).forEach(send); }, 300);
    document.head.append(s);
  }
  addEventListener("message", (e) => {
    if (e.source !== parent || e.origin !== app || typeof e.data !== "string") return;
    if (e.data === "forget") {
      begun = ready = false;
      queue.length = 0;
      window[mute] = true;
      for (const c of document.cookie.split("; ")) { const name = c.split("=")[0]; if (/^_ga(_|$)/.test(name)) document.cookie = `${name}=; Max-Age=0; path=/; ${flags}`; }
      return;
    }
    if (!/^[a-z-]{1,24}$/.test(e.data)) return;
    if (!begun) begin();
    if (ready) send(e.data); else queue.push(e.data);
  });
})();
