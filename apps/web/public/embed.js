// biome-ignore-all lint/complexity/useOptionalChain: plain ES2018 for any website, so no optional chaining
/*!
 * marscal embed: put booking pages on any website.
 *
 *   <div data-marscal-inline="/alice/intro"></div>
 *   <button data-marscal-popup="/alice/intro">Book a call</button>
 *   <script src="https://cal.example.com/embed.js"
 *           data-floating-path="/alice/intro" data-floating-text="Book a call"
 *           data-floating-color="#d42c50" data-theme="light" async></script>
 *
 * Listen for bookings with: window.addEventListener("marscal:booked", (e) => e.detail)
 * Open from code with: window.Marscal.open("/alice/intro")
 */
(() => {
  if ((window.Marscal || {}).version) return;

  const script =
    document.currentScript ||
    (() => {
      const list = document.querySelectorAll('script[src*="embed.js"]');
      return list[list.length - 1];
    })();
  if (!script) return;

  const origin = new URL(script.src, window.location.href).origin;
  const defaults = {
    theme: script.getAttribute("data-theme") || "light",
  };
  let frames = [];
  let modal = null;

  function frameSrc(path, opts) {
    let clean = String(path || "/").trim();
    if (clean.charAt(0) !== "/") clean = `/${clean}`;
    const url = new URL(`/embed${clean}`, origin);
    const o = opts || {};
    const theme = o.theme || defaults.theme;
    if (theme) url.searchParams.set("theme", theme);
    return url.toString();
  }

  function isDark(theme) {
    if (theme === "dark") return true;
    if (theme === "auto")
      return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    return false;
  }

  /** Picks white or near black text for a background colour like "#d42c50". */
  function textOn(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return "#ffffff";
    const n = parseInt(m[1], 16);
    const channel = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    const lum =
      0.2126 * channel((n >> 16) & 255) +
      0.7152 * channel((n >> 8) & 255) +
      0.0722 * channel(n & 255);
    return lum > 0.45 ? "#141313" : "#ffffff";
  }

  function css(el, styles) {
    for (const k in styles) if (Object.hasOwn(styles, k)) el.style[k] = styles[k];
    return el;
  }

  function makeFrame(path, opts, initialHeight, onHeight) {
    const iframe = document.createElement("iframe");
    iframe.src = frameSrc(path, opts);
    iframe.title = (opts && opts.title) || "Booking";
    iframe.setAttribute("allowtransparency", "true");
    iframe.setAttribute("loading", opts && opts.eager ? "eager" : "lazy");
    css(iframe, {
      display: "block",
      width: "100%",
      height: initialHeight,
      border: "0",
      background: "transparent",
      colorScheme: "normal",
      transition: "height 0.15s ease",
    });
    frames.push({ iframe: iframe, onHeight: onHeight });
    return iframe;
  }

  function forget(iframe) {
    frames = frames.filter((f) => f.iframe !== iframe);
  }

  window.addEventListener("message", (event) => {
    if (event.origin !== origin) return;
    const data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type === "marscal:resize" && typeof data.height === "number") {
      for (let i = 0; i < frames.length; i++) {
        if (frames[i].iframe.contentWindow === event.source) {
          const h = Math.max(120, Math.ceil(data.height));
          frames[i].iframe.style.height = `${h}px`;
          if (frames[i].onHeight) frames[i].onHeight(h);
        }
      }
    } else if (data.type === "marscal:booked") {
      const detail = { uid: data.uid, start: data.start };
      let evt;
      try {
        evt = new CustomEvent("marscal:booked", { detail: detail });
      } catch (_) {
        evt = document.createEvent("CustomEvent");
        evt.initCustomEvent("marscal:booked", false, false, detail);
      }
      window.dispatchEvent(evt);
    }
  });

  // ── Inline ────────────────────────────────────────────────────────────────

  function mountInline(el) {
    if (el.getAttribute("data-marscal-mounted")) return;
    el.setAttribute("data-marscal-mounted", "1");
    const opts = {
      theme: el.getAttribute("data-marscal-theme") || "",
    };
    el.appendChild(makeFrame(el.getAttribute("data-marscal-inline"), opts, "640px"));
  }

  function scan() {
    const list = document.querySelectorAll("[data-marscal-inline]");
    for (let i = 0; i < list.length; i++) mountInline(list[i]);
  }

  // ── Popup ─────────────────────────────────────────────────────────────────

  function close() {
    if (!modal) return;
    const m = modal;
    modal = null;
    document.removeEventListener("keydown", m.onKey, true);
    document.body.style.overflow = m.overflow;
    forget(m.iframe);
    m.overlay.style.opacity = "0";
    setTimeout(() => {
      if (m.overlay.parentNode) m.overlay.parentNode.removeChild(m.overlay);
    }, 160);
    if (m.returnFocus && m.returnFocus.focus) m.returnFocus.focus();
  }

  function open(path, opts) {
    close();
    opts = opts || {};
    const theme = opts.theme || defaults.theme;
    const dark = isDark(theme);
    const small = window.matchMedia && window.matchMedia("(max-width: 640px)").matches;

    const overlay = css(document.createElement("div"), {
      position: "fixed",
      inset: "0",
      zIndex: "2147483000",
      background: "rgba(20, 19, 19, 0.5)",
      display: "flex",
      alignItems: small ? "stretch" : "center",
      justifyContent: "center",
      padding: small ? "0" : "24px 16px",
      opacity: "0",
      transition: "opacity 0.16s ease",
      boxSizing: "border-box",
    });
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", opts.title || "Booking");

    const panel = css(document.createElement("div"), {
      position: "relative",
      width: "100%",
      maxWidth: "1080px",
      maxHeight: small ? "100%" : "calc(100vh - 48px)",
      overflowY: "auto",
      WebkitOverflowScrolling: "touch",
      background: dark ? "#0c0c0c" : "#fbfaf9",
      borderRadius: small ? "0" : "16px",
      boxShadow: "0 24px 64px rgba(20, 19, 19, 0.28)",
      padding: small ? "52px 8px 16px" : "20px",
      boxSizing: "border-box",
      transform: "translateY(8px)",
      transition: "transform 0.18s ease",
    });

    const closeBtn = css(document.createElement("button"), {
      position: "absolute",
      top: "10px",
      right: "10px",
      width: "36px",
      height: "36px",
      borderRadius: "50%",
      border: "0",
      cursor: "pointer",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      background: dark ? "#2a2827" : "#ffffff",
      color: dark ? "#fbfaf9" : "#141313",
      boxShadow: "0 1px 3px rgba(20, 19, 19, 0.2)",
      zIndex: "1",
    });
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.innerHTML =
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
    closeBtn.addEventListener("click", close);

    const iframe = makeFrame(
      path,
      { theme: theme, title: opts.title, eager: true },
      small ? "100%" : "70vh",
    );
    panel.appendChild(closeBtn);
    panel.appendChild(iframe);
    overlay.appendChild(panel);
    overlay.addEventListener("mousedown", (e) => {
      if (e.target === overlay) close();
    });

    const onKey = (e) => {
      if (e.key === "Escape" || e.key === "Esc") {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener("keydown", onKey, true);

    modal = {
      overlay: overlay,
      iframe: iframe,
      onKey: onKey,
      overflow: document.body.style.overflow,
      returnFocus: document.activeElement,
    };
    document.body.style.overflow = "hidden";
    document.body.appendChild(overlay);
    requestAnimationFrame(() => {
      overlay.style.opacity = "1";
      panel.style.transform = "none";
    });
    closeBtn.focus();
  }

  document.addEventListener("click", (e) => {
    const target = e.target;
    if (!target || !target.closest) return;
    const el = target.closest("[data-marscal-popup]");
    if (!el) return;
    e.preventDefault();
    open(el.getAttribute("data-marscal-popup"), {
      theme: el.getAttribute("data-marscal-theme") || "",
    });
  });

  // ── Floating button ───────────────────────────────────────────────────────

  function mountFloating() {
    const path = script.getAttribute("data-floating-path");
    if (!path || document.getElementById("marscal-floating")) return;
    const color = script.getAttribute("data-floating-color") || "#141313";
    const btn = css(document.createElement("button"), {
      position: "fixed",
      right: "20px",
      bottom: "20px",
      zIndex: "2147482999",
      display: "inline-flex",
      alignItems: "center",
      gap: "8px",
      height: "48px",
      padding: "0 20px",
      maxWidth: "calc(100vw - 40px)",
      borderRadius: "999px",
      border: "0",
      cursor: "pointer",
      background: color,
      color: textOn(color),
      font: '600 15px/1 "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
      boxShadow: "0 8px 24px rgba(20, 19, 19, 0.24)",
      transition: "transform 0.15s ease, box-shadow 0.15s ease",
      whiteSpace: "nowrap",
      overflow: "hidden",
      textOverflow: "ellipsis",
    });
    btn.id = "marscal-floating";
    btn.type = "button";
    btn.innerHTML =
      '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none"><path d="M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/></svg>';
    const label = document.createElement("span");
    label.textContent = script.getAttribute("data-floating-text") || "Book a meeting";
    btn.appendChild(label);
    btn.addEventListener("mouseenter", () => {
      btn.style.transform = "translateY(-2px)";
    });
    btn.addEventListener("mouseleave", () => {
      btn.style.transform = "none";
    });
    btn.addEventListener("click", () => {
      open(path);
    });
    document.body.appendChild(btn);
  }

  // ── Start ─────────────────────────────────────────────────────────────────

  function start() {
    scan();
    mountFloating();
    if (window.MutationObserver) {
      let pending = false;
      new MutationObserver(() => {
        if (pending) return;
        pending = true;
        setTimeout(() => {
          pending = false;
          scan();
        }, 50);
      }).observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  window.Marscal = { version: "1", open: open, close: close, scan: scan };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
