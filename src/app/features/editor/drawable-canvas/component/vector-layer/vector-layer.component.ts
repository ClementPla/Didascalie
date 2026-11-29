import { Component, ElementRef, HostListener, inject, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';

import { Rect } from '../../../../../core/interface';
import { LabelsService } from '../../../../../services/labels/labels.service';
import { EditorService } from '../../../services/editor.service';
import { VectorEditorService, VectorGizmo } from '../../service/vector-editor.service';
import { KeypointEditorService } from '../../service/keypoint-editor.service';
import { ZoomPanService } from '../../service/zoom-pan.service';
import { Tools } from '../../../../../core/tools';
import { Bounds, Pt, VectorNode, VectorShape, buildPathData, isFlatHandle } from '../../vector/vector.model';

interface RenderShape {
  id: string;
  d: string;
  color: string;
  fill: string;
  selected: boolean;
}

interface AnchorDeco {
  x: number;
  y: number;
  selected: boolean;
  first: boolean;
}

interface KeypointDeco {
  key: string;
  x: number;
  y: number;
  color: string;
  selected: boolean;
  /** The point's name in its template; empty for a free point. */
  name: string;
}

interface EdgeDeco {
  key: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
}

interface HandleDeco {
  ax: number;
  ay: number;
  hx: number;
  hy: number;
}

@Component({
  selector: 'app-vector-layer',
  imports: [CommonModule],
  templateUrl: './vector-layer.component.html',
  styleUrl: './vector-layer.component.scss',
})
export class VectorLayerComponent {
  vectorEditor = inject(VectorEditorService);
  keypointEditor = inject(KeypointEditorService);
  labelService = inject(LabelsService);
  editorService = inject(EditorService);
  private zoomPan = inject(ZoomPanService);

  readonly svg = viewChild<ElementRef<SVGSVGElement>>('svg');

  setViewBox(viewbox: Rect): void {
    const svg = this.svg();
    if (!svg) return;
    const w = Math.max(1, viewbox.width);
    const h = Math.max(1, viewbox.height);
    svg.nativeElement.setAttribute(
      'viewBox',
      `${viewbox.x} ${viewbox.y} ${w} ${h}`,
    );
  }

  // ── Keyboard (only while a vector tool is active) ─────────────────────────

  @HostListener('window:keydown.escape', ['$event'])
  onEscape(e: Event): void {
    if (this.editorService.isKeypointTool() && !this.isEditableTarget(e)) {
      if (this.keypointEditor.finishSet()) e.preventDefault();
      return;
    }
    if (!this.editorService.isVectorTool() || this.isEditableTarget(e)) return;
    this.vectorEditor.cancel();
    e.preventDefault();
  }

  @HostListener('window:keydown.enter', ['$event'])
  onEnter(e: Event): void {
    if (this.isEditableTarget(e)) return;
    if (this.editorService.isKeypointTool()) {
      if (this.keypointEditor.finishSet()) e.preventDefault();
      return;
    }
    if (!this.editorService.isPathTool() || !this.vectorEditor.draft()) return;
    this.vectorEditor.finishDraft();
    e.preventDefault();
  }

  @HostListener('window:keydown.delete', ['$event'])
  @HostListener('window:keydown.backspace', ['$event'])
  onDelete(e: Event): void {
    if (this.editorService.isKeypointTool() && !this.isEditableTarget(e)) {
      const shift = (e as KeyboardEvent).shiftKey;
      const done = shift
        ? this.keypointEditor.deleteSelectedSet()
        : this.keypointEditor.deleteSelected();
      if (done) e.preventDefault();
      return;
    }
    if (!this.isSelectionContext() || this.isEditableTarget(e)) return;
    this.vectorEditor.deleteSelection();
    e.preventDefault();
  }

  // ── Object-level clipboard (Select/Node tools) ────────────────────────────

  @HostListener('window:keydown.control.c', ['$event'])
  @HostListener('window:keydown.meta.c', ['$event'])
  onCopy(e: Event): void {
    if (!this.isSelectionContext() || this.isEditableTarget(e)) return;
    this.vectorEditor.copySelection();
    e.preventDefault();
  }

  @HostListener('window:keydown.control.v', ['$event'])
  @HostListener('window:keydown.meta.v', ['$event'])
  onPaste(e: Event): void {
    if (!this.isSelectionContext() || this.isEditableTarget(e)) return;
    this.vectorEditor.pasteClipboard();
    e.preventDefault();
  }

  @HostListener('window:keydown.control.d', ['$event'])
  @HostListener('window:keydown.meta.d', ['$event'])
  onDuplicate(e: Event): void {
    if (!this.isSelectionContext() || this.isEditableTarget(e)) return;
    this.vectorEditor.duplicateSelection();
    e.preventDefault();
  }

  // Ctrl/Cmd+A toggles selecting every path; with Shift, those of the active
  // label. From any tool: it switches to Select first.
  @HostListener('window:keydown.control.a', ['$event'])
  @HostListener('window:keydown.meta.a', ['$event'])
  onSelectAll(e: Event): void {
    if (this.isEditableTarget(e)) return;
    this.editorService.selectTool(Tools.SELECT);
    this.vectorEditor.selectAll(false);
    e.preventDefault();
  }

  @HostListener('window:keydown.control.shift.a', ['$event'])
  @HostListener('window:keydown.meta.shift.a', ['$event'])
  onSelectAllCurrentLabel(e: Event): void {
    if (this.isEditableTarget(e)) return;
    this.editorService.selectTool(Tools.SELECT);
    this.vectorEditor.selectAll(true);
    e.preventDefault();
  }

  /** A tool that owns an object selection is active (every vector tool but
   *  Draw shape). */
  private isSelectionContext(): boolean {
    return (
      this.editorService.isSelectTool() ||
      this.editorService.isNodeTool() ||
      this.editorService.isShapeTool()
    );
  }

  /** Don't hijack keys while the user is typing in a form control. */
  private isEditableTarget(e: Event): boolean {
    const t = e.target as HTMLElement | null;
    if (!t) return false;
    return (
      t.tagName === 'INPUT' ||
      t.tagName === 'TEXTAREA' ||
      t.tagName === 'SELECT' ||
      t.isContentEditable
    );
  }

  // ── Committed shapes ──────────────────────────────────────────────────────

  /** Path data per shape. Shapes are replaced, never mutated, when edited, so
   *  this holds across change-detection passes (one per pointer move). */
  private readonly pathData = new WeakMap<VectorShape, string>();

  private pathOf(shape: VectorShape): string {
    let d = this.pathData.get(shape);
    if (d === undefined) {
      d = buildPathData(shape);
      this.pathData.set(shape, d);
    }
    return d;
  }

  get renderShapes(): RenderShape[] {
    const labels = this.labelService.listSegmentationLabels;
    const orderById = new Map<number, number>();
    const colorById = new Map<number, string>();
    const visibleById = new Map<number, boolean>();
    labels.forEach((l, i) => {
      orderById.set(l.id, i);
      colorById.set(l.id, l.color);
      visibleById.set(l.id, l.isVisible);
    });
    const selectedIds = new Set(this.vectorEditor.selectedIds());

    return [...this.vectorEditor.shapes()]
      .filter((s) => visibleById.get(s.labelId) !== false)
      .sort(
        (a, b) =>
          (orderById.get(a.labelId) ?? 0) - (orderById.get(b.labelId) ?? 0),
      )
      .map((s) => {
        const color = colorById.get(s.labelId) ?? '#ffffff';
        return {
          id: s.id,
          d: this.pathOf(s),
          color,
          fill: s.closed && s.filled ? color + '40' : 'none',
          selected: selectedIds.has(s.id),
        };
      });
  }

  /** The Select-tool marquee rectangle (image space), or null when inactive. */
  get marqueeRect(): Bounds | null {
    return this.vectorEditor.marquee();
  }

  // ── Move / rotate gizmo ───────────────────────────────────────────────────

  get gizmo(): VectorGizmo | null {
    return this.vectorEditor.gizmo();
  }

  /** Side grips of a selected box or ellipse (drag to resize along the normal). */
  get sideHandles(): Pt[] {
    return this.vectorEditor.sideHandles().map((h) => h.pos);
  }

  /** Signed rotation of the drag in progress, for the readout beside the knob. */
  gizmoAngleLabel(gizmo: VectorGizmo): string {
    return `${Math.round((gizmo.angle * 180) / Math.PI)}°`;
  }

  // ── Pen draft + rubber-band preview ───────────────────────────────────────

  get draftPath(): { d: string; color: string } | null {
    const draft = this.vectorEditor.draft();
    if (!draft) return null;
    return { d: buildPathData(draft), color: this.colorFor(draft.labelId) };
  }

  get previewLine(): { x1: number; y1: number; x2: number; y2: number } | null {
    const draft = this.vectorEditor.draft();
    const hover = this.vectorEditor.hover();
    if (!draft || !hover || draft.nodes.length === 0) return null;
    const last = draft.nodes[draft.nodes.length - 1];
    return { x1: last.x, y1: last.y, x2: hover.x, y2: hover.y };
  }

  // ── Node / handle decorations (draft or selected shape) ───────────────────

  get decoColor(): string {
    const draft = this.vectorEditor.draft();
    if (draft) return this.colorFor(draft.labelId);
    const sel = this.vectorEditor.selectedShape();
    return sel ? this.colorFor(sel.labelId) : '#ffffff';
  }

  get anchors(): AnchorDeco[] {
    const target = this.editTarget();
    if (!target) return [];
    const selectedNode = target.isDraft
      ? null
      : this.vectorEditor.selectedNodeIndex();
    return target.nodes.map((n, i) => ({
      x: n.x,
      y: n.y,
      selected: i === selectedNode,
      first: target.isDraft && i === 0,
    }));
  }

  get handles(): HandleDeco[] {
    const target = this.editTarget();
    if (!target) return [];
    const out: HandleDeco[] = [];
    for (const n of target.nodes) {
      if (!isFlatHandle(n.x, n.y, n.inX, n.inY)) {
        out.push({ ax: n.x, ay: n.y, hx: n.inX, hy: n.inY });
      }
      if (!isFlatHandle(n.x, n.y, n.outX, n.outY)) {
        out.push({ ax: n.x, ay: n.y, hx: n.outX, hy: n.outY });
      }
    }
    return out;
  }

  /** Every visible keypoint, coloured by label, and the template edges
   *  between the points of each set. */
  get keypointDecos(): { points: KeypointDeco[]; edges: EdgeDeco[] } {
    const selected = this.keypointEditor.selected();
    const points: KeypointDeco[] = [];
    const edges: EdgeDeco[] = [];
    for (const set of this.keypointEditor.sets()) {
      const label = this.labelFor(set.labelId);
      if (label?.isVisible === false) continue;
      const color = label?.color ?? '#ffffff';
      const template = label?.keypoints ?? null;
      const bySlot = new Map(set.points.map((p) => [p.slot, p]));
      for (const [a, b] of template?.edges ?? []) {
        const pa = bySlot.get(a);
        const pb = bySlot.get(b);
        if (pa && pb) {
          edges.push({ key: `${set.id}:${a}-${b}`, x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y, color });
        }
      }
      set.points.forEach((p, index) => {
        points.push({
          key: `${set.id}:${index}`,
          x: p.x,
          y: p.y,
          color,
          selected: selected?.setId === set.id && selected.index === index,
          name: p.slot != null ? (template?.points[p.slot] ?? '') : '',
        });
      });
    }
    return { points, edges };
  }

  /** Point names are shown while placing keypoints, or for the selected one. */
  showKeypointNames(): boolean {
    return this.editorService.isKeypointTool();
  }

  /** Screen-constant transform placing a decoration at an image-space point. */
  decoTransform(x: number, y: number): string {
    const inv = 1 / Math.max(1e-6, this.zoomPan.scale);
    return `translate(${x} ${y}) scale(${inv})`;
  }

  private editTarget(): { nodes: VectorNode[]; isDraft: boolean } | null {
    const draft = this.vectorEditor.draft();
    if (draft) {
      // A box or ellipse being dragged out has no points to place by hand.
      if (this.editorService.isShapeTool()) return null;
      return this.isLabelVisible(draft.labelId)
        ? { nodes: draft.nodes, isDraft: true }
        : null;
    }
    const sel = this.vectorEditor.selectedShape();
    if (sel && this.editorService.isNodeTool() && this.isLabelVisible(sel.labelId)) {
      return { nodes: sel.nodes, isDraft: false };
    }
    return null;
  }

  private colorFor(labelId: number): string {
    return this.labelFor(labelId)?.color ?? '#ffffff';
  }

  private isLabelVisible(labelId: number): boolean {
    return this.labelFor(labelId)?.isVisible ?? true;
  }

  private labelFor(labelId: number) {
    return this.labelService.listSegmentationLabels.find((l) => l.id === labelId);
  }
}
