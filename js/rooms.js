/* TShare — public rooms over Supabase Realtime Broadcast + Presence */
(function () {
  "use strict";

  const T = window.TShare;
  const cfg = T.config;
  const $ = T.$;
  const $$ = T.$$;

  const state = {
    roomCode: "",
    displayName: "",
    clientId: "",
    channel: null,
    joined: false,
    joining: false,
    online: [],
    typingUsers: new Map(),
    lastTypingSent: 0,
    messageCount: 0
  };

  const lobby = $("#rooms-lobby");
  const chat = $("#rooms-chat");
  const joinForm = $("#room-join-form");
  const nameInput = $("#room-name");
  const codeInput = $("#room-code");
  const errorBox = $("#room-error");
  const joinBtn = $("#room-join-btn");
  const feed = $("#message-feed");
  const messageForm = $("#message-form");
  const messageInput = $("#message-input");
  const sendButton = $("#send-message");
  const typingRow = $("#typing-row");
  const typingText = $("#typing-text");
  const onlineCount = $("#online-count");
  const chatOnlineCount = $("#chat-online-count");
  const presenceList = $("#presence-list");
  const connectionStatus = $("#connection-status");
  const configNotice = $("#rooms-config-notice");

  const companionWordsA = ["cosmic", "quiet", "amber", "velvet", "lunar", "neon", "paper", "wild", "soft", "electric", "silver", "mossy"];
  const companionWordsB = ["otter", "comet", "finch", "echo", "ember", "pixel", "willow", "moth", "harbor", "sparrow", "fern", "orbit"];

  function getGuestName() {
    const a = companionWordsA[Math.floor(Math.random() * companionWordsA.length)];
    const b = companionWordsB[Math.floor(Math.random() * companionWordsB.length)];
    return a.charAt(0).toUpperCase() + a.slice(1) + " " + b.charAt(0).toUpperCase() + b.slice(1);
  }

  function showError(message) {
    errorBox.textContent = message;
    errorBox.classList.add("is-visible");
  }

  function clearError() {
    errorBox.textContent = "";
    errorBox.classList.remove("is-visible");
  }

  function sanitizeCode(value) {
    return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  }

  function validRoomCode(code) {
    return /^[A-Z0-9]{4,12}$/.test(code);
  }

  function setJoinBusy(busy) {
    state.joining = busy;
    joinBtn.disabled = busy;
    joinBtn.classList.toggle("is-busy", busy);
    joinBtn.setAttribute("aria-busy", String(busy));
  }

  function setConnectionUi(status) {
    if (!connectionStatus) return;
    const normalized = String(status || "").toLowerCase();
    connectionStatus.innerHTML = "";
    const dot = document.createElement("span");
    dot.className = normalized === "subscribed" ? "pulse-dot" : "status-static-dot";
    const text = document.createElement("span");
    if (normalized === "subscribed") text.textContent = "live";
    else if (normalized === "channel_error" || normalized === "timed_out") text.textContent = "reconnecting";
    else if (normalized === "closed") text.textContent = "offline";
    else text.textContent = "connecting";
    connectionStatus.append(dot, text);
    connectionStatus.classList.toggle("is-live", normalized === "subscribed");
    connectionStatus.classList.toggle("is-error", normalized === "channel_error" || normalized === "timed_out");
    sendButton.disabled = normalized !== "subscribed";
  }

  function randomId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    if (window.crypto && crypto.getRandomValues) {
      const values = new Uint8Array(16);
      crypto.getRandomValues(values);
      return Array.from(values).map(function (value) { return value.toString(16).padStart(2, "0"); }).join("");
    }
    return "client-" + Date.now() + "-" + Math.random().toString(16).slice(2);
  }

  function colorFor(name) {
    const hue = T.avatarHue(name);
    return "linear-gradient(135deg, hsl(" + hue + " 68% 58%), hsl(" + ((hue + 52) % 360) + " 72% 46%))";
  }

  function syncPresence() {
    if (!state.channel) return;
    const presence = state.channel.presenceState();
    const people = [];
    const seen = new Set();
    Object.keys(presence).forEach(function (key) {
      (presence[key] || []).forEach(function (meta) {
        if (!meta || !meta.id || seen.has(meta.id)) return;
        seen.add(meta.id);
        people.push({
          id: meta.id,
          name: meta.name || "Guest",
          color: colorFor(meta.name || "Guest"),
          joinedAt: meta.joined_at || meta.online_at || Date.now(),
          self: meta.id === state.clientId
        });
      });
    });
    if (!seen.has(state.clientId)) {
      people.unshift({
        id: state.clientId,
        name: state.displayName,
        color: colorFor(state.displayName),
        joinedAt: Date.now(),
        self: true
      });
    }
    people.sort(function (a, b) {
      if (a.self && !b.self) return -1;
      if (!a.self && b.self) return 1;
      return String(a.name).localeCompare(String(b.name));
    });
    state.online = people;
    renderPresence();
  }

  function renderPresence() {
    const count = state.online.length;
    if (onlineCount) onlineCount.textContent = String(count);
    if (chatOnlineCount) chatOnlineCount.textContent = String(count);
    if (!presenceList) return;
    presenceList.innerHTML = "";
    state.online.forEach(function (person) {
      const row = document.createElement("div");
      row.className = "presence-member";
      const avatar = document.createElement("span");
      avatar.className = "avatar avatar--sm";
      avatar.style.background = person.color;
      avatar.textContent = T.initials(person.name);
      const info = document.createElement("div");
      info.className = "presence-member__info";
      const name = document.createElement("strong");
      name.textContent = person.name;
      if (person.self) {
        const you = document.createElement("span");
        you.className = "presence-you";
        you.textContent = "you";
        name.appendChild(you);
      }
      const status = document.createElement("span");
      status.className = "presence-member__status";
      status.textContent = "in the room";
      info.append(name, status);
      const dot = document.createElement("span");
      dot.className = "presence-online-dot";
      row.append(avatar, info, dot);
      presenceList.appendChild(row);
    });
  }

  function appendSystem(text) {
    const node = document.createElement("div");
    node.className = "system-message";
    const icon = document.createElement("span");
    icon.className = "system-message__icon";
    icon.textContent = "✦";
    const copy = document.createElement("span");
    copy.textContent = text;
    node.append(icon, copy);
    feed.appendChild(node);
  }

  function nearBottom() {
    return feed.scrollHeight - feed.scrollTop - feed.clientHeight < 220;
  }

  function scrollFeed(force) {
    if (force || nearBottom()) {
      requestAnimationFrame(function () { feed.scrollTop = feed.scrollHeight; });
    }
  }

  function timeLabel(value) {
    const date = value ? new Date(value) : new Date();
    return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
  }

  function renderMessageText(target, text) {
    const pattern = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi;
    let last = 0;
    let match;
    while ((match = pattern.exec(text)) !== null) {
      if (match.index > last) target.appendChild(document.createTextNode(text.slice(last, match.index)));
      let core = match[0];
      let trailing = "";
      const punctuation = core.match(/[.,;:!?]+$/);
      if (punctuation) {
        trailing = punctuation[0];
        core = core.slice(0, -trailing.length);
      }
      const anchor = document.createElement("a");
      anchor.href = /^www\./i.test(core) ? "https://" + core : core;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.textContent = core;
      target.appendChild(anchor);
      if (trailing) target.appendChild(document.createTextNode(trailing));
      last = match.index + match[0].length;
    }
    if (last < text.length) target.appendChild(document.createTextNode(text.slice(last)));
  }

  function appendMessage(message, options) {
    if (!message || !String(message.text || "").trim()) return;
    const isSelf = Boolean((options && options.self) || message.clientId === state.clientId);
    const node = document.createElement("article");
    node.className = "chat-message" + (isSelf ? " chat-message--self" : "");
    node.dataset.messageId = message.id || "";

    const avatar = document.createElement("span");
    avatar.className = "avatar chat-message__avatar";
    avatar.style.background = colorFor(message.author || "Guest");
    avatar.textContent = T.initials(message.author || "Guest");

    const body = document.createElement("div");
    body.className = "chat-message__body";

    const head = document.createElement("div");
    head.className = "chat-message__head";
    const author = document.createElement("strong");
    author.textContent = isSelf ? "You" : (message.author || "Guest");
    const time = document.createElement("time");
    time.dateTime = new Date(message.ts || Date.now()).toISOString();
    time.textContent = timeLabel(message.ts);
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "chat-message__copy";
    copy.setAttribute("aria-label", "Copy message");
    copy.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
    copy.addEventListener("click", function () { T.copyText(message.text, "Message copied."); });
    head.append(author, time, copy);

    const bubble = document.createElement("div");
    bubble.className = "chat-message__bubble";
    renderMessageText(bubble, String(message.text).slice(0, cfg.maxRoomMessageLength || 1000));

    body.append(head, bubble);
    node.append(avatar, body);
    feed.appendChild(node);
    state.messageCount += 1;

    const max = cfg.maxMessages || 200;
    while (feed.children.length > max) {
      const removable = Array.from(feed.children).find(function (child) { return !child.classList.contains("system-message"); });
      if (!removable) break;
      removable.remove();
    }
    scrollFeed(isSelf);
  }

  function renderTyping() {
    const active = Array.from(state.typingUsers.values());
    if (!active.length) {
      typingRow.classList.remove("is-visible");
      typingText.textContent = "";
      return;
    }
    const names = active.map(function (user) { return user.name; });
    let label = "";
    if (names.length === 1) label = names[0] + " is typing";
    else if (names.length === 2) label = names[0] + " and " + names[1] + " are typing";
    else label = names[0] + " and " + (names.length - 1) + " others are typing";
    typingText.textContent = label;
    typingRow.classList.add("is-visible");
  }

  function receiveTyping(payload) {
    if (!payload || payload.id === state.clientId || !payload.name) return;
    const existing = state.typingUsers.get(payload.id);
    if (existing && existing.timer) window.clearTimeout(existing.timer);
    const timer = window.setTimeout(function () {
      state.typingUsers.delete(payload.id);
      renderTyping();
    }, 3200);
    state.typingUsers.set(payload.id, { name: String(payload.name).slice(0, 24), timer: timer });
    renderTyping();
  }

  function broadcastTyping() {
    if (!state.channel || !state.joined) return;
    const now = Date.now();
    if (now - state.lastTypingSent < 1500) return;
    const value = messageInput.value.trim();
    if (!value) return;
    state.lastTypingSent = now;
    state.channel.send({
      type: "broadcast",
      event: "typing",
      payload: { id: state.clientId, name: state.displayName }
    }).catch(function () { /* typing is best-effort */ });
  }

  function updateUrl(code) {
    try {
      const url = new URL(window.location.href);
      if (code) url.searchParams.set("room", code);
      else url.searchParams.delete("room");
      history.replaceState(null, "", url.toString());
    } catch (error) { /* ignore */ }
  }

  function showChat(code) {
    lobby.hidden = true;
    chat.hidden = false;
    $("#chat-room-code").textContent = code;
    $("#sidebar-room-code").textContent = "#" + code;
    $("#chat-room-title").textContent = "#" + code;
    document.title = "#" + code + " — Public room · TShare";
    updateUrl(code);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function showLobby() {
    chat.hidden = true;
    lobby.hidden = false;
    document.title = "Public Rooms — TShare";
    updateUrl("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function resetChatUi() {
    feed.innerHTML = "";
    state.messageCount = 0;
    state.online = [];
    state.typingUsers.forEach(function (user) { if (user.timer) window.clearTimeout(user.timer); });
    state.typingUsers.clear();
    renderTyping();
    renderPresence();
    messageInput.value = "";
    autoGrowTextarea();
  }

  async function joinRoom() {
    if (state.joining) return;
    clearError();
    if (!T.isConfigured) {
      showError("Rooms are offline until Supabase is connected in js/config.js.");
      configNotice.hidden = false;
      return;
    }
    const name = nameInput.value.trim().replace(/\s+/g, " ").slice(0, 24);
    const code = sanitizeCode(codeInput.value);
    if (name.length < 2) {
      showError("Choose a display name with at least 2 characters.");
      nameInput.focus();
      return;
    }
    if (!validRoomCode(code)) {
      showError("Room codes use 4–12 letters or numbers.");
      codeInput.focus();
      return;
    }

    const sb = T.getClient();
    if (!sb) {
      showError("The realtime client could not load. Refresh and try again.");
      return;
    }

    setJoinBusy(true);
    state.roomCode = code;
    state.displayName = name;
    state.clientId = randomId();
    localStorage.setItem("tshare:room-name", name);
    resetChatUi();
    showChat(code);
    setConnectionUi("connecting");
    feed.innerHTML = "";
    appendSystem("Welcome to #" + code + ". Messages here are public and ephemeral — anyone with the room code can join.");
    feed.scrollTop = 0;

    const channel = sb.channel("tshare-room:" + code, {
      config: {
        broadcast: { self: false },
        presence: { key: state.clientId }
      }
    });

    state.channel = channel;

    channel
      .on("broadcast", { event: "message" }, function (event) {
        const message = event && event.payload;
        if (!message || message.clientId === state.clientId) return;
        if (typeof message.text !== "string" || !message.text.trim()) return;
        appendMessage({
          id: String(message.id || randomId()).slice(0, 80),
          clientId: String(message.clientId || "").slice(0, 80),
          author: String(message.author || "Guest").slice(0, 24),
          color: typeof message.color === "string" ? message.color : colorFor(message.author),
          text: message.text.slice(0, cfg.maxRoomMessageLength || 1000),
          ts: Number(message.ts) || Date.now()
        });
      })
      .on("broadcast", { event: "typing" }, function (event) {
        receiveTyping(event && event.payload);
      })
      .on("presence", { event: "sync" }, syncPresence)
      .on("presence", { event: "join" }, syncPresence)
      .on("presence", { event: "leave" }, syncPresence);

    let resolved = false;
    const finishSubscription = function (status) {
      setConnectionUi(status);
      if (status === "SUBSCRIBED") {
        if (resolved) {
          state.joined = true;
          syncPresence();
          return;
        }
        resolved = true;
        channel.track({
          id: state.clientId,
          name: state.displayName,
          color: colorFor(state.displayName),
          joined_at: Date.now()
        }).then(function () {
          state.joined = true;
          syncPresence();
          setJoinBusy(false);
          scrollFeed(true);
          messageInput.focus();
        }).catch(function (error) {
          console.error("[TShare] Presence tracking failed.", error);
          state.joined = true;
          setJoinBusy(false);
          T.toast("Connected, but presence couldn’t be announced.", "info");
        });
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        if (!resolved) {
          resolved = true;
          setJoinBusy(false);
          showError("The room connection failed. Check your network and try again.");
          cleanupChannel().finally(showLobby);
        } else {
          T.toast("The realtime connection was interrupted. Reconnecting…", "error");
        }
      } else if (status === "CLOSED" && resolved) {
        sendButton.disabled = true;
      }
    };

    channel.subscribe(finishSubscription);

    window.setTimeout(function () {
      if (!resolved && state.channel === channel) {
        resolved = true;
        setJoinBusy(false);
        if (!state.joined) {
          showError("The room is taking too long to connect. Try again.");
          cleanupChannel().finally(showLobby);
        }
      }
    }, 12000);
  }

  async function cleanupChannel() {
    const channel = state.channel;
    const sb = T.getClient();
    const wasJoined = state.joined;
    state.joined = false;
    state.channel = null;
    if (!channel) return;
    try {
      if (wasJoined) await channel.untrack();
    } catch (error) { /* ignore */ }
    try {
      if (sb) await sb.removeChannel(channel);
      else await channel.unsubscribe();
    } catch (error) {
      console.warn("[TShare] Room cleanup failed.", error);
    }
  }

  async function leaveRoom() {
    if (state.joining) return;
    await cleanupChannel();
    resetChatUi();
    showLobby();
    setJoinBusy(false);
    codeInput.value = state.roomCode;
    T.toast("You left the room.", "success");
    codeInput.focus();
  }

  async function sendMessage(event) {
    event.preventDefault();
    const text = messageInput.value.replace(/[ \t]+$/gm, "").trim();
    if (!text) return;
    if (!state.joined || !state.channel) {
      T.toast("Still connecting to the room…", "info");
      return;
    }
    if (text.length > (cfg.maxRoomMessageLength || 1000)) {
      T.toast("Messages can be up to 1,000 characters.", "error");
      return;
    }
    const payload = {
      id: randomId(),
      clientId: state.clientId,
      author: state.displayName,
      color: colorFor(state.displayName),
      text: text,
      ts: Date.now()
    };
    try {
      await state.channel.send({ type: "broadcast", event: "message", payload: payload });
      appendMessage(payload, { self: true });
      messageInput.value = "";
      autoGrowTextarea();
      messageInput.focus();
    } catch (error) {
      console.error("[TShare] Message send failed.", error);
      T.toast("Message failed to send. Check your connection.", "error");
    }
  }

  function autoGrowTextarea() {
    messageInput.style.height = "auto";
    messageInput.style.height = Math.min(messageInput.scrollHeight, 130) + "px";
  }

  function normalizeName(value) {
    return String(value || "").replace(/\s+/g, " ").slice(0, 24);
  }

  nameInput.value = localStorage.getItem("tshare:room-name") || getGuestName();
  codeInput.value = (new URLSearchParams(window.location.search).get("room") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
  if (T.isConfigured) {
    configNotice.hidden = true;
  } else {
    configNotice.hidden = false;
  }

  nameInput.addEventListener("input", function () { nameInput.value = normalizeName(nameInput.value); });
  nameInput.addEventListener("blur", function () {
    if (nameInput.value.trim().length < 2) nameInput.value = getGuestName();
  });
  codeInput.addEventListener("input", function () {
    const start = codeInput.selectionStart;
    codeInput.value = sanitizeCode(codeInput.value);
    if (start !== null) codeInput.setSelectionRange(start, start);
  });

  $("#generate-room").addEventListener("click", function () {
    codeInput.value = T.generateCode(6);
    clearError();
    nameInput.focus();
    T.toast("Fresh room code generated.", "success");
  });

  $$("[data-room-suggestion]").forEach(function (button) {
    button.addEventListener("click", function () {
      codeInput.value = button.getAttribute("data-room-suggestion");
      clearError();
      nameInput.focus();
      joinForm.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  });

  joinForm.addEventListener("submit", function (event) {
    event.preventDefault();
    joinRoom();
  });

  messageForm.addEventListener("submit", sendMessage);
  messageInput.addEventListener("input", function () {
    autoGrowTextarea();
    broadcastTyping();
  });
  messageInput.addEventListener("keydown", function (event) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      messageForm.requestSubmit();
    }
  });
  $$("[data-emoji]").forEach(function (button) {
    button.addEventListener("click", function () {
      const emoji = button.getAttribute("data-emoji");
      const start = messageInput.selectionStart == null ? messageInput.value.length : messageInput.selectionStart;
      const end = messageInput.selectionEnd == null ? messageInput.value.length : messageInput.selectionEnd;
      messageInput.value = messageInput.value.slice(0, start) + emoji + messageInput.value.slice(end);
      messageInput.selectionStart = messageInput.selectionEnd = start + emoji.length;
      messageInput.focus();
      autoGrowTextarea();
      broadcastTyping();
    });
  });

  $("#copy-room-code").addEventListener("click", function () {
    if (state.roomCode) T.copyText(state.roomCode, "Room code copied.");
  });
  $("#share-room-link").addEventListener("click", function () {
    if (!state.roomCode) return;
    const url = T.roomUrl(state.roomCode);
    if (navigator.share) {
      navigator.share({ title: "Join my TShare room", text: "Meet me in room #" + state.roomCode, url: url }).catch(function () {});
    } else {
      T.copyText(url, "Room invite link copied.");
    }
  });
  $("#leave-room").addEventListener("click", leaveRoom);

  const sidebarToggle = $("#mobile-sidebar-toggle");
  sidebarToggle.addEventListener("click", function () {
    const open = document.querySelector(".chat-shell").classList.toggle("sidebar-open");
    sidebarToggle.setAttribute("aria-expanded", String(open));
  });

  window.addEventListener("pagehide", function () {
    if (state.channel) {
      const sb = T.getClient();
      if (sb) sb.removeChannel(state.channel);
    }
  });

  setConnectionUi("connecting");
})();
