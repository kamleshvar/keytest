/* TechOrigin KeyTest — shared application shell, state and event log.
   Everything in this file runs inside the visitor's browser. */
(function () {
  "use strict";

  var THEME_KEY = "techorigin.keytest.theme";
  var STATE_KEY = "techorigin.keytest.state.v1";
  var EVENTS_KEY = "techorigin.keytest.events.v1";
  var PAUSED_KEY = "techorigin.keytest.paused";
  var EVENT_LIMIT = 300;
  var root = document.documentElement;

  /* Theme is applied immediately to avoid a flash. */
  try {
    var storedTheme = localStorage.getItem(THEME_KEY);
    root.dataset.theme = storedTheme === "light" ? "light" : "dark";
  } catch (error) {
    root.dataset.theme = "dark";
  }

  function storageAvailable() {
    try {
      localStorage.setItem("__kt_test__", "1");
      localStorage.removeItem("__kt_test__");
      return true;
    } catch (error) {
      return false;
    }
  }

  var hasStorage = storageAvailable();

  function makeId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return "s-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9);
  }

  function defaults() {
    return {
      version: 1,
      sessionId: makeId(),
      startedAt: new Date().toISOString(),
      lastActivity: new Date().toISOString(),
      keyboard: {
        tested: [],
        presses: 0,
        repeats: 0,
        lastKey: "",
        lastCode: "",
        lastDuration: 0,
        maxSimultaneous: 0,
        layout: "full",
        totalKeys: 104,
        testedCount: 0,
        coverage: 0,
        untested: [],
        modifierTested: []
      },
      mouse: {
        clicks: { left: 0, right: 0, middle: 0, back: 0, forward: 0 },
        totalClicks: 0,
        doubleClicks: 0,
        scrollUp: 0,
        scrollDown: 0,
        scrollLeft: 0,
        scrollRight: 0,
        distance: 0,
        moves: 0,
        maxX: 0,
        maxY: 0,
        tested: [],
        lastButton: "",
        lastHold: 0
      },
      gamepad: {
        tested: {},
        selectedIndex: null,
        deadzone: 12,
        drift: {},
        range: {}
      },
      observations: ""
    };
  }

  function mergeState(base, saved) {
    if (!saved || typeof saved !== "object") return base;
    var merged = base;
    if (saved.sessionId) merged.sessionId = String(saved.sessionId);
    if (saved.startedAt) merged.startedAt = String(saved.startedAt);
    if (saved.lastActivity) merged.lastActivity = String(saved.lastActivity);
    if (typeof saved.observations === "string") merged.observations = saved.observations.slice(0, 2000);
    ["keyboard", "mouse", "gamepad"].forEach(function (section) {
      if (saved[section] && typeof saved[section] === "object") {
        Object.keys(base[section]).forEach(function (key) {
          if (Object.prototype.hasOwnProperty.call(saved[section], key)) {
            var incoming = saved[section][key];
            var expected = base[section][key];
            if (Array.isArray(expected) && Array.isArray(incoming)) merged[section][key] = incoming.slice(0, 300);
            else if (expected && typeof expected === "object" && !Array.isArray(expected) && incoming && typeof incoming === "object") {
              if (Object.keys(expected).length === 0) {
                merged[section][key] = incoming;
              } else {
                Object.keys(expected).forEach(function (inner) {
                  if (Object.prototype.hasOwnProperty.call(incoming, inner) && typeof incoming[inner] === typeof expected[inner]) {
                    merged[section][key][inner] = incoming[inner];
                  }
                });
              }
            } else if (typeof incoming === typeof expected) {
              merged[section][key] = incoming;
            }
          }
        });
      }
    });
    return merged;
  }

  var state = defaults();
  if (hasStorage) {
    try {
      var raw = localStorage.getItem(STATE_KEY);
      if (raw) state = mergeState(state, JSON.parse(raw));
    } catch (error) {
      state = defaults();
    }
  }
  window.KT = window.KT || {};
  KT.state = state;

  var saveTimer = null;
  function save(immediate) {
    state.lastActivity = new Date().toISOString();
    if (!hasStorage) return;
    var write = function () {
      saveTimer = null;
      try {
        localStorage.setItem(STATE_KEY, JSON.stringify(state));
      } catch (error) {
        /* Quota or privacy mode: testing still works for this page. */
      }
    };
    if (immediate) {
      if (saveTimer) clearTimeout(saveTimer);
      write();
    } else if (!saveTimer) {
      saveTimer = setTimeout(write, 220);
    }
  }
  KT.save = save;

  KT.touch = function () {
    var now = new Date().toISOString();
    state.startedAt = state.startedAt || now;
    save();
  };

  /* ---------------- Event history ---------------- */
  function loadEvents() {
    try {
      var raw = sessionStorage.getItem(EVENTS_KEY);
      var parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.slice(-EVENT_LIMIT) : [];
    } catch (error) {
      return [];
    }
  }

  function persistEvents(events) {
    try {
      sessionStorage.setItem(EVENTS_KEY, JSON.stringify(events.slice(-EVENT_LIMIT)));
    } catch (error) {
      /* Ignore unavailable session storage. */
    }
  }

  var events = loadEvents();
  var paused = false;
  try { paused = sessionStorage.getItem(PAUSED_KEY) === "1"; } catch (error) { paused = false; }

  function isPaused() { return paused; }
  KT.isPaused = isPaused;

  KT.setPaused = function (value) {
    paused = Boolean(value);
    try { sessionStorage.setItem(PAUSED_KEY, paused ? "1" : "0"); } catch (error) { /* noop */ }
    window.dispatchEvent(new CustomEvent("kt:pause", { detail: { paused: paused } }));
  };

  KT.addEvent = function (device, type, input, detail) {
    if (paused) return null;
    var event = {
      id: makeId(),
      t: Date.now(),
      device: device || "session",
      type: type || "Event",
      input: String(input || "").slice(0, 80),
      detail: String(detail || "").slice(0, 220)
    };
    events.push(event);
    if (events.length > EVENT_LIMIT) events = events.slice(-EVENT_LIMIT);
    persistEvents(events);
    window.dispatchEvent(new CustomEvent("kt:event", { detail: event }));
    return event;
  };

  KT.getEvents = function () { return events.slice(); };
  KT.clearEvents = function () {
    events = [];
    persistEvents(events);
    window.dispatchEvent(new CustomEvent("kt:events-cleared"));
  };

  /* ---------------- UI helpers ---------------- */
  function showToast(message, type) {
    var region = document.getElementById("toastRegion");
    if (!region) return;
    var toast = document.createElement("div");
    toast.className = "toast toast--" + (type || "info");
    var icon = document.createElement("span");
    icon.className = "toast-icon";
    icon.innerHTML = type === "success"
      ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m5 12.5 4.5 4.5L19 6.5"/></svg>'
      : type === "error" || type === "warn"
        ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 8v5M12 17h.01"/><circle cx="12" cy="12" r="9"/></svg>'
        : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>';
    var copy = document.createElement("span");
    copy.textContent = message;
    toast.appendChild(icon);
    toast.appendChild(copy);
    region.appendChild(toast);
    setTimeout(function () {
      toast.classList.add("is-leaving");
      setTimeout(function () { toast.remove(); }, 260);
    }, 3800);
  }
  KT.toast = showToast;

  function formatClock(totalSeconds) {
    totalSeconds = Math.max(0, Math.floor(totalSeconds || 0));
    var hours = Math.floor(totalSeconds / 3600);
    var minutes = Math.floor((totalSeconds % 3600) / 60);
    var seconds = totalSeconds % 60;
    if (hours > 0) {
      return hours + ":" + String(minutes).padStart(2, "0") + ":" + String(seconds).padStart(2, "0");
    }
    return minutes + ":" + String(seconds).padStart(2, "0");
  }
  KT.formatClock = formatClock;

  function formatDurationMs(ms) {
    if (!ms || ms < 0) return "0 ms";
    if (ms < 1000) return Math.round(ms) + " ms";
    return (ms / 1000).toFixed(1) + " s";
  }
  KT.formatDurationMs = formatDurationMs;

  KT.formatEventTime = function (timestamp) {
    try {
      return new Date(timestamp).toLocaleTimeString([], {
        hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false
      });
    } catch (error) {
      return "--:--:--";
    }
  };

  KT.browserInfo = function () {
    var ua = navigator.userAgent || "";
    var browser = "Unknown browser";
    var match;
    if ((match = ua.match(/Edg\/([\d.]+)/))) browser = "Microsoft Edge " + match[1];
    else if ((match = ua.match(/OPR\/([\d.]+)/))) browser = "Opera " + match[1];
    else if ((match = ua.match(/Chrome\/([\d.]+)/))) browser = "Chrome " + match[1];
    else if ((match = ua.match(/Firefox\/([\d.]+)/))) browser = "Firefox " + match[1];
    else if ((match = ua.match(/Version\/([\d.]+).*Safari/))) browser = "Safari " + match[1];
    else if (/Safari/.test(ua)) browser = "Safari";

    var os = "Unknown OS";
    if (/Windows NT 10/.test(ua)) os = "Windows 10 / 11";
    else if (/Windows NT/.test(ua)) os = "Windows";
    else if (/Android/.test(ua)) os = "Android";
    else if (/iPhone|iPad|iPod/.test(ua)) os = "iOS / iPadOS";
    else if (/Mac OS X/.test(ua)) os = "macOS";
    else if (/CrOS/.test(ua)) os = "ChromeOS";
    else if (/Linux/.test(ua)) os = "Linux";

    return {
      browser: browser,
      os: os,
      language: navigator.language || "Not available",
      screen: window.screen ? window.screen.width + "×" + window.screen.height : "Not available",
      viewport: window.innerWidth + "×" + window.innerHeight
    };
  };

  KT.keyboardCoverage = function () {
    var total = state.keyboard.totalKeys || 104;
    var legacy = Array.isArray(state.keyboard.tested) ? state.keyboard.tested.length : 0;
    var tested = typeof state.keyboard.testedCount === "number" ? state.keyboard.testedCount : legacy;
    tested = Math.max(0, Math.min(total, tested));
    return { tested: tested, total: total, percent: total ? Math.round((tested / total) * 100) : 0 };
  };

  KT.mouseCoverage = function () {
    var tested = Array.isArray(state.mouse.tested) ? state.mouse.tested.length : 0;
    return { tested: tested, total: 5, percent: Math.round((tested / 5) * 100) };
  };

  KT.gamepads = function () {
    if (!navigator.getGamepads) return [];
    try {
      return Array.from(navigator.getGamepads()).filter(function (pad) { return Boolean(pad); });
    } catch (error) {
      return [];
    }
  };

  KT.resetSession = function () {
    var fresh = defaults();
    state = fresh;
    KT.state = state;
    events = [];
    try {
      localStorage.setItem(STATE_KEY, JSON.stringify(state));
      sessionStorage.setItem(EVENTS_KEY, "[]");
    } catch (error) { /* noop */ }
    window.dispatchEvent(new CustomEvent("kt:session-reset"));
  };

  KT.resetSection = function (section) {
    var fresh = defaults();
    if (section && state[section]) state[section] = fresh[section];
    save(true);
    window.dispatchEvent(new CustomEvent("kt:section-reset", { detail: { section: section } }));
  };

  KT.updateGamepadHeader = function () {
    var pads = KT.gamepads();
    var pill = document.getElementById("sessionPill");
    var label = document.querySelector("[data-gp-status]");
    if (label) label.textContent = pads.length ? pads.length + (pads.length === 1 ? " controller" : " controllers") : "Local session";
    if (pill) pill.classList.toggle("is-connected", pads.length > 0);
    return pads;
  };

  function updateSessionClocks() {
    var started = new Date(state.startedAt || Date.now()).getTime();
    var seconds = Number.isFinite(started) ? Math.max(0, (Date.now() - started) / 1000) : 0;
    document.querySelectorAll("[data-stat='duration']").forEach(function (el) {
      el.textContent = formatClock(seconds);
    });
    document.querySelectorAll("[data-session-duration]").forEach(function (el) {
      el.textContent = formatClock(seconds);
    });
    document.querySelectorAll("[data-session-started]").forEach(function (el) {
      try {
        el.textContent = new Date(state.startedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
      } catch (error) {
        el.textContent = "—";
      }
    });
  }

  /* ---------------- Theme ---------------- */
  function syncThemeControls() {
    var isLight = root.dataset.theme === "light";
    document.querySelectorAll("[data-theme-toggle]").forEach(function (button) {
      button.setAttribute("aria-label", isLight ? "Switch to dark theme" : "Switch to light theme");
      button.setAttribute("title", isLight ? "Switch to dark theme" : "Switch to light theme");
    });
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", isLight ? "#edf2f9" : "#05070d");
  }

  function bindThemeToggle() {
    document.querySelectorAll("[data-theme-toggle]").forEach(function (button) {
      button.addEventListener("click", function () {
        var next = root.dataset.theme === "light" ? "dark" : "light";
        root.dataset.theme = next;
        try { localStorage.setItem(THEME_KEY, next); } catch (error) { /* noop */ }
        syncThemeControls();
        window.dispatchEvent(new CustomEvent("kt:theme", { detail: { theme: next } }));
      });
    });
    syncThemeControls();
  }

  /* ---------------- Browser shortcut shield ----------------
     Function keys and browser shortcuts would otherwise open Find,
     Save, Print, Help or navigate away while the visitor is testing.
     Events are only cancelled, never stopped, so the test modules still
     receive every key. Text fields keep their normal editing behavior. */
  var FUNCTION_KEY = /^F([1-9]|1[0-2])$/;

  function isEditableTarget(target) {
    if (!target || !target.tagName) return false;
    if (target.isContentEditable) return true;
    return /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
  }

  function installShortcutShield() {
    document.addEventListener("keydown", function (event) {
      if (event.defaultPrevented) return;
      var key = event.key || "";
      var functionKey = FUNCTION_KEY.test(key);
      var dialogOpen = Boolean(document.querySelector("dialog[open]"));

      if (dialogOpen) {
        // Escape must still close the native dialog.
        if (functionKey) event.preventDefault();
        return;
      }

      if (isEditableTarget(event.target)) {
        // Let people type and use clipboard shortcuts in form fields.
        if (functionKey) event.preventDefault();
        return;
      }

      var block = functionKey;
      if (!block && (event.ctrlKey || event.metaKey)) block = true;
      if (!block && event.altKey) block = true;
      if (!block && (key === "Backspace" || key === "BrowserBack" || key === "BrowserForward")) block = true;
      if (!block && (key === "/" || key === "'")) block = true;
      if (block) event.preventDefault();
    }, true);
  }

  /* ---------------- Dashboard ---------------- */
  function setBadge(selector, text, variant) {
    document.querySelectorAll(selector).forEach(function (badge) {
      badge.classList.remove("is-ready", "is-ok", "is-testing", "is-warn", "is-off", "is-live");
      badge.classList.add("is-" + variant);
      var node = badge.childNodes;
      for (var i = node.length - 1; i >= 0; i--) {
        if (node[i].nodeType === 3 && node[i].textContent.trim()) node[i].nodeValue = text;
      }
      if (!Array.from(badge.childNodes).some(function (n) { return n.nodeType === 3 && n.textContent.trim(); })) {
        badge.appendChild(document.createTextNode(text));
      }
    });
  }

  function renderDashboard() {
    if (document.body.dataset.page !== "dashboard") return;
    var kbd = KT.keyboardCoverage();
    var mouse = KT.mouseCoverage();
    var pads = KT.updateGamepadHeader();
    var testedPads = Object.keys(state.gamepad.tested || {}).filter(function (key) {
      return Array.isArray(state.gamepad.tested[key]) && state.gamepad.tested[key].length > 0;
    });

    function text(selector, value) {
      document.querySelectorAll(selector).forEach(function (el) { el.textContent = value; });
    }

    text("[data-stat='keys']", kbd.tested);
    text("[data-stat='keys-total']", kbd.total);
    text("[data-stat='keyboard-pct']", kbd.percent + "%");
    document.querySelectorAll("[data-hero-coverage]").forEach(function (el) {
      el.innerHTML = String(kbd.percent) + "<small>%</small>";
    });
    text("[data-hero-coverage-sub]", kbd.tested + " of " + kbd.total + " keys detected");

    text("[data-stat='clicks']", state.mouse.totalClicks || 0);
    text("[data-stat='double-clicks']", state.mouse.doubleClicks || 0);
    text("[data-stat='buttons']", mouse.tested);
    text("[data-stat='gamepads']", pads.length);
    text("[data-stat='gamepad-meta']", pads.length ? "Gamepad API connected" : "Press a button to wake");

    var maxPad = 0;
    pads.forEach(function (pad) {
      var key = pad.id + "::" + pad.index;
      var tested = (state.gamepad.tested && state.gamepad.tested[key]) || [];
      if (pad.buttons.length) maxPad = Math.max(maxPad, Math.round((tested.length / pad.buttons.length) * 100));
    });

    document.querySelectorAll("[data-bar='keyboard']").forEach(function (bar) { bar.style.height = Math.max(4, kbd.percent) + "%"; });
    document.querySelectorAll("[data-bar='mouse']").forEach(function (bar) { bar.style.height = Math.max(4, mouse.percent) + "%"; });
    document.querySelectorAll("[data-bar='gamepad']").forEach(function (bar) { bar.style.height = Math.max(4, maxPad) + "%"; });

    // Test cards
    var kbdCard = document.querySelector("[data-test-card='keyboard']");
    if (kbdCard) {
      setBadge("[data-test-badge='keyboard']", kbd.tested === 0 ? "Ready" : kbd.percent >= 100 ? "Complete" : "In progress", kbd.tested === 0 ? "ready" : "testing");
      text("[data-detail='keyboard']", kbd.tested + " / " + kbd.total + " keys detected");
    }
    var mouseCard = document.querySelector("[data-test-card='mouse']");
    if (mouseCard) {
      setBadge("[data-test-badge='mouse']", state.mouse.totalClicks ? "In progress" : "Ready", state.mouse.totalClicks ? "testing" : "ready");
      text("[data-detail='mouse']", state.mouse.totalClicks + " clicks recorded");
    }
    var padCard = document.querySelector("[data-test-card='gamepad']");
    if (padCard) {
      setBadge("[data-test-badge='gamepad']", pads.length ? "Connected" : "Waiting", pads.length ? "ok" : "off");
      text("[data-detail='gamepad']", pads.length ? (pads[0].id || "Controller") + " · " + pads[0].buttons.length + " buttons" : "No controller detected");
    }

    document.querySelectorAll("[data-orbit]").forEach(function (dot) {
      dot.classList.remove("is-ok");
    });
    if (kbd.tested) {
      var kbdOrbit = document.querySelector("[data-orbit='keyboard']");
      if (kbdOrbit) kbdOrbit.classList.add("is-ok");
    }
    if (state.mouse.totalClicks) {
      var mouseOrbit = document.querySelector("[data-orbit='mouse']");
      if (mouseOrbit) mouseOrbit.classList.add("is-ok");
    }
    if (pads.length || testedPads.length) {
      var padOrbit = document.querySelector("[data-orbit='gamepad']");
      if (padOrbit) padOrbit.classList.add("is-ok");
    }

    // Progress rows
    var values = { keyboard: kbd.percent, mouse: mouse.percent, gamepad: maxPad };
    Object.keys(values).forEach(function (name) {
      var percent = values[name];
      document.querySelectorAll("[data-progress='" + name + "']").forEach(function (track) {
        track.setAttribute("aria-valuenow", String(percent));
        var fill = track.querySelector("span");
        if (fill) fill.style.width = percent + "%";
      });
      document.querySelectorAll("[data-progress-label='" + name + "']").forEach(function (el) {
        el.textContent = name === "gamepad" && !pads.length ? "—" : percent + "%";
      });
    });
    text("[data-progress-note='keyboard']", kbd.tested + " of " + kbd.total + " keys detected");
    text("[data-progress-note='mouse']", mouse.tested + " of 5 buttons detected");
    var padTested = 0;
    var padTotal = 0;
    pads.forEach(function (pad) {
      var key = pad.id + "::" + pad.index;
      padTotal += pad.buttons.length;
      padTested += ((state.gamepad.tested && state.gamepad.tested[key]) || []).length;
    });
    text("[data-progress-note='gamepad']", pads.length ? padTested + " of " + padTotal + " buttons detected" : "No controller detected");

    // Capability chips
    var capabilities = {
      keyboard: "KeyboardEvent" in window,
      pointer: "PointerEvent" in window,
      gamepad: "getGamepads" in navigator,
      storage: hasStorage
    };
    document.querySelectorAll("[data-support]").forEach(function (chip) {
      var name = chip.dataset.support;
      chip.classList.remove("is-ok", "is-warn", "is-missing");
      chip.classList.add(capabilities[name] ? "is-ok" : "is-missing");
      var label = { keyboard: "Keyboard events", pointer: "Pointer events", gamepad: "Gamepad API", storage: "Local storage" }[name];
      if (!capabilities[name]) chip.title = label + " are not available in this browser.";
    });

    renderRecentActivity();
  }

  function renderRecentActivity() {
    var list = document.querySelector("[data-recent-activity]");
    if (!list) return;
    var recent = events.slice(-5).reverse();
    list.innerHTML = "";
    if (!recent.length) {
      var empty = document.createElement("li");
      empty.className = "empty-row";
      var icon = document.createElement("span");
      icon.className = "empty-icon";
      icon.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M3 12h4l2.5-7 5 14 2.5-7H21"/></svg>';
      var copy = document.createElement("div");
      var strong = document.createElement("strong");
      strong.textContent = "No input yet";
      var p = document.createElement("p");
      p.textContent = "Press a key or click to begin. Events appear here instantly.";
      copy.appendChild(strong); copy.appendChild(p);
      empty.appendChild(icon); empty.appendChild(copy);
      list.appendChild(empty);
      return;
    }
    recent.forEach(function (event) {
      var item = document.createElement("li");
      var icon = document.createElement("span");
      icon.className = "event-icon event-icon--" + event.device;
      icon.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2"/></svg>';
      var copy = document.createElement("div");
      copy.className = "mini-copy";
      var strong = document.createElement("strong");
      strong.textContent = event.type + (event.input ? " · " + event.input : "");
      var small = document.createElement("small");
      small.textContent = event.detail || event.device;
      copy.appendChild(strong); copy.appendChild(small);
      var time = document.createElement("time");
      time.textContent = KT.formatEventTime(event.t);
      item.appendChild(icon); item.appendChild(copy); item.appendChild(time);
      list.appendChild(item);
    });
  }

  function bindDashboard() {
    if (document.body.dataset.page !== "dashboard") return;
    var dialog = document.getElementById("resetSessionDialog");
    var open = document.querySelector("[data-reset-session]");
    if (open && dialog) {
      open.addEventListener("click", function () {
        if (typeof dialog.showModal === "function") dialog.showModal();
        else if (window.confirm("Reset this test session? This cannot be undone.")) {
          KT.resetSession();
          renderDashboard();
          showToast("Test session reset.", "success");
        }
      });
      dialog.addEventListener("close", function () {
        if (dialog.returnValue === "confirm") {
          KT.resetSession();
          renderDashboard();
          showToast("Test session reset.", "success");
        }
      });
    }
  }

  /* ---------------- Boot ---------------- */
  document.addEventListener("DOMContentLoaded", function () {
    installShortcutShield();
    bindThemeToggle();
    document.querySelectorAll("[data-current-year]").forEach(function (el) {
      el.textContent = String(new Date().getFullYear());
    });
    document.querySelectorAll("[data-reload-page]").forEach(function (button) {
      button.addEventListener("click", function () { window.location.reload(); });
    });
    bindDashboard();
    renderDashboard();
    updateSessionClocks();
    setInterval(updateSessionClocks, 1000);
    KT.updateGamepadHeader();

    if ("getGamepads" in navigator) {
      navigator.getGamepads();
    }

    window.addEventListener("gamepadconnected", function (event) {
      KT.updateGamepadHeader();
      KT.addEvent("session", "Controller connected", event.gamepad.id, "Index " + event.gamepad.index + " · " + event.gamepad.buttons.length + " buttons");
      showToast("Controller connected: " + (event.gamepad.id || "Gamepad"), "success");
      renderDashboard();
    });
    window.addEventListener("gamepaddisconnected", function (event) {
      KT.updateGamepadHeader();
      KT.addEvent("session", "Controller disconnected", event.gamepad.id, "Index " + event.gamepad.index);
      showToast("Controller disconnected.", "warn");
      renderDashboard();
    });

    window.addEventListener("kt:event", function (event) {
      if (document.body.dataset.page === "dashboard") {
        renderRecentActivity();
      }
      var storageChip = document.querySelector("[data-support='storage']");
      if (storageChip) storageChip.classList.add("is-ok");
      state.lastActivity = new Date().toISOString();
    });
    window.addEventListener("storage", function (event) {
      if (event.key === STATE_KEY && event.newValue) {
        try {
          state = mergeState(defaults(), JSON.parse(event.newValue));
          KT.state = state;
          renderDashboard();
        } catch (error) { /* noop */ }
      }
      if (event.key === EVENTS_KEY) {
        events = loadEvents();
        renderRecentActivity();
      }
    });
  });

  /* Make state persistence resilient when the tab closes. */
  window.addEventListener("pagehide", function () { save(true); });
})();
