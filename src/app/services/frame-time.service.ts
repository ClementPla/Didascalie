import { Injectable, NgZone, OnDestroy, inject } from '@angular/core';

import { api } from '../lib/api';
import { ProjectScoped } from '../core/project-scoped';

/** Without input for this long, the user is taken to be away. */
export const IDLE_AFTER_MS = 60_000;
/** How often the time counted so far is written to the project. */
const FLUSH_EVERY_MS = 15_000;
const TICK_MS = 1_000;
/** A tick longer than this (the computer slept, the tab was throttled)
 *  counts for this much at most. */
const MAX_TICK_MS = 2 * TICK_MS;

const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;

/**
 * Counts the time the user spends on each frame in the editor, and adds it to
 * the project (`frame_time`, per user).
 *
 * Time counts only while a frame is open in the editor, the window has focus
 * and is visible, and there was input in the last `IDLE_AFTER_MS`. It is kept
 * here and written every `FLUSH_EVERY_MS`, when the frame changes, and by
 * `flush()`, which the paths that switch user, close the project or the window
 * await first.
 *
 * Runs outside Angular's zone: the ticks and the input listeners must not
 * trigger change detection.
 */
@Injectable({ providedIn: 'root' })
export class FrameTimeService implements OnDestroy, ProjectScoped {
  private readonly zone = inject(NgZone);

  private frameId: number | null = null;
  /** Seconds counted per frame, not yet written. */
  private pending = new Map<number, number>();
  private lastActivity = 0;
  private lastTick = 0;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private flushing: Promise<void> = Promise.resolve();

  private readonly onActivity = (): void => {
    this.lastActivity = Date.now();
  };

  /** The frame open in the editor, or null when none is (the editor closed). */
  setFrame(frameId: number | null): void {
    if (frameId === this.frameId) return;
    this.tick();
    const previous = this.frameId;
    this.frameId = frameId;
    if (frameId === null) {
      this.stopTimers();
    } else {
      this.onActivity();
      this.startTimers();
    }
    if (previous !== null) void this.flush();
  }

  /** Write the time counted so far. Resolves once it is written (or failed). */
  flush(): Promise<void> {
    this.tick();
    if (this.pending.size === 0) return this.flushing;
    const entries = [...this.pending].map(([frameId, seconds]) => ({ frameId, seconds }));
    this.pending = new Map();
    this.flushing = this.flushing.then(() =>
      api.addFrameTime(entries).catch((error) => {
        // The project may be closing. A few seconds lost is not worth a retry
        // that could land in the next project.
        console.warn('[frame-time] could not record time spent:', error);
      }),
    );
    return this.flushing;
  }

  /** @see ProjectScoped */
  resetForProject(): void {
    this.frameId = null;
    this.pending = new Map();
    this.stopTimers();
  }

  ngOnDestroy(): void {
    this.stopTimers();
  }

  /** Count the time since the last tick for the open frame, if it was in use. */
  private tick(): void {
    const now = Date.now();
    const elapsed = Math.min(now - this.lastTick, MAX_TICK_MS);
    this.lastTick = now;
    if (this.frameId === null || elapsed <= 0) return;
    if (document.hidden || !document.hasFocus()) return;
    if (now - this.lastActivity > IDLE_AFTER_MS) return;
    this.pending.set(this.frameId, (this.pending.get(this.frameId) ?? 0) + elapsed / 1000);
  }

  private startTimers(): void {
    if (this.tickTimer !== null) return;
    this.lastTick = Date.now();
    this.zone.runOutsideAngular(() => {
      for (const type of ACTIVITY_EVENTS) {
        document.addEventListener(type, this.onActivity, { capture: true, passive: true });
      }
      this.tickTimer = setInterval(() => this.tick(), TICK_MS);
      this.flushTimer = setInterval(() => void this.flush(), FLUSH_EVERY_MS);
    });
  }

  private stopTimers(): void {
    if (this.tickTimer === null) return;
    for (const type of ACTIVITY_EVENTS) {
      document.removeEventListener(type, this.onActivity, { capture: true });
    }
    clearInterval(this.tickTimer);
    if (this.flushTimer !== null) clearInterval(this.flushTimer);
    this.tickTimer = null;
    this.flushTimer = null;
  }
}
