// The original sideways remote maps 2 to select, 1 to undo. R is a mod action.
const DOWN = 1, UP = 2, RIGHT = 4, LEFT = 8, START = 16, ROLL = 128;
const TWO = 256, ONE = 512, RUN = 1024, GUARD = 2048;
const keys = {
  ArrowUp: UP, KeyW: UP, ArrowDown: DOWN, KeyS: DOWN,
  ArrowLeft: LEFT, KeyA: LEFT, ArrowRight: RIGHT, KeyD: RIGHT,
  KeyJ: TWO, KeyX: TWO, Digit2: TWO, KeyK: ONE, KeyZ: ONE, Digit1: ONE,
  Enter: START, NumpadEnter: START, KeyR: ROLL, Space: GUARD,
  ShiftLeft: RUN, ShiftRight: RUN, KeyC: RUN,
};
const buttons = [TWO, ONE, GUARD, RUN, RUN, GUARD, 0, 0, ROLL, START, 0, 0, UP, DOWN, LEFT, RIGHT];

function steer(x, y) {
  if (x * x + y * y < 0.16) return 0;
  // Split the circle into eight equal sectors.
  const slope = Math.SQRT2 - 1;
  let mask = 0;
  if (Math.abs(x) > slope * Math.abs(y)) mask |= x < 0 ? LEFT : RIGHT;
  if (Math.abs(y) > slope * Math.abs(x)) mask |= y < 0 ? UP : DOWN;
  return mask;
}

function gamepadMask(pad) {
  if (!pad) return 0;
  let mask = steer(pad.axes[0] || 0, pad.axes[1] || 0);
  for (let i = 0; i < buttons.length; i++) {
    if (pad.buttons[i]?.pressed) mask |= buttons[i];
  }
  return mask;
}

function inForm(target) {
  return target?.isContentEditable || target?.closest?.('input, textarea, select, [role="textbox"], dialog[open]');
}

function mountTouch(root) {
  const panel = document.createElement("div");
  panel.className = "rumble-controls";
  panel.innerHTML = `
    <div class="rc-layout">
      <div class="rc-stick" role="group" aria-label="Move in eight directions">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <path d="M60 7l6 8H54z M60 113l6-8H54z M7 60l8-6v12z M113 60l-8-6v12z"/>
          <circle cx="60" cy="60" r="39" fill="none" stroke="currentColor"/>
        </svg>
        <span class="rc-knob"></span>
      </div>
      <div class="rc-menu">
        <button type="button" data-mask="${ROLL}" aria-label="Random party">
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M2 5h2c5 0 7 10 12 10h2m-3-3 3 3-3 3M2 15h2c1.5 0 3-1.2 4-2.5M12 7.5C13 6 14.5 5 16 5h2m-3-3 3 3-3 3"/>
          </svg>Roll
        </button>
        <button type="button" data-mask="${START}" aria-label="Start" class="rc-start">+</button>
      </div>
      <div class="rc-actions">
        <button type="button" data-mask="${GUARD}" aria-label="Guard or Protect">Guard</button>
        <button type="button" data-mask="${RUN}" aria-label="Hold to sprint">Run</button>
        <button type="button" data-mask="${ONE}" aria-label="1, attack or undo" class="rc-hit">1</button>
        <button type="button" data-mask="${TWO}" aria-label="2, attack or select" class="rc-hit rc-two">2</button>
      </div>
    </div>`;
  root.appendChild(panel);
  return panel;
}

