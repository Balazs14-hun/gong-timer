/* Gong Timer: timer state machine, audio scheduling, UI wiring, persistence. */
(function () {
  'use strict';

  const STORAGE_KEY = 'gongTimer.settings';
  const MIN_SEC = 5;
  const MAX_SEC = 60 * 60;
  const DEFAULTS = { durationSec: 60, startSound: 'deep-gong', endSound: 'deep-gong' };
  const SOUNDS = window.GongSounds;

  const $ = (id) => document.getElementById(id);
  const app = $('app');
  const display = $('display');
  const statusEl = $('status');
  const primaryBtn = $('primary');
  const resetBtn = $('reset');
  const settingsEl = $('settings');
  const minutesIn = $('minutes');
  const secondsIn = $('seconds');
  // Each sound slot: its settings key, its <select> and its preview button.
  const SLOTS = [
    { key: 'startSound', select: $('start-sound'), preview: $('preview-start') },
    { key: 'endSound', select: $('end-sound'), preview: $('preview-end') },
  ];
  const chips = Array.from(document.querySelectorAll('.chip'));

  // ---------- Persistence ----------

  function clampDuration(sec) {
    sec = Math.round(Number(sec));
    if (!Number.isFinite(sec)) return DEFAULTS.durationSec;
    return Math.min(MAX_SEC, Math.max(MIN_SEC, sec));
  }

  function findSound(id) {
    return SOUNDS.find((s) => s.id === id) || null;
  }

  function loadSettings() {
    let raw = null;
    try {
      raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
    } catch (e) { /* unavailable or corrupt: use defaults */ }
    const s = { ...DEFAULTS };
    if (raw && typeof raw === 'object') {
      if (raw.durationSec != null) s.durationSec = clampDuration(raw.durationSec);
      // Older versions stored one `sound` for both; use it as the fallback.
      const legacy = findSound(raw.sound) ? raw.sound : null;
      for (const key of ['startSound', 'endSound']) {
        if (findSound(raw[key])) s[key] = raw[key];
        else if (legacy) s[key] = legacy;
      }
    }
    return s;
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch (e) { /* private mode etc.: ignore */ }
  }

  const settings = loadSettings();

  // ---------- Audio ----------

  let audio = null; // { ctx, master }

  function getAudio() {
    if (audio) return audio;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    const ctx = new AC();
    const master = ctx.createGain();
    master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 6;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.25;
    master.connect(comp).connect(ctx.destination);
    audio = { ctx, master };
    return audio;
  }

  // Must be called synchronously inside a user gesture (click/key handler).
  // Resolves with the audio graph once the context is running (or null).
  function unlockAudio() {
    try {
      // iOS 16.4+: play through the silent switch like media playback does.
      if (navigator.audioSession) navigator.audioSession.type = 'playback';
    } catch (e) { /* ignore */ }
    const a = getAudio();
    if (!a) return Promise.resolve(null);
    if (a.ctx.state === 'running') return Promise.resolve(a);
    return a.ctx.resume().then(() => a, () => a);
  }

  // Fade a gain node out quickly and detach it, silencing everything behind it
  // (including sounds scheduled for later).
  function silence(gainNode) {
    if (!gainNode || !audio) return;
    const t = audio.ctx.currentTime;
    const g = gainNode.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + 0.08);
    setTimeout(() => gainNode.disconnect(), 150);
  }

  let previewGain = null;
  function preview(soundId) {
    const sound = findSound(soundId);
    unlockAudio().then((a) => {
      if (!a) return;
      silence(previewGain); // don't stack repeated previews
      previewGain = a.ctx.createGain();
      previewGain.connect(a.master);
      sound.play(a.ctx, previewGain, a.ctx.currentTime + 0.01);
    });
  }

  // ---------- Timer state machine ----------
  // idle -> running -> finished -> (Restart) running; Stop/Reset -> idle

  let state = 'idle';
  let endTime = 0; // performance.now() timestamp when the round ends
  let round = null; // { gain, endScheduled, cancelled, startSound, endSound }
  let rafId = 0;
  let backupTimer = 0;

  function startRound() {
    if (round && state === 'running') cancelRound();
    // A finished round's end gong keeps ringing out naturally on Restart.
    const r = {
      gain: null, endScheduled: false, cancelled: false,
      startSound: findSound(settings.startSound), endSound: findSound(settings.endSound),
    };
    round = r;
    endTime = performance.now() + settings.durationSec * 1000;
    setState('running');

    unlockAudio().then((a) => {
      if (!a || r.cancelled) return;
      const ctx = a.ctx;
      r.gain = ctx.createGain();
      r.gain.connect(a.master);
      const now = ctx.currentTime;
      r.startSound.play(ctx, r.gain, now + 0.01);
      // Schedule the end gong on the audio clock, aligned to endTime, so it
      // fires on time even if the tab is in the background.
      const remaining = (endTime - performance.now()) / 1000;
      if (remaining > 0.05) {
        r.endSound.play(ctx, r.gain, now + remaining);
        r.endScheduled = true;
      }
    });

    requestWakeLock();
    startLoop();
  }

  function cancelRound() {
    if (!round) return;
    round.cancelled = true;
    silence(round.gain);
    round = null;
  }

  function stop() {
    cancelRound();
    stopLoop();
    releaseWakeLock();
    setState('idle');
  }

  function finish() {
    stopLoop();
    releaseWakeLock();
    // Fallback: if audio wasn't ready when the round started, gong now.
    if (round && !round.endScheduled && !round.cancelled) {
      const r = round;
      const a = getAudio();
      if (a && r.gain) r.endSound.play(a.ctx, r.gain, a.ctx.currentTime + 0.01);
      r.endScheduled = true;
    }
    setState('finished');
    display.classList.remove('flash');
    void display.offsetWidth; // restart the animation
    display.classList.add('flash');
  }

  function tick() {
    if (state !== 'running') return;
    const remaining = endTime - performance.now();
    if (remaining <= 0) {
      finish();
    } else {
      renderTime(Math.ceil(remaining / 1000));
    }
  }

  function frame() {
    tick();
    if (state === 'running') rafId = requestAnimationFrame(frame);
  }

  function startLoop() {
    stopLoop();
    rafId = requestAnimationFrame(frame);
    // rAF pauses in background tabs; this keeps the state moving there.
    backupTimer = setInterval(tick, 250);
    tick();
  }

  function stopLoop() {
    cancelAnimationFrame(rafId);
    clearInterval(backupTimer);
  }

  // ---------- Wake lock ----------

  let wakeLock = null;

  async function requestWakeLock() {
    if (!('wakeLock' in navigator) || wakeLock || state !== 'running') return;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (state !== 'running') { lock.release().catch(() => {}); return; }
      wakeLock = lock;
      lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
    } catch (e) { /* not allowed or unsupported: skip silently */ }
  }

  function releaseWakeLock() {
    if (!wakeLock) return;
    wakeLock.release().catch(() => {});
    wakeLock = null;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    tick();
    if (state === 'running') requestWakeLock();
  });

  // ---------- Rendering ----------

  function fmt(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  let shownSec = -1;
  function renderTime(sec) {
    if (sec === shownSec) return;
    shownSec = sec;
    display.textContent = fmt(sec);
  }

  const LABELS = {
    idle: ['Start', 'Ready'],
    running: ['Stop', 'Running…'],
    finished: ['Restart', "Time's up!"],
  };

  function setState(next) {
    state = next;
    app.dataset.state = next;
    const [label, status] = LABELS[next];
    primaryBtn.textContent = label;
    statusEl.textContent = status;
    resetBtn.hidden = next !== 'finished';
    settingsEl.disabled = next === 'running';
    if (next !== 'finished') display.classList.remove('flash');
    if (next === 'idle') renderTime(settings.durationSec);
    if (next === 'finished') renderTime(0);
  }

  function renderSettings() {
    minutesIn.value = Math.floor(settings.durationSec / 60);
    secondsIn.value = String(settings.durationSec % 60).padStart(2, '0');
    for (const slot of SLOTS) slot.select.value = settings[slot.key];
    for (const c of chips) {
      c.setAttribute('aria-pressed', String(Number(c.dataset.sec) === settings.durationSec));
    }
  }

  // ---------- Events ----------

  function primaryAction() {
    if (state === 'running') stop();
    else startRound(); // idle -> Start, finished -> Restart
  }

  primaryBtn.addEventListener('click', primaryAction);
  resetBtn.addEventListener('click', stop);

  function setDuration(sec) {
    settings.durationSec = clampDuration(sec);
    saveSettings();
    renderSettings();
    if (state === 'finished') stop(); // changing settings goes back to Ready
    else renderTime(settings.durationSec);
  }

  for (const c of chips) {
    c.addEventListener('click', () => setDuration(Number(c.dataset.sec)));
  }

  function durationFromInputs() {
    const m = parseInt(minutesIn.value, 10) || 0;
    const s = parseInt(secondsIn.value, 10) || 0;
    return m * 60 + s;
  }

  // Commit on change (blur/enter/spinner); clamping rewrites the inputs.
  minutesIn.addEventListener('change', () => setDuration(durationFromInputs()));
  secondsIn.addEventListener('change', () => setDuration(durationFromInputs()));
  for (const input of [minutesIn, secondsIn]) {
    input.addEventListener('focus', () => input.select());
  }

  for (const slot of SLOTS) {
    for (const s of SOUNDS) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.name;
      slot.select.appendChild(opt);
    }
    slot.select.addEventListener('change', () => {
      if (!findSound(slot.select.value)) return;
      settings[slot.key] = slot.select.value;
      saveSettings();
      if (state === 'finished') stop();
    });
    slot.preview.addEventListener('click', () => preview(settings[slot.key]));
  }

  // Space starts / stops / restarts, unless typing in a field or on another button.
  function isSpaceForUs(e) {
    if (e.code !== 'Space' && e.key !== ' ') return false;
    const t = e.target;
    if (t.closest && t.closest('input, select, textarea, [contenteditable]')) return false;
    if (t.tagName === 'BUTTON' && t !== primaryBtn) return false;
    return true;
  }
  document.addEventListener('keydown', (e) => {
    if (!isSpaceForUs(e)) return;
    e.preventDefault(); // no page scroll, no native button click
    if (!e.repeat) primaryAction();
  });
  document.addEventListener('keyup', (e) => {
    if (isSpaceForUs(e)) e.preventDefault(); // Space click fires on keyup for buttons
  });

  // ---------- Init ----------
  renderSettings();
  setState('idle');
})();
