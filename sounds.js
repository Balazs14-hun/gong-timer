/* Gong Timer: gong synthesis with the Web Audio API. No audio files.
 *
 * Each sound is play(ctx, destination, when) -> GainNode.
 * Every node of the sound goes through the returned gain node, so the caller
 * can silence or cancel the sound (even one scheduled in the future) by
 * ramping that gain down and disconnecting it.
 *
 * Classic script (not an ES module) so index.html also works from file://.
 */
(function () {
  'use strict';

  const SILENT = 0.0001;

  // One sine partial: fast attack, exponential decay, optional pitch drop.
  function partial(ctx, out, when, freq, amp, decay, opts) {
    const o = opts || {};
    const attack = o.attack || 0.005;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    if (o.pitchDrop) {
      // Start slightly sharp and settle onto the base pitch.
      osc.frequency.setValueAtTime(freq * (1 + o.pitchDrop), when);
      osc.frequency.exponentialRampToValueAtTime(freq, when + 0.5);
    } else {
      osc.frequency.setValueAtTime(freq, when);
    }
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(amp, when + attack);
    g.gain.exponentialRampToValueAtTime(SILENT, when + decay);
    osc.connect(g).connect(out);
    osc.start(when);
    osc.stop(when + decay + 0.1);
  }

  let noiseBuffer = null;
  function getNoise(ctx) {
    if (!noiseBuffer || noiseBuffer.sampleRate !== ctx.sampleRate) {
      const len = Math.floor(ctx.sampleRate * 0.5);
      noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    return noiseBuffer;
  }

  // Short filtered noise burst: the mallet hitting the metal.
  function strike(ctx, out, when, filterType, freq, q, amp, length) {
    const src = ctx.createBufferSource();
    src.buffer = getNoise(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(amp, when + 0.002);
    g.gain.exponentialRampToValueAtTime(SILENT, when + length);
    src.connect(filter).connect(g).connect(out);
    src.start(when);
    src.stop(when + length + 0.05);
  }

  function output(ctx, destination, level) {
    const out = ctx.createGain();
    out.gain.value = level;
    out.connect(destination);
    return out;
  }

  function playDeepGong(ctx, destination, when) {
    const out = output(ctx, destination, 0.28);
    const base = 110;
    // [ratio, amp, decay seconds]
    const partials = [
      [1, 1.0, 6], [1.48, 0.6, 5], [2.03, 0.45, 3],
      [2.74, 0.3, 2.6], [3.6, 0.2, 2.2], [4.9, 0.1, 2],
    ];
    for (const [ratio, amp, decay] of partials) {
      partial(ctx, out, when, base * ratio, amp, decay, { pitchDrop: 0.015 });
    }
    strike(ctx, out, when, 'lowpass', 900, 0.7, 0.9, 0.25);
    return out;
  }

  function playTempleBell(ctx, destination, when) {
    const out = output(ctx, destination, 0.32);
    const base = 330;
    const partials = [[1, 1.0, 5], [2.0, 0.5, 4], [2.76, 0.35, 3], [5.4, 0.2, 1.8], [8.9, 0.1, 1.2]];
    for (const [ratio, amp, decay] of partials) {
      partial(ctx, out, when, base * ratio, amp, decay);
    }
    strike(ctx, out, when, 'bandpass', 3000, 1.2, 0.6, 0.06);
    return out;
  }

  function playSingingBowl(ctx, destination, when) {
    const out = output(ctx, destination, 0.3);
    const base = 220;
    // [ratio, amp, decay, detune Hz]; each partial gets a detuned twin for beating.
    const partials = [[1, 1.0, 6, 1.5], [2.71, 0.4, 5, 2.5], [5.1, 0.15, 3.5, 3]];
    for (const [ratio, amp, decay, beat] of partials) {
      const f = base * ratio;
      partial(ctx, out, when, f, amp * 0.6, decay, { attack: 0.03 });
      partial(ctx, out, when, f + beat, amp * 0.6, decay, { attack: 0.03 });
    }
    return out;
  }

  function playChime(ctx, destination, when) {
    const out = output(ctx, destination, 0.3);
    const base = 880;
    const partials = [[1, 1.0, 2.5], [2.76, 0.4, 1.6], [5.4, 0.2, 0.9]];
    for (const [ratio, amp, decay] of partials) {
      partial(ctx, out, when, base * ratio, amp, decay);
    }
    strike(ctx, out, when, 'highpass', 5000, 0.7, 0.25, 0.03);
    return out;
  }

  window.GongSounds = [
    { id: 'deep-gong', name: 'Deep Gong', play: playDeepGong },
    { id: 'temple-bell', name: 'Temple Bell', play: playTempleBell },
    { id: 'singing-bowl', name: 'Singing Bowl', play: playSingingBowl },
    { id: 'chime', name: 'Chime', play: playChime },
  ];
})();
