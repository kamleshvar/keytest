/* Keyboard test module */
(function () {
  "use strict";

  var state = KT.state;
  var keyboard = document.getElementById("keyboard");
  if (!keyboard) return;

  var pressed = new Set();
  var downTimes = new Map();
  var repeatWindow = { code: "", at: 0 };
  var repeatTimer = null;
  var allKeys = [];

  function K(code, label, name, width, extra) {
    return Object.assign({ code: code, label: label, name: name || label, width: width || 1 }, extra || {});
  }

  var rows = [
    [
      K("Escape", "Esc", "Escape", 1),
      { gap: 0.5 },
      K("F1", "F1", "F1"), K("F2", "F2", "F2"), K("F3", "F3", "F3"), K("F4", "F4", "F4"),
      { gap: 0.35 },
      K("F5", "F5", "F5"), K("F6", "F6", "F6"), K("F7", "F7", "F7"), K("F8", "F8", "F8"),
      { gap: 0.35 },
      K("F9", "F9", "F9"), K("F10", "F10", "F10"), K("F11", "F11", "F11"), K("F12", "F12", "F12"),
      { gap: 0.8 }
    ],
    [
      K("Backquote", "`", "Backquote", 1, { sub: "~" }),
      ...["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"].map(function (n) {
        return K("Digit" + n, n, n, 1, { sub: { 1: "!", 2: "@", 3: "#", 4: "$", 5: "%", 6: "^", 7: "&", 8: "*", 9: "(", 0: ")" }[n] });
      }),
      K("Minus", "-", "Minus", 1, { sub: "_" }),
      K("Equal", "=", "Equal", 1, { sub: "+" }),
      K("Backspace", "Backspace", "Backspace", 2, { wide: true })
    ],
    [
      K("Tab", "Tab", "Tab", 1.5, { wide: true }),
      ...["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P"].map(function (l) { return K("Key" + l, l, l); }),
      K("BracketLeft", "[", "Bracket Left", 1, { sub: "{" }),
      K("BracketRight", "]", "Bracket Right", 1, { sub: "}" }),
      K("Backslash", "\\", "Backslash", 1.5, { sub: "|" })
    ],
    [
      K("CapsLock", "Caps", "Caps Lock", 1.75, { wide: true, mod: true }),
      ...["A", "S", "D", "F", "G", "H", "J", "K", "L"].map(function (l) { return K("Key" + l, l, l); }),
      K("Semicolon", ";", "Semicolon", 1, { sub: ":" }),
      K("Quote", "'", "Quote", 1, { sub: "\"" }),
      K("Enter", "Enter", "Enter", 2.25, { wide: true })
    ],
    [
      K("ShiftLeft", "Shift", "Left Shift", 2.25, { wide: true, mod: true }),
      ...["Z", "X", "C", "V", "B", "N", "M"].map(function (l) { return K("Key" + l, l, l); }),
      K("Comma", ",", "Comma", 1, { sub: "<" }),
      K("Period", ".", "Period", 1, { sub: ">" }),
      K("Slash", "/", "Slash", 1, { sub: "?" }),
      K("ShiftRight", "Shift", "Right Shift", 2.75, { wide: true, mod: true })
    ],
    [
      K("ControlLeft", "Ctrl", "Left Ctrl", 1.25, { wide: true, mod: true }),
      K("MetaLeft", "Win", "Left Windows / Meta", 1.25, { wide: true, mod: true }),
      K("AltLeft", "Alt", "Left Alt", 1.25, { wide: true, mod: true }),
      K("Space", "Space", "Space", 6.25, { wide: true, space: true }),
      K("AltRight", "Alt", "Right Alt", 1.25, { wide: true, mod: true }),
      K("MetaRight", "Win", "Right Windows / Meta", 1.25, { wide: true, mod: true }),
      K("ContextMenu", "Menu", "Menu", 1.25, { wide: true }),
      K("ControlRight", "Ctrl", "Right Ctrl", 1.25, { wide: true, mod: true })
    ]
  ];

  var navKeys = [
    { code: "PrintScreen", label: "PrtSc", name: "Print Screen", col: 1, row: 1, fnRow: true },
    { code: "ScrollLock", label: "ScrLk", name: "Scroll Lock", col: 2, row: 1, fnRow: true },
    { code: "Pause", label: "Pause", name: "Pause", col: 3, row: 1, fnRow: true },
    { code: "Insert", label: "Ins", name: "Insert", col: 1, row: 2 },
    { code: "Home", label: "Home", name: "Home", col: 2, row: 2 },
    { code: "PageUp", label: "PgUp", name: "Page Up", col: 3, row: 2 },
    { code: "Delete", label: "Del", name: "Delete", col: 1, row: 3 },
    { code: "End", label: "End", name: "End", col: 2, row: 3 },
    { code: "PageDown", label: "PgDn", name: "Page Down", col: 3, row: 3 },
    { code: "ArrowUp", label: "↑", name: "Arrow Up", col: 2, row: 5 },
    { code: "ArrowLeft", label: "←", name: "Arrow Left", col: 1, row: 6 },
    { code: "ArrowDown", label: "↓", name: "Arrow Down", col: 2, row: 6 },
    { code: "ArrowRight", label: "→", name: "Arrow Right", col: 3, row: 6 }
  ];

  var numpadKeys = [
    { code: "NumLock", label: "Num", name: "Num Lock", col: 1, row: 1 },
    { code: "NumpadDivide", label: "/", name: "Numpad Divide", col: 2, row: 1 },
    { code: "NumpadMultiply", label: "*", name: "Numpad Multiply", col: 3, row: 1 },
    { code: "NumpadSubtract", label: "−", name: "Numpad Subtract", col: 4, row: 1 },
    { code: "Numpad7", label: "7", name: "Numpad 7", col: 1, row: 2 },
    { code: "Numpad8", label: "8", name: "Numpad 8", col: 2, row: 2 },
    { code: "Numpad9", label: "9", name: "Numpad 9", col: 3, row: 2 },
    { code: "NumpadAdd", label: "+", name: "Numpad Add", col: 4, row: 2, rowSpan: 2 },
    { code: "Numpad4", label: "4", name: "Numpad 4", col: 1, row: 3 },
    { code: "Numpad5", label: "5", name: "Numpad 5", col: 2, row: 3 },
    { code: "Numpad6", label: "6", name: "Numpad 6", col: 3, row: 3 },
    { code: "Numpad1", label: "1", name: "Numpad 1", col: 1, row: 4 },
    { code: "Numpad2", label: "2", name: "Numpad 2", col: 2, row: 4 },
    { code: "Numpad3", label: "3", name: "Numpad 3", col: 3, row: 4 },
    { code: "NumpadEnter", label: "Enter", name: "Numpad Enter", col: 4, row: 4, rowSpan: 2 },
    { code: "Numpad0", label: "0", name: "Numpad 0", col: 1, row: 5, colSpan: 2 },
    { code: "NumpadDecimal", label: ".", name: "Numpad Decimal", col: 3, row: 5 }
  ];

  function makeKey(item) {
    var key = document.createElement("div");
    key.className = "key" + (item.wide ? " key--wide" : "") + (item.mod ? " key--mod" : "") + (item.space ? " key--space" : "");
    key.dataset.code = item.code;
    key.setAttribute("aria-hidden", "true");
    key.title = item.name + " · " + item.code;
    if (item.width) key.style.setProperty("--w", String(item.width));
    if (item.sub) {
      var sub = document.createElement("span");
      sub.className = "key-sub";
      sub.textContent = item.sub;
      key.appendChild(sub);
    }
    var label = document.createElement("span");
    label.className = "key-label";
    label.textContent = item.label;
    key.appendChild(label);
    allKeys.push({ el: key, code: item.code, name: item.name, label: item.label });
    return key;
  }

  function build() {
    var main = document.getElementById("kbMain");
    rows.forEach(function (row, rowIndex) {
      var rowEl = document.createElement("div");
      rowEl.className = "key-row" + (rowIndex === 0 ? " kb-fn-row" : "");
      row.forEach(function (item) {
        if (item.gap) {
          var gap = document.createElement("span");
          gap.className = "key-gap";
          gap.style.setProperty("--w", String(item.gap));
          gap.setAttribute("aria-hidden", "true");
          rowEl.appendChild(gap);
        } else {
          rowEl.appendChild(makeKey(item));
        }
      });
      main.appendChild(rowEl);
    });

    var nav = document.getElementById("kbNav");
    navKeys.forEach(function (item) {
      var el = makeKey({ code: item.code, label: item.label, name: item.name, wide: true });
      el.style.gridColumn = String(item.col);
      el.style.gridRow = String(item.row);
      if (item.fnRow) el.classList.add("nav-fnrow");
      nav.appendChild(el);
    });

    var numpad = document.getElementById("kbNumpad");
    numpadKeys.forEach(function (item) {
      var el = makeKey({ code: item.code, label: item.label, name: item.name, wide: item.label.length > 2 });
      el.classList.add("key--numpad");
      el.style.gridColumn = item.colSpan ? item.col + " / span " + item.colSpan : String(item.col);
      el.style.gridRow = item.rowSpan ? item.row + " / span " + item.rowSpan : String(item.row);
      numpad.appendChild(el);
    });
  }

  function visibleKeys() {
    return allKeys.filter(function (key) { return key.el.offsetParent !== null; });
  }

  function codeName(code) {
    for (var i = 0; i < allKeys.length; i++) {
      if (allKeys[i].code === code) return allKeys[i].name;
    }
    return code || "Unknown key";
  }

  function updateModifiers() {
    var tested = state.keyboard.modifierTested || [];
    document.querySelectorAll("[data-modifier]").forEach(function (chip) {
      var code = chip.dataset.modifier;
      chip.classList.toggle("is-active", pressed.has(code));
      chip.classList.toggle("is-tested", tested.indexOf(code) !== -1);
    });
  }

  function updateHeld() {
    var held = document.querySelector("[data-held-keys]");
    var count = document.querySelector("[data-held-count]");
    if (count) count.textContent = String(pressed.size);
    if (!held) return;
    held.innerHTML = "";
    if (!pressed.size) {
      var empty = document.createElement("span");
      empty.className = "held-empty";
      empty.textContent = "No keys held";
      held.appendChild(empty);
      return;
    }
    Array.from(pressed).forEach(function (code) {
      var chip = document.createElement("span");
      chip.className = "held-chip";
      chip.textContent = codeName(code);
      held.appendChild(chip);
    });
  }

  function updateRollover() {
    var active = pressed.size;
    var max = state.keyboard.maxSimultaneous || 0;
    document.querySelectorAll("[data-max-simultaneous]").forEach(function (el) {
      el.textContent = max + (max === 1 ? " key" : " keys");
    });
    document.querySelectorAll("[data-rollover-bars] span").forEach(function (bar, index) {
      bar.classList.toggle("is-on", index < active);
    });
    var note = document.querySelector("[data-rollover-note]");
    if (note) {
      note.textContent = active > 1
        ? active + " keys held now. Most keyboards support several simultaneous keys; real limits are hardware-specific."
        : "Hold several keys at once to observe your keyboard's rollover behavior.";
    }
  }

  function updateInspector(repeat) {
    document.querySelectorAll("[data-last-key-label]").forEach(function (el) {
      el.textContent = state.keyboard.lastKey || "—";
    });
    document.querySelectorAll("[data-last-code]").forEach(function (el) {
      el.textContent = state.keyboard.lastCode || "KeyboardEvent.code";
    });
    document.querySelectorAll("[data-last-key-name]").forEach(function (el) {
      el.textContent = state.keyboard.lastKey || "Waiting for input";
    });
    document.querySelectorAll("[data-last-duration]").forEach(function (el) {
      el.textContent = state.keyboard.lastDuration ? KT.formatDurationMs(state.keyboard.lastDuration) : "0 ms";
    });
    document.querySelectorAll("[data-repeat-flag]").forEach(function (el) {
      el.hidden = !repeat;
    });
    if (repeat) {
      if (repeatTimer) clearTimeout(repeatTimer);
      repeatTimer = setTimeout(function () {
        document.querySelectorAll("[data-repeat-flag]").forEach(function (el) { el.hidden = true; });
      }, 1600);
    }
  }

  function updateCoverage() {
    var keys = visibleKeys();
    var total = keys.length || 1;
    var tested = keys.filter(function (key) {
      return key.el.classList.contains("is-tested");
    }).length;
    var percent = Math.round((tested / total) * 100);
    var untested = keys.filter(function (key) {
      return !key.el.classList.contains("is-tested");
    }).map(function (key) { return key.name; });

    state.keyboard.totalKeys = total;
    state.keyboard.untested = untested;
    state.keyboard.testedCount = tested;
    state.keyboard.coverage = percent;
    KT.save();

    document.querySelectorAll("[data-tested-count]").forEach(function (el) { el.textContent = String(tested); });
    document.querySelectorAll("[data-total-count]").forEach(function (el) { el.textContent = String(total); });
    document.querySelectorAll("[data-untested-count]").forEach(function (el) { el.textContent = String(untested.length); });
    document.querySelectorAll("[data-coverage]").forEach(function (el) {
      el.innerHTML = String(percent) + "<small>%</small>";
    });
    document.querySelectorAll("[data-press-total]").forEach(function (el) {
      el.textContent = String(state.keyboard.presses || 0);
    });
    document.querySelectorAll("[data-press-count]").forEach(function (el) {
      el.textContent = (state.keyboard.presses || 0) + " presses";
    });
    document.querySelectorAll("[data-keyboard-ring]").forEach(function (el) {
      el.style.setProperty("--pct", String(percent));
    });
  }

  function applyTested() {
    var tested = state.keyboard.tested || [];
    allKeys.forEach(function (key) {
      key.el.classList.toggle("is-tested", tested.indexOf(key.code) !== -1);
    });
  }

  function handleDown(event) {
    if (document.querySelector("dialog[open]")) return;
    var target = event.target;
    if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || ""))) return;
    if (!event.code) return;

    // The keyboard test owns the page while it is active: stop browser
    // shortcuts, Tab focus changes and Enter/Space button activation so
    // every physical key can be tested without side effects. Escape stays
    // available so it can still leave fullscreen or stop a page action.
    if (event.code !== "Escape") event.preventDefault();

    var name = codeName(event.code);
    var keyEl = allKeys.find(function (key) { return key.code === event.code; });
    var isNewPress = !pressed.has(event.code);
    if (isNewPress) {
      pressed.add(event.code);
      downTimes.set(event.code, performance.now());
      state.keyboard.presses = (state.keyboard.presses || 0) + 1;
      if (event.repeat) state.keyboard.repeats = (state.keyboard.repeats || 0) + 1;
      if (pressed.size > (state.keyboard.maxSimultaneous || 0)) {
        state.keyboard.maxSimultaneous = pressed.size;
      }
    } else if (event.repeat) {
      state.keyboard.repeats = (state.keyboard.repeats || 0) + 1;
    }

    state.keyboard.lastKey = name;
    state.keyboard.lastCode = event.code;
    state.keyboard.lastDuration = 0;
    if (state.keyboard.tested.indexOf(event.code) === -1) state.keyboard.tested.push(event.code);
    if ((event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) && /^(Shift|Control|Alt|Meta)/.test(event.code)) {
      if (state.keyboard.modifierTested.indexOf(event.code) === -1) state.keyboard.modifierTested.push(event.code);
    }
    if (keyEl) {
      keyEl.el.classList.add("is-tested", "is-pressed", "is-recent");
      setTimeout(function () { keyEl.el.classList.remove("is-recent"); }, 700);
    }
    updateHeld();
    updateRollover();
    updateInspector(event.repeat);
    updateCoverage();
    updateModifiers();
    KT.save();

    var now = performance.now();
    if (!event.repeat || repeatWindow.code !== event.code || now - repeatWindow.at > 500) {
      KT.addEvent("keyboard", event.repeat ? "Key repeat" : "Key down", name, event.code + " · key \"" + (event.key || "") + "\"");
      repeatWindow = { code: event.code, at: now };
    }
  }

  function handleUp(event) {
    if (!event.code) return;
    var heldFor = downTimes.has(event.code) ? performance.now() - downTimes.get(event.code) : 0;
    downTimes.delete(event.code);
    pressed.delete(event.code);
    var keyEl = allKeys.find(function (key) { return key.code === event.code; });
    if (keyEl) keyEl.el.classList.remove("is-pressed");
    if (state.keyboard.lastCode === event.code) state.keyboard.lastDuration = heldFor;
    updateHeld();
    updateRollover();
    updateInspector(false);
    updateModifiers();
    KT.save();
    KT.addEvent("keyboard", "Key up", codeName(event.code), event.code + " · held " + KT.formatDurationMs(heldFor));
  }

  function handleLayout(layout, persist) {
    keyboard.dataset.layout = layout;
    if (persist) {
      state.keyboard.layout = layout;
      KT.save();
    }
    document.querySelectorAll("[data-layout]").forEach(function (button) {
      var active = button.dataset.layout === layout;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
    // Let layout CSS apply before counting.
    requestAnimationFrame(function () {
      applyTested();
      updateCoverage();
      updateRollover();
    });
  }

  function resetKeyboard() {
    pressed.clear();
    downTimes.clear();
    allKeys.forEach(function (key) {
      key.el.classList.remove("is-pressed", "is-tested", "is-recent");
    });
    var layout = state.keyboard.layout || "full";
    state.keyboard = {
      tested: [], presses: 0, repeats: 0, lastKey: "", lastCode: "", lastDuration: 0,
      maxSimultaneous: 0, layout: layout, totalKeys: state.keyboard.totalKeys, testedCount: 0,
      coverage: 0, untested: [], modifierTested: []
    };
    updateHeld();
    updateRollover();
    updateInspector(false);
    updateCoverage();
    updateModifiers();
    KT.save(true);
    KT.addEvent("session", "Keyboard reset", "All keys", "Keyboard coverage cleared");
    KT.toast("Keyboard test reset.", "success");
  }

  document.addEventListener("DOMContentLoaded", function () {
    build();
    applyTested();
    updateModifiers();
    updateHeld();
    updateRollover();
    updateInspector(false);
    handleLayout(state.keyboard.layout || "full", false);
    updateCoverage();

    document.addEventListener("keydown", handleDown);
    document.addEventListener("keyup", handleUp);
    window.addEventListener("blur", function () {
      if (!pressed.size) return;
      pressed.clear();
      downTimes.clear();
      allKeys.forEach(function (key) { key.el.classList.remove("is-pressed"); });
      updateHeld();
      updateRollover();
      updateModifiers();
    });

    document.querySelectorAll("[data-layout]").forEach(function (button) {
      button.addEventListener("click", function () {
        handleLayout(button.dataset.layout, true);
      });
    });

    var dialog = document.getElementById("resetKeyboardDialog");
    var resetButton = document.querySelector("[data-reset='keyboard']");
    if (resetButton && dialog) {
      resetButton.addEventListener("click", function () { dialog.showModal(); });
      dialog.addEventListener("close", function () {
        if (dialog.returnValue === "confirm") resetKeyboard();
      });
    }
  });
})();
