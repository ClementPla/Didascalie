import { Injectable, computed, inject, signal } from '@angular/core';
import { Subject } from 'rxjs';

import type { Keypoint } from '../../../../lib/generated/Keypoint';
import type { KeypointSet } from '../../../../lib/generated/KeypointSet';
import type { SegLabel } from '../../../../core/interface';
import { AttributeChange, AttributeValues, withAttribute } from '../../../../core/attributes';
import { ProjectScoped } from '../../../../core/project-scoped';
import { LabelsService } from '../../../../services/labels/labels.service';
import type { ExternalAction } from './undo-redo.service';
import { ZoomPanService } from './zoom-pan.service';

/** Pick radius, in screen px. */
const HIT_PX = 9;

/** A point of a set, by position in `sets` and `points`. */
export interface KeypointRef {
  setId: string;
  index: number;
}

/** What a template set still needs: the name of its next point. */
export interface TemplateProgress {
  label: SegLabel;
  placed: number;
  total: number;
  next: string | null;
}

function cloneSets(sets: readonly KeypointSet[]): KeypointSet[] {
  return sets.map((s) => ({ ...s, points: s.points.map((p) => ({ ...p })) }));
}

/** The first template slot `set` has no point for, or null when complete. */
export function nextSlot(set: KeypointSet, slots: number): number | null {
  const taken = new Set(set.points.map((p) => p.slot));
  for (let i = 0; i < slots; i++) if (!taken.has(i)) return i;
  return null;
}

/**
 * The keypoints of the current frame and the keypoint tool.
 *
 * A label with a template places sets of named points: each click adds the
 * set's next missing point, until the set is complete or finished (Enter,
 * Escape); the next click then starts a new set. A label without one places
 * free points, a set of one point per click. Dragging a point moves it.
 *
 * Emits `changed$` after every committed change (IOService saves) and
 * `committed$` with how to undo and redo it, which UndoRedoService records on
 * the editor's timeline. This service depends on neither.
 */
@Injectable({ providedIn: 'root' })
export class KeypointEditorService implements ProjectScoped {
  private readonly labels = inject(LabelsService);
  private readonly zoomPan = inject(ZoomPanService);

  private readonly _sets = signal<KeypointSet[]>([]);
  readonly sets = this._sets.asReadonly();

  private readonly _selected = signal<KeypointRef | null>(null);
  readonly selected = this._selected.asReadonly();

  /** The template set new clicks add to, until it is complete or finished. */
  private readonly _openSetId = signal<string | null>(null);

  /** Labels whose keypoints changed since the last save. */
  private readonly dirtyLabels = new Set<number>();

  readonly changed$ = new Subject<void>();
  readonly committed$ = new Subject<ExternalAction>();

  /** The committed state, which a commit is recorded against. */
  private baseline: KeypointSet[] = [];

  private drag: { ref: KeypointRef; moved: boolean } | null = null;

  /** Bumped by every load: an undo step recorded on an earlier load is stale. */
  private generation = 0;

  /** The selected point and its set. */
  readonly selectedPoint = computed(() => {
    const ref = this._selected();
    if (!ref) return null;
    const set = this._sets().find((s) => s.id === ref.setId);
    const point = set?.points[ref.index];
    return set && point ? { set, point } : null;
  });

  /** The open template set's progress, for the hint over the canvas. */
  readonly progress = computed<TemplateProgress | null>(() => {
    const id = this._openSetId();
    const set = id ? this._sets().find((s) => s.id === id) : undefined;
    const label = set ? this.labelOf(set.labelId) : this.labels.activeLabel;
    const template = label?.keypoints;
    if (!label || !template) return null;
    const total = template.points.length;
    const slot = set ? nextSlot(set, total) : 0;
    return {
      label,
      placed: set?.points.length ?? 0,
      total,
      next: slot === null ? null : template.points[slot],
    };
  });

  // ── Loading and saving ──────────────────────────────────────────────────

  /** The keypoints of a newly loaded frame. */
  setSets(sets: KeypointSet[]): void {
    this.generation++;
    this._sets.set(cloneSets(sets));
    this.baseline = cloneSets(sets);
    this.dirtyLabels.clear();
    this._selected.set(null);
    this._openSetId.set(null);
    this.drag = null;
  }

  clear(): void {
    this.setSets([]);
  }

  /** The labels to save, each with its sets (none: delete the row). Clears the
   *  dirty set. */
  takeDirty(): { labelId: number; sets: KeypointSet[] }[] {
    const out = [...this.dirtyLabels].map((labelId) => ({
      labelId,
      sets: this._sets().filter((s) => s.labelId === labelId && s.points.length > 0),
    }));
    this.dirtyLabels.clear();
    return out;
  }

  /** Mark labels dirty again after a failed save. */
  restoreDirty(labelIds: number[]): void {
    for (const id of labelIds) this.dirtyLabels.add(id);
  }

  hasDirty(): boolean {
    return this.dirtyLabels.size > 0;
  }

  /** @see ProjectScoped */
  resetForProject(): void {
    this.clear();
  }

  // ── Pointer ──────────────────────────────────────────────────────────────

  onPointerDown(p: { x: number; y: number }): void {
    const hit = this.hitTest(p);
    if (hit) {
      this._selected.set(hit);
      this.drag = { ref: hit, moved: false };
      return;
    }
    this.place(p);
  }

