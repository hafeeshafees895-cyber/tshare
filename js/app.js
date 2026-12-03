/* TShare shared browser runtime. No build step, no framework. */
(function () {
  "use strict";

  var cfg = window.TSHARE_CONFIG || {};
  var CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  var isConfigured = Boolean(window.TSHARE_IS_CONFIGURED);
  var client = null;
  var sessionCache = null;
  var authInitialized = false;
  var authReadyResolve;
  var authReady = new Promise(function (resolve) { authReadyResolve = resolve; });
  var authSubscribers = new Set();
  var installPrompt = null;

  var $ = function (selector, root) { return (root || document).querySelector(selector); };
  var $$ = function (selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); };

  function escapeSelector(value) {
    return window.CSS && CSS.escape ? CSS.escape(value) : String(value).replace(/["\\]/g, "\\$&");
  }

  function getClient() {
    if (!isConfigured || !window.supabase || typeof window.supabase.createClient !== "function") return null;
    if (!client) {
      client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          flowType: "pkce"
        }
      });
    }
    return client;
  }

  class ApiError extends Error {
    constructor(message, options) {
      super(message);
      this.name = "ApiError";
      this.code = (options && options.code) || "REQUEST_FAILED";
      this.status = (options && options.status) || 0;
      this.payload = options && options.payload;
      this.retryAfter = options && options.retryAfter;
    }
  }

  function authError() {
    return new ApiError(
      isConfigured
        ? "Authentication is temporarily unavailable. Please refresh and try again."
        : "TShare is not connected to Supabase yet. Add your project keys to js/config.js.",
      { code: isConfigured ? "AUTH_UNAVAILABLE" : "SETUP_REQUIRED" }
    );
  }

  async function getSession() {
    const sb = getClient();
    if (!sb) {
      sessionCache = null;
      if (!authInitialized) initialiseAuth();
      return null;
    }
    if (sessionCache) return sessionCache;
    try {
      const result = await sb.auth.getSession();
      sessionCache = result && result.data ? result.data.session : null;
    } catch (error) {
      console.warn("[TShare] Could not read the auth session.", error);
      sessionCache = null;
    }
    return sessionCache;
  }

  async function getUser() {
    const sb = getClient();
    if (!sb) return null;
    try {
      const result = await sb.auth.getUser();
      return result && result.data ? result.data.user : null;
    } catch (error) {
      return null;
    }
  }

  function initialiseAuth() {
    if (authInitialized) return;
    authInitialized = true;
    const sb = getClient();
    if (!sb) {
      authReadyResolve(null);
      updateAuthUI(null);
      return;
    }
    sb.auth
      .getSession()
      .then(function (result) {
        sessionCache = result && result.data ? result.data.session : null;
        updateAuthUI(sessionCache);
        authReadyResolve(sessionCache);
      })
      .catch(function (error) {
        console.warn("[TShare] Auth initialisation failed.", error);
        authReadyResolve(null);
        updateAuthUI(null);
      });

    sb.auth.onAuthStateChange(function (event, session) {
      sessionCache = session || null;
      updateAuthUI(sessionCache);
      authSubscribers.forEach(function (callback) {
        try { callback(sessionCache, event); } catch (error) { console.error(error); }
      });
      window.dispatchEvent(new CustomEvent("tshare:auth", { detail: { session: sessionCache, event: event } }));
    });
  }

  function onAuthChange(callback) {
    if (typeof callback !== "function") return function () {};
    authSubscribers.add(callback);
    authReady.then(function (session) { callback(session, "INITIAL_SESSION"); });
    return function () { authSubscribers.delete(callback); };
  }

  function updateAuthUI(session) {
    const user = session && session.user;
    const name = user
      ? (user.user_metadata && (user.user_metadata.display_name || user.user_metadata.full_name)) || (user.email || "Member").split("@")[0]
      : "";
    document.documentElement.classList.toggle("is-authenticated", Boolean(user));
    $$('[data-auth="guest"]').forEach(function (el) { el.hidden = Boolean(user); });
    $$('[data-auth="user"]').forEach(function (el) { el.hidden = !user; });
    $$("[data-user-name]").forEach(function (el) { el.textContent = name; });
    $$("[data-user-email]").forEach(function (el) { el.textContent = user ? user.email || "" : ""; });
    $$("[data-user-initial]").forEach(function (el) { el.textContent = initials(name || "Guest"); });
    $$("[data-auth-dashboard]").forEach(function (el) {
      if (user) {
        el.href = "dashboard.html";
        el.textContent = "Dashboard";
        el.title = "Open dashboard";
      }
    });
  }

  function initials(value) {
    const parts = String(value || "G").trim().split(/\s+/).slice(0, 2);
    return parts.map(function (part) { return part.charAt(0).toUpperCase(); }).join("") || "G";
  }

  async function signOut(options) {
    const sb = getClient();
    if (!sb) return;
    await sb.auth.signOut({ scope: (options && options.scope) || "local" });
    sessionCache = null;
    updateAuthUI(null);
    toast("Signed out.", "success");
  }

  function generateCode(length) {
    const size = length === 4 ? 4 : 6;
    const values = new Uint8Array(size * 3);
    const out = [];
    let i = 0;
    while (out.length < size) {
      if (i + 1 >= values.length) {
        window.crypto.getRandomValues(values);
        i = 0;
      }
      const byte = values[i++];
      const cutoff = 256 - (256 % CODE_ALPHABET.length);
      if (byte < cutoff) out.push(CODE_ALPHABET.charAt(byte % CODE_ALPHABET.length));
    }
    return out.join("");
  }

  function validateCode(code) {
    const value = String(code || "").trim().toUpperCase();
    return /^[A-HJ-NP-Z2-9]{4}$/.test(value) || /^[A-HJ-NP-Z2-9]{6}$/.test(value);
  }

  function formatBytes(bytes, decimals) {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const power = Math.min(Math.floor(Math.log(n) / Math.log(1024)), units.length - 1);
    const value = n / Math.pow(1024, power);
    return value.toFixed(power === 0 ? 0 : (decimals == null ? 1 : decimals)) + " " + units[power];
  }

  function formatDate(value, options) {
    if (!value) return "No expiry";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "Unknown";
    return new Intl.DateTimeFormat(undefined, options || { dateStyle: "medium", timeStyle: "short" }).format(date);
  }

  function relativeTime(value) {
    if (!value) return "never";
    const date = new Date(value);
    const delta = date.getTime() - Date.now();
    const abs = Math.abs(delta);
    const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
    if (abs < 60000) return rtf.format(Math.round(delta / 1000), "second");
    if (abs < 3600000) return rtf.format(Math.round(delta / 60000), "minute");
    if (abs < 86400000) return rtf.format(Math.round(delta / 3600000), "hour");
    if (abs < 2592000000) return rtf.format(Math.round(delta / 86400000), "day");
    return rtf.format(Math.round(delta / 2592000000), "month");
  }

  function clampText(value, max) {
    return Array.from(String(value || "")).slice(0, max).join("");
  }

  function safeHexColor(value) {
    return /^#[0-9a-f]{6}$/i.test(value || "") ? value : "#6d5efc";
  }

  function avatarHue(value) {
    let hash = 0;
    for (let i = 0; i < String(value || "").length; i += 1) {
      hash = (hash * 31 + String(value).charCodeAt(i)) | 0;
    }
    return Math.abs(hash) % 360;
  }

  function siteUrl(relativePath) {
    try {
      return new URL(relativePath, window.location.href).href;
    } catch (error) {
      return relativePath;
    }
  }

  function receiveUrl(code) {
    if (window.location.protocol === "file:") return siteUrl("receive.html?code=" + encodeURIComponent(code));
    return siteUrl("receive?code=" + encodeURIComponent(code));
  }

  function dropboxUrl(code) {
    if (window.location.protocol === "file:") return siteUrl("receive.html?drop=" + encodeURIComponent(code));
    return siteUrl("receive?drop=" + encodeURIComponent(code));
  }

  function roomUrl(code) {
    return siteUrl("rooms.html?room=" + encodeURIComponent(code));
  }

  function extractCodeFromQR(value) {
    const raw = String(value || "").trim();
    if (!raw) return null;
    let codeCandidate = raw;
    let dropbox = null;
    try {
      const url = new URL(raw, window.location.href);
      const queryCode = url.searchParams.get("code");
      const queryDrop = url.searchParams.get("drop");
      if (queryCode) codeCandidate = queryCode;
      else if (queryDrop) { codeCandidate = queryDrop; dropbox = queryDrop.toUpperCase(); }
      else {
        const match = url.pathname.toUpperCase().match(/\/([A-HJ-NP-Z2-9]{4,6})\/?$/);
        if (match) codeCandidate = match[1];
      }
    } catch (error) {
      /* A QR code may contain a plain key rather than an URL. */
    }
    codeCandidate = String(codeCandidate || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!validateCode(codeCandidate)) return null;
    return { code: codeCandidate, dropbox: dropbox };
  }

  async function copyText(text, successMessage) {
    const value = String(text == null ? "" : text);
    if (!value) return false;
    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
        copied = true;
      }
    } catch (error) {
      copied = false;
    }
    if (!copied) {
      const textarea = document.createElement("textarea");
      textarea.value = value;
      textarea.setAttribute("readonly", "");
      textarea.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
      document.body.appendChild(textarea);
      textarea.select();
      try { copied = document.execCommand("copy"); } catch (error) { copied = false; }
      textarea.remove();
    }
    if (copied) toast(successMessage || "Copied to clipboard.", "success");
    else toast("Could not copy automatically. Select the text and copy it.", "error");
    return copied;
  }

  function toast(message, type, options) {
    const region = ensureToastRegion();
    const node = document.createElement("div");
    node.className = "toast toast--" + (type || "info");
    node.setAttribute("role", type === "error" ? "alert" : "status");
    const icon = document.createElement("span");
    icon.className = "toast__icon";
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = type === "success"
      ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="m5 12 4 4L19 6"/></svg>'
      : type === "error"
        ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 8v5m0 3h.01"/><circle cx="12" cy="12" r="9"/></svg>'
        : '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></svg>';
    const text = document.createElement("span");
    text.className = "toast__text";
    text.textContent = message;
    const close = document.createElement("button");
    close.type = "button";
    close.className = "toast__close";
    close.setAttribute("aria-label", "Dismiss notification");
    close.textContent = "×";
    close.addEventListener("click", function () { node.remove(); });
    node.append(icon, text, close);
    region.appendChild(node);
    window.setTimeout(function () {
      node.classList.add("is-leaving");
      window.setTimeout(function () { node.remove(); }, 220);
    }, (options && options.duration) || (type === "error" ? 6500 : 4200));
  }

  function ensureToastRegion() {
    let region = $("#toast-region");
    if (!region) {
      region = document.createElement("div");
      region.id = "toast-region";
      region.className = "toast-region";
      region.setAttribute("aria-live", "polite");
      region.setAttribute("aria-atomic", "false");
      document.body.appendChild(region);
    }
    return region;
  }

  async function callFunction(name, body, options) {
    if (!isConfigured) throw authError();
    const endpoint = cfg.functions && cfg.functions[name];
    if (!endpoint) throw new ApiError("That service endpoint is not configured.", { code: "SETUP_REQUIRED" });
    const headers = {
      "Content-Type": "application/json",
      Accept: "application/json",
      apikey: cfg.supabaseAnonKey
    };
    if (!options || options.auth !== false) {
      const session = await getSession();
      if (session && session.access_token) headers.Authorization = "Bearer " + session.access_token;
    }
    let response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: headers,
        body: JSON.stringify(body || {})
      });
    } catch (error) {
      throw new ApiError("Network error. Check your connection and try again.", { code: "NETWORK_ERROR" });
    }
    const raw = await response.text();
    let payload = null;
    try { payload = raw ? JSON.parse(raw) : null; } catch (error) { payload = null; }
    if (!response.ok || (payload && payload.ok === false)) {
      const message = (payload && (payload.error || payload.message)) || "The request could not be completed.";
      throw new ApiError(message, {
        code: (payload && payload.code) || "REQUEST_FAILED",
        status: response.status,
        payload: payload,
        retryAfter: payload && payload.retry_after
      });
    }
    return payload || {};
  }

  function uploadToSignedUrl(url, file, onProgress) {
    return new Promise(function (resolve, reject) {
      if (!url) return reject(new Error("Missing upload URL."));
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", url, true);
      xhr.timeout = 6 * 60 * 1000;
      xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
      xhr.setRequestHeader("x-upsert", "false");
      xhr.upload.onprogress = function (event) {
        if (event.lengthComputable && typeof onProgress === "function") {
          onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
        }
      };
      xhr.onload = function () {
        if (xhr.status >= 200 && xhr.status < 300) {
          let data = null;
          try { data = JSON.parse(xhr.responseText); } catch (error) { data = null; }
          resolve(data);
        } else {
          let message = "The file upload failed.";
          try {
            const parsed = JSON.parse(xhr.responseText);
            message = parsed.message || parsed.error || message;
          } catch (error) { /* ignore */ }
          reject(new ApiError(message, { code: "UPLOAD_FAILED", status: xhr.status }));
        }
      };
      xhr.onerror = function () {
        reject(new ApiError("The upload was interrupted. Check your connection and try again.", { code: "UPLOAD_NETWORK" }));
      };
      xhr.ontimeout = function () {
        reject(new ApiError("The upload timed out. Try a smaller file or a faster connection.", { code: "UPLOAD_TIMEOUT" }));
      };
      if (typeof onProgress === "function") onProgress(0);
      xhr.send(file);
    });
  }

  async function publishShare(payload, file, onProgress) {
    const created = await callFunction("createShare", payload, { auth: true });
    if (!created || !created.share) throw new ApiError("The share response was incomplete.", { code: "BAD_RESPONSE" });
    if (file && created.upload) {
      const url = created.upload.signedUrl || created.upload.url;
      await uploadToSignedUrl(url, file, onProgress);
      const completed = await callFunction("createShare", {
        action: "complete",
        code: created.share.code,
        uploadToken: created.upload.token || created.upload.uploadToken
      }, { auth: true });
      return completed && completed.share ? completed : created;
    }
    return created;
  }

  async function renderQR(target, text, options) {
    if (!target) return null;
    target.innerHTML = "";
    if (!window.QRCode || typeof window.QRCode.toCanvas !== "function") {
      const fallback = document.createElement("p");
      fallback.className = "muted small";
      fallback.textContent = "QR renderer unavailable. Copy the link instead.";
      target.appendChild(fallback);
      return null;
    }
    const canvas = document.createElement("canvas");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "QR code for the share link");
    const size = (options && options.size) || 220;
    try {
      await window.QRCode.toCanvas(canvas, text, {
        width: size,
        margin: 2,
        errorCorrectionLevel: "M",
        color: { dark: "#0c1020", light: "#ffffff" }
      });
      target.appendChild(canvas);
      return canvas;
    } catch (error) {
      console.warn("[TShare] QR rendering failed.", error);
      const fallback = document.createElement("p");
      fallback.className = "muted small";
      fallback.textContent = "Could not draw the QR code. Copy the link instead.";
      target.appendChild(fallback);
      return null;
    }
  }

  async function downloadQR(text, filename) {
    if (!window.QRCode || typeof window.QRCode.toDataURL !== "function") {
      toast("QR library is unavailable.", "error");
      return;
    }
    try {
      const dataUrl = await window.QRCode.toDataURL(text, {
        width: 720,
        margin: 2,
        errorCorrectionLevel: "M",
        color: { dark: "#0c1020", light: "#ffffff" }
      });
      const anchor = document.createElement("a");
      anchor.href = dataUrl;
      anchor.download = filename || "tshare-qr.png";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch (error) {
      toast("Could not download the QR code.", "error");
    }
  }

  function applyTheme(theme) {
    const next = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    document.documentElement.style.colorScheme = next;
    $$("[data-theme-toggle]").forEach(function (button) {
      button.setAttribute("aria-label", next === "dark" ? "Switch to light theme" : "Switch to dark theme");
      button.setAttribute("title", next === "dark" ? "Light mode" : "Dark mode");
    });
  }

  function initTheme() {
    const saved = localStorage.getItem("tshare:theme");
    const preferred = saved || (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
    applyTheme(preferred);
    $$("[data-theme-toggle]").forEach(function (button) {
      button.addEventListener("click", function () {
        const current = document.documentElement.getAttribute("data-theme");
        const next = current === "light" ? "dark" : "light";
        localStorage.setItem("tshare:theme", next);
        applyTheme(next);
      });
    });
  }

  function initNavigation() {
    const header = $(".site-header");
    const toggle = $("[data-nav-toggle]");
    const nav = $("#primary-nav");
    if (!header || !nav) return;

    function closeNav() {
      header.classList.remove("nav-open");
      if (toggle) toggle.setAttribute("aria-expanded", "false");
      $$(".nav-dropdown.is-open").forEach(function (item) {
        item.classList.remove("is-open");
        const button = $("[data-dropdown-toggle]", item);
        if (button) button.setAttribute("aria-expanded", "false");
      });
    }

    if (toggle) {
      toggle.addEventListener("click", function () {
        const open = !header.classList.contains("nav-open");
        header.classList.toggle("nav-open", open);
        toggle.setAttribute("aria-expanded", String(open));
      });
    }

    $$("[data-dropdown-toggle]").forEach(function (button) {
      button.addEventListener("click", function (event) {
        event.stopPropagation();
        const parent = button.closest(".nav-dropdown");
        const open = parent && !parent.classList.contains("is-open");
        $$(".nav-dropdown.is-open").forEach(function (item) {
          item.classList.remove("is-open");
          const itemButton = $("[data-dropdown-toggle]", item);
          if (itemButton) itemButton.setAttribute("aria-expanded", "false");
        });
        if (parent && open) {
          parent.classList.add("is-open");
          button.setAttribute("aria-expanded", "true");
        }
      });
    });

    document.addEventListener("click", function (event) {
      if (!event.target.closest(".nav-dropdown")) {
        $$(".nav-dropdown.is-open").forEach(function (item) {
          item.classList.remove("is-open");
          const button = $("[data-dropdown-toggle]", item);
          if (button) button.setAttribute("aria-expanded", "false");
        });
      }
      if (header.classList.contains("nav-open") && !event.target.closest(".site-header")) closeNav();
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeNav();
    });

    nav.addEventListener("click", function (event) {
      if (event.target.closest("a")) closeNav();
    });

    const activePage = document.body.getAttribute("data-page");
    if (activePage) {
      $$("[data-nav-link]").forEach(function (link) {
        if (link.getAttribute("data-nav-link") === activePage) {
          link.classList.add("is-active");
          link.setAttribute("aria-current", "page");
        }
      });
    }
  }

  function initInstallExperience() {
    if (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) return;
    if (localStorage.getItem("tshare:install-dismissed:v1") === "1") return;
    if (document.body.getAttribute("data-no-install-bar") === "true") return;

    const bar = document.createElement("div");
    bar.className = "install-bar";
    bar.innerHTML =
      '<div class="container install-bar__inner">' +
        '<span class="install-bar__spark" aria-hidden="true">✦</span>' +
        '<span class="install-bar__copy">We’re on Google Play — take TShare with you.</span>' +
        '<a class="install-bar__link" data-play-link href="#">Google Play</a>' +
        '<button class="install-bar__install" type="button" data-install-app>Install app</button>' +
        '<button class="install-bar__close" type="button" data-dismiss-install aria-label="Dismiss app banner">×</button>' +
      '</div>';
    document.body.insertBefore(bar, document.body.firstChild);

    const playLink = $("[data-play-link]", bar);
    if (cfg.playStoreUrl) {
      playLink.href = cfg.playStoreUrl;
      playLink.target = "_blank";
      playLink.rel = "noopener noreferrer";
    } else {
      playLink.href = "#";
      playLink.setAttribute("aria-disabled", "true");
      playLink.title = "Google Play listing coming soon";
      playLink.addEventListener("click", function (event) {
        event.preventDefault();
        toast("The Google Play listing is coming soon. Install the PWA now.", "info");
      });
    }

    $("[data-dismiss-install]", bar).addEventListener("click", function () {
      localStorage.setItem("tshare:install-dismissed:v1", "1");
      bar.remove();
    });

    $("[data-install-app]", bar).addEventListener("click", async function () {
      if (installPrompt) {
        installPrompt.prompt();
        try { await installPrompt.userChoice; } catch (error) { /* ignore */ }
        installPrompt = null;
        return;
      }
      toast("Open your browser menu and choose “Add to Home Screen” or “Install app”.", "info", { duration: 6000 });
    });

    window.addEventListener("beforeinstallprompt", function (event) {
      event.preventDefault();
      installPrompt = event;
      const button = $("[data-install-app]", bar);
      if (button) {
        button.classList.add("is-ready");
        button.textContent = "Install now";
      }
    });

    window.addEventListener("appinstalled", function () {
      installPrompt = null;
      toast("TShare is installed. See you on the home screen.", "success");
    });
  }

  function initPWA() {
    if (!("serviceWorker" in navigator)) return;
    if (window.location.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(window.location.hostname)) return;
    window.addEventListener("load", function () {
      navigator.serviceWorker.register(siteUrl("sw.js")).catch(function (error) {
        console.warn("[TShare] Service worker registration failed.", error);
      });
    });
  }

  function showSetupNotice() {
    if (isConfigured || sessionStorage.getItem("tshare:setup-notice-hidden") === "1") return;
    const notice = document.createElement("div");
    notice.className = "setup-notice";
    notice.innerHTML =
      '<div class="container setup-notice__inner">' +
        '<span><strong>Preview mode:</strong> add your Supabase URL and anon key to <code>js/config.js</code> to enable live sharing.</span>' +
        '<button type="button" aria-label="Dismiss setup notice">×</button>' +
      '</div>';
    document.body.insertBefore(notice, document.body.firstChild);
    notice.querySelector("button").addEventListener("click", function () {
      sessionStorage.setItem("tshare:setup-notice-hidden", "1");
      notice.remove();
    });
  }

  function enhanceCopyButtons() {
    document.addEventListener("click", function (event) {
      const button = event.target.closest("[data-copy-text]");
      if (!button) return;
      event.preventDefault();
      copyText(button.getAttribute("data-copy-text"), button.getAttribute("data-copy-message") || undefined);
    });
    document.addEventListener("click", function (event) {
      const close = event.target.closest("[data-close-dialog]");
      if (!close) return;
      const dialog = close.closest("dialog");
      if (dialog) dialog.close();
    });
    document.addEventListener("click", function (event) {
      const button = event.target.closest("[data-toggle-password]");
      if (!button) return;
      const input = document.getElementById(button.getAttribute("data-toggle-password"));
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      button.setAttribute("aria-label", show ? "Hide password" : "Show password");
    });
    document.addEventListener("click", function (event) {
      if (event.target.tagName === "DIALOG" && event.target.classList.contains("modal")) {
        event.target.close();
      }
    });
  }

  function initGlobal() {
    initTheme();
    initNavigation();
    initInstallExperience();
    showSetupNotice();
    initPWA();
    enhanceCopyButtons();
    initialiseAuth();
    $$("[data-year]").forEach(function (el) { el.textContent = String(new Date().getFullYear()); });
    $$("[data-signout]").forEach(function (button) {
      button.addEventListener("click", async function () {
        button.disabled = true;
        try { await signOut(); window.location.href = "index.html"; }
        catch (error) { toast("Could not sign out. Try again.", "error"); button.disabled = false; }
      });
    });
    getSession();
    initTicker();
  }

  /* ----------------------------------------------------------------------- */
  /* Live premium purchase ticker                                            */
  /* ----------------------------------------------------------------------- */

  var tickerState = { items: [], channel: null };

  function initTicker() {
    const tickers = $$("[data-ticker]");
    if (!tickers.length) return;

    function paint() {
      tickers.forEach(function (ticker) {
        const track = $(".ticker__track", ticker);
        if (!track) return;
        track.innerHTML = "";
        const items = tickerState.items.length ? tickerState.items : [{
          display_name: "Premium early access",
          code_hint: "TSHARE",
          plan: "Be the first to claim a code",
          created_at: null,
          fallback: true
        }];
        for (let pass = 0; pass < 2; pass += 1) {
          const group = document.createElement("div");
          group.className = "ticker__group";
          group.setAttribute("aria-hidden", pass === 1 ? "true" : "false");
          items.forEach(function (item) {
            const entry = document.createElement("span");
            entry.className = "ticker__item";
            const spark = document.createElement("span");
            spark.className = "ticker__spark";
            spark.textContent = "✦";
            const name = document.createElement("strong");
            name.textContent = item.display_name || "A TShare member";
            const copy = document.createElement("span");
            copy.textContent = item.fallback ? item.plan : " claimed premium code ";
            const code = document.createElement("code");
            code.textContent = item.code_hint || "••••";
            entry.append(spark, name, copy, code);
            if (item.created_at) {
              const time = document.createElement("span");
              time.className = "ticker__time";
              time.textContent = relativeTime(item.created_at);
              entry.appendChild(time);
            }
            group.appendChild(entry);
          });
          track.appendChild(group);
        }
      });
    }

    paint();
    if (!isConfigured) {
      const ticker = tickers[0];
      const status = document.createElement("span");
      status.className = "ticker__live";
      status.textContent = "Preview";
      const badge = $(".ticker__badge", ticker);
      if (badge) badge.appendChild(status);
      return;
    }

    const sb = getClient();
    if (sb) {
      sb.from("purchase_events")
        .select("display_name, code_hint, plan, created_at")
        .order("created_at", { ascending: false })
        .limit(12)
        .then(function (result) {
          if (!result.error && Array.isArray(result.data) && result.data.length) {
            tickerState.items = result.data;
            paint();
          }
        });

      if (tickerState.channel) sb.removeChannel(tickerState.channel);
      tickerState.channel = sb
        .channel("tshare-public-ticker")
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "purchase_events" }, function (payload) {
          if (!payload.new) return;
          tickerState.items = [payload.new].concat(tickerState.items).slice(0, 12);
          paint();
        })
        .subscribe(function (status) {
          tickers.forEach(function (ticker) {
            const badge = $(".ticker__badge", ticker);
            if (!badge) return;
            let live = $(".ticker__live", badge);
            if (!live) { live = document.createElement("span"); live.className = "ticker__live"; badge.appendChild(live); }
            live.textContent = status === "SUBSCRIBED" ? "Live" : "Connecting";
            live.classList.toggle("is-live", status === "SUBSCRIBED");
          });
        });
    }
  }

  window.TShare = {
    ApiError: ApiError,
    config: cfg,
    isConfigured: isConfigured,
    $: $,
    $$: $$,
    getClient: getClient,
    getSession: getSession,
    getUser: getUser,
    onAuthChange: onAuthChange,
    authReady: authReady,
    signOut: signOut,
    callFunction: callFunction,
    publishShare: publishShare,
    uploadToSignedUrl: uploadToSignedUrl,
    generateCode: generateCode,
    validateCode: validateCode,
    extractCodeFromQR: extractCodeFromQR,
    receiveUrl: receiveUrl,
    dropboxUrl: dropboxUrl,
    roomUrl: roomUrl,
    siteUrl: siteUrl,
    copyText: copyText,
    toast: toast,
    formatBytes: formatBytes,
    formatDate: formatDate,
    relativeTime: relativeTime,
    clampText: clampText,
    avatarHue: avatarHue,
    initials: initials,
    renderQR: renderQR,
    downloadQR: downloadQR,
    safeHexColor: safeHexColor
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initGlobal, { once: true });
  } else {
    initGlobal();
  }
})();
