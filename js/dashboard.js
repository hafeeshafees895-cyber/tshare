/* TShare — authenticated dashboard, premium codes, dropboxes & account */
(function () {
  "use strict";

  const T = window.TShare;
  const cfg = T.config;
  const $ = T.$;
  const $$ = T.$$;
  const SECTIONS = ["overview", "shares", "premium", "dropbox", "account"];

  const state = {
    user: null,
    profile: null,
    shares: [],
    dropboxes: [],
    customCode: null,
    activeSection: "overview",
    loadingData: false,
    realtime: null,
    realtimeTimer: null,
    qr: null,
    dataErrorShown: false,
    authBusy: false
  };

  const loading = $("#dashboard-loading");
  const authGate = $("#auth-gate");
  const app = $("#dashboard-app");
  const authConfigNotice = $("#auth-config-notice");
  const loginForm = $("#login-form");
  const registerForm = $("#register-form");
  const loginError = $("#login-error");
  const registerError = $("#register-error");
  const premiumForm = $("#premium-form");
  const customCodeInput = $("#custom-code");
  const premiumError = $("#premium-error");
  const premiumSubmit = $("#premium-submit");
  const dropboxForm = $("#dropbox-create-form");
  const dropboxError = $("#dropbox-error");
  const dropboxCreateButton = $("#dropbox-create-btn");
  const deleteForm = $("#delete-account-form");
  const deleteInput = $("#delete-confirmation");
  const deleteButton = $("#delete-account-btn");
  const deleteError = $("#delete-error");
  const qrDialog = $("#qr-dialog");

  const icons = {
    text: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 6h14M5 12h10M5 18h7"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.5"/><path d="m4 17 5-5 4 4 3-3 4 4"/></svg>',
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    qr: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h6v6h-3"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>',
    external: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 13v6H5V6h6"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M9 5v14M15 5v14"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m7 4 12 8-12 8V4Z"/></svg>'
  };

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function setButtonBusy(button, busy, idleText) {
    if (!button) return;
    button.disabled = busy;
    button.classList.toggle("is-busy", busy);
    button.setAttribute("aria-busy", String(busy));
    if (idleText) {
      const idle = button.querySelector(".btn__idle");
      if (idle && idle.firstChild && idle.firstChild.nodeType === Node.TEXT_NODE) idle.firstChild.textContent = idleText;
    }
  }

  function showLoading(show) {
    if (loading) loading.hidden = !show;
  }

  function setFormError(element, message, success) {
    if (!element) return;
    element.textContent = message || "";
    element.classList.toggle("is-visible", Boolean(message));
    element.classList.toggle("is-success", Boolean(success));
  }

  function friendlyAuthError(error) {
    const message = String((error && error.message) || "");
    if (/invalid login credentials/i.test(message)) return "That email and password don’t match. Try again.";
    if (/email not confirmed/i.test(message)) return "Check your inbox and confirm your email before logging in.";
    if (/user already registered/i.test(message)) return "That email already has an account. Try logging in instead.";
    if (/password/i.test(message) && /least|length/i.test(message)) return "Use a password with at least 8 characters.";
    if (/rate limit|too many/i.test(message)) return "Too many attempts. Wait a moment and try again.";
    if (/fetch|network/i.test(message)) return "Couldn’t reach the auth server. Check your connection.";
    return message || "Authentication failed. Try again.";
  }

  function showAuthTab(tab, options) {
    const next = tab === "register" ? "register" : "login";
    $$("[data-auth-tab]").forEach(function (button) {
      const active = button.getAttribute("data-auth-tab") === next;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
    });
    $("#login-panel").hidden = next !== "login";
    $("#register-panel").hidden = next !== "register";
    if (options && options.updateHash) {
      try { history.replaceState(null, "", "#auth-" + next); } catch (error) { /* ignore */ }
    }
    const activePanel = $(next === "login" ? "#login-panel" : "#register-panel");
    if (activePanel && options && options.focus) {
      const firstField = activePanel.querySelector("input");
      if (firstField) window.setTimeout(function () { firstField.focus(); }, 40);
    }
  }

  function showAuthGate(preferredTab) {
    if (authGate) authGate.hidden = false;
    if (app) app.hidden = true;
    if (loading) loading.hidden = true;
    showAuthTab(preferredTab || "login");
    if (!T.isConfigured || !T.getClient()) {
      if (authConfigNotice) authConfigNotice.hidden = false;
    }
  }

  function showDashboard() {
    if (authGate) authGate.hidden = true;
    if (app) app.hidden = false;
    if (loading) loading.hidden = true;
  }

  function renderIdentity() {
    if (!state.user) return;
    const metadata = state.user.user_metadata || {};
    const displayName = (state.profile && state.profile.display_name) || metadata.display_name || metadata.full_name || String(state.user.email || "Member").split("@")[0];
    const email = state.user.email || "";
    const created = (state.profile && state.profile.created_at) || state.user.created_at;
    $$("[data-user-initial]").forEach(function (node) { node.textContent = T.initials(displayName); });
    $$("[data-user-name]").forEach(function (node) { node.textContent = displayName; });
    $$("[data-user-email]").forEach(function (node) { node.textContent = email; });
    const greeting = $("#dashboard-greeting-name");
    if (greeting) greeting.textContent = String(displayName).split(" ")[0];
    const sidebarName = $("#sidebar-user-name");
    if (sidebarName) sidebarName.textContent = displayName;
    const accountName = $("#account-name");
    if (accountName) accountName.textContent = displayName;
    const accountId = $("#account-id");
    if (accountId) accountId.textContent = state.user.id;
    const createdEl = $("[data-account-created]");
    if (createdEl) createdEl.textContent = created ? T.formatDate(created, { dateStyle: "medium" }) : "—";
    $$(".avatar[data-user-initial]").forEach(function (node) {
      node.style.background = "linear-gradient(135deg, hsl(" + T.avatarHue(displayName) + " 68% 58%), hsl(" + ((T.avatarHue(displayName) + 52) % 360) + " 72% 46%))";
    });
  }

  function activePremium() {
    return Boolean(state.customCode && new Date(state.customCode.active_until).getTime() > Date.now());
  }

  function isExpired(share) {
    return Boolean(share.expires_at && new Date(share.expires_at).getTime() <= Date.now());
  }

  function isPending(share) {
    return share.ready === false;
  }

  function activeShares() {
    return state.shares.filter(function (share) { return !isExpired(share) && !isPending(share); });
  }

  function dropboxMap() {
    const map = new Map();
    state.dropboxes.forEach(function (dropbox) { map.set(dropbox.id, dropbox); });
    return map;
  }

  async function loadDashboardData() {
    if (!state.user) return;
    const sb = T.getClient();
    if (!sb) {
      showAuthGate("login");
      return;
    }
    if (state.loadingData) return;
    state.loadingData = true;
    const userId = state.user.id;
    try {
      const results = await Promise.all([
        sb.from("shares")
          .select("id, code, type, file_name, file_size, mime_type, one_time, has_password, expires_at, created_at, dropbox_id, ready, metadata")
          .eq("owner_id", userId)
          .order("created_at", { ascending: false }),
        sb.from("dropboxes")
          .select("id, code, name, active, created_at, expires_at")
          .eq("owner_id", userId)
          .order("created_at", { ascending: false }),
        sb.from("custom_codes")
          .select("code, active_until, created_at, updated_at")
          .eq("user_id", userId)
          .maybeSingle(),
        sb.from("profiles")
          .select("display_name, created_at")
          .eq("id", userId)
          .maybeSingle()
      ]);
      if (state.user && state.user.id !== userId) return;

      const sharesResult = results[0];
      const dropboxesResult = results[1];
      const customResult = results[2];
      const profileResult = results[3];

      if (sharesResult.error) {
        console.warn("[TShare] Shares query failed.", sharesResult.error);
        if (!state.dataErrorShown) {
          T.toast("Could not load your shares. Check the database policies and try again.", "error");
          state.dataErrorShown = true;
        }
      } else {
        state.shares = sharesResult.data || [];
      }
      if (dropboxesResult.error) console.warn("[TShare] Dropboxes query failed.", dropboxesResult.error);
      else state.dropboxes = dropboxesResult.data || [];
      if (customResult.error && customResult.error.code !== "PGRST116") console.warn("[TShare] Premium code query failed.", customResult.error);
      state.customCode = customResult.error ? null : customResult.data || null;
      if (profileResult.error) console.warn("[TShare] Profile query failed.", profileResult.error);
      else state.profile = profileResult.data || null;

      renderDashboard();
    } catch (error) {
      console.error("[TShare] Dashboard load failed.", error);
      T.toast("The dashboard could not finish loading. Refresh and try again.", "error");
    } finally {
      state.loadingData = false;
    }
  }

  function renderDashboard() {
    renderIdentity();
    renderStats();
    renderPremium();
    renderShares();
    renderRecentShares();
    renderDropboxes();
    renderAccountPlan();
  }

  function renderStats() {
    const liveShares = activeShares();
    const dropboxCount = state.dropboxes.length;
    const premium = activePremium();
    const setStat = function (name, value) {
      $$("[data-stat='" + name + "']").forEach(function (node) { node.textContent = value; });
    };
    setStat("shares", String(liveShares.length));
    setStat("dropboxes", String(dropboxCount));
    setStat("premium", premium ? "Active" : "Free");
    const memberDate = (state.profile && state.profile.created_at) || (state.user && state.user.created_at);
    setStat("member", memberDate ? new Date(memberDate).toLocaleDateString(undefined, { month: "short", year: "numeric" }) : "—");
    $$("[data-count='shares']").forEach(function (node) { node.textContent = String(liveShares.length); });
    $$("[data-count='dropboxes']").forEach(function (node) { node.textContent = String(dropboxCount); });
    $$("[data-premium-trend]").forEach(function (node) { node.textContent = premium ? "active" : "free"; });
    const planBadge = $("#plan-badge");
    if (planBadge) {
      planBadge.textContent = premium ? "Premium key" : "Free plan";
      planBadge.classList.toggle("badge--warm", premium);
      planBadge.classList.toggle("badge--accent", !premium);
    }
    const accountPlan = $("#account-plan");
    if (accountPlan) accountPlan.textContent = premium ? "Premium · custom code" : "Free";
  }

  function clearDashboardState() {
    state.user = null;
    state.profile = null;
    state.shares = [];
    state.dropboxes = [];
    state.customCode = null;
    state.dataErrorShown = false;
    closeRealtime();
  }

  function handleSession(session) {
    const user = session && session.user;
    if (!user) {
      clearDashboardState();
      showAuthGate(desiredAuthTab());
      return;
    }
    const isNewUser = !state.user || state.user.id !== user.id;
    state.user = user;
    showDashboard();
    renderIdentity();
    if (isNewUser) {
      const requested = sectionFromHash();
      state.activeSection = SECTIONS.includes(requested) ? requested : "overview";
      setActiveSection(state.activeSection, { updateHash: false });
      loadDashboardData();
      subscribeRealtime();
    } else {
      renderIdentity();
    }
  }

  function desiredAuthTab() {
    const hash = String(window.location.hash || "").replace("#", "");
    if (hash === "auth-register") return "register";
    return "login";
  }

  function sectionFromHash() {
    const hash = String(window.location.hash || "").replace("#", "");
    return SECTIONS.includes(hash) ? hash : null;
  }

  function setActiveSection(section, options) {
    const next = SECTIONS.includes(section) ? section : "overview";
    state.activeSection = next;
    $$("[data-dash-tab]").forEach(function (button) {
      const active = button.getAttribute("data-dash-tab") === next;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-current", active ? "page" : "false");
    });
    $$("[data-dash-panel]").forEach(function (panel) {
      panel.hidden = panel.getAttribute("data-dash-panel") !== next;
    });
    if (!options || options.updateHash !== false) {
      try { history.replaceState(null, "", "#" + next); } catch (error) { /* ignore */ }
    }
    const content = $(".dash-content");
    if (content && options && options.scroll) content.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function openQrDialog(url, code, title) {
    if (!qrDialog) return;
    state.qr = { url: url, code: code };
    $("#qr-title").textContent = title || "Your code.";
    $("#qr-code-label").textContent = code;
    $("#qr-link-label").textContent = url;
    T.renderQR($("#dashboard-qr"), url, { size: 230 });
    if (typeof qrDialog.showModal === "function") {
      if (!qrDialog.open) qrDialog.showModal();
    } else {
      qrDialog.setAttribute("open", "");
    }
  }

  function closeQrDialog() {
    if (qrDialog && qrDialog.open) qrDialog.close();
  }

  async function copyPremiumCode() {
    if (!state.customCode) return;
    T.copyText(state.customCode.code, "Premium key copied.");
  }

  function errorMessage(error) {
    if (error instanceof T.ApiError) return error.message;
    if (error && error.message) return error.message;
    return "Something went wrong. Try again.";
  }

  /* --------------------------------------------------------------------- */
  /* Shares                                                                */
  /* --------------------------------------------------------------------- */

  function shareTypeLabel(type) {
    if (type === "image") return "Image";
    if (type === "file") return "File";
    return "Text";
  }

  function shareStatus(share) {
    if (isPending(share)) return { label: "Finalizing", className: "status-chip--warn" };
    if (isExpired(share)) return { label: "Expired", className: "status-chip--muted" };
    if (share.one_time) return { label: "One-time", className: "status-chip--warm" };
    return { label: "Active", className: "status-chip--live" };
  }

  function shareMeta(share, dropbox) {
    const parts = [shareTypeLabel(share.type)];
    if (share.file_size) parts.push(T.formatBytes(share.file_size));
    if (share.has_password) parts.push("password");
    if (share.one_time) parts.push("one-time");
    if (dropbox) parts.push("via " + dropbox.name);
    if (share.expires_at) parts.push(isExpired(share) ? "expired " + T.relativeTime(share.expires_at) : "expires " + T.relativeTime(share.expires_at));
    else parts.push("no expiry");
    return parts.join(" · ");
  }

  function createShareCard(share, dropbox) {
    const card = make("article", "share-item");
    const status = shareStatus(share);
    const isReady = !isPending(share);
    const url = isReady ? T.receiveUrl(share.code) : "";

    const icon = make("span", "share-item__icon share-item__icon--" + (share.type || "text"));
    icon.innerHTML = icons[share.type] || icons.text;

    const main = make("div", "share-item__main");
    const top = make("div", "share-item__top");
    const code = make("strong", "share-item__code", isReady ? share.code : "····");
    const chip = make("span", "status-chip " + status.className, status.label);
    top.append(code, chip);
    const meta = make("p", "share-item__meta", shareMeta(share, dropbox));
    main.append(top, meta);

    const actions = make("div", "share-item__actions");

    if (isReady) {
      const copy = make("button", "icon-btn");
      copy.type = "button";
      copy.title = "Copy receive link";
      copy.setAttribute("aria-label", "Copy receive link");
      copy.innerHTML = icons.copy;
      copy.addEventListener("click", function () { T.copyText(url, "Receive link copied."); });
      actions.appendChild(copy);

      const qr = make("button", "icon-btn");
      qr.type = "button";
      qr.title = "Show QR code";
      qr.setAttribute("aria-label", "Show QR code");
      qr.innerHTML = icons.qr;
      qr.addEventListener("click", function () {
        openQrDialog(url, share.code, "Share link.");
      });
      actions.appendChild(qr);

      const open = make("a", "icon-btn");
      open.href = url;
      open.target = "_blank";
      open.rel = "noopener noreferrer";
      open.title = "Open receive page";
      open.setAttribute("aria-label", "Open receive page");
      open.innerHTML = icons.external;
      actions.appendChild(open);
    }

    const revoke = make("button", "icon-btn icon-btn--danger");
    revoke.type = "button";
    revoke.title = "Delete share";
    revoke.setAttribute("aria-label", "Delete share");
    revoke.innerHTML = icons.trash;
    revoke.addEventListener("click", function () {
      if (revoke.disabled) return;
      const message = isReady
        ? "Delete " + share.code + " now? Anyone with the link will lose access immediately."
        : "Discard this unfinished share?";
      if (!window.confirm(message)) return;
      revokeShare(share, revoke);
    });
    actions.appendChild(revoke);

    card.append(icon, main, actions);
    return card;
  }

  async function revokeShare(share, button) {
    const sb = T.getClient();
    if (!sb) return;
    button.disabled = true;
    button.classList.add("is-busy");
    try {
      const result = await sb.from("shares").delete().eq("id", share.id).eq("owner_id", state.user.id);
      if (result.error) throw result.error;
      state.shares = state.shares.filter(function (item) { return item.id !== share.id; });
      renderStats();
      renderShares();
      renderRecentShares();
      T.toast("Share deleted.", "success");
    } catch (error) {
      console.error("[TShare] Share delete failed.", error);
      T.toast("Could not delete that share. Try again.", "error");
    } finally {
      button.disabled = false;
      button.classList.remove("is-busy");
    }
  }

  function renderShares() {
    const container = $("#shares-list");
    if (!container) return;
    container.innerHTML = "";
    if (!state.shares.length) {
      const empty = make("div", "empty-state");
      const icon = make("span", "empty-state__icon");
      icon.innerHTML = icons.copy;
      empty.append(
        icon,
        make("h3", null, "No keys here yet."),
        make("p", null, "Create a share and it will appear here instantly.")
      );
      const link = make("a", "btn btn--primary", "Create your first share");
      link.href = "index.html#share-studio";
      empty.appendChild(link);
      container.appendChild(empty);
      return;
    }
    const dropboxes = dropboxMap();
    state.shares.forEach(function (share) {
      container.appendChild(createShareCard(share, dropboxes.get(share.dropbox_id)));
    });
  }

  function renderRecentShares() {
    const container = $("#recent-shares-list");
    if (!container) return;
    container.innerHTML = "";
    const recent = state.shares.slice(0, 4);
    if (!recent.length) {
      const empty = make("div", "empty-mini");
      const icon = make("span", "empty-mini__icon", "◇");
      empty.append(icon, make("p", null, "No shares yet. Your first key is waiting."));
      container.appendChild(empty);
      return;
    }
    const dropboxes = dropboxMap();
    recent.forEach(function (share) {
      const row = make("div", "mini-share");
      const icon = make("span", "mini-share__icon mini-share__icon--" + (share.type || "text"));
      icon.innerHTML = icons[share.type] || icons.text;
      const info = make("div", "mini-share__info");
      const top = make("div", "mini-share__top");
      top.append(make("strong", null, isPending(share) ? "····" : share.code));
      const status = shareStatus(share);
      top.append(make("span", "status-chip status-chip--small " + status.className, status.label));
      info.append(top, make("span", "mini-share__meta", shareMeta(share, dropboxes.get(share.dropbox_id))));
      row.append(icon, info);
      if (!isPending(share)) {
        const button = make("button", "mini-share__action");
        button.type = "button";
        button.setAttribute("aria-label", "Copy link for " + share.code);
        button.innerHTML = icons.copy;
        button.addEventListener("click", function () { T.copyText(T.receiveUrl(share.code), "Receive link copied."); });
        row.appendChild(button);
      }
      container.appendChild(row);
    });
  }

  /* --------------------------------------------------------------------- */
  /* Premium                                                               */
  /* --------------------------------------------------------------------- */

  function renderPremium() {
    const active = activePremium();
    const card = $("#premium-active-card");
    if (card) card.hidden = !active;
    if (active && state.customCode) {
      const code = $("#premium-active-code");
      if (code) code.textContent = state.customCode.code;
      const expiry = $("#premium-active-expiry");
      if (expiry) expiry.textContent = "Active until " + T.formatDate(state.customCode.active_until, { dateStyle: "medium" });
      const daysLeft = Math.max(0, Math.ceil((new Date(state.customCode.active_until).getTime() - Date.now()) / 86400000));
      const hint = $("#premium-days-left");
      if (hint) hint.textContent = daysLeft + (daysLeft === 1 ? " day" : " days") + " remaining · renews for another 30 days";
      const copy = $("#premium-copy");
      if (copy) copy.disabled = false;
      const label = $("#premium-submit-label");
      if (label) label.textContent = "Change premium key";
      const title = $("#premium-form-title");
      if (title) title.textContent = "Change your custom code";
    } else {
      const label = $("#premium-submit-label");
      if (label) label.textContent = "Activate premium key";
      const title = $("#premium-form-title");
      if (title) title.textContent = "Claim your custom code";
    }
  }

  async function submitPremium(action, code) {
    if (state.authBusy) return;
    if (!T.isConfigured) {
      setFormError(premiumError, "Premium codes need a connected Supabase project. Check js/config.js.");
      return;
    }
    state.authBusy = true;
    setButtonBusy(premiumSubmit, true);
    setFormError(premiumError, "");
    try {
      const payload = await T.callFunction("premiumCode", {
        action: action,
        code: code || undefined
      }, { auth: true });
      const custom = payload.customCode || payload.custom_code || payload.code_data;
      if (custom) {
        state.customCode = {
          code: custom.code || custom.custom_code || code,
          active_until: custom.active_until || custom.activeUntil,
          created_at: custom.created_at,
          updated_at: custom.updated_at
        };
      }
      setFormError(premiumError, action === "renew" ? "Premium renewed for 30 more days." : "Premium key activated. It is yours for 30 days.", true);
      T.toast(action === "renew" ? "Premium key renewed." : "Premium key activated.", "success");
      premiumForm.reset();
      await loadDashboardData();
    } catch (error) {
      console.error("[TShare] Premium update failed.", error);
      setFormError(premiumError, errorMessage(error));
    } finally {
      state.authBusy = false;
      setButtonBusy(premiumSubmit, false);
    }
  }

  function initPremiumForm() {
    if (!premiumForm) return;
    customCodeInput.addEventListener("input", function () {
      const start = customCodeInput.selectionStart;
      customCodeInput.value = customCodeInput.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, "").slice(0, 6);
      if (start !== null) customCodeInput.setSelectionRange(start, start);
    });
    premiumForm.addEventListener("submit", function (event) {
      event.preventDefault();
      const code = customCodeInput.value.trim().toUpperCase();
      if (!T.validateCode(code)) {
        setFormError(premiumError, "Custom codes are exactly 4 or 6 characters, using letters and numbers without I, O, 0 or 1.");
        customCodeInput.focus();
        return;
      }
      submitPremium(activePremium() ? "change" : "claim", code);
    });
    const copy = $("#premium-copy");
    if (copy) copy.addEventListener("click", copyPremiumCode);
    const renew = $("#premium-renew");
    if (renew) {
      renew.addEventListener("click", function () {
        if (!state.customCode) return;
        submitPremium("renew", state.customCode.code);
      });
    }
  }

  /* --------------------------------------------------------------------- */
  /* Dropboxes                                                             */
  /* --------------------------------------------------------------------- */

  function renderDropboxes() {
    const container = $("#dropbox-list");
    if (!container) return;
    container.innerHTML = "";
    if (!state.dropboxes.length) {
      const empty = make("div", "empty-state empty-state--compact");
      const icon = make("span", "empty-state__icon");
      icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="m3 7 6-4 5 4-5 4-6-4ZM11 17l4-3 6 4-6 3-4-3Z"/></svg>';
      empty.append(icon, make("h3", null, "No dropboxes yet."), make("p", null, "Give your team a public code and QR for collecting files."));
      container.appendChild(empty);
      return;
    }
    const deliveries = new Map();
    state.shares.forEach(function (share) {
      if (!share.dropbox_id) return;
      deliveries.set(share.dropbox_id, (deliveries.get(share.dropbox_id) || 0) + 1);
    });
    state.dropboxes.forEach(function (dropbox) {
      container.appendChild(createDropboxCard(dropbox, deliveries.get(dropbox.id) || 0));
    });
  }

  function createDropboxCard(dropbox, deliveryCount) {
    const card = make("article", "dropbox-item");
    const url = T.dropboxUrl(dropbox.code);
    const isActive = dropbox.active !== false;

    const icon = make("span", "dropbox-item__icon");
    icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m3 7 6-4 5 4-5 4-6-4ZM11 17l4-3 6 4-6 3-4-3Z"/><path d="m3 7 4 3M19 17l4-3"/></svg>';

    const main = make("div", "dropbox-item__main");
    const top = make("div", "dropbox-item__top");
    top.append(make("strong", null, dropbox.name || "Untitled dropbox"));
    top.append(make("span", "status-chip " + (isActive ? "status-chip--live" : "status-chip--muted"), isActive ? "Open" : "Paused"));
    const meta = make("p", "dropbox-item__meta");
    const code = make("code", null, dropbox.code);
    meta.append(code, document.createTextNode(" · " + deliveryCount + (deliveryCount === 1 ? " delivery" : " deliveries") + " · public upload link"));
    main.append(top, meta);

    const actions = make("div", "dropbox-item__actions");

    const copy = make("button", "icon-btn");
    copy.type = "button";
    copy.title = "Copy upload link";
    copy.setAttribute("aria-label", "Copy upload link");
    copy.innerHTML = icons.copy;
    copy.addEventListener("click", function () { T.copyText(url, "Dropbox link copied."); });
    actions.appendChild(copy);

    const qr = make("button", "icon-btn");
    qr.type = "button";
    qr.title = "Show dropbox QR";
    qr.setAttribute("aria-label", "Show dropbox QR");
    qr.innerHTML = icons.qr;
    qr.addEventListener("click", function () { openQrDialog(url, dropbox.code, "Dropbox upload link."); });
    actions.appendChild(qr);

    const open = make("a", "icon-btn");
    open.href = url;
    open.target = "_blank";
    open.rel = "noopener noreferrer";
    open.title = "Open upload page";
    open.setAttribute("aria-label", "Open upload page");
    open.innerHTML = icons.external;
    actions.appendChild(open);

    const toggle = make("button", "icon-btn");
    toggle.type = "button";
    toggle.title = isActive ? "Pause uploads" : "Resume uploads";
    toggle.setAttribute("aria-label", toggle.title);
    toggle.innerHTML = isActive ? icons.pause : icons.play;
    toggle.addEventListener("click", function () { toggleDropbox(dropbox, toggle); });
    actions.appendChild(toggle);

    const remove = make("button", "icon-btn icon-btn--danger");
    remove.type = "button";
    remove.title = "Delete dropbox";
    remove.setAttribute("aria-label", "Delete dropbox");
    remove.innerHTML = icons.trash;
    remove.addEventListener("click", function () {
      if (!window.confirm("Delete the “" + (dropbox.name || "dropbox") + "” dropbox? Its public link will stop working. Delivered files stay in your shares.")) return;
      deleteDropbox(dropbox, remove);
    });
    actions.appendChild(remove);

    card.append(icon, main, actions);
    return card;
  }

  async function toggleDropbox(dropbox, button) {
    const sb = T.getClient();
    if (!sb) return;
    button.disabled = true;
    const nextActive = dropbox.active === false;
    try {
      const result = await sb.from("dropboxes").update({ active: nextActive }).eq("id", dropbox.id).eq("owner_id", state.user.id);
      if (result.error) throw result.error;
      dropbox.active = nextActive;
      renderDropboxes();
      T.toast(nextActive ? "Dropbox reopened." : "Dropbox paused. The link now refuses uploads.", "success");
    } catch (error) {
      console.error("[TShare] Dropbox update failed.", error);
      T.toast("Could not update the dropbox.", "error");
      button.disabled = false;
    }
  }

  async function deleteDropbox(dropbox, button) {
    const sb = T.getClient();
    if (!sb) return;
    button.disabled = true;
    try {
      const result = await sb.from("dropboxes").delete().eq("id", dropbox.id).eq("owner_id", state.user.id);
      if (result.error) throw result.error;
      state.dropboxes = state.dropboxes.filter(function (item) { return item.id !== dropbox.id; });
      renderStats();
      renderDropboxes();
      T.toast("Dropbox deleted.", "success");
    } catch (error) {
      console.error("[TShare] Dropbox delete failed.", error);
      T.toast("Could not delete the dropbox.", "error");
      button.disabled = false;
    }
  }

  function showDropboxError(message) {
    setFormError(dropboxError, message);
  }

  function initDropboxForm() {
    if (!dropboxForm) return;
    const codeField = $("#dropbox-code-input");
    codeField.addEventListener("input", function () {
      const start = codeField.selectionStart;
      codeField.value = codeField.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, "").slice(0, 6);
      if (start !== null) codeField.setSelectionRange(start, start);
    });
    $("#dropbox-generate").addEventListener("click", function () {
      codeField.value = T.generateCode(6);
      showDropboxError("");
      codeField.focus();
      codeField.select();
    });
    dropboxForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (state.authBusy) return;
      const name = $("#dropbox-name").value.trim();
      const code = codeField.value.trim().toUpperCase();
      if (name.length < 2) {
        showDropboxError("Give the dropbox an organization name.");
        $("#dropbox-name").focus();
        return;
      }
      if (!T.validateCode(code)) {
        showDropboxError("Dropbox codes are exactly 4 or 6 characters, using letters and numbers without I, O, 0 or 1.");
        codeField.focus();
        return;
      }
      state.authBusy = true;
      setButtonBusy(dropboxCreateButton, true);
      showDropboxError("");
      try {
        const payload = await T.callFunction("account", {
          action: "createDropbox",
          name: name,
          code: code
        }, { auth: true });
        const dropbox = payload.dropbox;
        if (dropbox) {
          state.dropboxes = [dropbox].concat(state.dropboxes);
          renderStats();
          renderDropboxes();
        } else {
          await loadDashboardData();
        }
        dropboxForm.reset();
        codeField.value = "";
        T.toast("Dropbox created. Share the link or QR.", "success");
      } catch (error) {
        console.error("[TShare] Dropbox creation failed.", error);
        showDropboxError(errorMessage(error));
      } finally {
        state.authBusy = false;
        setButtonBusy(dropboxCreateButton, false);
      }
    });
  }

  /* --------------------------------------------------------------------- */
  /* Account                                                               */
  /* --------------------------------------------------------------------- */

  function renderAccountPlan() {
    const plan = $("#account-plan");
    if (plan) plan.textContent = activePremium() ? "Premium · custom code" : "Free";
    const created = (state.profile && state.profile.created_at) || (state.user && state.user.created_at);
    const createdEl = $("[data-account-created]");
    if (createdEl) createdEl.textContent = created ? T.formatDate(created, { dateStyle: "medium" }) : "—";
  }

  function initDeleteAccount() {
    if (!deleteForm) return;
    deleteInput.addEventListener("input", function () {
      const ready = deleteInput.value.trim().toUpperCase() === "DELETE";
      deleteButton.disabled = !ready;
      deleteButton.classList.toggle("is-armed", ready);
      if (!ready) setFormError(deleteError, "");
    });
    deleteForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (state.authBusy) return;
      if (deleteInput.value.trim().toUpperCase() !== "DELETE") {
        setFormError(deleteError, "Type DELETE exactly to confirm.");
        deleteInput.focus();
        return;
      }
      if (!window.confirm("This permanently deletes your account, shares, dropboxes, custom code, and private files. Continue?")) return;
      state.authBusy = true;
      deleteButton.disabled = true;
      setButtonBusy(deleteButton, true);
      setFormError(deleteError, "");
      try {
        await T.callFunction("account", { action: "deleteAccount", confirm: "DELETE" }, { auth: true });
        T.toast("Your account and data were deleted.", "success");
        try { await T.signOut({ scope: "local" }); } catch (error) { /* account is already gone */ }
        window.setTimeout(function () { window.location.href = "index.html"; }, 900);
      } catch (error) {
        console.error("[TShare] Account deletion failed.", error);
        setFormError(deleteError, errorMessage(error));
        state.authBusy = false;
        deleteButton.disabled = deleteInput.value.trim().toUpperCase() !== "DELETE";
        setButtonBusy(deleteButton, false);
      }
    });
  }

  function initQrDialog() {
    if (!qrDialog) return;
    const copy = $("#qr-copy-link");
    if (copy) {
      copy.addEventListener("click", function () {
        if (state.qr) T.copyText(state.qr.url, "Link copied.");
      });
    }
    const download = $("#qr-download");
    if (download) {
      download.addEventListener("click", function () {
        if (!state.qr) return;
        T.downloadQR(state.qr.url, "tshare-" + state.qr.code + ".png");
      });
    }
  }

  function initForgotPassword() {
    const button = $("#forgot-password");
    if (!button) return;
    button.addEventListener("click", async function () {
      const email = $("#login-email").value.trim();
      setFormError(loginError, "");
      if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
        setFormError(loginError, "Enter your email first, then choose Forgot password.");
        $("#login-email").focus();
        return;
      }
      const sb = T.getClient();
      if (!sb) {
        setFormError(loginError, "Supabase Auth isn’t connected. Check js/config.js.");
        return;
      }
      button.disabled = true;
      try {
        const result = await sb.auth.resetPasswordForEmail(email, {
          redirectTo: window.location.origin + window.location.pathname + "#auth-login"
        });
        if (result.error) throw result.error;
        setFormError(loginError, "Password reset email sent. Check your inbox.", true);
      } catch (error) {
        setFormError(loginError, friendlyAuthError(error));
      } finally {
        button.disabled = false;
      }
    });
  }

  function subscribeRealtime() {
    closeRealtime();
    if (!state.user) return;
    const sb = T.getClient();
    if (!sb) return;
    const userId = state.user.id;
    const channel = sb
      .channel("tshare-dashboard-" + userId + "-" + Date.now())
      .on("postgres_changes", { event: "*", schema: "public", table: "shares", filter: "owner_id=eq." + userId }, scheduleDataRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "dropboxes", filter: "owner_id=eq." + userId }, scheduleDataRefresh)
      .subscribe();
    state.realtime = channel;
  }

  function scheduleDataRefresh() {
    if (state.realtimeTimer) window.clearTimeout(state.realtimeTimer);
    state.realtimeTimer = window.setTimeout(function () {
      state.realtimeTimer = null;
      loadDashboardData();
    }, 700);
  }

  function closeRealtime() {
    if (state.realtimeTimer) {
      window.clearTimeout(state.realtimeTimer);
      state.realtimeTimer = null;
    }
    const channel = state.realtime;
    state.realtime = null;
    if (channel) {
      const sb = T.getClient();
      if (sb) sb.removeChannel(channel);
      else channel.unsubscribe();
    }
  }

  /* --------------------------------------------------------------------- */
  /* Authentication forms                                                  */
  /* --------------------------------------------------------------------- */

  function initAuthForms() {
    $$("[data-auth-tab]").forEach(function (button) {
      button.addEventListener("click", function () {
        showAuthTab(button.getAttribute("data-auth-tab"), { updateHash: true });
      });
      button.addEventListener("keydown", function (event) {
        if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        const tabs = $$("[data-auth-tab]");
        const index = tabs.indexOf(button);
        const next = tabs[(index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
        showAuthTab(next.getAttribute("data-auth-tab"), { updateHash: true, focus: true });
        next.focus();
      });
    });
    $$("[data-auth-switch]").forEach(function (button) {
      button.addEventListener("click", function () {
        const tab = button.getAttribute("data-auth-switch");
        showAuthTab(tab, { updateHash: true, focus: true });
        const card = $(".auth-card");
        if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });

    loginForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (state.authBusy) return;
      setFormError(loginError, "");
      const email = $("#login-email").value.trim();
      const password = $("#login-password").value;
      if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
        setFormError(loginError, "Enter a valid email address.");
        $("#login-email").focus();
        return;
      }
      if (!password) {
        setFormError(loginError, "Enter your password.");
        $("#login-password").focus();
        return;
      }
      const sb = T.getClient();
      if (!sb) {
        setFormError(loginError, "Supabase Auth isn’t connected. Check js/config.js.");
        return;
      }
      state.authBusy = true;
      const button = $("#login-btn");
      setButtonBusy(button, true);
      try {
        const result = await sb.auth.signInWithPassword({ email: email, password: password });
        if (result.error) throw result.error;
        setFormError(loginError, "Signed in. Opening your dashboard…", true);
        if (result.data && result.data.session) handleSession(result.data.session);
      } catch (error) {
        setFormError(loginError, friendlyAuthError(error));
      } finally {
        state.authBusy = false;
        setButtonBusy(button, false);
      }
    });

    registerForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (state.authBusy) return;
      setFormError(registerError, "");
      const name = $("#register-name").value.trim().slice(0, 40);
      const email = $("#register-email").value.trim();
      const password = $("#register-password").value;
      const terms = $("#register-terms").checked;
      if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
        setFormError(registerError, "Enter a valid email address.");
        $("#register-email").focus();
        return;
      }
      if (password.length < 8) {
        setFormError(registerError, "Passwords need at least 8 characters.");
        $("#register-password").focus();
        return;
      }
      if (!terms) {
        setFormError(registerError, "Please agree to the Terms and Privacy Policy.");
        return;
      }
      const sb = T.getClient();
      if (!sb) {
        setFormError(registerError, "Supabase Auth isn’t connected. Check js/config.js.");
        return;
      }
      state.authBusy = true;
      const button = $("#register-btn");
      setButtonBusy(button, true);
      try {
        let redirectTo = window.location.origin + window.location.pathname;
        const result = await sb.auth.signUp({
          email: email,
          password: password,
          options: {
            data: { display_name: name || email.split("@")[0] },
            emailRedirectTo: redirectTo
          }
        });
        if (result.error) throw result.error;
        if (result.data && result.data.session) {
          setFormError(registerError, "Account created. Opening your dashboard…", true);
          handleSession(result.data.session);
        } else {
          setFormError(registerError, "Account created. Check your inbox to confirm your email, then log in.", true);
          showAuthTab("login", { updateHash: true });
        }
      } catch (error) {
        setFormError(registerError, friendlyAuthError(error));
      } finally {
        state.authBusy = false;
        setButtonBusy(button, false);
      }
    });
  }

  function handleHashChange() {
    const hash = String(window.location.hash || "").replace("#", "");
    if (hash === "auth-login" || hash === "auth-register") {
      if (state.user) return;
      showAuthTab(hash === "auth-register" ? "register" : "login");
      return;
    }
    if (state.user && SECTIONS.includes(hash)) {
      setActiveSection(hash, { updateHash: false });
      if (hash === "premium" && app.hidden === false) loadDashboardData();
      return;
    }
    if (!state.user && hash === "premium") {
      showAuthGate("register");
    }
  }

  /* --------------------------------------------------------------------- */
  /* Initialisation                                                        */
  /* --------------------------------------------------------------------- */

  function init() {
    initAuthForms();
    initForgotPassword();
    initPremiumForm();
    initDropboxForm();
    initDeleteAccount();
    initQrDialog();

    $$("[data-dash-tab]").forEach(function (button) {
      button.addEventListener("click", function () {
        setActiveSection(button.getAttribute("data-dash-tab"), { scroll: false });
      });
    });
    $$("[data-go-tab]").forEach(function (button) {
      button.addEventListener("click", function () {
        setActiveSection(button.getAttribute("data-go-tab"), { scroll: true });
      });
    });
    $$("[data-premium-price]").forEach(function (node) { node.textContent = cfg.premiumPriceLabel; });
    window.addEventListener("hashchange", handleHashChange);

    if (!T.isConfigured) {
      showAuthGate(sectionFromHash() === "premium" ? "register" : desiredAuthTab());
      if (authConfigNotice) authConfigNotice.hidden = false;
      showLoading(false);
      return;
    }
    const preferred = desiredAuthTab();
    if (!T.getClient()) {
      showAuthGate(preferred);
      showLoading(false);
      return;
    }

    T.onAuthChange(function (session) { handleSession(session); });
    setTimeout(function () {
      if (!loading.hidden) showLoading(false);
    }, 9000);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
