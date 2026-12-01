/* Live input history page */
(function () {
  "use strict";

  var list = document.getElementById("eventList");
  if (!list) return;

  var state = KT.state;
  var filter = "all";
  var autoScroll = true;
  try {
    autoScroll = localStorage.getItem("techorigin.keytest.autoscroll") !== "0";
  } catch (error) {
    autoScroll = true;
  }

  function updatePauseUI() {
    var paused = KT.isPaused();
    var button = document.querySelector("[data-history-toggle-pause]");
    if (button) {
      button.querySelector("span").textContent = paused ? "Resume log" : "Pause log";
    }
    var badge = document.querySelector("[data-log-state]");
    if (badge) {
      badge.classList.remove("is-live", "is-off");
      badge.classList.add(paused ? "is-off" : "is-live");
      var text = Array.from(badge.childNodes).find(function (n) { return n.nodeType === 3 && n.textContent.trim(); });
      if (text) text.nodeValue = paused ? "Paused" : "Recording";
    }
  }

  function makeEmpty() {
    var empty = document.createElement("div");
    empty.className = "history-empty";
    var icon = document.createElement("span");
    icon.className = "empty-icon";
    icon.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M3 12h4l2.5-7 5 14 2.5-7H21"/></svg>';
    var strong = document.createElement("strong");
    strong.textContent = filter === "all" ? "No events recorded yet" : "No " + filter + " events yet";
    var p = document.createElement("p");
    p.textContent = filter === "all"
      ? "Start a keyboard, mouse or controller test. Browser-detectable activity will stream in here."
      : "Try another filter or perform an input with this device.";
    empty.appendChild(icon);
    empty.appendChild(strong);
    empty.appendChild(p);
    return empty;
  }

  function createRow(event) {
    var row = document.createElement("div");
    row.className = "event-row";
    row.dataset.device = event.device;

    var time = document.createElement("time");
    time.dateTime = new Date(event.t).toISOString();
    time.textContent = KT.formatEventTime(event.t);

    var device = document.createElement("span");
    device.className = "device-tag device-tag--" + event.device;
    device.textContent = event.device;

    var type = document.createElement("span");
    type.className = "event-type";
    type.textContent = event.type;

    var detail = document.createElement("div");
    detail.className = "event-detail";
    var strong = document.createElement("strong");
    strong.textContent = event.input || "—";
    var small = document.createElement("small");
    small.textContent = event.detail || "";
    detail.appendChild(strong);
    detail.appendChild(small);

    row.appendChild(time);
    row.appendChild(device);
    row.appendChild(type);
    row.appendChild(detail);
    return row;
  }

  function updateSummary() {
    var all = KT.getEvents();
    var counts = { keyboard: 0, mouse: 0, gamepad: 0, session: 0 };
    all.forEach(function (event) {
      if (Object.prototype.hasOwnProperty.call(counts, event.device)) counts[event.device] += 1;
    });
    Object.keys(counts).forEach(function (key) {
      document.querySelectorAll("[data-summary='" + key + "']").forEach(function (el) {
        el.textContent = String(counts[key]);
      });
    });
  }

  function updateCount(visibleCount) {
    document.querySelectorAll("[data-event-count]").forEach(function (el) { el.textContent = String(visibleCount); });
    document.querySelectorAll("[data-history-updated]").forEach(function (el) {
      el.textContent = "updated " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
    });
  }

  function scrollToBottom() {
    if (autoScroll) list.scrollTop = list.scrollHeight;
  }

  function render() {
    var events = KT.getEvents().filter(function (event) {
      return filter === "all" || event.device === filter;
    });
    list.innerHTML = "";
    if (!events.length) {
      list.appendChild(makeEmpty());
    } else {
      var fragment = document.createDocumentFragment();
      events.forEach(function (event) { fragment.appendChild(createRow(event)); });
      list.appendChild(fragment);
    }
    updateCount(events.length);
    updateSummary();
    updatePauseUI();
    requestAnimationFrame(scrollToBottom);
  }

  function appendEvent(event) {
    if (filter !== "all" && event.device !== filter) return;
    var empty = list.querySelector(".history-empty");
    if (empty) empty.remove();
    list.appendChild(createRow(event));
    updateCount(list.querySelectorAll(".event-row").length);
    updateSummary();
    requestAnimationFrame(scrollToBottom);
  }

  document.addEventListener("DOMContentLoaded", function () {
    render();

    document.querySelectorAll("[data-filter]").forEach(function (button) {
      button.addEventListener("click", function () {
        filter = button.dataset.filter;
        document.querySelectorAll("[data-filter]").forEach(function (other) {
          var active = other === button;
          other.classList.toggle("is-active", active);
          other.setAttribute("aria-pressed", active ? "true" : "false");
        });
        render();
      });
    });

    var pauseButton = document.querySelector("[data-history-toggle-pause]");
    if (pauseButton) {
      pauseButton.addEventListener("click", function () {
        KT.setPaused(!KT.isPaused());
        updatePauseUI();
        KT.toast(KT.isPaused() ? "Live log paused." : "Live log resumed.", "info");
      });
    }

    var autoToggle = document.querySelector("[data-autoscroll]");
    if (autoToggle) {
      autoToggle.checked = autoScroll;
      autoToggle.addEventListener("change", function () {
        autoScroll = autoToggle.checked;
        try { localStorage.setItem("techorigin.keytest.autoscroll", autoScroll ? "1" : "0"); } catch (error) { /* noop */ }
        if (autoScroll) scrollToBottom();
      });
    }

    window.addEventListener("kt:event", function (event) {
      appendEvent(event.detail);
    });
    window.addEventListener("kt:events-cleared", render);
    window.addEventListener("kt:pause", updatePauseUI);
    window.addEventListener("kt:section-reset", render);
    window.addEventListener("kt:session-reset", render);
    window.addEventListener("storage", function (event) {
      if (!event.key || event.key.indexOf("techorigin.keytest") === 0) render();
    });

    var clearDialog = document.getElementById("clearHistoryDialog");
    var clearButton = document.querySelector("[data-history-clear]");
    if (clearDialog && clearButton) {
      clearButton.addEventListener("click", function () { clearDialog.showModal(); });
      clearDialog.addEventListener("close", function () {
        if (clearDialog.returnValue === "confirm") {
          KT.clearEvents();
          KT.toast("Event history cleared.", "success");
        }
      });
    }
  });
})();