export function bindControls({ onMask, onFullscreen, touchRoot }) {
  const controller = new AbortController();
  const listen = (node, event, callback) => node.addEventListener(event, callback, { signal: controller.signal });
  const panel = touchRoot && mountTouch(touchRoot);
  const stick = panel?.querySelector(".rc-stick");
  const knob = panel?.querySelector(".rc-knob");
  const actions = Array.from(panel?.querySelectorAll("button") || []);
  const held = new Map(), timers = new Map(), pointers = new Map();
  let last = 0, drag, raf, disposed = false, focused = document.hasFocus(), waitForNeutral = false;

  function position(x, y) {
    const distance = Math.max(1, Math.hypot(x, y));
    if (knob) knob.style.transform = "translate(" + x / distance * 66 + "%," + y / distance * 66 + "%)";
  }
  function publish() {
    let mask = 0;
    for (const value of held.values()) mask |= value;
    if (drag === undefined && knob) {
      position(Number(!!(mask & RIGHT)) - Number(!!(mask & LEFT)), Number(!!(mask & DOWN)) - Number(!!(mask & UP)));
    }
    if (mask === last) return;
    last = mask;
    for (const button of actions) button.classList.toggle("rc-held", Boolean(mask & Number(button.dataset.mask)));
    onMask(mask);
  }
  function set(source, mask) {
    if (disposed || (held.get(source) || 0) === mask) return;
    if (mask) held.set(source, mask);
    else held.delete(source);
    publish();
  }
  function press(mask) {
    if (disposed || !mask) return;
    const source = "press:" + mask;
    clearTimeout(timers.get(source));
    set(source, mask);
    timers.set(source, setTimeout(() => {
      timers.delete(source);
      set(source, 0);
    }, 100));
  }
  function release() {
    if (held.has("gamepad")) waitForNeutral = true;
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    for (const [id, element] of pointers) {
      if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
    }
    pointers.clear();
    drag = undefined;
    held.clear();
    publish();
  }

  listen(window, "keydown", event => {
    const target = event.composedPath()[0];
    if (inForm(target) || event.defaultPrevented || event.isComposing ||
        event.metaKey || event.ctrlKey || event.altKey) return;
    if (target?.closest?.('button, a, summary, [role="button"]') &&
        ["Enter", "Space", "NumpadEnter"].includes(event.code)) return;
    if (!Object.hasOwn(keys, event.code) && event.code !== "KeyF") return;
    event.preventDefault();
    if (event.repeat) return;
    if (event.code === "KeyF") onFullscreen?.();
    else set(event.code, keys[event.code]);
  });
  listen(window, "keyup", event => {
    if (held.has(event.code)) set(event.code, 0);
  });
  listen(window, "blur", () => { focused = false; release(); });
  listen(window, "focus", () => { focused = true; });
  listen(window, "pagehide", release);
  listen(document, "visibilitychange", () => { if (document.hidden) release(); });
  listen(document, "focusin", event => { if (inForm(event.composedPath()[0])) release(); });

  function poll() {
    if (disposed) return;
    if (focused && !document.hidden &&
        (!inForm(document.activeElement) || document.activeElement?.closest('dialog.game-dialog[open]'))) {
      let pads;
      try { pads = navigator.getGamepads(); } catch { return; }
      const pad = Array.from(pads).find(p => p?.connected && p.mapping === "standard");
      const mask = gamepadMask(pad);
      if (!mask) waitForNeutral = false;
      set("gamepad", waitForNeutral ? 0 : mask);
    }
    raf = requestAnimationFrame(poll);
  }
  if (navigator.getGamepads) raf = requestAnimationFrame(poll);

  function move(event) {
    if (event.pointerId !== drag) return;
    const rect = stick.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = (event.clientX - rect.left - rect.width / 2) / (rect.width * 0.28);
    const y = (event.clientY - rect.top - rect.height / 2) / (rect.height * 0.28);
    position(x, y);
    set(drag, steer(x, y));
  }
  function lift(event) {
    const id = event.pointerId;
    if (!pointers.delete(id)) return;
    if (id === drag) {
      drag = undefined;
      position(0, 0);
    }
    set(id, 0);
  }
  if (panel) {
    listen(panel, "contextmenu", event => event.preventDefault());
    for (const element of [stick, ...actions]) {
      listen(element, "pointerdown", event => {
        if (event.button !== 0 || (element === stick && drag !== undefined)) return;
        event.preventDefault();
        const id = event.pointerId;
        pointers.set(id, element);
        element.setPointerCapture(id);
        if (element === stick) {
          drag = id;
          move(event);
        } else set(id, Number(element.dataset.mask));
      });
      listen(element, "lostpointercapture", lift);
      if (element !== stick) listen(element, "click", event => {
        if (event.detail === 0) press(Number(element.dataset.mask)); // keyboard or accessibility activation
      });
    }
    listen(stick, "pointermove", move);
    listen(window, "pointerup", lift);
    listen(window, "pointercancel", lift);
  }

  return {
    press, release,
    dispose() {
      if (disposed) return;
      disposed = true;
      controller.abort();
      cancelAnimationFrame(raf);
      release();
      panel?.remove();
    },
  };
}
