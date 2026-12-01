/* Controller / joystick test module — uses the real Gamepad API only. */
(function () {
  "use strict";

  var state = KT.state;
  var hasApi = "getGamepads" in navigator;
  var emptyPanel = document.getElementById("gpEmpty");
  var detailsPanel = document.getElementById("gpDetails");
  var matrix = document.getElementById("buttonMatrix");
  if (!matrix) return;

  var STANDARD = {
    0: { short: "A", name: "A / Cross" },
    1: { short: "B", name: "B / Circle" },
    2: { short: "X", name: "X / Square" },
    3: { short: "Y", name: "Y / Triangle" },
    4: { short: "LB", name: "Left bumper" },
    5: { short: "RB", name: "Right bumper" },
    6: { short: "LT", name: "Left trigger" },
    7: { short: "RT", name: "Right trigger" },
    8: { short: "SEL", name: "Select / Share" },
    9: { short: "STA", name: "Start / Options" },
    10: { short: "L3", name: "Left stick click" },
    11: { short: "R3", name: "Right stick click" },
    12: { short: "↑", name: "D-pad up" },
    13: { short: "↓", name: "D-pad down" },
    14: { short: "←", name: "D-pad left" },
    15: { short: "→", name: "D-pad right" },
    16: { short: "HOME", name: "Guide / Home" }
  };

  var buttonRefs = [];
  var axisRefs = [];
  var renderedKey = "";
  var renderedButtonCount = -1;
  var renderedAxisCount = -1;
  var prevPressed = {};
  var knownPads = new Set();
  var lastAxisLog = 0;
  var lastTriggerLog = 0;
  var lastRangeSave = 0;
  var driftTimer = null;
  var driftBusy = false;
  var lastCoverageValue = -1;
  var connectionSignature = "";
  var tabsSignature = "";
  var driftSignature = "";

  function padKey(pad) { return pad.id + "::" + pad.index; }

  function activePad() {
    var pads = KT.gamepads();
    if (!pads.length) return null;
    var selected = state.gamepad.selectedIndex;
    var match = pads.find(function (pad) { return pad.index === selected; });
    if (!match) {
      match = pads[0];
      state.gamepad.selectedIndex = match.index;
    }
    return match;
  }

  function standardMap(pad) {
    return pad.mapping === "standard";
  }

  function buttonLabel(pad, index) {
    if (standardMap(pad) && STANDARD[index]) return STANDARD[index];
    return { short: "B" + index, name: "Button " + index };
  }

  function setText(selector, text) {
    document.querySelectorAll(selector).forEach(function (el) { el.textContent = text; });
  }

  function setStatus(text, variant) {
    document.querySelectorAll("[data-controller-status]").forEach(function (badge) {
      badge.classList.remove("is-ready", "is-ok", "is-testing", "is-warn", "is-off", "is-live");
      badge.classList.add("is-" + variant);
      var node = Array.from(badge.childNodes).find(function (n) { return n.nodeType === 3 && n.textContent.trim(); });
      if (node) node.nodeValue = text;
    });
  }

  function renderTabs(pads) {
    var tabs = document.getElementById("controllerTabs");
    if (!tabs) return;
    var signature = pads.map(function (pad) { return pad.index + ":" + pad.id; }).join("|") + "::" + state.gamepad.selectedIndex;
    if (signature === tabsSignature) return;
    tabsSignature = signature;
    tabs.innerHTML = "";
    pads.forEach(function (pad) {
      var button = document.createElement("button");
      button.type = "button";
      button.className = "controller-tab" + (pad.index === state.gamepad.selectedIndex ? " is-active" : "");
      button.dataset.controllerIndex = String(pad.index);
      button.setAttribute("aria-pressed", pad.index === state.gamepad.selectedIndex ? "true" : "false");
      var dot = document.createElement("span");
      dot.className = "status-dot";
      var label = document.createElement("span");
      label.textContent = "Pad " + pad.index;
      button.appendChild(dot);
      button.appendChild(label);
      button.addEventListener("click", function () {
        state.gamepad.selectedIndex = pad.index;
        KT.save();
        renderedKey = "";
        render();
      });
      tabs.appendChild(button);
    });
  }

  function renderConnection(pad) {
    if (!emptyPanel || !detailsPanel) return;
    var signature = pad
      ? [pad.id, pad.index, pad.buttons.length, pad.axes.length, pad.mapping, state.gamepad.selectedIndex].join("::")
      : "none";
    if (signature === connectionSignature) return;
    connectionSignature = signature;
    emptyPanel.hidden = Boolean(pad);
    detailsPanel.hidden = !pad;
    document.querySelectorAll("[data-gp-live]").forEach(function (el) { el.hidden = !pad; });
    if (!pad) {
      setStatus("Waiting for controller", "off");
      document.querySelectorAll("[data-standard-visual]").forEach(function (el) { el.hidden = false; });
      var generic = document.getElementById("genericVisual");
      if (generic) generic.hidden = true;
      return;
    }
    setStatus("Controller connected", "ok");
    setText("[data-gp='name']", pad.id || "Unnamed controller");
    setText("[data-gp='id']", (pad.mapping || "unknown") + " · index " + pad.index);
    setText("[data-gp='index']", String(pad.index));
    setText("[data-gp='buttons']", String(pad.buttons.length));
    setText("[data-gp='axes']", String(pad.axes.length));
    setText("[data-gp='mapping']", pad.mapping || "unknown");
    setText("[data-gp='timestamp']", pad.timestamp ? Math.round(pad.timestamp) + " ms" : "—");
    setText("[data-gp-stream]", "live · " + pad.buttons.length + " buttons / " + pad.axes.length + " axes");

    var standard = standardMap(pad);
    document.querySelectorAll("[data-standard-visual]").forEach(function (el) { el.hidden = !standard; });
    var generic = document.getElementById("genericVisual");
    if (generic) generic.hidden = standard;
    renderTabs(KT.gamepads());
  }

  function buildMatrix(pad) {
    matrix.innerHTML = "";
    buttonRefs = [];
    if (!pad || !pad.buttons.length) {
      var empty = document.createElement("span");
      empty.className = "matrix-empty";
      empty.textContent = "Connect a controller to populate the button map.";
      matrix.appendChild(empty);
      return;
    }
    pad.buttons.forEach(function (button, index) {
      var info = buttonLabel(pad, index);
      var chip = document.createElement("div");
      chip.className = "gp-button-chip";
      chip.dataset.buttonIndex = String(index);

      var top = document.createElement("div");
      top.className = "gp-button-chip-top";
      var indexEl = document.createElement("span");
      indexEl.className = "gp-button-index";
      indexEl.textContent = "#" + index;
      var label = document.createElement("strong");
      label.textContent = info.short;
      top.appendChild(indexEl);
      top.appendChild(label);

      var value = document.createElement("span");
      value.className = "gp-button-value";
      value.textContent = "0%";

      var bar = document.createElement("div");
      bar.className = "gp-button-bar";
      var fill = document.createElement("i");
      bar.appendChild(fill);

      chip.appendChild(top);
      chip.appendChild(bar);
      chip.appendChild(value);
      chip.title = info.name + " · button " + index;
      matrix.appendChild(chip);
      buttonRefs.push({ chip: chip, bar: fill, value: value, pressed: false, intValue: -1, tested: false });
    });
  }

  function buildAxes(pad) {
    var axisList = document.getElementById("axisList");
    if (!axisList) return;
    axisList.innerHTML = "";
    axisRefs = [];
    if (!pad || !pad.axes.length) {
      var empty = document.createElement("span");
      empty.className = "matrix-empty";
      empty.textContent = "Axis values appear when a controller is active.";
      axisList.appendChild(empty);
      return;
    }
    pad.axes.forEach(function (axis, index) {
      var row = document.createElement("div");
      row.className = "axis-row";
      var label = document.createElement("span");
      label.textContent = "Axis " + index;
      var track = document.createElement("div");
      track.className = "axis-track";
      var fill = document.createElement("span");
      fill.className = "axis-fill";
      track.appendChild(fill);
      var value = document.createElement("strong");
      value.textContent = axis.toFixed(3);
      row.appendChild(label);
      row.appendChild(track);
      row.appendChild(value);
      axisList.appendChild(row);
      axisRefs.push({ row: row, fill: fill, value: value, lastValue: null });
    });
  }

  function updateButtonMatrix(pad) {
    var testedForPad = state.gamepad.tested[padKey(pad)] || [];
    var changedTested = false;
    pad.buttons.forEach(function (button, index) {
      var ref = buttonRefs[index];
      if (!ref) return;
      var raw = button.value || (button.pressed ? 1 : 0);
      var intValue = button.pressed ? 100 : Math.round(raw * 100);
      if (intValue !== ref.intValue) {
        ref.intValue = intValue;
        ref.value.textContent = intValue > 0 ? intValue + "%" : "0%";
        ref.bar.style.width = intValue + "%";
      }
      var pressed = button.pressed || raw > 0.15;
      if (pressed !== ref.pressed) {
        ref.pressed = pressed;
        ref.chip.classList.toggle("is-pressed", pressed);
      }
      if (pressed && testedForPad.indexOf(index) === -1) {
        testedForPad.push(index);
        changedTested = true;
        KT.addEvent("gamepad", "Button down", buttonLabel(pad, index).name, "Button " + index + " · controller " + pad.index);
      }
      if (testedForPad.indexOf(index) !== -1 && !ref.tested) {
        ref.tested = true;
        ref.chip.classList.add("is-tested");
      }
      var wasPressed = Boolean(prevPressed[index]);
      if (wasPressed && !pressed) {
        KT.addEvent("gamepad", "Button up", buttonLabel(pad, index).name, "Button " + index + " · controller " + pad.index);
      }
      prevPressed[index] = pressed;
    });
    if (changedTested) {
      state.gamepad.tested[padKey(pad)] = testedForPad;
      KT.save();
    }
    var coverage = pad.buttons.length ? Math.round((testedForPad.filter(function (i) { return i < pad.buttons.length; }).length / pad.buttons.length) * 100) : 0;
    if (coverage !== lastCoverageValue) {
      lastCoverageValue = coverage;
      setText("[data-gp-coverage]", String(coverage));
      setText("[data-gp-tested]", String(testedForPad.length));
      document.querySelectorAll("[data-gp-coverage-bar]").forEach(function (el) { el.style.width = coverage + "%"; });
      var progress = document.querySelector(".gp-coverage-card .progress-track");
      if (progress) progress.setAttribute("aria-valuenow", String(coverage));
    }
    setText("[data-gp-total]", String(pad.buttons.length));
    setText("[data-gp-untested]", String(Math.max(0, pad.buttons.length - testedForPad.length)));
    setText("[data-gp-axis-count]", String(pad.axes.length));
    updateStandardVisual(pad, testedForPad);
  }

  function updateStandardVisual(pad, tested) {
    if (!standardMap(pad)) return;
    document.querySelectorAll("[data-gp-btn]").forEach(function (part) {
      var index = parseInt(part.dataset.gpBtn, 10);
      var button = pad.buttons[index];
      if (!button) {
        part.classList.remove("is-pressed", "is-tested");
        return;
      }
      var raw = button.value || (button.pressed ? 1 : 0);
      part.classList.toggle("is-pressed", button.pressed || raw > 0.15);
      part.classList.toggle("is-tested", tested.indexOf(index) !== -1);
      if (part.dataset.trigger) {
        var fill = part.querySelector(".gp-trigger-fill");
        if (fill) fill.setAttribute("opacity", String(Math.max(0.08, raw * 0.85)));
      }
    });

    // Standard visual sticks use axes 0/1 and 2/3.
    updateSvgStick("left", pad.axes[0] || 0, pad.axes[1] || 0);
    updateSvgStick("right", pad.axes[2] || 0, pad.axes[3] || 0);
  }

  function updateSvgStick(side, x, y) {
    var dot = document.querySelector("[data-stick-dot='" + side + "']");
    var group = document.querySelector("[data-gp-stick='" + side + "']");
    if (!dot) return;
    var base = side === "left" ? { x: 264, y: 186 } : { x: 456, y: 250 };
    dot.setAttribute("cx", String(base.x + x * 27));
    dot.setAttribute("cy", String(base.y + y * 27));
    if (group) group.classList.toggle("is-active", Math.hypot(x, y) > 0.12);
  }

  function updateAxes(pad) {
    pad.axes.forEach(function (axis, index) {
      var ref = axisRefs[index];
      if (!ref) return;
      var value = Math.max(-1, Math.min(1, axis));
      var rounded = Math.round(value * 1000) / 1000;
      if (rounded !== ref.lastValue) {
        ref.lastValue = rounded;
        ref.value.textContent = value.toFixed(3);
        var pct = Math.abs(value) * 50;
        ref.fill.style.left = (value < 0 ? 50 - pct : 50) + "%";
        ref.fill.style.width = pct + "%";
        ref.row.classList.toggle("is-active", Math.abs(value) > 0.08);
      }
    });
  }

  function updateStick(side, x, y, key) {
    var knob = document.querySelector("[data-stick-knob='" + side + "']");
    var pad = document.querySelector("#" + side + "StickPad");
    var group = document.querySelector("[data-stick-knob='" + side + "']");
    if (!knob || !pad) return;
    var radius = pad.clientWidth / 2 - 24;
    knob.style.transform = "translate(" + (x * radius) + "px," + (y * radius) + "px)";
    var magnitude = Math.min(1, Math.hypot(x, y));
    var deadzone = (state.gamepad.deadzone || 12) / 100;
    if (group) group.classList.toggle("is-active", magnitude > deadzone);

    setText("[data-axis-x='" + side + "']", x.toFixed(3));
    setText("[data-axis-y='" + side + "']", y.toFixed(3));
    setText("[data-axis-x-pct='" + side + "']", Math.round(x * 100) + "%");
    setText("[data-axis-y-pct='" + side + "']", Math.round(y * 100) + "%");
    setText("[data-axis-mag='" + side + "']", Math.round(magnitude * 100) + "%");

    var range = state.gamepad.range[key] || { left: 0, right: 0 };
    range[side] = Math.max(range[side] || 0, magnitude);
    state.gamepad.range[key] = range;
    setText("[data-axis-range='" + side + "']", range[side].toFixed(3));
    var centered = magnitude <= deadzone;
    setText("[data-stick-center='" + side + "']", centered ? "Centered" : "Active");
  }

  function axisTrigger(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return 0;
    // Some legacy mappings expose triggers as -1..1 axes; others as 0..1.
    if (value < -0.05) return Math.max(0, Math.min(1, (value + 1) / 2));
    return Math.max(0, Math.min(1, value));
  }

  function triggerValues(pad) {
    var left = 0;
    var right = 0;
    if (standardMap(pad)) {
      if (pad.buttons[6]) left = Math.max(left, pad.buttons[6].value || (pad.buttons[6].pressed ? 1 : 0));
      if (pad.buttons[7]) right = Math.max(right, pad.buttons[7].value || (pad.buttons[7].pressed ? 1 : 0));
    } else {
      if (pad.axes.length >= 5) left = Math.max(left, axisTrigger(pad.axes[4]));
      if (pad.axes.length >= 6) right = Math.max(right, axisTrigger(pad.axes[5]));
    }
    return { left: Math.max(0, Math.min(1, left)), right: Math.max(0, Math.min(1, right)) };
  }

  function updateTriggers(pad) {
    var triggers = triggerValues(pad);
    ["left", "right"].forEach(function (side) {
      var percent = Math.round(triggers[side] * 100);
      setText("[data-trigger-value='" + side + "']", percent + "%");
      document.querySelectorAll("[data-trigger-bar='" + side + "']").forEach(function (bar) {
        bar.style.width = percent + "%";
      });
      document.querySelectorAll("[data-trigger-meter='" + side + "']").forEach(function (meter) {
        meter.classList.toggle("is-active", percent > 5);
      });
    });
    document.querySelectorAll("[data-trigger-note]").forEach(function (note) {
      note.textContent = pad.buttons.length > 7
        ? "Live analog values from the browser mapping. Digital triggers report 0% or 100%."
        : "Analog trigger values are shown when the browser exposes them as axes or analog buttons.";
    });
    return triggers;
  }

  function logAxisActivity(pad) {
    var now = performance.now();
    if (now - lastAxisLog > 1500) {
      var l = Math.hypot(pad.axes[0] || 0, pad.axes[1] || 0);
      var r = Math.hypot(pad.axes[2] || 0, pad.axes[3] || 0);
      if (l > 0.35 || r > 0.35) {
        KT.addEvent("gamepad", "Axis activity", l > r ? "Left stick" : "Right stick",
          "L " + (pad.axes[0] || 0).toFixed(2) + "/" + (pad.axes[1] || 0).toFixed(2) +
          " · R " + (pad.axes[2] || 0).toFixed(2) + "/" + (pad.axes[3] || 0).toFixed(2));
        lastAxisLog = now;
      }
    }
    if (now - lastTriggerLog > 1500) {
      var t = triggerValues(pad);
      if (t.left > 0.35 || t.right > 0.35) {
        KT.addEvent("gamepad", "Trigger activity", t.left > t.right ? "Left trigger" : "Right trigger",
          "L " + Math.round(t.left * 100) + "% · R " + Math.round(t.right * 100) + "%");
        lastTriggerLog = now;
      }
    }
  }

  function updateCoverageUI(pad, tested) {
    var count = tested.filter(function (index) { return index < pad.buttons.length; }).length;
    setText("[data-gp-tested]", String(count));
    setText("[data-gp-untested]", String(Math.max(0, pad.buttons.length - count)));
    var coverage = pad.buttons.length ? Math.round((count / pad.buttons.length) * 100) : 0;
    setText("[data-gp-coverage]", String(coverage));
    document.querySelectorAll("[data-gp-coverage-bar]").forEach(function (el) { el.style.width = coverage + "%"; });
  }

  function updateDriftPanel(pad) {
    var key = pad ? padKey(pad) : "";
    var record = key ? state.gamepad.drift[key] : null;
    var status = document.querySelector("[data-drift-status]");
    var detail = document.querySelector("[data-drift-detail]");
    var needle = document.querySelector("[data-drift-needle]");
    if (!status || !detail) return;
    if (driftBusy) return;
    var signature = pad ? key + "::" + (record ? record.at : "none") : "none";
    if (signature === driftSignature) return;
    driftSignature = signature;
    if (!pad) {
      status.textContent = "Not sampled yet";
      detail.textContent = "No controller connected.";
      if (needle) needle.style.transform = "rotate(0deg)";
      document.querySelectorAll("[data-drift-result]").forEach(function (el) { el.classList.remove("is-good", "is-warn"); });
      return;
    }
    if (!record) {
      status.textContent = "Ready to observe";
      detail.textContent = "Release both sticks, then run a 3-second neutral sample.";
      if (needle) needle.style.transform = "rotate(0deg)";
      return;
    }
    var offset = record.offset || 0;
    var level = offset < 0.03 ? "Within a small neutral offset" : offset < 0.12 ? "Small neutral offset observed" : "Larger neutral offset observed";
    status.textContent = level;
    detail.textContent = "Left stick max " + (record.left * 100).toFixed(1) + "% · Right stick max " + (record.right * 100).toFixed(1) + "%. Indicative only — not a diagnosis.";
    if (needle) needle.style.transform = "rotate(" + Math.min(150, Math.round(offset * 900)) + "deg)";
    document.querySelectorAll("[data-drift-result]").forEach(function (el) {
      el.classList.toggle("is-good", offset < 0.12);
      el.classList.toggle("is-warn", offset >= 0.12);
    });
  }

  function updateRangeNote(pad) {
    var key = padKey(pad);
    var range = state.gamepad.range[key];
    if (!range) return;
    state.gamepad.rangeNote = "Observed page-session range — left " + (range.left || 0).toFixed(2) + ", right " + (range.right || 0).toFixed(2);
  }

  function render() {
    var pads = KT.gamepads();
    if (!pads.length) {
      renderConnection(null);
      if (renderedKey !== "") {
        matrix.innerHTML = '<span class="matrix-empty">Connect a controller to populate the button map.</span>';
        document.getElementById("axisList").innerHTML = '<span class="matrix-empty">Axis values appear when a controller is active.</span>';
        buttonRefs = [];
        axisRefs = [];
        prevPressed = {};
        setText("[data-gp-tested]", "0");
        setText("[data-gp-total]", "0");
        setText("[data-gp-coverage]", "0");
        setText("[data-gp-untested]", "0");
        setText("[data-trigger-value='left']", "0%");
        setText("[data-trigger-value='right']", "0%");
        document.querySelectorAll("[data-trigger-bar]").forEach(function (bar) { bar.style.width = "0%"; });
        document.querySelectorAll("[data-stick-knob]").forEach(function (knob) { knob.style.transform = "translate(0px,0px)"; });
        ["left", "right"].forEach(function (side) {
          setText("[data-axis-x='" + side + "']", "0.000");
          setText("[data-axis-y='" + side + "']", "0.000");
          setText("[data-axis-mag='" + side + "']", "0%");
          setText("[data-axis-range='" + side + "']", "0.000");
        });
        renderedKey = "";
        renderedButtonCount = -1;
        renderedAxisCount = -1;
        updateDriftPanel(null);
        setText("[data-gp-stream]", "waiting for input");
      }
      return;
    }

    var pad = activePad();
    if (!pad) return;
    var key = padKey(pad);
    renderConnection(pad);
    updateDriftPanel(pad);

    if (renderedKey !== key || renderedButtonCount !== pad.buttons.length) {
      buildMatrix(pad);
      renderedKey = key;
      renderedButtonCount = pad.buttons.length;
      renderedAxisCount = -1;
    }
    if (renderedAxisCount !== pad.axes.length) {
      buildAxes(pad);
      renderedAxisCount = pad.axes.length;
    }

    var tested = state.gamepad.tested[key] || [];
    if (!state.gamepad.tested[key]) state.gamepad.tested[key] = tested;
    updateButtonMatrix(pad);
    updateAxes(pad);
    updateStick("left", pad.axes[0] || 0, pad.axes[1] || 0, key);
    updateStick("right", pad.axes[2] || 0, pad.axes[3] || 0, key);
    updateTriggers(pad);
    logAxisActivity(pad);
    updateCoverageUI(pad, state.gamepad.tested[key]);
    updateRangeNote(pad);
    if (performance.now() - lastRangeSave > 1200) {
      lastRangeSave = performance.now();
      KT.save();
    }
  }

  function poll() {
    if (hasApi) {
      try { render(); } catch (error) { /* A controller can disappear mid-frame. */ }
    }
    requestAnimationFrame(poll);
  }

  function startDriftSample() {
    if (driftBusy) return;
    var pad = activePad();
    var button = document.querySelector("[data-drift-start]");
    var status = document.querySelector("[data-drift-status]");
    var detail = document.querySelector("[data-drift-detail]");
    if (!pad) {
      KT.toast("Connect a controller before sampling stick drift.", "warn");
      return;
    }
    driftBusy = true;
    if (button) button.disabled = true;
    if (status) status.textContent = "Sampling neutral position…";
    var samples = [];
    var start = performance.now();
    var key = padKey(pad);
    driftTimer = setInterval(function () {
      var current = KT.gamepads().find(function (item) { return item.index === pad.index; });
      if (!current) {
        clearInterval(driftTimer);
        driftTimer = null;
        driftBusy = false;
        if (button) button.disabled = false;
        if (status) status.textContent = "Controller disconnected";
        if (detail) detail.textContent = "Reconnect the controller and run the observation again.";
        return;
      }
      var l = Math.hypot(current.axes[0] || 0, current.axes[1] || 0);
      var r = Math.hypot(current.axes[2] || 0, current.axes[3] || 0);
      samples.push({ left: l, right: r });
      var elapsed = (performance.now() - start) / 1000;
      if (detail) detail.textContent = "Collecting " + elapsed.toFixed(1) + " / 3.0 s · keep both sticks untouched.";
      if (performance.now() - start >= 3000) {
        clearInterval(driftTimer);
        driftTimer = null;
        driftBusy = false;
        if (button) button.disabled = false;
        var maxLeft = samples.reduce(function (max, item) { return Math.max(max, item.left); }, 0);
        var maxRight = samples.reduce(function (max, item) { return Math.max(max, item.right); }, 0);
        var offset = Math.max(maxLeft, maxRight);
        var note = "Neutral sample over 3 seconds: maximum observed offset " + (offset * 100).toFixed(1) +
          "% (left " + (maxLeft * 100).toFixed(1) + "%, right " + (maxRight * 100).toFixed(1) + "%). Indicative only; calibration, deadzone and polling affect readings.";
        state.gamepad.drift[key] = {
          offset: offset, left: maxLeft, right: maxRight,
          at: new Date().toISOString(), note: note
        };
        KT.save(true);
        KT.addEvent("gamepad", "Drift observation", "Neutral sticks", note.slice(0, 180));
        updateDriftPanel(pad);
        var level = offset < 0.03 ? "within a small neutral offset" : offset < 0.12 ? "a small neutral offset" : "a larger neutral offset";
        if (status) status.textContent = level.charAt(0).toUpperCase() + level.slice(1);
        if (detail) detail.textContent = "Left max " + (maxLeft * 100).toFixed(1) + "% · Right max " + (maxRight * 100).toFixed(1) + "%. Indicative observation only — not a hardware diagnosis.";
      }
    }, 40);
  }

  function updateDeadzone(value) {
    var percent = Math.max(0, Math.min(40, Number(value) || 0));
    state.gamepad.deadzone = percent;
    setText("[data-deadzone-value]", percent + "%");
    document.querySelectorAll("[data-deadzone]").forEach(function (el) {
      var size = Math.max(4, percent * 1.35) + "%";
      el.style.width = size;
      el.style.height = size;
    });
    KT.save();
  }

  function resetGamepad() {
    var selected = state.gamepad.selectedIndex;
    state.gamepad = {
      tested: {}, selectedIndex: selected, deadzone: state.gamepad.deadzone || 12, drift: {}, range: {}
    };
    buttonRefs.forEach(function (ref) {
      ref.chip.classList.remove("is-tested", "is-pressed");
      ref.tested = false;
      ref.pressed = false;
    });
    document.querySelectorAll("[data-gp-btn]").forEach(function (part) { part.classList.remove("is-tested", "is-pressed"); });
    setText("[data-gp-tested]", "0");
    setText("[data-gp-coverage]", "0");
    document.querySelectorAll("[data-gp-coverage-bar]").forEach(function (el) { el.style.width = "0%"; });
    document.querySelectorAll("[data-stick-knob]").forEach(function (knob) { knob.style.transform = "translate(0px,0px)"; });
    ["left", "right"].forEach(function (side) {
      setText("[data-axis-range='" + side + "']", "0.000");
      setText("[data-axis-mag='" + side + "']", "0%");
    });
    updateDriftPanel(activePad());
    KT.save(true);
    KT.addEvent("session", "Controller reset", "All controllers", "Button coverage, ranges and drift observations cleared");
    KT.toast("Controller test reset.", "success");
  }

  document.addEventListener("DOMContentLoaded", function () {
    if (!hasApi) {
      setStatus("Gamepad API unavailable", "warn");
      if (emptyPanel) {
        var copy = emptyPanel.querySelector(".controller-empty-copy");
        if (copy) {
          var heading = copy.querySelector("h3");
          var text = copy.querySelector("p");
          if (heading) heading.textContent = "This browser does not expose the Gamepad API";
          if (text) text.textContent = "Try a current version of Chrome, Edge or Firefox on desktop. Controller testing is not available in this browser.";
        }
      }
    }
    state.gamepad.tested = state.gamepad.tested || {};
    state.gamepad.range = state.gamepad.range || {};
    state.gamepad.drift = state.gamepad.drift || {};
    updateDeadzone(state.gamepad.deadzone || 12);
    var slider = document.querySelector("[data-deadzone-slider]");
    if (slider) {
      slider.value = String(state.gamepad.deadzone || 12);
      slider.addEventListener("input", function () { updateDeadzone(slider.value); });
    }
    document.querySelectorAll("[data-drift-start]").forEach(function (button) {
      button.addEventListener("click", startDriftSample);
    });
    document.querySelectorAll("[data-poll-gamepads]").forEach(function (button) {
      button.addEventListener("click", function () {
        var pads = KT.gamepads();
        KT.updateGamepadHeader();
        render();
        KT.toast(pads.length ? pads.length + " controller(s) detected." : "No controller detected. Connect one and press a button.", pads.length ? "success" : "warn");
      });
    });

    var dialog = document.getElementById("resetGamepadDialog");
    var resetButton = document.querySelector("[data-reset='gamepad']");
    if (dialog && resetButton) {
      resetButton.addEventListener("click", function () { dialog.showModal(); });
      dialog.addEventListener("close", function () {
        if (dialog.returnValue === "confirm") resetGamepad();
      });
    }

    if (hasApi) {
      var initial = KT.gamepads();
      initial.forEach(function (pad) { knownPads.add(pad.index); });
      if (initial.length) {
        state.gamepad.selectedIndex = state.gamepad.selectedIndex != null ? state.gamepad.selectedIndex : initial[0].index;
        KT.addEvent("session", "Controller detected", initial[0].id, "Index " + initial[0].index + " · already connected");
      }
      requestAnimationFrame(poll);
    } else {
      updateDriftPanel(null);
    }
  });
})();
