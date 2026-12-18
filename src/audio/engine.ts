/**
 * Shared Web Audio API engine:
 * - Improved YIN pitch detector tuned for violin range (G3=196Hz .. E6=1318Hz)
 * - Clean reference tone & drone synthesizer
 * - Sample-accurate metronome click generator
 */

let sharedCtx: AudioContext | null = null;
let activeRefOsc: OscillatorNode | null = null;
let activeDroneOsc: OscillatorNode | null = null;
let activeDroneGain: GainNode | null = null;

export function setAudioSessionMode(mode: 'auto' | 'playback' | 'play-and-record'): void {
  try {
    const nav = navigator as unknown as { audioSession?: { type: string } };
    if (nav.audioSession) {
      nav.audioSession.type = mode;
    }
  } catch {
    // unsupported browser
  }
}

export function getAudioContext(): AudioContext {
  if (!sharedCtx) {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    sharedCtx = new AudioCtx();
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

/**
 * YIN fundamental frequency estimator with parabolic interpolation.
 * Covers ~165 Hz to ~1400 Hz (full violin range G3..F6 with comfortable headroom).
 */
export function detectPitchYin(buffer: Float32Array, sampleRate: number): number {
  const maxHalf = Math.floor(buffer.length / 2);
  const tauMax = Math.min(maxHalf - 2, Math.floor(sampleRate / 165));
  const tauMin = Math.max(2, Math.floor(sampleRate / 1450));
  const windowSize = Math.min(2048, buffer.length - tauMax - 2);
  if (windowSize < 256 || tauMax <= tauMin) return -1;

  const diff = new Float32Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let i = 0; i < windowSize; i++) {
      const delta = buffer[i] - buffer[i + tau];
      sum += delta * delta;
    }
    diff[tau] = sum;
  }

  const cmndf = new Float32Array(tauMax + 1);
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    runningSum += diff[tau];
    cmndf[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
  }

  // Slightly looser threshold tuned for acoustic violin played 0.5-2m from phone mic
  const threshold = 0.16;
  let bestTau = -1;
  for (let tau = tauMin; tau < tauMax; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 < tauMax && cmndf[tau + 1] < cmndf[tau]) {
        tau++;
      }
      bestTau = tau;
      break;
    }
  }

  // Fallback global minimum for soft bowed notes or heavy room acoustics
  if (bestTau === -1) {
    let minVal = 0.34;
    for (let tau = tauMin; tau < tauMax; tau++) {
      if (cmndf[tau] < minVal) {
        minVal = cmndf[tau];
        bestTau = tau;
      }
    }
  }

  if (bestTau <= 0) return -1;

  // Parabolic interpolation around bestTau
  const x0 = cmndf[bestTau - 1] ?? cmndf[bestTau];
  const x1 = cmndf[bestTau];
  const x2 = cmndf[bestTau + 1] ?? cmndf[bestTau];
  const denom = 2 * (x0 - 2 * x1 + x2);
  let shift = 0;
  if (Math.abs(denom) > 1e-8) {
    shift = (x0 - x2) / denom;
    if (Math.abs(shift) > 1) shift = 0;
  }

  const refinedTau = bestTau + shift;
  if (refinedTau <= 0) return -1;
  const freq = sampleRate / refinedTau;
  if (freq < 165 || freq > 1450) return -1;
  return freq;
}

/**
 * Maps user-friendly sensitivity slider (1..10) to RMS noise gate.
 * 7 (default) ≈ 0.0028 — reliably picks up violin at arm's length on iPhone.
 */
export function sensitivityToRmsThreshold(sensitivity: number): number {
  const clamped = Math.max(1, Math.min(10, sensitivity));
  return 0.012 * Math.pow(0.76, clamped - 1);
}

export function computeRms(buffer: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) {
    sum += buffer[i] * buffer[i];
  }
  return Math.sqrt(sum / buffer.length);
}

/**
 * Plays a warm, clear violin-like reference tone (softened sawtooth + triangle blend).
 */
export function playReferenceTone(freq: number, durationSec = 1.4, volume = 0.2): void {
  try {
    const ctx = getAudioContext();
    if (activeRefOsc) {
      try {
        activeRefOsc.stop();
      } catch {
        // ignore already stopped
      }
      activeRefOsc = null;
    }

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, now);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(3200, freq * 4.2), now);
    filter.Q.setValueAtTime(1.1, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.045);
    gain.gain.setValueAtTime(volume * 0.88, now + Math.max(0.08, durationSec - 0.18));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + durationSec + 0.04);
    activeRefOsc = osc;
    osc.onended = () => {
      if (activeRefOsc === osc) activeRefOsc = null;
    };
  } catch {
    // Audio playback blocked or unavailable
  }
}

export function stopReferenceTone(): void {
  if (activeRefOsc) {
    try {
      activeRefOsc.stop();
    } catch {
      // ignore
    }
    activeRefOsc = null;
  }
}

export function startDroneTone(freq: number, volume = 0.11): void {
  stopDroneTone();
  try {
    const ctx = getAudioContext();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(Math.min(1800, freq * 3.5), now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.12);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);

    activeDroneOsc = osc;
    activeDroneGain = gain;
  } catch {
    // ignore
  }
}

export function stopDroneTone(): void {
  if (activeDroneOsc && activeDroneGain) {
    try {
      const ctx = getAudioContext();
      const now = ctx.currentTime;
      const g = activeDroneGain;
      const o = activeDroneOsc;
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
      o.stop(now + 0.1);
    } catch {
      // ignore
    }
  }
  activeDroneOsc = null;
  activeDroneGain = null;
}

export function scheduleMetronomeClick(time: number, level: 0 | 1 | 2): void {
  try {
    const ctx = getAudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const freqs = [960, 1280, 1760];
    const gains = [0.32, 0.45, 0.65];
    osc.frequency.setValueAtTime(freqs[level], time);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(gains[level], time + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(time);
    osc.stop(time + 0.07);
  } catch {
    // ignore
  }
}
