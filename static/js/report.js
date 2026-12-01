/* Test report preview and PDF download */
(function () {
  "use strict";

  var preview = document.getElementById("reportPreview");
  if (!preview) return;

  var state = KT.state;
  var observations = document.querySelector("[data-observations]");
  var includeEventsToggle = document.querySelector("[data-include-events]");
  var downloadButton = document.querySelector("[data-report-download]");
  var progress = document.querySelector("[data-report-progress]");
  var saveTimer = null;
  var includeEvents = true;
  var lastPadSignature = "";

  try {
    includeEvents = localStorage.getItem("techorigin.keytest.report.events") !== "0";
  } catch (error) {
    includeEvents = true;
  }

  var KEY_LABELS = {
    Escape: "Escape", Backspace: "Backspace", Tab: "Tab", CapsLock: "Caps Lock",
    Enter: "Enter", Space: "Space", ShiftLeft: "Left Shift", ShiftRight: "Right Shift",
    ControlLeft: "Left Ctrl", ControlRight: "Right Ctrl", AltLeft: "Left Alt", AltRight: "Right Alt",
    MetaLeft: "Left Windows / Meta", MetaRight: "Right Windows / Meta", ContextMenu: "Menu",
    PrintScreen: "Print Screen", ScrollLock: "Scroll Lock", Pause: "Pause",
    Insert: "Insert", Delete: "Delete", Home: "Home", End: "End", PageUp: "Page Up", PageDown: "Page Down",
    ArrowUp: "Arrow Up", ArrowDown: "Arrow Down", ArrowLeft: "Arrow Left", ArrowRight: "Arrow Right",
    Backquote: "Backquote", Minus: "Minus", Equal: "Equal", BracketLeft: "Bracket Left",
    BracketRight: "Bracket Right", Backslash: "Backslash", Semicolon: "Semicolon", Quote: "Quote",
    Comma: "Comma", Period: "Period", Slash: "Slash", NumLock: "Num Lock",
    NumpadDivide: "Numpad Divide", NumpadMultiply: "Numpad Multiply", NumpadSubtract: "Numpad Subtract",
    NumpadAdd: "Numpad Add", NumpadEnter: "Numpad Enter", NumpadDecimal: "Numpad Decimal"
  };

  var MOUSE_LABELS = { left: "Left", right: "Right", middle: "Middle", back: "Back (side 1)", forward: "Forward (side 2)" };

  var STANDARD = {
    0: "A / Cross", 1: "B / Circle", 2: "X / Square", 3: "Y / Triangle",
    4: "Left bumper", 5: "Right bumper", 6: "Left trigger", 7: "Right trigger",
    8: "Select / Share", 9: "Start / Options", 10: "Left stick click", 11: "Right stick click",
    12: "D-pad up", 13: "D-pad down", 14: "D-pad left", 15: "D-pad right", 16: "Guide / Home"
  };

  function keyLabel(code) {
    if (KEY_LABELS[code]) return KEY_LABELS[code];
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit\d$/.test(code)) return code.slice(5);
    if (/^Numpad\d$/.test(code)) return "Numpad " + code.slice(6);
    if (/^F\d{1,2}$/.test(code)) return code;
    return code || "Unknown";
  }

  function buttonName(pad, index) {
    if (pad.mapping === "standard" && STANDARD[index]) return STANDARD[index];
    return "Button " + index;
  }

  function axisTrigger(value) {
    if (typeof value !== "number" || !Number.isFinite(value)) return 0;
    if (value < -0.05) return Math.max(0, Math.min(1, (value + 1) / 2));
    return Math.max(0, Math.min(1, value));
  }

  function triggerValues(pad) {
    var left = 0;
    var right = 0;
    if (pad.mapping === "standard") {
      if (pad.buttons[6]) left = pad.buttons[6].value || (pad.buttons[6].pressed ? 1 : 0);
      if (pad.buttons[7]) right = pad.buttons[7].value || (pad.buttons[7].pressed ? 1 : 0);
    } else {
      if (pad.axes.length >= 5) left = axisTrigger(pad.axes[4]);
      if (pad.axes.length >= 6) right = axisTrigger(pad.axes[5]);
    }
    return { left: Math.max(0, Math.min(1, left)), right: Math.max(0, Math.min(1, right)) };
  }

  function controllerEntries() {
    return KT.gamepads().map(function (pad) {
      var key = pad.id + "::" + pad.index;
      var tested = (state.gamepad.tested[key] || []).filter(function (index) { return index < pad.buttons.length; });
      var testedLabels = tested.map(function (index) { return buttonName(pad, index); });
      var untestedLabels = [];
      for (var i = 0; i < pad.buttons.length; i++) {
        if (tested.indexOf(i) === -1) untestedLabels.push(buttonName(pad, i));
      }
      var range = state.gamepad.range[key];
      var drift = state.gamepad.drift[key];
      var triggers = triggerValues(pad);
      return {
        key: key,
        name: pad.id || "Unnamed controller",
        index: pad.index,
        buttons: pad.buttons.length,
        axes: pad.axes.length,
        mapping: pad.mapping || "unknown",
        connected: true,
        testedCount: tested.length,
        coverage: pad.buttons.length ? Math.round((tested.length / pad.buttons.length) * 100) : 0,
        testedButtons: testedLabels,
        untestedButtons: untestedLabels,
        axesValues: pad.axes.map(function (value, index) { return { label: "Axis " + index, value: Number(value.toFixed ? value.toFixed(3) : value) }; }),
        triggers: [
          { label: "Left trigger", percent: Math.round(triggers.left * 100) },
          { label: "Right trigger", percent: Math.round(triggers.right * 100) }
        ],
        driftNote: drift ? drift.note : "",
        rangeNote: range ? "Observed page-session range — left " + (range.left || 0).toFixed(2) + ", right " + (range.right || 0).toFixed(2) : "",
        deadzone: state.gamepad.deadzone || 12
      };
    });
  }

  function clear(el) { while (el && el.firstChild) el.removeChild(el.firstChild); }

  function setText(selector, value) {
    document.querySelectorAll(selector).forEach(function (el) { el.textContent = value; });
  }

  function addRow(tbody, label, value) {
    var tr = document.createElement("tr");
    var th = document.createElement("td");
    th.textContent = label;
    var td = document.createElement("td");
    td.textContent = value;
    tr.appendChild(th);
    tr.appendChild(td);
    tbody.appendChild(tr);
  }

  function addStat(container, label, value) {
    var div = document.createElement("div");
    div.className = "paper-stat";
    var span = document.createElement("span");
    span.textContent = label;
    var strong = document.createElement("strong");
    strong.textContent = String(value);
    div.appendChild(span);
    div.appendChild(strong);
    container.appendChild(div);
  }

  function addChips(container, items, emptyText, muted) {
    clear(container);
    if (!items.length) {
      var empty = document.createElement("span");
      empty.className = "paper-empty";
      empty.textContent = emptyText;
      container.appendChild(empty);
      return;
    }
    items.forEach(function (item) {
      var chip = document.createElement("span");
      chip.className = "key-chip" + (muted ? " key-chip--muted" : "");
      chip.textContent = item;
      container.appendChild(chip);
    });
  }

  function buildPayload() {
    var kbd = state.keyboard;
    var mouse = state.mouse;
    var info = KT.browserInfo();
    var total = kbd.totalKeys || 104;
    var testedCount = typeof kbd.testedCount === "number" ? Math.min(kbd.testedCount, total) : Math.min((kbd.tested || []).length, total);
    var controllers = controllerEntries();
    var generated = new Date();
    var duration = Math.max(0, Math.floor((generated.getTime() - new Date(state.startedAt).getTime()) / 1000));
    return {
      session: {
        startedAt: state.startedAt,
        durationSeconds: duration,
        browser: info.browser,
        os: info.os,
        language: info.language,
        screen: info.screen,
        viewport: info.viewport
      },
      keyboard: {
        layout: (kbd.layout || "full").toUpperCase(),
        totalKeys: total,
        testedCount: testedCount,
        coverage: total ? Math.round((testedCount / total) * 100) : 0,
        presses: kbd.presses || 0,
        lastKey: kbd.lastKey || "None",
        lastCode: kbd.lastCode || "",
        maxSimultaneous: kbd.maxSimultaneous || 0,
        repeats: kbd.repeats || 0,
        testedKeys: (kbd.tested || []).map(keyLabel),
        untestedKeys: kbd.untested || [],
        modifierTested: (kbd.modifierTested || []).map(keyLabel)
      },
      mouse: {
        clicks: mouse.totalClicks || 0,
        left: mouse.clicks.left || 0,
        right: mouse.clicks.right || 0,
        middle: mouse.clicks.middle || 0,
        side: (mouse.clicks.back || 0) + (mouse.clicks.forward || 0),
        doubleClicks: mouse.doubleClicks || 0,
        scrollUp: mouse.scrollUp || 0,
        scrollDown: mouse.scrollDown || 0,
        scrollLeft: mouse.scrollLeft || 0,
        scrollRight: mouse.scrollRight || 0,
        distancePx: Math.round(mouse.distance || 0),
        movementEvents: mouse.moves || 0,
        testedButtons: (mouse.tested || []).map(function (button) { return MOUSE_LABELS[button] || button; })
      },
      gamepad: { connected: controllers.length > 0, controllers: controllers },
      observations: observations ? observations.value.slice(0, 2000) : state.observations || "",
      events: includeEvents ? KT.getEvents().slice(-20).map(function (event) {
        return {
          time: KT.formatEventTime(event.t),
          device: event.device,
          type: event.type,
          input: event.input,
          detail: event.detail
        };
      }) : []
    };
  }

  function renderPreview() {
    var data = buildPayload();
    var kbd = data.keyboard;
    var mouse = data.mouse;
    var controllers = data.gamepad.controllers;
    var now = new Date();
    var info = KT.browserInfo();

    setText("[data-report-generated]", now.toLocaleString([], { dateStyle: "medium", timeStyle: "short" }));
    setText("[data-report-summary='keyboard']", kbd.coverage + "%");
    setText("[data-report-summary='mouse']", String(mouse.clicks));
    setText("[data-report-summary='gamepad']", String(controllers.length));
    setText("[data-report-summary='duration']", KT.formatClock(data.session.durationSeconds));

    var sessionTable = document.querySelector("[data-report-session]");
    clear(sessionTable);
    addRow(sessionTable, "Session started", state.startedAt ? new Date(state.startedAt).toLocaleString() : "Not available");
    addRow(sessionTable, "Session duration", KT.formatClock(data.session.durationSeconds));
    addRow(sessionTable, "Browser", info.browser);
    addRow(sessionTable, "Operating system", info.os);
    addRow(sessionTable, "Language", info.language);
    addRow(sessionTable, "Screen / viewport", info.screen + " / " + info.viewport);

    var kbdStats = document.querySelector("[data-report-keyboard-stats]");
    clear(kbdStats);
    addStat(kbdStats, "Tested", kbd.testedCount);
    addStat(kbdStats, "Not tested", Math.max(0, kbd.totalKeys - kbd.testedCount));
    addStat(kbdStats, "Coverage", kbd.coverage + "%");
    addStat(kbdStats, "Presses", kbd.presses);

    var kbdTable = document.querySelector("[data-report-keyboard-table]");
    clear(kbdTable);
    addRow(kbdTable, "Active layout", kbd.layout + " · " + kbd.totalKeys + " keys");
    addRow(kbdTable, "Keys detected", kbd.testedCount + " of " + kbd.totalKeys);
    addRow(kbdTable, "Last detected key", kbd.lastCode ? kbd.lastKey + " (" + kbd.lastCode + ")" : "None");
    addRow(kbdTable, "Max simultaneous keys", String(kbd.maxSimultaneous));
    addRow(kbdTable, "Repeated key events", String(kbd.repeats));
    addRow(kbdTable, "Modifiers detected", kbd.modifierTested.length ? kbd.modifierTested.join(" · ") : "None detected");

    addChips(document.querySelector("[data-report-tested-keys]"), kbd.testedKeys,
      kbd.testedCount ? "No keys detected during the test." : "No keyboard test has been recorded in this session.", false);
    addChips(document.querySelector("[data-report-untested-keys]"), kbd.untestedKeys,
      kbd.testedCount ? "All visible keys were detected." : "Open the keyboard test to populate this list.", true);
    setText("[data-report-layout-note]",
      "Coverage is calculated against the currently selected " + kbd.layout + " layout. The detected-key list includes every physical key observed in this session, even if the layout changed.");

    var mouseStats = document.querySelector("[data-report-mouse-stats]");
    clear(mouseStats);
    addStat(mouseStats, "Clicks", mouse.clicks);
    addStat(mouseStats, "Double-clicks", mouse.doubleClicks);
    addStat(mouseStats, "Scroll events", mouse.scrollUp + mouse.scrollDown + mouse.scrollLeft + mouse.scrollRight);
    addStat(mouseStats, "Distance", mouse.distancePx.toLocaleString() + " px");

    var mouseTable = document.querySelector("[data-report-mouse-table]");
    clear(mouseTable);
    addRow(mouseTable, "Left / right / middle", mouse.left + " / " + mouse.right + " / " + mouse.middle);
    addRow(mouseTable, "Side-button clicks", String(mouse.side));
    addRow(mouseTable, "Scroll activity", "Up " + mouse.scrollUp + " · Down " + mouse.scrollDown + " · Left " + mouse.scrollLeft + " · Right " + mouse.scrollRight);
    addRow(mouseTable, "Movement events", mouse.movementEvents.toLocaleString());
    addRow(mouseTable, "Estimated distance", mouse.distancePx.toLocaleString() + " px (approx. " + (mouse.distancePx * 2.54 / 96).toFixed(1) + " cm at 96 DPI)");
    addRow(mouseTable, "Detected buttons", mouse.testedButtons.length ? mouse.testedButtons.join(" · ") : "None detected");

    addChips(document.querySelector("[data-report-mouse-buttons]"), mouse.testedButtons,
      mouse.clicks ? "No mouse buttons were detected." : "No mouse test has been recorded in this session.", false);

    var controllerHost = document.querySelector("[data-report-controllers]");
    clear(controllerHost);
    if (!controllers.length) {
      var empty = document.createElement("div");
      empty.className = "paper-empty";
      empty.textContent = "No controller was detected by the Gamepad API when this report was generated. Press a button after connecting a controller, then refresh the preview.";
      controllerHost.appendChild(empty);
    } else {
      controllers.forEach(function (controller, index) {
        var card = document.createElement("div");
        card.className = "paper-controller";
        var head = document.createElement("div");
        head.className = "paper-controller-head";
        var title = document.createElement("strong");
        title.textContent = "Controller " + (index + 1) + " · " + controller.name;
        var coverage = document.createElement("span");
        coverage.textContent = controller.coverage + "% button coverage";
        head.appendChild(title);
        head.appendChild(coverage);
        card.appendChild(head);

        var table = document.createElement("table");
        table.className = "paper-table";
        var tbody = document.createElement("tbody");
        addRow(tbody, "Index / mapping", controller.index + " · " + controller.mapping);
        addRow(tbody, "Connection", "Connected during report generation");
        addRow(tbody, "Buttons / axes", controller.buttons + " buttons · " + controller.axes + " axes");
        addRow(tbody, "Buttons detected", controller.testedCount + " of " + controller.buttons);
        addRow(tbody, "Detected buttons", controller.testedButtons.length ? controller.testedButtons.join(" · ") : "None detected during the test");
        addRow(tbody, "Not detected / untested", controller.untestedButtons.length ? controller.untestedButtons.join(" · ") : "All buttons were detected");
        addRow(tbody, "Axis readings", controller.axesValues.map(function (axis) { return axis.label + ": " + Number(axis.value).toFixed(3); }).join(" · "));
        addRow(tbody, "Trigger readings", controller.triggers.map(function (trigger) { return trigger.label + ": " + trigger.percent + "%"; }).join(" · "));
        addRow(tbody, "Deadzone overlay", controller.deadzone + "% visual reference");
        if (controller.rangeNote) addRow(tbody, "Range observation", controller.rangeNote);
        if (controller.driftNote) addRow(tbody, "Neutral observation", controller.driftNote);
        table.appendChild(tbody);
        card.appendChild(table);
        controllerHost.appendChild(card);
      });
    }

    var observationBox = document.querySelector("[data-report-observations]");
    if (observationBox) {
      observationBox.textContent = data.observations || "No additional observations were provided.";
    }

    var eventsSection = document.querySelector("[data-report-events-section]");
    if (eventsSection) eventsSection.hidden = !includeEvents;
    var eventsBody = document.querySelector("[data-report-events]");
    if (eventsBody) {
      clear(eventsBody);
      var events = data.events.slice().reverse();
      if (!events.length) {
        var tr = document.createElement("tr");
        var td = document.createElement("td");
        td.colSpan = 4;
        td.textContent = "No events were recorded during this session.";
        tr.appendChild(td);
        eventsBody.appendChild(tr);
      } else {
        events.forEach(function (event) {
          var row = document.createElement("tr");
          [event.time, event.device.charAt(0).toUpperCase() + event.device.slice(1), event.type, (event.input || "") + (event.detail ? " · " + event.detail : "")].forEach(function (value) {
            var cell = document.createElement("td");
            cell.textContent = value;
            row.appendChild(cell);
          });
          eventsBody.appendChild(row);
        });
      }
    }

    // Readiness sidebar
    setText("[data-readiness='keyboard']", kbd.testedCount ? kbd.coverage + "% detected" : "Not tested");
    setText("[data-readiness='mouse']", mouse.clicks ? mouse.clicks + " clicks" : "Not tested");
    setText("[data-readiness='gamepad']", controllers.length ? controllers.length + " connected" : "Not connected");
  }

  function downloadPdf() {
    if (!downloadButton || downloadButton.disabled) return;
    renderPreview();
    var payload = buildPayload();
    downloadButton.disabled = true;
    if (progress) progress.hidden = false;
    document.body.setAttribute("aria-busy", "true");

    fetch("/reports/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload)
    })
      .then(function (response) {
        if (!response.ok) {
          return response.json().catch(function () { return {}; }).then(function (body) {
            throw new Error(body.error || "The PDF could not be generated.");
          });
        }
        return response.blob();
      })
      .then(function (blob) {
        var url = URL.createObjectURL(blob);
        var anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = "techorigin-keytest-report-" + new Date().toISOString().slice(0, 10) + ".pdf";
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        KT.toast("PDF report downloaded.", "success");
      })
      .catch(function (error) {
        KT.toast(error.message || "The PDF could not be generated. Please try again.", "error");
      })
      .finally(function () {
        downloadButton.disabled = false;
        if (progress) progress.hidden = true;
        document.body.removeAttribute("aria-busy");
      });
  }

  document.addEventListener("DOMContentLoaded", function () {
    state.observations = state.observations || "";
    if (observations) {
      observations.value = state.observations;
      var updateCount = function () {
        document.querySelectorAll("[data-observation-count]").forEach(function (el) {
          el.textContent = String(observations.value.length);
        });
      };
      updateCount();
      observations.addEventListener("input", function () {
        updateCount();
        var box = document.querySelector("[data-report-observations]");
        if (box) box.textContent = observations.value || "No additional observations were provided.";
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(function () {
          state.observations = observations.value.slice(0, 2000);
          KT.save(true);
        }, 280);
      });
    }

    if (includeEventsToggle) {
      includeEventsToggle.checked = includeEvents;
      includeEventsToggle.addEventListener("change", function () {
        includeEvents = includeEventsToggle.checked;
        try { localStorage.setItem("techorigin.keytest.report.events", includeEvents ? "1" : "0"); } catch (error) { /* noop */ }
        renderPreview();
      });
    }

    var download = document.querySelector("[data-report-download]");
    if (download) download.addEventListener("click", downloadPdf);

    document.querySelectorAll("[data-report-print]").forEach(function (button) {
      button.addEventListener("click", function () {
        renderPreview();
        setTimeout(function () { window.print(); }, 60);
      });
    });

    document.querySelectorAll("[data-report-refresh]").forEach(function (button) {
      button.addEventListener("click", function () {
        renderPreview();
        KT.toast("Report preview refreshed.", "info");
      });
    });

    renderPreview();
    lastPadSignature = KT.gamepads().map(function (pad) { return pad.id + "::" + pad.index; }).join("|");
    setInterval(function () {
      if (document.visibilityState !== "visible") return;
      var signature = KT.gamepads().map(function (pad) { return pad.id + "::" + pad.index; }).join("|");
      if (signature !== lastPadSignature) {
        lastPadSignature = signature;
        renderPreview();
      }
    }, 2000);
  });
})();