  onPointerMove(p: { x: number; y: number }): void {
    const drag = this.drag;
    if (!drag) return;
    drag.moved = true;
    this.updatePoint(drag.ref, (point) => ({ ...point, x: p.x, y: p.y }));
  }

  onPointerUp(): void {
    const drag = this.drag;
    this.drag = null;
    if (drag?.moved) this.commit();
  }

  /** Stop adding to the open template set. */
  finishSet(): boolean {
    if (this._openSetId() === null) return false;
    this._openSetId.set(null);
    return true;
  }

  /** Remove the selected point (and its set when it was the last one). */
  deleteSelected(): boolean {
    const ref = this._selected();
    if (!ref) return false;
    this._sets.update((sets) =>
      sets
        .map((s) =>
          s.id === ref.setId ? { ...s, points: s.points.filter((_, i) => i !== ref.index) } : s,
        )
        .filter((s) => s.points.length > 0),
    );
    this._selected.set(null);
    this.commit();
    return true;
  }

  /** Remove the whole set of the selected point. */
  deleteSelectedSet(): boolean {
    const ref = this._selected();
    if (!ref) return false;
    this._sets.update((sets) => sets.filter((s) => s.id !== ref.setId));
    if (this._openSetId() === ref.setId) this._openSetId.set(null);
    this._selected.set(null);
    this.commit();
    return true;
  }

  setSelectedAttribute(change: AttributeChange): void {
    const ref = this._selected();
    if (!ref) return;
    this.updatePoint(ref, (point) => {
      const attributes = withAttribute(point.attributes as AttributeValues | undefined, change);
      const next: Keypoint = { ...point, attributes };
      if (!attributes) delete next.attributes;
      return next;
    });
    this.commit();
  }

  // ── Internals ────────────────────────────────────────────────────────────

  private place(p: { x: number; y: number }): void {
    const label = this.labels.activeLabel;
    if (!label || label.id < 0) return;
    const template = label.keypoints;
    const point: Keypoint = { x: p.x, y: p.y };

    if (!template) {
      const set: KeypointSet = { id: crypto.randomUUID(), labelId: label.id, points: [point] };
      this._sets.update((sets) => [...sets, set]);
      this._selected.set({ setId: set.id, index: 0 });
      this.commit();
      return;
    }

    const total = template.points.length;
    const openId = this._openSetId();
    const open = openId ? this._sets().find((s) => s.id === openId) : undefined;
    const slot = open && open.labelId === label.id ? nextSlot(open, total) : null;
    if (open && slot !== null) {
      point.slot = slot;
      this._sets.update((sets) =>
        sets.map((s) => (s.id === open.id ? { ...s, points: [...s.points, point] } : s)),
      );
      this._selected.set({ setId: open.id, index: open.points.length });
      if (nextSlot({ ...open, points: [...open.points, point] }, total) === null) {
        this._openSetId.set(null);
      }
    } else {
      point.slot = 0;
      const set: KeypointSet = { id: crypto.randomUUID(), labelId: label.id, points: [point] };
      this._sets.update((sets) => [...sets, set]);
      this._selected.set({ setId: set.id, index: 0 });
      this._openSetId.set(total > 1 ? set.id : null);
    }
    this.commit();
  }

  private updatePoint(ref: KeypointRef, fn: (p: Keypoint) => Keypoint): void {
    this._sets.update((sets) =>
      sets.map((s) =>
        s.id === ref.setId
          ? { ...s, points: s.points.map((pt, i) => (i === ref.index ? fn(pt) : pt)) }
          : s,
      ),
    );
  }

  /** The nearest visible point within the pick radius. */
  private hitTest(p: { x: number; y: number }): KeypointRef | null {
    const radius = HIT_PX / Math.max(1e-6, this.zoomPan.scale);
    let best: KeypointRef | null = null;
    let bestDist = radius * radius;
    for (const set of this._sets()) {
      if (this.labelOf(set.labelId)?.isVisible === false) continue;
      set.points.forEach((pt, index) => {
        const d = (pt.x - p.x) ** 2 + (pt.y - p.y) ** 2;
        if (d <= bestDist) {
          bestDist = d;
          best = { setId: set.id, index };
        }
      });
    }
    return best;
  }

  /** Record the change since the last commit, for saving and for undo. */
  private commit(): void {
    const before = this.baseline;
    const after = cloneSets(this._sets());
    for (const s of [...before, ...after]) this.dirtyLabels.add(s.labelId);
    this.baseline = after;
    this.changed$.next();
    const generation = this.generation;
    this.committed$.next({
      tag: 'keypoints',
      undo: () => this.restore(before, generation),
      redo: () => this.restore(after, generation),
    });
  }

  /** Put back a recorded state; null when it was recorded on an earlier load.
   *  No mask layer changes. */
  private restore(state: KeypointSet[], generation: number): number[] | null {
    if (generation !== this.generation) return null;
    for (const s of [...this._sets(), ...state]) this.dirtyLabels.add(s.labelId);
    this._sets.set(cloneSets(state));
    this.baseline = cloneSets(state);
    this._selected.set(null);
    this._openSetId.set(null);
    this.changed$.next();
    return [];
  }

  private labelOf(labelId: number): SegLabel | undefined {
    return this.labels.listSegmentationLabels.find((l) => l.id === labelId);
  }
}
