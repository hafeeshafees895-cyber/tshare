/* TShare — receive, scanner, and public dropbox */
(function () {
  "use strict";

  const T = window.TShare;
  const cfg = T.config;
  const $ = T.$;
  const $$ = T.$$;

  const state = {
    mode: 4,
    currentCode: "",
    currentShare: null,
    requestId: 0,
    busy: false,
    dropboxCode: "",
    dropboxFile: null,
    scanner: null,
    scannerRunning: false,
    dropboxSending: false
  };

  const codeInputs = $("#code-inputs");
  const codeHint = $("#code-hint");
  const receiveBtn = $("#receive-btn");
  const viewer = $("#receive-viewer");
  const standardView = $("#standard-receive");
  const dropboxView = $("#dropbox-receive");
  const passwordForm = $("#viewer-password-form");
  const passwordInput = $("#viewer-password");
  const passwordError = $("#password-error");
  const mapBtn = $("#map-btn");
  const relayPanel = $("#relay-panel");
  const scannerDialog = $("#scanner-dialog");
  const scannerError = $("#scanner-error");
  const scannerEmpty = $("#scanner-empty");
  const scannerStart = $("#scanner-start");
  const scannerStop = $("#scanner-stop");
  const scannerFileInput = $("#scanner-file");
  const dropboxFileInput = $("#dropbox-file");
  const dropboxDropzone = $("#dropbox-dropzone");
  const dropboxPreview = $("#dropbox-file-preview");
  const dropboxSubmit = $("#dropbox-submit");
  const dropboxForm = $("#dropbox-form");
  const dropboxProgress = $("#dropbox-progress");
  const dropboxError = $("#dropbox-error");
  const dropboxSuccess = $("#dropbox-success");

  /* --------------------------------------------------------------------- */
  /* Key entry                                                             */
  /* --------------------------------------------------------------------- */

  function allCodeInputs() {
    return $$(".code-input", codeInputs);
  }

  function getCode() {
    return allCodeInputs().map(function (input) { return input.value; }).join("").toUpperCase();
  }

  function setMode(mode, options) {
    const next = Number(mode) === 6 ? 6 : 4;
    state.mode = next;
    $$("[data-code-mode]").forEach(function (button) {
      const active = Number(button.getAttribute("data-code-mode")) === next;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    codeInputs.innerHTML = "";
    for (let index = 0; index < next; index += 1) {
      const input = document.createElement("input");
      input.className = "code-input";
      input.type = "text";
      input.inputMode = "text";
      input.maxLength = 1;
      input.autocomplete = index === 0 ? "one-time-code" : "off";
      input.autocapitalize = "characters";
      input.spellcheck = false;
      input.id = "code-input-" + index;
      input.setAttribute("aria-label", "Key character " + (index + 1) + " of " + next);
      input.addEventListener("input", handleCodeInput);
      input.addEventListener("keydown", handleCodeKeydown);
      input.addEventListener("paste", handleCodePaste);
      input.addEventListener("focus", function () { input.select(); });
      codeInputs.appendChild(input);
    }
    codeHint.textContent = "Enter the " + next + "-character code from the sender.";
    if (!(options && options.keepViewer)) hideViewer();
    if (options && options.focus !== false) {
      const first = allCodeInputs()[0];
      if (first) window.setTimeout(function () { first.focus(); }, 20);
    }
  }

  function normaliseChar(value) {
    return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(-1);
  }

  function handleCodeInput(event) {
    const input = event.target;
    const cleaned = normaliseChar(input.value);
    input.value = cleaned;
    const inputs = allCodeInputs();
    const index = inputs.indexOf(input);
    if (cleaned && index < inputs.length - 1) inputs[index + 1].focus();
    if (getCode().length === state.mode) codeHint.textContent = "Ready when you are — press Receive.";
  }

  function handleCodeKeydown(event) {
    const input = event.target;
    const inputs = allCodeInputs();
    const index = inputs.indexOf(input);
    if (event.key === "Backspace" && !input.value && index > 0) {
      event.preventDefault();
      inputs[index - 1].focus();
      inputs[index - 1].value = "";
    }
    if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      inputs[index - 1].focus();
    }
    if (event.key === "ArrowRight" && index < inputs.length - 1) {
      event.preventDefault();
      inputs[index + 1].focus();
    }
    if (event.key === "Enter") {
      event.preventDefault();
      claimShare();
    }
  }

  function handleCodePaste(event) {
    const pasted = String((event.clipboardData || window.clipboardData).getData("text") || "")
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");
    if (!pasted) return;
    event.preventDefault();
    if ((pasted.length === 4 || pasted.length === 6) && pasted.length !== state.mode) {
      setMode(pasted.length, { focus: false, keepViewer: true });
    }
    const inputs = allCodeInputs();
    pasted.split("").slice(0, inputs.length).forEach(function (char, index) {
      inputs[index].value = char;
    });
    const nextIndex = Math.min(pasted.length, inputs.length) - 1;
    if (inputs[Math.max(0, nextIndex)]) inputs[Math.max(0, nextIndex)].focus();
    if (getCode().length === state.mode) codeHint.textContent = "Ready when you are — press Receive.";
  }

  function fillCode(code, options) {
    const normalized = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (![4, 6].includes(normalized.length)) return false;
    if (normalized.length !== state.mode) setMode(normalized.length, { focus: false, keepViewer: true });
    const inputs = allCodeInputs();
    inputs.forEach(function (input, index) { input.value = normalized.charAt(index); });
    if (!(options && options.noFocus)) {
      const last = inputs[normalized.length - 1];
      if (last) last.focus();
    }
    codeHint.textContent = "Ready when you are — press Receive.";
    return true;
  }

  function clearCodeInputs() {
    allCodeInputs().forEach(function (input) { input.value = ""; });
    const first = allCodeInputs()[0];
    if (first) first.focus();
    codeHint.textContent = "Enter the " + state.mode + "-character code from the sender.";
  }

  function setBusy(busy) {
    state.busy = busy;
    receiveBtn.disabled = busy;
    receiveBtn.classList.toggle("is-busy", busy);
    receiveBtn.setAttribute("aria-busy", String(busy));
  }

  function setViewerState(name) {
    viewer.hidden = false;
    $$("[data-viewer-state]", viewer).forEach(function (node) {
      node.hidden = node.getAttribute("data-viewer-state") !== name;
    });
    if (name === "password" && passwordInput) {
      passwordInput.value = "";
      passwordError.textContent = "";
      passwordError.classList.remove("is-visible");
      window.setTimeout(function () { passwordInput.focus(); }, 80);
    }
  }

  function hideViewer() {
    viewer.hidden = true;
    $$("[data-viewer-state]", viewer).forEach(function (node) { node.hidden = true; });
  }

  function showErrorState(title, message) {
    setViewerState("error");
    $("#viewer-error-title").textContent = title;
    $("#viewer-error-message").textContent = message;
    viewer.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function friendlyClaimError(error) {
    const code = error && error.code;
    if (code === "EXPIRED") return { title: "This share expired.", message: "The validity window has passed and the content has been removed." };
    if (code === "ALREADY_CLAIMED" || code === "ONE_TIME_USED") return { title: "This one-time share is gone.", message: "The first person to open it has claimed it. Ask the sender for a new key." };
    if (code === "INVALID_CODE" || code === "NOT_FOUND") return { title: "That key didn’t open.", message: "Check the code for typos, then try again. Codes skip lookalikes such as O/0 and I/1." };
    if (code === "RATE_LIMITED") {
      const wait = error.retryAfter ? " Try again in " + error.retryAfter + " seconds." : " Wait a moment and try again.";
      return { title: "Slow down for a moment.", message: "Too many attempts from this connection." + wait };
    }
    if (code === "NOT_READY") return { title: "This share isn’t ready yet.", message: "The sender is still finishing the upload. Try again in a few seconds." };
    if (code === "SETUP_REQUIRED") return { title: "The receiver is warming up.", message: "This deployment still needs its Supabase keys. Add them in js/config.js." };
    return { title: "The key couldn’t be opened.", message: (error && error.message) || "Check your connection and try again." };
  }

  function handleClaimError(error) {
    if (error && error.code === "PASSWORD_REQUIRED") {
      setViewerState("password");
      return;
    }
    if (error && error.code === "PASSWORD_INVALID") {
      setViewerState("password");
      passwordError.textContent = error.message || "That password didn’t match. Try again.";
      passwordError.classList.add("is-visible");
      passwordInput.select();
      return;
    }
    const friendly = friendlyClaimError(error);
    showErrorState(friendly.title, friendly.message);
    if (error && error.code !== "SETUP_REQUIRED") T.toast(friendly.title, "error");
  }

  async function claimShare(password) {
    if (state.busy) return;
    const code = getCode();
    if (!T.validateCode(code)) {
      T.toast("Enter a complete 4- or 6-character key first.", "error");
      const firstEmpty = allCodeInputs().find(function (input) { return !input.value; });
      if (firstEmpty) firstEmpty.focus();
      return;
    }
    state.currentCode = code;
    const requestId = ++state.requestId;
    setBusy(true);
    passwordError.classList.remove("is-visible");
    setViewerState("loading");
    viewer.scrollIntoView({ behavior: "smooth", block: "nearest" });
    try {
      const payload = await T.callFunction("claimShare", {
        code: code,
        password: password || undefined
      }, { auth: false });
      if (requestId !== state.requestId) return;
      const share = payload.share || payload.data;
      if (!share) throw new T.ApiError("The claim response was incomplete.", { code: "BAD_RESPONSE" });
      renderShare(share);
    } catch (error) {
      if (requestId !== state.requestId) return;
      console.error("[TShare] Claim failed.", error);
      handleClaimError(error);
    } finally {
      if (requestId === state.requestId) setBusy(false);
    }
  }

  function renderShare(share) {
    state.currentShare = share;
    setViewerState("success");
    const typeLabel = share.type === "image" ? "Image share" : share.type === "file" ? "File share" : "Text share";
    $("#viewer-type-badge").textContent = typeLabel;
    $("#viewer-one-time").hidden = !share.oneTime;

    const meta = $("#viewer-success-meta");
    meta.innerHTML = "";
    const opened = document.createElement("span");
    opened.className = "success-meta-chip";
    opened.textContent = "Opened just now";
    meta.appendChild(opened);
    if (share.expiresAt) {
      const expiry = document.createElement("span");
      expiry.className = "success-meta-chip";
      expiry.textContent = "Expires " + T.relativeTime(share.expiresAt);
      meta.appendChild(expiry);
    } else if (share.oneTime) {
      const once = document.createElement("span");
      once.className = "success-meta-chip success-meta-chip--warm";
      once.textContent = "Single retrieval";
      meta.appendChild(once);
    }

    $("#viewer-text-wrap").hidden = share.type !== "text";
    $("#viewer-image-wrap").hidden = share.type !== "image";
    $("#viewer-file-wrap").hidden = share.type !== "file";

    if (share.type === "text") {
      renderLinkedText($("#viewer-text"), share.content || "");
      const copyTextButton = $("#copy-text-btn");
      copyTextButton.onclick = function () { T.copyText(share.content || "", "Shared text copied."); };
    }

    if (share.type === "image") {
      const file = share.file || {};
      const previewUrl = file.previewUrl || file.downloadUrl || share.downloadUrl;
      const downloadUrl = file.downloadUrl || share.downloadUrl;
      const image = $("#viewer-image");
      image.src = previewUrl || "";
      image.alt = file.name ? "Shared image: " + file.name : "Shared image preview";
      const download = $("#download-image-link");
      download.href = downloadUrl || "#";
      download.setAttribute("download", file.name || "tshare-image");
      download.target = "_blank";
      download.rel = "noopener noreferrer";
    }

    if (share.type === "file") {
      const file = share.file || {};
      const download = $("#download-file-link");
      download.href = file.downloadUrl || share.downloadUrl || "#";
      download.setAttribute("download", file.name || "tshare-file");
      download.target = "_blank";
      download.rel = "noopener noreferrer";
      $("#viewer-file-name").textContent = file.name || "Shared file";
      $("#viewer-file-meta").textContent = [T.formatBytes(file.size), file.mimeType || "File"].filter(Boolean).join(" · ");
    }

    T.toast(share.oneTime ? "One-time share retrieved and destroyed." : "Share unlocked.", "success");
    viewer.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function renderLinkedText(container, text) {
    container.textContent = "";
    const pattern = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi;
    let lastIndex = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      if (match.index > lastIndex) {
        container.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }
      let core = match[0];
      let trailing = "";
      const punctuation = core.match(/[.,;:!?]+$/);
      if (punctuation) {
        trailing = punctuation[0];
        core = core.slice(0, -trailing.length);
      }
      if (core.endsWith(")") && !core.includes("(")) {
        trailing = ")" + trailing;
        core = core.slice(0, -1);
      }
      const anchor = document.createElement("a");
      anchor.href = /^www\./i.test(core) ? "https://" + core : core;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.textContent = core;
      container.appendChild(anchor);
      if (trailing) container.appendChild(document.createTextNode(trailing));
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < text.length) container.appendChild(document.createTextNode(text.slice(lastIndex)));
  }

  function clearAll() {
    state.requestId += 1;
    state.currentShare = null;
    passwordInput.value = "";
    $("#viewer-text").textContent = "";
    $("#viewer-image").removeAttribute("src");
    $("#viewer-image").alt = "";
    $("#download-image-link").removeAttribute("href");
    $("#download-file-link").removeAttribute("href");
    clearCodeInputs();
    hideViewer();
    setBusy(false);
    relayPanel.hidden = true;
    mapBtn.setAttribute("aria-expanded", "false");
    stopScanner();
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("code");
      url.searchParams.delete("drop");
      history.replaceState(null, "", url.toString());
    } catch (error) { /* ignore */ }
    if (state.dropboxCode) {
      window.location.href = "receive.html";
    }
  }

  /* --------------------------------------------------------------------- */
  /* Password                                                              */
  /* --------------------------------------------------------------------- */

  passwordForm.addEventListener("submit", function (event) {
    event.preventDefault();
    const value = passwordInput.value;
    if (!value) {
      passwordError.textContent = "Enter the share password.";
      passwordError.classList.add("is-visible");
      passwordInput.focus();
      return;
    }
    claimShare(value);
  });

  /* --------------------------------------------------------------------- */
  /* Relay map                                                             */
  /* --------------------------------------------------------------------- */

  mapBtn.addEventListener("click", function () {
    const nextOpen = relayPanel.hidden;
    relayPanel.hidden = !nextOpen;
    mapBtn.setAttribute("aria-expanded", String(nextOpen));
    if (nextOpen) {
      relayPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
      $$(".relay-node", relayPanel).forEach(function (node, index) {
        node.classList.remove("is-pulsing");
        window.setTimeout(function () { node.classList.add("is-pulsing"); }, 200 + index * 80);
      });
    }
  });

  /* --------------------------------------------------------------------- */
  /* QR scanner                                                            */
  /* --------------------------------------------------------------------- */

  function scannerLibrary() {
    return window.Html5Qrcode || (window.html5Qrcode && window.html5Qrcode.Html5Qrcode);
  }

  function showScannerError(message) {
    scannerError.textContent = message;
    scannerError.classList.add("is-visible");
  }

  function clearScannerError() {
    scannerError.textContent = "";
    scannerError.classList.remove("is-visible");
  }

  async function startScanner() {
    clearScannerError();
    const Html5Qrcode = scannerLibrary();
    if (!Html5Qrcode) {
      showScannerError("The QR reader could not load. Choose a QR screenshot instead.");
      return;
    }
    if (state.scannerRunning) return;
    scannerStart.disabled = true;
    scannerStart.classList.add("is-busy");
    try {
      if (!state.scanner) {
        state.scanner = new Html5Qrcode("qr-reader", { verbose: false });
      }
      scannerEmpty.hidden = true;
      await state.scanner.start(
        { facingMode: "environment" },
        { fps: 10, qrbox: { width: 230, height: 230 }, aspectRatio: 1 },
        function onScanSuccess(decodedText) {
          handleScanResult(decodedText);
        },
        function onScanFailure() { /* Frames without a QR code are expected. */ }
      );
      state.scannerRunning = true;
      scannerStop.hidden = false;
      scannerStart.textContent = "Camera active";
    } catch (error) {
      console.warn("[TShare] Camera start failed.", error);
      scannerEmpty.hidden = false;
      const message = error && /NotAllowed|Permission/i.test(String(error))
        ? "Camera permission was blocked. Allow access in your browser settings or scan an image file."
        : "Couldn’t start the camera on this device. Choose a QR image instead.";
      showScannerError(message);
    } finally {
      scannerStart.disabled = false;
      scannerStart.classList.remove("is-busy");
    }
  }

  async function stopScanner() {
    if (!state.scanner || !state.scannerRunning) {
      if (scannerEmpty) scannerEmpty.hidden = false;
      if (scannerStop) scannerStop.hidden = true;
      if (scannerStart) {
        scannerStart.textContent = "Start camera";
        scannerStart.disabled = false;
      }
      return;
    }
    scannerStart.disabled = true;
    try {
      await state.scanner.stop();
      await state.scanner.clear();
    } catch (error) {
      console.warn("[TShare] Camera stop failed.", error);
    }
    state.scannerRunning = false;
    state.scanner = null;
    scannerEmpty.hidden = false;
    scannerStop.hidden = true;
    scannerStart.textContent = "Start camera";
    scannerStart.disabled = false;
  }

  function handleScanResult(decodedText) {
    const parsed = T.extractCodeFromQR(decodedText);
    if (!parsed) {
      showScannerError("That QR code doesn’t contain a valid TShare key.");
      T.toast("QR code not recognised.", "error");
      return;
    }
    if (parsed.dropbox) {
      scannerDialog.close();
      window.location.href = T.dropboxUrl(parsed.dropbox);
      return;
    }
    scannerDialog.close();
    if (parsed.code.length !== state.mode) setMode(parsed.code.length, { focus: false, keepViewer: true });
    fillCode(parsed.code, { noFocus: true });
    T.toast("QR key captured.", "success");
    claimShare();
  }

  $("#scan-btn").addEventListener("click", function () {
    clearScannerError();
    if (typeof scannerDialog.showModal === "function") scannerDialog.showModal();
    else scannerDialog.setAttribute("open", "");
    window.setTimeout(startScanner, 120);
  });

  scannerStart.addEventListener("click", startScanner);
  scannerStop.addEventListener("click", stopScanner);

  scannerDialog.addEventListener("close", function () {
    stopScanner();
    clearScannerError();
  });

  scannerFileInput.addEventListener("change", async function () {
    const file = scannerFileInput.files && scannerFileInput.files[0];
    scannerFileInput.value = "";
    if (!file) return;
    clearScannerError();
    const Html5Qrcode = scannerLibrary();
    if (!Html5Qrcode) {
      showScannerError("The QR reader could not load. Try refreshing the page.");
      return;
    }
    scannerStart.disabled = true;
    scannerStop.disabled = true;
    try {
      await stopScanner();
      const reader = new Html5Qrcode("qr-reader", { verbose: false });
      const decoded = await reader.scanFile(file, true);
      try { await reader.clear(); } catch (error) { /* ignore */ }
      handleScanResult(decoded);
    } catch (error) {
      console.warn("[TShare] QR image scan failed.", error);
      showScannerError("No readable TShare QR code was found in that image.");
      if (!state.scannerRunning) scannerEmpty.hidden = false;
    } finally {
      scannerStart.disabled = false;
      scannerStop.disabled = false;
    }
  });

  /* --------------------------------------------------------------------- */
  /* Public organization dropbox                                           */
  /* --------------------------------------------------------------------- */

  async function openDropboxMode(code) {
    const normalized = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!T.validateCode(normalized)) {
      T.toast("That dropbox code is invalid.", "error");
      return;
    }
    state.dropboxCode = normalized;
    standardView.hidden = true;
    dropboxView.hidden = false;
    $("#dropbox-code-label").textContent = normalized;
    document.title = "Deliver to a dropbox — TShare";
    const intro = $(".receive-intro");
    if (intro) {
      intro.querySelector(".eyebrow").textContent = "Organization dropbox";
      intro.querySelector("h1").innerHTML = 'SEND IT <span class="accent-text">OVER.</span>';
      intro.querySelector(".lede").textContent = "Deliver a file straight to an organization’s private TShare dashboard.";
      const badges = intro.querySelector(".receive-badges");
      if (badges) badges.innerHTML = '<span class="badge">Instant</span><span class="badge">Private</span><span class="badge">No account</span>';
    }
    if (!T.isConfigured) {
      showDropboxError("The dropbox is offline until Supabase is configured in js/config.js.");
      return;
    }
    const sb = T.getClient();
    if (!sb) return;
    try {
      const result = await sb.rpc("get_dropbox_public", { p_code: normalized });
      if (result.error) throw result.error;
      const row = Array.isArray(result.data) ? result.data[0] : result.data;
      if (!row) {
        $("#dropbox-org-name").textContent = "this organization";
        showDropboxError("This dropbox code isn’t active. Ask the organization for a fresh link.");
        dropboxSubmit.disabled = true;
        return;
      }
      $("#dropbox-org-name").textContent = row.name || "this organization";
      if (row.accepts_uploads === false) {
        showDropboxError("This dropbox is no longer accepting uploads.");
        dropboxSubmit.disabled = true;
      }
    } catch (error) {
      console.warn("[TShare] Dropbox info failed.", error);
      // The upload function still validates the code server-side.
      $("#dropbox-org-name").textContent = "this organization";
    }
  }

  function showDropboxError(message) {
    dropboxError.textContent = message;
    dropboxError.classList.add("is-visible");
  }

  function clearDropboxError() {
    dropboxError.textContent = "";
    dropboxError.classList.remove("is-visible");
  }

  function validateDropboxFile(file) {
    if (!file) return "Choose a file to deliver.";
    if (file.size <= 0) return "That file is empty.";
    if (file.size > cfg.maxFileBytes) return "That file is " + T.formatBytes(file.size) + ". The limit is 50 MB.";
    return "";
  }

  function setDropboxFile(file) {
    clearDropboxError();
    const error = validateDropboxFile(file);
    if (error) {
      showDropboxError(error);
      T.toast(error, "error");
      return;
    }
    state.dropboxFile = file;
    dropboxPreview.innerHTML = "";
    const row = document.createElement("div");
    row.className = "file-preview";
    const icon = document.createElement("div");
    icon.className = "file-preview__icon";
    icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>';
    const info = document.createElement("div");
    info.className = "file-preview__info";
    const name = document.createElement("div");
    name.className = "file-preview__name";
    name.textContent = file.name;
    const meta = document.createElement("div");
    meta.className = "file-preview__meta";
    meta.textContent = T.formatBytes(file.size) + " · " + (file.type || "Unknown type");
    info.append(name, meta);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "file-preview__remove";
    remove.setAttribute("aria-label", "Remove file");
    remove.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
    remove.addEventListener("click", function () {
      state.dropboxFile = null;
      dropboxFileInput.value = "";
      dropboxPreview.hidden = true;
      dropboxDropzone.hidden = false;
    });
    row.append(icon, info, remove);
    dropboxPreview.appendChild(row);
    dropboxPreview.hidden = false;
    dropboxDropzone.hidden = true;
  }

  dropboxFileInput.addEventListener("change", function () {
    if (dropboxFileInput.files && dropboxFileInput.files[0]) setDropboxFile(dropboxFileInput.files[0]);
  });
  dropboxDropzone.addEventListener("click", function () { dropboxFileInput.click(); });
  dropboxDropzone.addEventListener("keydown", function (event) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      dropboxFileInput.click();
    }
  });
  ["dragenter", "dragover"].forEach(function (name) {
    dropboxDropzone.addEventListener(name, function (event) {
      event.preventDefault();
      dropboxDropzone.classList.add("is-dragging");
    });
  });
  ["dragleave", "dragend"].forEach(function (name) {
    dropboxDropzone.addEventListener(name, function () { dropboxDropzone.classList.remove("is-dragging"); });
  });
  dropboxDropzone.addEventListener("drop", function (event) {
    event.preventDefault();
    dropboxDropzone.classList.remove("is-dragging");
    const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) setDropboxFile(file);
  });

  function updateDropboxProgress(percent, label) {
    const safe = Math.max(0, Math.min(100, Number(percent) || 0));
    $("#dropbox-progress-fill").style.width = safe + "%";
    $("#dropbox-progress-percent").textContent = safe + "%";
    if (label) $("#dropbox-progress-label").textContent = label;
  }

  dropboxForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    if (state.dropboxSending) return;
    const fileError = validateDropboxFile(state.dropboxFile);
    if (fileError) {
      showDropboxError(fileError);
      return;
    }
    if (!T.isConfigured) {
      showDropboxError("Uploads are offline until Supabase is configured.");
      return;
    }
    clearDropboxError();
    state.dropboxSending = true;
    dropboxSubmit.disabled = true;
    dropboxSubmit.classList.add("is-busy");
    dropboxProgress.classList.add("is-visible");
    updateDropboxProgress(0, "Preparing private delivery…");
    try {
      const result = await T.publishShare({
        dropboxCode: state.dropboxCode,
        type: "file",
        validity: "unlimited",
        fileName: state.dropboxFile.name,
        fileSize: state.dropboxFile.size,
        mimeType: state.dropboxFile.type || "application/octet-stream",
        senderName: $("#dropbox-sender").value.trim(),
        message: $("#dropbox-note").value.trim()
      }, state.dropboxFile, function (percent) {
        updateDropboxProgress(percent, "Uploading directly to the private bucket…");
      });
      if (!result || !result.share) throw new Error("Upload completed without a receipt.");
      dropboxForm.hidden = true;
      dropboxSuccess.hidden = false;
      T.toast("File delivered to the dropbox.", "success");
    } catch (error) {
      console.error("[TShare] Dropbox upload failed.", error);
      showDropboxError(error instanceof T.ApiError ? error.message : "The delivery failed. Try again.");
    } finally {
      state.dropboxSending = false;
      dropboxSubmit.disabled = false;
      dropboxSubmit.classList.remove("is-busy");
      dropboxProgress.classList.remove("is-visible");
    }
  });

  $("#dropbox-again").addEventListener("click", function () {
    state.dropboxFile = null;
    dropboxForm.reset();
    dropboxFileInput.value = "";
    dropboxPreview.innerHTML = "";
    dropboxPreview.hidden = true;
    dropboxDropzone.hidden = false;
    dropboxSuccess.hidden = true;
    dropboxForm.hidden = false;
    clearDropboxError();
    updateDropboxProgress(0);
    dropboxDropzone.focus();
  });

  /* --------------------------------------------------------------------- */
  /* Wiring                                                                */
  /* --------------------------------------------------------------------- */

  $$("[data-code-mode]").forEach(function (button) {
    button.addEventListener("click", function () {
      if (state.busy) return;
      setMode(button.getAttribute("data-code-mode"));
    });
  });

  receiveBtn.addEventListener("click", function () { claimShare(); });
  $("#clear-btn").addEventListener("click", clearAll);
  $("#receive-another").addEventListener("click", function () {
    clearAll();
    const first = allCodeInputs()[0];
    if (first) first.focus();
  });
  $("#viewer-back-btn").addEventListener("click", function () {
    hideViewer();
    clearCodeInputs();
  });

  function init() {
    setMode(4, { focus: false });
    const params = new URLSearchParams(window.location.search);
    const dropboxParam = params.get("drop");
    const codeParam = (params.get("code") || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (dropboxParam) {
      openDropboxMode(dropboxParam);
      return;
    }
    if (codeParam && T.validateCode(codeParam)) {
      fillCode(codeParam, { noFocus: true });
      window.setTimeout(function () { claimShare(); }, 250);
    } else if (codeParam) {
      T.toast("That link contains an invalid key.", "error");
    }
    allCodeInputs()[0].focus();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
