// Web Audio synthesized notification chimes and browser Notification helpers (FR-018).

export type SoundEventKind = 'focusEnd' | 'breakEnd' | 'checkin' | 'levelUp';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  return audioCtx;
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  type: OscillatorType = 'sine',
) {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.14, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

// Plays a distinct synthesized chime for focus end, break end, check-in, or level-up.
export function playSoundEvent(kind: SoundEventKind): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  if (kind === 'focusEnd') {
    playTone(ctx, 523.25, 0, 0.25);
    playTone(ctx, 659.25, 0.14, 0.35);
  } else if (kind === 'breakEnd') {
    playTone(ctx, 587.33, 0, 0.2);
    playTone(ctx, 783.99, 0.14, 0.3);
  } else if (kind === 'checkin') {
    playTone(ctx, 440, 0, 0.18, 'triangle');
    playTone(ctx, 440, 0.24, 0.18, 'triangle');
  } else {
    playTone(ctx, 523.25, 0, 0.14);
    playTone(ctx, 659.25, 0.1, 0.14);
    playTone(ctx, 783.99, 0.2, 0.18);
    playTone(ctx, 1046.5, 0.32, 0.35);
  }
}

// Sends a browser notification when permitted; returns false if permission is denied.
export function showBrowserNotification(title: string, body: string): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission === 'granted') {
    new Notification(title, { body });
    return true;
  }
  return false;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}
