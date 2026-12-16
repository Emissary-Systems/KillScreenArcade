const defaultButtons = { play: 0, back: 1, favorite: 2, flip: 3, menu: 9, up: 12, down: 13, left: 14, right: 15 };
const directions = ['up', 'down', 'left', 'right'];
const promptFor = {
  up: 'Push the joystick up', down: 'Push the joystick down', left: 'Push the joystick left', right: 'Push the joystick right',
  play: 'Press your Play button', back: 'Press your Back button',
  favorite: 'Press your Favorite button', flip: 'Press your Flip seats button', menu: 'Press your Setup button',
};
const steps = [...directions, 'play', 'back', 'favorite', 'flip', 'menu'];
const keyOf = (pad) => `${pad.id}:${pad.index}`;
const buttonDown = (pad, index) => Boolean(pad.buttons[index]?.pressed);

function defaults(pad) {
  const controls = Object.keys(defaultButtons).filter((action) => buttonDown(pad, defaultButtons[action]));
  const [x = 0, y = 0] = pad.axes;
  if (Math.abs(x) > .62 && Math.abs(x) <= 1 && (Math.abs(y) > 1 || Math.abs(x) > Math.abs(y))) controls.push(x < 0 ? 'left' : 'right');
  else if (Math.abs(y) > .62 && Math.abs(y) <= 1) controls.push(y < 0 ? 'up' : 'down');
  return controls;
}

function isMappedDown(pad, binding, bindings) {
  if (binding.type === 'button') return buttonDown(pad, binding.index);
  const axis = pad.axes[binding.index];
  const distance = binding.value - binding.neutral;
  const shared = Object.values(bindings).some((other) => other !== binding && other.type === 'axis' &&
    other.index === binding.index && Math.sign(other.value - other.neutral) === Math.sign(distance));
  if (shared || Math.abs(binding.neutral) > 1) return Math.abs(axis - binding.value) < .1;
  return (axis - binding.neutral) * Math.sign(distance) >= Math.abs(distance) * .62;
}

function activeControls(pad, maps) {
  const mapping = maps[keyOf(pad)];
  return mapping ? Object.keys(mapping).filter((action) => isMappedDown(pad, mapping[action], mapping)) : defaults(pad);
}

export function startControls({ act, readPreference, storePreference, announce }) {
  const panel = document.getElementById('calibration');
  const prompt = document.getElementById('calibration-status');
  const skip = document.getElementById('skip-control');
  const connection = document.getElementById('connection');
  let maps = readPreference('joystick-maps', {});
  let calibration = null;
  let previous = new Set();
  let lastDirection = '';
  let nextRepeat = 0;
  let visibleCount = 0;
  let armed = false;

  function updatePrompt(message) {
    prompt.textContent = message;
    skip.disabled = !calibration?.pad || calibration.index < 5;
  }

  function advance() {
    if (++calibration.index >= steps.length) {
      maps[calibration.pad] = calibration.bindings;
      storePreference('joystick-maps', maps);
      panel.close();
      announce('Joystick mapping saved.');
    } else {
      updatePrompt(promptFor[steps[calibration.index]]);
    }
  }

  function capture(pads, timestamp) {
    if (!pads.length) {
      updatePrompt('Press a joystick button to wake up the controller.');
      return;
    }
    if (!calibration.baselines) calibration.baselines = new Map();
    const candidates = calibration.pad ? pads.filter((pad) => keyOf(pad) === calibration.pad) : pads;
    if (!candidates.length) {
      updatePrompt('Reconnect the joystick you started calibrating.');
      return;
    }
    for (const pad of candidates) {
      const key = keyOf(pad);
      if (pad.buttons.some((button) => button.pressed) && !calibration.baselines.has(key)) continue;
      if (!calibration.baselines.has(key)) {
        calibration.baselines.set(key, [...pad.axes]);
        calibration.readyAfter = timestamp + 350;
        updatePrompt('Center the joystick and release all buttons.');
        continue;
      }
      if (timestamp < calibration.readyAfter) continue;
      const neutral = calibration.baselines.get(key);
      const button = pad.buttons.findIndex((entry) => entry.pressed);
      const axes = pad.axes.map((value, index) => ({ value, index, strength: Math.abs(value - neutral[index]) }));
      axes.sort((a, b) => b.strength - a.strength);
      const axis = axes[0];
      const action = steps[calibration.index];
      if (calibration.release) {
        if (button < 0 && (!axis || axis.strength < .22)) {
          calibration.release = false;
          advance();
        }
        return;
      }
      updatePrompt(promptFor[action]);
      let binding;
      if (button >= 0) binding = { type: 'button', index: button };
      else if (directions.includes(action) && axis?.strength > .44) {
        binding = { type: 'axis', index: axis.index, value: axis.value, neutral: neutral[axis.index] };
      }
      if (!binding) continue;
      const duplicate = Object.values(calibration.bindings).some((other) =>
        other.type === binding.type && other.index === binding.index &&
        (other.type === 'button' || Math.abs(other.value - binding.value) < .13));
      if (duplicate) {
        updatePrompt('That input is already assigned. Release it and try a different one.');
        return;
      }
      calibration.pad = key;
      calibration.bindings[action] = binding;
      calibration.release = true;
      updatePrompt('Release the joystick or button.');
      return;
    }
  }

  document.getElementById('calibrate').addEventListener('click', () => {
    calibration = { pad: '', bindings: {}, index: 0, release: false };
    updatePrompt('Center the joystick and release all buttons.');
    panel.showModal();
  });
  panel.addEventListener('close', () => {
    calibration = null;
    armed = false;
    lastDirection = '';
    previous.clear();
  });
  skip.addEventListener('click', () => {
    if (!calibration?.release && calibration?.index >= 5) advance();
  });
  document.getElementById('reset-controls').addEventListener('click', () => {
    maps = {};
    storePreference('joystick-maps', maps);
    document.getElementById('setup-status').textContent = 'Default joystick mappings restored.';
  });

  function poll(timestamp) {
    requestAnimationFrame(poll);
    let pads;
    try { pads = Array.from(navigator.getGamepads?.() ?? []).filter(Boolean); } catch { return; }
    if (visibleCount !== pads.length) {
      visibleCount = pads.length;
      connection.lastElementChild.textContent = visibleCount ? `${visibleCount} JOYSTICK${visibleCount > 1 ? 'S' : ''} READY` : 'KEYBOARD READY';
      armed = false;
    }
    if (panel.open && calibration) return capture(pads, timestamp);
    const controls = new Set(pads.flatMap((pad) => activeControls(pad, maps)));
    if (!document.hasFocus() || document.visibilityState !== 'visible') {
      armed = false;
      return;
    }
    if (!armed) {
      if (!controls.size) {
        armed = true;
        previous.clear();
        lastDirection = '';
      }
      return;
    }
    const direction = directions.find((action) => controls.has(action));
    if (direction && (direction !== lastDirection || timestamp >= nextRepeat)) {
      act(direction, true);
      nextRepeat = timestamp + (direction === lastDirection ? 125 : 330);
    }
    lastDirection = direction;
    const action = [...controls].find((key) => !directions.includes(key) && !previous.has(key));
    if (action) act(action, true);
    previous = controls;
  }
  requestAnimationFrame(poll);
}
