/* Mouse test module */
(function () {
  "use strict";

  var state = KT.state;
  var clickPad = document.getElementById("clickPad");
  var movementStage = document.getElementById("movementStage");
  var scrollZone = document.getElementById("scrollZone");
  if (!clickPad || !movementStage) return;

  var BUTTONS = {
    0: { key: "left", label: "Left" },
    1: { key: "middle", label: "Middle" },
    2: { key: "right", label: "Right" },
    3: { key: "back", label: "Back (side 1)" },
    4: { key: "forward", label: "Forward (side 2)" }
  };
  var active = new Map();
  var lastPress = new Map();
  var lastMoveLog = 0;
  var lastScrollLog = 0;
  var lastMovePoint = null;
  var trail = [];
  var drawQueued = false;
  var holdTimer = null;
  var doubleFlashTimer = null;

  function ensureState() {
    state.mouse.clicks = state.mouse.clicks || { left: 0, right: 0, middle: 0, back: 0, forward: 0 };
    state.mouse.tested = state.mouse.tested || [];
    state.mouse.scrollUp = state.mouse.scrollUp || 0;
    state.mouse.scrollDown = state.mouse.scrollDown || 0;
    state.mouse.scrollLeft = state.mouse.scrollLeft || 0;
    state.mouse.scrollRight = state.mouse.scrollRight || 0;
  }

  function updateStats() {
    var m = state.mouse;
    var side = (m.clicks.back || 0) + (m.clicks.forward || 0);
    var values = {
      clicks: m.totalClicks || 0,
      left: m.clicks.left || 0,
      right: m.clicks.right || 0,
      middle: m.clicks.middle || 0,
      side: side,
      doubleClicks: m.doubleClicks || 0,
      scrollUp: m.scrollUp || 0,
      scrollDown: m.scrollDown || 0,
      scrollHorizontal: (m.scrollLeft || 0) + (m.scrollRight || 0),
      scrollTotal: (m.scrollUp || 0) + (m.scrollDown || 0) + (m.scrollLeft || 0) + (m.scrollRight || 0),
      distance: (m.distance || 0).toLocaleString() + " px",
      distanceCm: ((m.distance || 0) * 2.54 / 96).toFixed(1) + " cm",
      moves: (m.moves || 0).toLocaleString(),
      maxXY: (m.maxX || 0) + " / " + (m.maxY || 0),
      hold: KT.formatDurationMs(m.lastHold || 0)
    };
    Object.keys(values).forEach(function (key) {
      document.querySelectorAll("[data-mouse-stat='" + key + "']").forEach(function (el) {
        el.textContent = values[key];
      });
    });

    var max = Math.max(values.left, values.right, values.middle, values.side, 1);
    document.querySelectorAll("[data-breakdown]").forEach(function (row) {
      var key = row.dataset.breakdown;
      var count = key === "side" ? values.side : values[key];
      var bar = row.querySelector(".breakdown-track span");
      if (bar) bar.style.width = Math.round((count / max) * 100) + "%";
    });

    document.querySelectorAll("[data-buttons-detected]").forEach(function (el) { el.textContent = String(m.tested.length); });
    document.querySelectorAll("[data-mouse-coverage-badge]").forEach(function (badge) {
      var textNode = Array.from(badge.childNodes).find(function (n) { return n.nodeType === 3 && n.textContent.trim(); });
      if (textNode) textNode.nodeValue = m.tested.length + " / 5";
      badge.classList.toggle("is-ready", m.tested.length === 5);
    });

    document.querySelectorAll("[data-button-status]").forEach(function (el) {
      var key = el.dataset.buttonStatus;
      var tested = m.tested.indexOf(key) !== -1;
      var isActive = active.size > 0 && Array.from(active.values()).some(function (item) { return item.button === key; });
      el.classList.toggle("is-tested", tested);
      el.classList.toggle("is-active", isActive);
      var small = el.querySelector("small");
      if (small) small.textContent = tested ? "Detected" : "Not tested";
    });

    document.querySelectorAll("[data-mouse-btn]").forEach(function (part) {
      var key = part.dataset.mouseBtn;
      var tested = m.tested.indexOf(key) !== -1;
      part.classList.toggle("is-tested", tested);
      part.classList.toggle("is-pressed", Array.from(active.values()).some(function (item) { return item.button === key; }));
    });

    var activeNames = Array.from(active.values()).map(function (item) { return item.label; });
    document.querySelectorAll("[data-active-button]").forEach(function (el) {
      el.textContent = activeNames.length ? activeNames.join(" + ") : "None";
    });
    document.querySelectorAll("[data-last-button]").forEach(function (el) {
      el.textContent = m.lastButton || "—";
    });
    updateHoldDisplay();
  }

  function updateHoldDisplay() {
    if (!active.size) return;
    var oldest = null;
    active.forEach(function (item) {
      if (!oldest || item.start < oldest.start) oldest = item;
    });
    var ms = oldest ? performance.now() - oldest.start : 0;
    document.querySelectorAll("[data-mouse-stat='hold']").forEach(function (el) {
      el.textContent = KT.formatDurationMs(ms);
    });
    document.querySelectorAll("[data-active-button]").forEach(function (el) {
      el.textContent = Array.from(active.values()).map(function (item) { return item.label; }).join(" + ");
    });
  }

  function ripple(zone, event, key) {
    var rect = zone.getBoundingClientRect();
    var dot = document.createElement("span");
    dot.className = "click-ripple click-ripple--" + key;
    dot.style.left = (event.clientX - rect.left) + "px";
    dot.style.top = (event.clientY - rect.top) + "px";
    clickPad.querySelector("[data-ripples]").appendChild(dot);
    setTimeout(function () { dot.remove(); }, 760);
  }

  function handleDown(event) {
    if (event.button > 4) return;
    var info = BUTTONS[event.button];
    if (!info) return;
    var zone = event.currentTarget;
    event.preventDefault();
    event.stopPropagation();

    var key = info.key;
    var now = performance.now();
    active.set(event.pointerId != null ? event.pointerId : "mouse", { button: key, label: info.label, start: now });
    state.mouse.totalClicks = (state.mouse.totalClicks || 0) + 1;
    state.mouse.clicks[key] = (state.mouse.clicks[key] || 0) + 1;
    state.mouse.lastButton = info.label;
    if (state.mouse.tested.indexOf(key) === -1) state.mouse.tested.push(key);

    var previous = lastPress.get(key);
    if (previous && now - previous < 400) {
      state.mouse.doubleClicks = (state.mouse.doubleClicks || 0) + 1;
      lastPress.delete(key);
      document.querySelectorAll("[data-double-flash]").forEach(function (el) { el.classList.add("is-flash"); });
      if (doubleFlashTimer) clearTimeout(doubleFlashTimer);
      doubleFlashTimer = setTimeout(function () {
        document.querySelectorAll("[data-double-flash]").forEach(function (el) { el.classList.remove("is-flash"); });
      }, 700);
    } else {
      lastPress.set(key, now);
    }

    if (zone === clickPad) {
      clickPad.classList.add("is-pressed");
      ripple(clickPad, event, key);
    }
    document.querySelectorAll(".js-mouse-zone").forEach(function (area) {
      if (area.contains(event.target)) area.classList.add("is-pressed");
    });

    updateStats();
    KT.save();
    KT.addEvent("mouse", "Button down", info.label, "Button " + event.button + " · " + KT.formatEventTime(now));
    if (!holdTimer) holdTimer = setInterval(updateHoldDisplay, 120);
  }

  function handleUp(event) {
    var pointerKey = event.pointerId != null ? event.pointerId : "mouse";
    var info = active.get(pointerKey);
    if (!info) {
      // Release events can arrive with a different pointer id after capture.
      info = Array.from(active.values()).find(function (item) { return item.button === (BUTTONS[event.button] || {}).key; });
      if (!info) return;
      active.forEach(function (item, key) {
        if (item === info) active.delete(key);
      });
    } else {
      active.delete(pointerKey);
    }
    var held = event.timeStamp ? Math.max(0, performance.now() - info.start) : 0;
    state.mouse.lastHold = held;
    document.querySelectorAll(".js-mouse-zone").forEach(function (area) { area.classList.remove("is-pressed"); });
    clickPad.classList.remove("is-pressed");
    if (!active.size && holdTimer) {
      clearInterval(holdTimer);
      holdTimer = null;
    }
    updateStats();
    KT.save();
    KT.addEvent("mouse", "Button up", info.label, "Held " + KT.formatDurationMs(held));
  }

  function clearActive() {
    active.clear();
    if (holdTimer) { clearInterval(holdTimer); holdTimer = null; }
    document.querySelectorAll(".js-mouse-zone").forEach(function (area) { area.classList.remove("is-pressed"); });
    clickPad.classList.remove("is-pressed");
    updateStats();
  }

  /* Movement trail */
  var canvas = document.getElementById("movementCanvas");
  var ctx = canvas ? canvas.getContext("2d") : null;
  var crosshair = document.getElementById("movementCrosshair");
  var canvasWidth = 0;
  var canvasHeight = 0;

  function resizeCanvas() {
    if (!canvas) return;
    var rect = movementStage.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvasWidth = rect.width;
    canvasHeight = rect.height;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawTrail();
  }

  function drawTrail() {
    if (!ctx) return;
    ctx.clearRect(0, 0, canvasWidth, canvasHeight);
    if (!trail.length) return;
    if (trail.length > 1) {
      ctx.beginPath();
      ctx.moveTo(trail[0].x, trail[0].y);
      for (var i = 1; i < trail.length; i++) ctx.lineTo(trail[i].x, trail[i].y);
      var gradient = ctx.createLinearGradient(trail[0].x, trail[0].y, trail[trail.length - 1].x, trail[trail.length - 1].y);
      gradient.addColorStop(0, "rgba(79, 140, 255, .08)");
      gradient.addColorStop(0.55, "rgba(34, 211, 238, .55)");
      gradient.addColorStop(1, "rgba(103, 232, 249, .95)");
      ctx.strokeStyle = gradient;
      ctx.lineWidth = 1.8;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.shadowColor = "rgba(34, 211, 238, .55)";
      ctx.shadowBlur = 9;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    var last = trail[trail.length - 1];
    ctx.beginPath();
    ctx.arc(last.x, last.y, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = "#67e8f9";
    ctx.shadowColor = "rgba(34, 211, 238, .8)";
    ctx.shadowBlur = 12;
    ctx.fill();
    ctx.shadowBlur = 0;
  }

  function queueDraw() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(function () {
      drawQueued = false;
      drawTrail();
    });
  }

  function handleMove(event) {
    var rect = movementStage.getBoundingClientRect();
    var x = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
    var y = Math.max(0, Math.min(rect.height, event.clientY - rect.top));
    var dx = lastMovePoint ? x - lastMovePoint.x : 0;
    var dy = lastMovePoint ? y - lastMovePoint.y : 0;
    if (lastMovePoint && (dx || dy)) {
      state.mouse.distance = (state.mouse.distance || 0) + Math.hypot(dx, dy);
      state.mouse.moves = (state.mouse.moves || 0) + 1;
    }
    lastMovePoint = { x: x, y: y };
    state.mouse.maxX = Math.max(state.mouse.maxX || 0, Math.round(x));
    state.mouse.maxY = Math.max(state.mouse.maxY || 0, Math.round(y));

    trail.push({ x: x, y: y });
    if (trail.length > 180) trail.shift();
    queueDraw();
    movementStage.classList.add("has-moved", "is-active");
    if (crosshair) {
      crosshair.style.left = x + "px";
      crosshair.style.top = y + "px";
    }
    document.querySelectorAll("[data-coord-x]").forEach(function (el) { el.textContent = String(Math.round(x)); });
    document.querySelectorAll("[data-coord-y]").forEach(function (el) { el.textContent = String(Math.round(y)); });
    KT.save();

    var now = performance.now();
    if (now - lastMoveLog > 2200) {
      KT.addEvent("mouse", "Movement summary", "X " + Math.round(x) + " · Y " + Math.round(y), "Total distance " + Math.round(state.mouse.distance) + " px");
      lastMoveLog = now;
    }
    updateStats();
  }

  function handleScroll(event) {
    event.preventDefault();
    event.stopPropagation();
    var vertical = event.deltaY;
    var horizontal = event.deltaX;
    var direction = "";
    if (Math.abs(vertical) >= Math.abs(horizontal)) {
      if (vertical < 0) { state.mouse.scrollUp = (state.mouse.scrollUp || 0) + 1; direction = "up"; }
      else if (vertical > 0) { state.mouse.scrollDown = (state.mouse.scrollDown || 0) + 1; direction = "down"; }
    }
    if (horizontal < 0) { state.mouse.scrollLeft = (state.mouse.scrollLeft || 0) + 1; if (!direction) direction = "left"; }
    else if (horizontal > 0) { state.mouse.scrollRight = (state.mouse.scrollRight || 0) + 1; if (!direction) direction = "right"; }
    if (!direction) return;

    document.querySelectorAll("[data-scroll-direction]").forEach(function (el) {
      el.textContent = "Scrolling " + direction;
    });
    document.querySelectorAll("[data-scroll-last]").forEach(function (el) {
      el.textContent = "deltaY " + Math.round(vertical) + " · deltaX " + Math.round(horizontal) + " · " + KT.formatEventTime(Date.now());
    });
    var wheelBar = document.querySelector("[data-wheel-bar]");
    if (wheelBar) {
      var offset = direction === "up" || direction === "left" ? -22 : 22;
      wheelBar.style.transform = "translateY(" + offset + "px)";
      setTimeout(function () {
        if (wheelBar) wheelBar.style.transform = "translateY(0)";
      }, 260);
    }
    document.querySelectorAll(".wheel-arrow--up").forEach(function (el) {
      el.classList.toggle("is-active", direction === "up" || direction === "left");
    });
    document.querySelectorAll(".wheel-arrow--down").forEach(function (el) {
      el.classList.toggle("is-active", direction === "down" || direction === "right");
    });
    updateStats();
    KT.save();
    var now = performance.now();
    if (now - lastScrollLog > 450) {
      KT.addEvent("mouse", "Scroll", direction.charAt(0).toUpperCase() + direction.slice(1), "deltaY " + Math.round(vertical) + " · deltaX " + Math.round(horizontal));
      lastScrollLog = now;
    }
  }

  function clearTrail() {
    trail = [];
    lastMovePoint = null;
    state.mouse.distance = 0;
    state.mouse.moves = 0;
    state.mouse.maxX = 0;
    state.mouse.maxY = 0;
    movementStage.classList.remove("has-moved", "is-active");
    document.querySelectorAll("[data-coord-x]").forEach(function (el) { el.textContent = "0"; });
    document.querySelectorAll("[data-coord-y]").forEach(function (el) { el.textContent = "0"; });
    queueDraw();
    updateStats();
    KT.save();
    KT.addEvent("session", "Movement trail cleared", "Mouse", "Trail and distance reset");
  }

  function resetMouse() {
    clearActive();
    trail = [];
    lastMovePoint = null;
    lastPress.clear();
    state.mouse = {
      clicks: { left: 0, right: 0, middle: 0, back: 0, forward: 0 },
      totalClicks: 0, doubleClicks: 0,
      scrollUp: 0, scrollDown: 0, scrollLeft: 0, scrollRight: 0,
      distance: 0, moves: 0, maxX: 0, maxY: 0, tested: [], lastButton: "", lastHold: 0
    };
    movementStage.classList.remove("has-moved", "is-active");
    document.querySelectorAll("[data-coord-x]").forEach(function (el) { el.textContent = "0"; });
    document.querySelectorAll("[data-coord-y]").forEach(function (el) { el.textContent = "0"; });
    document.querySelectorAll("[data-scroll-direction]").forEach(function (el) { el.textContent = "Scroll up or down"; });
    document.querySelectorAll("[data-scroll-last]").forEach(function (el) { el.textContent = "Wheel activity will appear here."; });
    queueDraw();
    updateStats();
    KT.save(true);
    KT.addEvent("session", "Mouse reset", "All buttons", "Mouse statistics cleared");
    KT.toast("Mouse test reset.", "success");
  }

  document.addEventListener("DOMContentLoaded", function () {
    ensureState();

    document.querySelectorAll(".js-mouse-zone").forEach(function (zone) {
      zone.addEventListener("pointerdown", handleDown);
      zone.addEventListener("contextmenu", function (event) { event.preventDefault(); });
      zone.addEventListener("auxclick", function (event) { event.preventDefault(); });
      zone.addEventListener("wheel", handleScroll, { passive: false });
    });

    // Movement zone gets wheel prevention too, but does not count scroll there.
    movementStage.addEventListener("wheel", function (event) { event.preventDefault(); }, { passive: false });
    movementStage.addEventListener("pointermove", handleMove);
    movementStage.addEventListener("pointerenter", function () {
      movementStage.classList.add("is-active");
    });
    movementStage.addEventListener("pointerleave", function () {
      movementStage.classList.remove("is-active");
      lastMovePoint = null;
    });

    document.addEventListener("pointerup", handleUp);
    document.addEventListener("pointercancel", function () {
      clearActive();
    });
    window.addEventListener("blur", clearActive);

    document.querySelectorAll("[data-clear-trail]").forEach(function (button) {
      button.addEventListener("click", clearTrail);
    });

    var dialog = document.getElementById("resetMouseDialog");
    var resetButton = document.querySelector("[data-reset='mouse']");
    if (dialog && resetButton) {
      resetButton.addEventListener("click", function () { dialog.showModal(); });
      dialog.addEventListener("close", function () {
        if (dialog.returnValue === "confirm") resetMouse();
      });
    }

    resizeCanvas();
    if (window.ResizeObserver) new ResizeObserver(resizeCanvas).observe(movementStage);
    else window.addEventListener("resize", resizeCanvas);
    updateStats();
  });
})();
