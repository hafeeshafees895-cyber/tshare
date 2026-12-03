/* TShare — share studio interactions */
(function () {
  "use strict";

  const T = window.TShare;
  const cfg = T.config;
  const $ = T.$;
  const $$ = T.$$;
  let appReady = false;

  const state = {
    type: "text",
    codeLength: 4,
    image: { file: null, url: null },
    file: { file: null },
    premiumCode: "",
    lastShare: null,
    submitting: false
  };

  const form = $("#share-form");
  if (!form) return;

  const tabs = $$("[data-share-tab]");
  const panels = {
    text: $("#panel-text"),
    image: $("#panel-image"),
    file: $("#panel-file")
  };
  const textarea = $("#share-text");
  const textCount = $("#text-count");
  const passwordEnabled = $("#password-enabled");
  const passwordField = $("#password-field");
  const passwordInput = $("#share-password");
  const premiumToggle = $("#premium-code-toggle");
  const usePremium = $("#use-premium-code");
  const premiumLabel = $("#premium-code-label");
  const shareError = $("#share-error");
  const createButton = $("#create-share-btn");
  const progressBlock = $("#upload-progress");
  const progressFill = $("#progress-fill");
  const progressPercent = $("#progress-percent");
  const progressLabel = $("#progress-label");
  const result = $("#share-result");
  const imageInput = $("#image-input");
  const fileInput = $("#file-input");
  const imageDropzone = $("#image-dropzone");
  const fileDropzone = $("#file-dropzone");
  const imagePreview = $("#image-preview");
  const filePreview = $("#file-preview");

  function showError(message) {
    shareError.textContent = message;
    shareError.classList.add("is-visible");
  }

  function clearError() {
    shareError.textContent = "";
    shareError.classList.remove("is-visible");
  }

  function setBusy(busy) {
    state.submitting = busy;
    createButton.disabled = busy;
    createButton.classList.toggle("is-busy", busy);
    createButton.setAttribute("aria-busy", String(busy));
    if (!busy) {
      progressBlock.classList.remove("is-visible");
    }
  }

  function updateProgress(percent, label) {
    const safe = Math.max(0, Math.min(100, Number(percent) || 0));
    progressFill.style.width = safe + "%";
    progressPercent.textContent = safe + "%";
    if (label) progressLabel.textContent = label;
  }

  function setType(type, options) {
    if (!panels[type]) return;
    state.type = type;
    tabs.forEach(function (tab) {
      const active = tab.getAttribute("data-share-tab") === type;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    Object.keys(panels).forEach(function (key) {
      panels[key].hidden = key !== type;
    });
    clearError();
    if (type === "text" && options && options.focus) textarea.focus();
  }

  function resetInput(input) {
    if (input) input.value = "";
  }

  function removeImage() {
    if (state.image.url) URL.revokeObjectURL(state.image.url);
    state.image = { file: null, url: null };
    resetInput(imageInput);
    imagePreview.hidden = true;
    imagePreview.innerHTML = "";
    imageDropzone.hidden = false;
  }

  function removeFile() {
    state.file = { file: null };
    resetInput(fileInput);
    filePreview.hidden = true;
    filePreview.innerHTML = "";
    fileDropzone.hidden = false;
  }

  function formatFileType(file) {
    return file.type || "Unknown type";
  }

  function renderFilePreview(kind) {
    const isImage = kind === "image";
    const item = isImage ? state.image : state.file;
    const target = isImage ? imagePreview : filePreview;
    const dropzone = isImage ? imageDropzone : fileDropzone;
    if (!item.file) return;
    target.innerHTML = "";

    const row = document.createElement("div");
    row.className = "file-preview";

    if (isImage) {
      const thumb = document.createElement("div");
      thumb.className = "file-preview__thumb";
      const image = document.createElement("img");
      image.alt = "";
      image.src = item.url;
      thumb.appendChild(image);
      row.appendChild(thumb);
    } else {
      const icon = document.createElement("div");
      icon.className = "file-preview__icon";
      icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/></svg>';
      row.appendChild(icon);
    }

    const info = document.createElement("div");
    info.className = "file-preview__info";
    const name = document.createElement("div");
    name.className = "file-preview__name";
    name.textContent = item.file.name;
    const meta = document.createElement("div");
    meta.className = "file-preview__meta";
    const size = document.createElement("span");
    size.textContent = T.formatBytes(item.file.size);
    const type = document.createElement("span");
    type.textContent = formatFileType(item.file);
    meta.append(size, type);
    info.append(name, meta);

    const actions = document.createElement("div");
    actions.className = "file-preview__actions";
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "file-preview__remove";
    remove.setAttribute("aria-label", isImage ? "Remove image" : "Remove file");
    remove.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';
    remove.addEventListener("click", isImage ? removeImage : removeFile);
    actions.appendChild(remove);
    row.append(info, actions);
    target.appendChild(row);
    target.hidden = false;
    dropzone.hidden = true;
  }

  function validateImage(file) {
    if (!file) return "Choose an image.";
    const accepted = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"];
    if (!accepted.includes(file.type)) return "Use a PNG, JPEG, GIF, WebP, or AVIF image.";
    if (file.size > cfg.maxImageBytes) return "That image is " + T.formatBytes(file.size) + ". The image limit is 5 MB.";
    return "";
  }

  function validateFile(file) {
    if (!file) return "Choose a file.";
    if (file.size <= 0) return "That file is empty.";
    if (file.size > cfg.maxFileBytes) return "That file is " + T.formatBytes(file.size) + ". The file limit is 50 MB.";
    return "";
  }

  function acceptImage(file) {
    clearError();
    const error = validateImage(file);
    if (error) {
      removeImage();
      showError(error);
      T.toast(error, "error");
      return;
    }
    removeImage();
    state.image.file = file;
    state.image.url = URL.createObjectURL(file);
    renderFilePreview("image");
  }

  function acceptFile(file) {
    clearError();
    const error = validateFile(file);
    if (error) {
      removeFile();
      showError(error);
      T.toast(error, "error");
      return;
    }
    removeFile();
    state.file.file = file;
    renderFilePreview("file");
  }

  function wireDropzone(input, dropzone, kind) {
    const accept = kind === "image" ? acceptImage : acceptFile;
    dropzone.addEventListener("click", function () { input.click(); });
    dropzone.addEventListener("keydown", function (event) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        input.click();
      }
    });
    input.addEventListener("change", function () {
      if (input.files && input.files[0]) accept(input.files[0]);
    });
    ["dragenter", "dragover"].forEach(function (eventName) {
      dropzone.addEventListener(eventName, function (event) {
        event.preventDefault();
        dropzone.classList.add("is-dragging");
      });
    });
    ["dragleave", "dragend"].forEach(function (eventName) {
      dropzone.addEventListener(eventName, function (event) {
        if (!dropzone.contains(event.relatedTarget)) dropzone.classList.remove("is-dragging");
      });
    });
    dropzone.addEventListener("drop", function (event) {
      event.preventDefault();
      dropzone.classList.remove("is-dragging");
      const files = event.dataTransfer && event.dataTransfer.files;
      if (files && files[0]) accept(files[0]);
    });
  }

  function selectedValidity() {
    const checked = form.querySelector('input[name="validity"]:checked');
    return checked ? checked.value : "six_hours";
  }

  function updateGuestOptions(session) {
    const signedIn = Boolean(session && session.user);
    const unlimited = $("#validity-unlimited");
    if (!unlimited) return;
    unlimited.disabled = !signedIn;
    const card = document.querySelector('label[for="validity-unlimited"]');
    if (card) {
      card.classList.toggle("is-disabled", !signedIn);
      card.title = signedIn
        ? "Keep this share until you revoke it."
        : "Sign in to create a share without an expiry.";
    }
    const note = $("#guest-expiry-note");
    if (note) note.hidden = signedIn;
    if (!signedIn && unlimited.checked) {
      const sixHours = $("#validity-six-hours");
      if (sixHours) sixHours.checked = true;
    }
  }

  function validateForm() {
    clearError();
    if (state.type === "text") {
      if (!textarea.value.trim()) {
        textarea.focus();
        return "Write or paste something to share first.";
      }
    }
    if (state.type === "image") {
      const error = validateImage(state.image.file);
      if (error) return error;
    }
    if (state.type === "file") {
      const error = validateFile(state.file.file);
      if (error) return error;
    }
    if (passwordEnabled.checked) {
      const password = passwordInput.value;
      if (password.length < cfg.minPasswordLength) {
        passwordInput.focus();
        return "Passwords need at least " + cfg.minPasswordLength + " characters.";
      }
      if (password.length > cfg.maxPasswordLength) {
        passwordInput.focus();
        return "Passwords can be at most " + cfg.maxPasswordLength + " characters.";
      }
    }
    if (!T.isConfigured) {
      return "Sharing is unavailable until the Supabase keys are added to js/config.js.";
    }
    return "";
  }

  function buildPayload() {
    const payload = {
      type: state.type,
      codeLength: state.codeLength,
      validity: selectedValidity()
    };
    if (passwordEnabled.checked) payload.password = passwordInput.value;
    if (usePremium.checked && state.premiumCode) payload.customCode = state.premiumCode;

    if (state.type === "text") {
      payload.content = textarea.value;
    } else {
      const file = state.type === "image" ? state.image.file : state.file.file;
      payload.fileName = file.name;
      payload.fileSize = file.size;
      payload.mimeType = file.type || "application/octet-stream";
    }
    return payload;
  }

  function expiryLabel(share) {
    if (!share) return "—";
    if (share.oneTime) return "Destroyed after first view";
    if (!share.expiresAt) return "No expiry";
    return T.formatDate(share.expiresAt);
  }

  function protectionLabel(share) {
    if (!share) return "Code only";
    return share.hasPassword ? "Password + key" : "Code only";
  }

  function retrievalLabel(share) {
    if (!share) return "—";
    if (share.oneTime) return "Single retrieval";
    if (!share.expiresAt) return "Until revoked";
    return "Reusable until expiry";
  }

  function renderResult(share) {
    state.lastShare = share;
    const url = T.receiveUrl(share.code);
    const codeContainer = $("#result-code");
    codeContainer.innerHTML = "";
    Array.from(share.code).forEach(function (char) {
      const span = document.createElement("span");
      span.className = "generated-code__char";
      span.textContent = char;
      codeContainer.appendChild(span);
    });
    codeContainer.setAttribute("aria-label", "Share key " + share.code.split("").join(" "));

    $("#result-format").textContent = share.type === "image" ? "Image" : share.type === "file" ? "File" : "Text";
    $("#result-expiry").textContent = expiryLabel(share);
    $("#result-protection").textContent = protectionLabel(share);
    $("#result-retrieval").textContent = retrievalLabel(share);
    $("#result-link-text").textContent = url;
    $("#copy-share-link").setAttribute("data-copy-text", url);
    $("#copy-share-link").setAttribute("data-copy-message", "Share link copied.");
    $("#copy-share-key").setAttribute("data-copy-text", share.code);
    $("#copy-share-key").setAttribute("data-copy-message", "Share key copied.");

    const note = $("#result-note");
    note.innerHTML = "";
    const strong = document.createElement("strong");
    strong.textContent = "One key, one moment. ";
    note.appendChild(strong);
    const detail = document.createTextNode(
      share.oneTime
        ? "This share self-destructs the first time someone retrieves it. Make sure the recipient is ready."
        : "The code stops working at the end of its validity. Files are served through short-lived private links."
    );
    note.appendChild(detail);

    T.renderQR($("#result-qr"), url, { size: 160 });
    const nativeShare = $("#share-native");
    nativeShare.hidden = !navigator.share;

    form.hidden = true;
    result.hidden = false;
    if (window.matchMedia("(max-width: 720px)").matches) {
      document.getElementById("share-studio").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function resetStudio(options) {
    form.reset();
    setType("text");
    state.codeLength = 4;
    $$("[data-code-length]").forEach(function (button) {
      button.setAttribute("aria-pressed", String(button.getAttribute("data-code-length") === "4"));
      button.disabled = false;
    });
    removeImage();
    removeFile();
    passwordEnabled.checked = false;
    passwordField.hidden = true;
    passwordInput.value = "";
    usePremium.checked = false;
    updateLengthLock();
    updateTextCount();
    clearError();
    setBusy(false);
    updateProgress(0, "Uploading securely…");
    result.hidden = true;
    form.hidden = false;
    if (!(options && options.keepPremium)) loadPremiumCode();
    if (!(options && options.noFocus)) {
      textarea.focus();
    }
  }

  function updateTextCount() {
    if (textCount) textCount.textContent = String(Array.from(textarea.value).length);
  }

  function updateLengthLock() {
    const locked = usePremium.checked && Boolean(state.premiumCode);
    $$("[data-code-length]").forEach(function (button) {
      button.disabled = locked;
      button.setAttribute("aria-disabled", String(locked));
    });
  }

  async function loadPremiumCode() {
    if (!T.isConfigured) return;
    const sb = T.getClient();
    if (!sb) return;
    const session = await T.getSession();
    const user = session && session.user;
    if (!user) {
      state.premiumCode = "";
      if (premiumToggle) premiumToggle.classList.remove("is-visible");
      usePremium.checked = false;
      updateLengthLock();
      return;
    }
    try {
      const query = await sb
        .from("custom_codes")
        .select("code, active_until")
        .eq("user_id", user.id)
        .maybeSingle();
      if (query.error) throw query.error;
      const row = query.data;
      if (row && new Date(row.active_until).getTime() > Date.now()) {
        state.premiumCode = row.code;
        premiumLabel.textContent = row.code;
        premiumToggle.classList.add("is-visible");
      } else {
        state.premiumCode = "";
        premiumToggle.classList.remove("is-visible");
        usePremium.checked = false;
      }
    } catch (error) {
      console.warn("[TShare] Premium code lookup failed.", error);
    }
    updateLengthLock();
  }

  tabs.forEach(function (tab) {
    tab.addEventListener("click", function () {
      setType(tab.getAttribute("data-share-tab"), { focus: true });
    });
    tab.addEventListener("keydown", function (event) {
      if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
      event.preventDefault();
      const index = tabs.indexOf(tab);
      const direction = event.key === "ArrowRight" ? 1 : -1;
      const next = tabs[(index + direction + tabs.length) % tabs.length];
      setType(next.getAttribute("data-share-tab"));
      next.focus();
    });
  });

  $$("[data-share-intent]").forEach(function (link) {
    link.addEventListener("click", function () {
      setType(link.getAttribute("data-share-intent"), { focus: true });
    });
  });

  textarea.addEventListener("input", updateTextCount);

  passwordEnabled.addEventListener("change", function () {
    passwordField.hidden = !passwordEnabled.checked;
    if (passwordEnabled.checked) window.setTimeout(function () { passwordInput.focus(); }, 20);
    else passwordInput.value = "";
  });

  $$("[data-code-length]").forEach(function (button) {
    button.addEventListener("click", function () {
      if (button.disabled) return;
      state.codeLength = Number(button.getAttribute("data-code-length"));
      $$("[data-code-length]").forEach(function (item) {
        item.setAttribute("aria-pressed", String(item === button));
      });
    });
  });

  usePremium.addEventListener("change", function () {
    updateLengthLock();
    if (usePremium.checked) T.toast("Your premium key will replace the generated key.", "info");
  });

  wireDropzone(imageInput, imageDropzone, "image");
  wireDropzone(fileInput, fileDropzone, "file");

  form.addEventListener("submit", async function (event) {
    event.preventDefault();
    if (state.submitting) return;
    const error = validateForm();
    if (error) {
      showError(error);
      T.toast(error, "error");
      return;
    }

    clearError();
    setBusy(true);
    updateProgress(0, "Preparing secure share…");
    if (state.type !== "text") progressBlock.classList.add("is-visible");

    try {
      const payload = buildPayload();
      const file = state.type === "image" ? state.image.file : state.type === "file" ? state.file.file : null;
      const created = await T.publishShare(payload, file, function (percent) {
        updateProgress(percent, "Uploading privately…");
      });
      const share = created && created.share;
      if (!share || !share.code) throw new Error("The server did not return a share key.");
      updateProgress(100, "Encrypted and ready.");
      window.setTimeout(function () {
        renderResult(share);
        T.toast("Share created. Your key is ready.", "success");
      }, 260);
    } catch (error) {
      console.error("[TShare] Share creation failed.", error);
      const message = error instanceof T.ApiError ? error.message : "The share could not be created. Try again.";
      showError(message);
      T.toast(message, "error");
      progressBlock.classList.remove("is-visible");
    } finally {
      setBusy(false);
    }
  });

  $("#create-another").addEventListener("click", function () {
    resetStudio();
  });

  $("#share-native").addEventListener("click", async function () {
    if (!state.lastShare) return;
    const url = T.receiveUrl(state.lastShare.code);
    if (!navigator.share) {
      T.copyText(url, "Share link copied.");
      return;
    }
    try {
      await navigator.share({
        title: "A TShare key for you",
        text: "Open this TShare link to receive what I sent:",
        url: url
      });
    } catch (error) {
      if (error && error.name !== "AbortError") T.copyText(url, "Share link copied.");
    }
  });

  $$("[data-download-qr]").forEach(function (button) {
    button.addEventListener("click", function () {
      if (!state.lastShare) return;
      T.downloadQR(T.receiveUrl(state.lastShare.code), "tshare-" + state.lastShare.code + ".png");
    });
  });

  const resultQr = $("#result-qr");
  if (resultQr) {
    resultQr.addEventListener("click", function () {
      if (!state.lastShare) return;
      T.downloadQR(T.receiveUrl(state.lastShare.code), "tshare-" + state.lastShare.code + ".png");
    });
    resultQr.setAttribute("title", "Click to download this QR code");
    resultQr.tabIndex = 0;
    resultQr.setAttribute("role", "button");
    resultQr.addEventListener("keydown", function (event) {
      if ((event.key === "Enter" || event.key === " ") && state.lastShare) {
        event.preventDefault();
        T.downloadQR(T.receiveUrl(state.lastShare.code), "tshare-" + state.lastShare.code + ".png");
      }
    });
  }

  $("#quick-receive-form").addEventListener("submit", function (event) {
    const input = $("#quick-code");
    const code = input.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    input.value = code;
    if (!T.validateCode(code)) {
      event.preventDefault();
      T.toast("Enter a valid 4- or 6-character key.", "error");
      input.focus();
      return;
    }
    event.preventDefault();
    window.location.href = T.receiveUrl(code);
  });

  $("#quick-code").addEventListener("input", function (event) {
    event.target.value = event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  });

  const hashType = (window.location.hash.match(/^#share-(text|image|file)$/) || [])[1];
  if (hashType) setType(hashType);
  const intentType = new URLSearchParams(window.location.search).get("type");
  if (["text", "image", "file"].includes(intentType)) setType(intentType);

  window.addEventListener("beforeunload", function () {
    if (state.image.url) URL.revokeObjectURL(state.image.url);
  });

  T.onAuthChange(function (session) {
    updateGuestOptions(session);
    loadPremiumCode();
  });
  updateGuestOptions(null);
  updateTextCount();
})();
