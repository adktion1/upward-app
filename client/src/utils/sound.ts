// Web Audio API 合成正向反馈音效（零外部音频依赖，离线同样清脆悦耳）

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(freq: number, startDelay: number, duration: number, type: OscillatorType = 'triangle', gainPeak = 0.14) {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + startDelay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

/** 一键打卡清脆正反馈音效 */
export function playCheckInSound() {
  playTone(587.33, 0, 0.14, 'triangle', 0.16); // D5
  playTone(880.0, 0.08, 0.24, 'sine', 0.16); // A5
  if (navigator.vibrate) navigator.vibrate([25, 30, 40]);
}

/** 专注完成 / 胜利和弦 */
export function playFocusCompleteSound() {
  playTone(523.25, 0, 0.2, 'triangle', 0.16); // C5
  playTone(659.25, 0.1, 0.2, 'triangle', 0.16); // E5
  playTone(783.99, 0.2, 0.25, 'triangle', 0.18); // G5
  playTone(1046.5, 0.32, 0.45, 'sine', 0.18); // C6
  if (navigator.vibrate) navigator.vibrate([60, 50, 60, 50, 120]);
}

/** 升级 / 解锁成就专属庆祝琶音 */
export function playLevelUpSound() {
  const notes = [523.25, 659.25, 783.99, 987.77, 1046.5, 1318.5];
  notes.forEach((n, idx) => {
    playTone(n, idx * 0.075, 0.32, 'triangle', 0.15);
  });
  if (navigator.vibrate) navigator.vibrate([40, 30, 40, 30, 150]);
}
