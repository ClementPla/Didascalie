import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { DialogModule } from 'primeng/dialog';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { SelectModule } from 'primeng/select';
import { ToggleSwitchModule } from 'primeng/toggleswitch';

import type { SegLabel } from '../../core/interface';
import { AttributeChange, AttributeValues, withAttribute } from '../../core/attributes';
import { AttributeFormComponent } from '../../shared/generics/attribute-form/attribute-form.component';
import type { AttributeDef } from '../../lib/generated/AttributeDef';
import type { AttributeKind } from '../../lib/generated/AttributeKind';
import type { KeypointTemplate } from '../../lib/generated/KeypointTemplate';

/** What the dialog saves. */
export interface LabelSchema {
  attributes: AttributeDef[];
  keypoints: KeypointTemplate | null;
}

/** An attribute being edited: options as the text typed. */
interface DraftAttribute {
  name: string;
  kind: AttributeKind;
  options: string;
  min: number | null;
  max: number | null;
  integer: boolean;
}

const KINDS: { label: string; value: AttributeKind }[] = [
  { label: 'Pick one', value: 'choice' },
  { label: 'Pick several', value: 'multichoice' },
  { label: 'Yes / no', value: 'bool' },
  { label: 'Number', value: 'number' },
  { label: 'Text', value: 'text' },
];

function toDraft(def: AttributeDef): DraftAttribute {
  return {
    name: def.name,
    kind: def.kind,
    options: (def.options ?? []).join(', '),
    min: def.min ?? null,
    max: def.max ?? null,
    integer: def.integer ?? false,
  };
}

function fromDraft(draft: DraftAttribute): AttributeDef {
  const def: AttributeDef = { name: draft.name.trim(), kind: draft.kind };
  if (draft.kind === 'choice' || draft.kind === 'multichoice') {
    def.options = draft.options
      .split(',')
      .map((o) => o.trim())
      .filter((o) => o.length > 0);
  }
  if (draft.kind === 'number') {
    if (draft.min !== null) def.min = draft.min;
    if (draft.max !== null) def.max = draft.max;
    if (draft.integer) def.integer = true;
  }
  return def;
}

/** Why `schema` cannot be saved, or null. Mirrors the backend's checks, so the
 *  dialog can say so before sending. */
export function schemaProblem(schema: LabelSchema): string | null {
  const names = new Set<string>();
  for (const def of schema.attributes) {
    if (!def.name) return 'Every attribute needs a name.';
    if (names.has(def.name)) return `Two attributes are named “${def.name}”.`;
    names.add(def.name);
    if ((def.kind === 'choice' || def.kind === 'multichoice') && !def.options?.length) {
      return `“${def.name}” needs at least one option.`;
    }
    if (def.options && new Set(def.options).size !== def.options.length) {
      return `“${def.name}” lists an option twice.`;
    }
    if (def.min != null && def.max != null && def.min > def.max) {
      return `“${def.name}”: the minimum is above the maximum.`;
    }
  }
  const template = schema.keypoints;
  if (template) {
    if (template.points.length === 0) return 'The template needs at least one point.';
    if (template.points.some((p) => !p)) return 'Every keypoint needs a name.';
    if (new Set(template.points).size !== template.points.length) {
      return 'Two keypoints have the same name.';
    }
  }
  return null;
}

/** The fields the preview can draw while the user types: named, each name
 *  once, and a choice only once it has options. */
export function previewable(defs: readonly AttributeDef[]): AttributeDef[] {
  const seen = new Set<string>();
  return defs.filter((def) => {
    if (!def.name || seen.has(def.name)) return false;
    seen.add(def.name);
    return !((def.kind === 'choice' || def.kind === 'multichoice') && !def.options?.length);
  });
}

/**
 * Edits what a label's shapes and keypoints can be given (attributes), and the
 * named points its keypoints are placed as (a template, with the edges drawn
 * between points). Saving replaces both at once.
 */
@Component({
  selector: 'app-label-schema-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AttributeFormComponent,
    NgTemplateOutlet,
    FormsModule,
    ButtonModule,
    CheckboxModule,
    DialogModule,
    InputNumberModule,
    InputTextModule,
    SelectModule,
    ToggleSwitchModule,
  ],
  template: `
    <p-dialog
      [header]="'Fields and keypoints of “' + (label()?.label ?? '') + '”'"
      [(visible)]="visible"
      [modal]="true"
      [style]="{ width: 'min(44rem, 95vw)' }"
      (onShow)="load()"
      appendTo="body"
    >
      <section class="block">
        <h4>Fields</h4>
        <small class="hint">
          Questions to answer about each outline and keypoint of
          “{{ label()?.label }}”, in a panel over the image when it is selected
          (these are also called attributes). Removing a field keeps the answers
          already given.
        </small>
        @if (attributes().length) {
          <div class="attr-row attr-head" aria-hidden="true">
            <span>Field</span>
            <span>Answer</span>
            <span>Options</span>
            <span></span>
          </div>
        }
        @for (attr of attributes(); track $index; let i = $index) {
          <div class="attr-row">
            <input
              pInputText
              pSize="small"
              placeholder="e.g. source"
              [attr.aria-label]="'Name of field ' + (i + 1)"
              [ngModel]="attr.name"
              (ngModelChange)="patch(i, { name: $event })"
            />
            <p-select
              [options]="kinds"
              optionLabel="label"
              optionValue="value"
              [ngModel]="attr.kind"
              (ngModelChange)="patch(i, { kind: $event })"
              size="small"
              appendTo="body"
              [attr.aria-label]="'Answer type of field ' + (i + 1)"
            />
            @switch (attr.kind) {
              @case ('choice') {
                <ng-container *ngTemplateOutlet="options; context: { $implicit: attr, i }" />
              }
              @case ('multichoice') {
                <ng-container *ngTemplateOutlet="options; context: { $implicit: attr, i }" />
              }
              @case ('number') {
                <span class="number-opts">
                  <p-inputnumber
                    placeholder="Min"
                    [ngModel]="attr.min"
                    (ngModelChange)="patch(i, { min: $event })"
                    [maxFractionDigits]="6"
                    [useGrouping]="false"
                    size="small"
                    [inputStyle]="{ width: '5rem' }"
                    ariaLabel="Minimum"
                  />
                  <p-inputnumber
                    placeholder="Max"
                    [ngModel]="attr.max"
                    (ngModelChange)="patch(i, { max: $event })"
                    [maxFractionDigits]="6"
                    [useGrouping]="false"
                    size="small"
                    [inputStyle]="{ width: '5rem' }"
                    ariaLabel="Maximum"
                  />
                  <span class="inline">
                    <p-checkbox
                      [binary]="true"
                      [inputId]="'whole-' + i"
                      [ngModel]="attr.integer"
                      (ngModelChange)="patch(i, { integer: $event })"
                    />
                    <label [for]="'whole-' + i">Whole numbers</label>
                  </span>
                </span>
              }
              @default {
                <span class="none">—</span>
              }
            }
            <p-button
              icon="pi pi-trash"
              [rounded]="true"
              [text]="true"
              severity="danger"
              [ariaLabel]="'Remove field ' + (attr.name || i + 1)"
              (onClick)="removeAttribute(i)"
            />
          </div>
        }
        <ng-template #options let-attr let-i="i">
          <input
            pInputText
            pSize="small"
            class="options"
            placeholder="e.g. from masks, checked"
            [attr.aria-label]="'Options of field ' + (i + 1) + ', separated by commas'"
            [ngModel]="attr.options"
            (ngModelChange)="patch(i, { options: $event })"
          />
        </ng-template>
        <p-button
          icon="pi pi-plus"
          label="Add field"
          [text]="true"
          size="small"
          (onClick)="addAttribute()"
        />
        @if (previewDefs().length) {
          <div class="preview">
            <small class="hint">Preview: how the fields look in the editor. Try them; nothing is saved.</small>
            <div class="preview-card" role="group" aria-label="Preview of the fields">
              <div class="preview-card__title">
                <span class="preview-card__dot" [style.background]="label()?.color"></span>
                {{ label()?.label }}
              </div>
              <app-attribute-form
                [defs]="previewDefs()"
                [values]="previewValues()"
                (changed)="tryPreview($event)"
              />
            </div>
          </div>
        }
      </section>

      <section class="block">
        <div class="template-head">
          <h4>Keypoint template</h4>
          <p-toggleswitch
            [ngModel]="templateOn()"
            (ngModelChange)="templateOn.set($event)"
            ariaLabel="Use a keypoint template"
          />
        </div>
        <small class="hint">
          @if (templateOn()) {
            Keypoints of this label are placed as sets of these named points,
            in this order. Edges are drawn between the points they join.
          } @else {
            Without a template, keypoints of this label are free points, placed
            one click at a time.
          }
        </small>
        @if (templateOn()) {
          <div class="points">
            @for (point of points(); track $index; let i = $index) {
              <div class="point-row">
                <span class="point-index">{{ i + 1 }}</span>
                <input
                  pInputText
                  pSize="small"
                  placeholder="Point name"
                  [attr.aria-label]="'Name of keypoint ' + (i + 1)"
                  [ngModel]="point"
                  (ngModelChange)="renamePoint(i, $event)"
                />
                <p-button
                  icon="pi pi-arrow-up"
                  [text]="true"
                  [rounded]="true"
                  size="small"
                  [disabled]="i === 0"
                  ariaLabel="Move up"
                  (onClick)="movePoint(i, -1)"
                />
                <p-button
                  icon="pi pi-trash"
                  [text]="true"
                  [rounded]="true"
                  severity="danger"
                  size="small"
                  [ariaLabel]="'Remove keypoint ' + (point || i + 1)"
                  (onClick)="removePoint(i)"
                />
              </div>
            }
            <p-button
              icon="pi pi-plus"
              label="Add point"
              [text]="true"
              size="small"
              (onClick)="addPoint()"
            />
          </div>

          <h5>Edges</h5>
          @for (edge of edges(); track $index; let i = $index) {
            <div class="edge-row">
              <p-select
                [options]="pointOptions()"
                optionLabel="label"
                optionValue="value"
                [ngModel]="edge[0]"
                (ngModelChange)="setEdge(i, 0, $event)"
                size="small"
                appendTo="body"
                ariaLabel="From"
              />
              <span aria-hidden="true">—</span>
              <p-select
                [options]="pointOptions()"
                optionLabel="label"
                optionValue="value"
                [ngModel]="edge[1]"
                (ngModelChange)="setEdge(i, 1, $event)"
                size="small"
                appendTo="body"
                ariaLabel="To"
              />
              <p-button
                icon="pi pi-trash"
                [text]="true"
                [rounded]="true"
                severity="danger"
                size="small"
                ariaLabel="Remove edge"
                (onClick)="removeEdge(i)"
              />
            </div>
          }
          <div class="edge-actions">
            <p-button
              icon="pi pi-plus"
              label="Add edge"
              [text]="true"
              size="small"
              [disabled]="points().length < 2"
              (onClick)="addEdge()"
            />
            <p-button
              icon="pi pi-share-alt"
              label="Join in order"
              [text]="true"
              size="small"
              [disabled]="points().length < 2"
              (onClick)="chainEdges()"
            />
          </div>
        }
      </section>

      <ng-template #footer>
        @if (problem(); as problem) {
          <small class="problem" role="alert">{{ problem }}</small>
        }
        <p-button label="Cancel" [text]="true" (onClick)="visible.set(false)" />
        <p-button label="Save" [disabled]="problem() !== null" (onClick)="submit()" />
      </ng-template>
    </p-dialog>
  `,
  styles: `
    .block {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      margin-bottom: 1.25rem;
    }
    h4 {
      margin: 0;
      font-size: 0.95rem;
    }
    h5 {
      margin: 0.5rem 0 0;
      font-size: 0.85rem;
    }
    .hint {
      color: var(--p-text-muted-color);
    }
    .attr-row {
      display: grid;
      grid-template-columns: 10rem 10rem minmax(0, 1fr) 2.5rem;
      gap: 0.4rem;
      align-items: center;
    }
    .attr-head {
      font-size: 0.75rem;
      font-weight: 600;
      color: var(--p-text-muted-color);
    }
    .none {
      color: var(--p-text-muted-color);
    }
    .preview {
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
      margin-top: 0.25rem;
    }
    .preview-card {
      width: 18rem;
      max-width: 100%;
      padding: 0.6rem 0.7rem;
      border: 1px solid var(--p-content-border-color);
      border-radius: 8px;
      background: var(--p-content-hover-background);
    }
    .preview-card__title {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin-bottom: 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
    }
    .preview-card__dot {
      width: 0.6rem;
      height: 0.6rem;
      border-radius: 50%;
    }
    .options {
      width: 100%;
    }
    .number-opts {
      display: flex;
      gap: 0.4rem;
      align-items: center;
    }
    .inline {
      display: inline-flex;
      gap: 0.3rem;
      align-items: center;
      font-size: 0.85rem;
    }
    .template-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .points {
      display: flex;
      flex-direction: column;
      gap: 0.3rem;
    }
    .point-row,
    .edge-row {
      display: flex;
      gap: 0.4rem;
      align-items: center;
    }
    .point-index {
      width: 1.5rem;
      text-align: right;
      color: var(--p-text-muted-color);
      font-size: 0.8rem;
    }
    .edge-actions {
      display: flex;
      gap: 0.25rem;
    }
    .problem {
      margin-right: auto;
      color: var(--p-red-400);
    }
  `,
})
export class LabelSchemaDialogComponent {
  readonly label = input<SegLabel | null>(null);
  readonly visible = model(false);
  readonly saved = output<LabelSchema>();

  readonly kinds = KINDS;
  readonly attributes = signal<DraftAttribute[]>([]);
  readonly templateOn = signal(false);
  readonly points = signal<string[]>([]);
  readonly edges = signal<[number, number][]>([]);

  readonly pointOptions = computed(() =>
    this.points().map((name, i) => ({ label: name || `Point ${i + 1}`, value: i })),
  );

  readonly schema = computed<LabelSchema>(() => ({
    attributes: this.attributes().map(fromDraft),
    keypoints: this.templateOn()
      ? {
          points: this.points().map((p) => p.trim()),
          edges: this.edges().filter(([a, b]) => a !== b),
        }
      : null,
  }));

  readonly problem = computed(() => schemaProblem(this.schema()));

  /** The fields as the editor would show them: those complete enough to draw,
   *  each name once. */
  readonly previewDefs = computed(() => previewable(this.schema().attributes));

  /** Answers tried in the preview; never saved. */
  readonly previewValues = signal<AttributeValues | undefined>(undefined);

  tryPreview(change: AttributeChange): void {
    this.previewValues.update((values) => withAttribute(values, change));
  }

  /** Fill the draft from the label, each time the dialog opens. */
  load(): void {
    const label = this.label();
    this.attributes.set((label?.attributes ?? []).map(toDraft));
    this.previewValues.set(undefined);
    const template = label?.keypoints ?? null;
    this.templateOn.set(template !== null);
    this.points.set(template ? [...template.points] : ['']);
    this.edges.set(
      (template?.edges ?? []).map(([a, b]) => [a, b] as [number, number]),
    );
  }

  patch(i: number, change: Partial<DraftAttribute>): void {
    this.attributes.update((list) =>
      list.map((attr, j) => (j === i ? { ...attr, ...change } : attr)),
    );
  }

  addAttribute(): void {
    this.attributes.update((list) => [
      ...list,
      { name: '', kind: 'choice', options: '', min: null, max: null, integer: false },
    ]);
  }

  removeAttribute(i: number): void {
    this.attributes.update((list) => list.filter((_, j) => j !== i));
  }

  addPoint(): void {
    this.points.update((list) => [...list, '']);
  }

  renamePoint(i: number, name: string): void {
    this.points.update((list) => list.map((p, j) => (j === i ? name : p)));
  }

  /** Move a point up; edges follow it. */
  movePoint(i: number, step: -1): void {
    const j = i + step;
    if (j < 0) return;
    this.points.update((list) => {
      const next = [...list];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
    const swap = (k: number) => (k === i ? j : k === j ? i : k);
    this.edges.update((list) => list.map(([a, b]) => [swap(a), swap(b)]));
  }

  /** Remove a point and the edges through it; later indices shift down. */
  removePoint(i: number): void {
    this.points.update((list) => list.filter((_, j) => j !== i));
    const shift = (k: number) => (k > i ? k - 1 : k);
    this.edges.update((list) =>
      list.filter(([a, b]) => a !== i && b !== i).map(([a, b]) => [shift(a), shift(b)]),
    );
  }

  addEdge(): void {
    this.edges.update((list) => [...list, [0, 1]]);
  }

  setEdge(i: number, end: 0 | 1, point: number): void {
    this.edges.update((list) =>
      list.map((edge, j) => {
        if (j !== i) return edge;
        const next: [number, number] = [edge[0], edge[1]];
        next[end] = point;
        return next;
      }),
    );
  }

  removeEdge(i: number): void {
    this.edges.update((list) => list.filter((_, j) => j !== i));
  }

  /** Join each point to the next, replacing the edges. */
  chainEdges(): void {
    const n = this.points().length;
    this.edges.set(Array.from({ length: n - 1 }, (_, i) => [i, i + 1] as [number, number]));
  }

  submit(): void {
    if (this.problem() !== null) return;
    this.saved.emit(this.schema());
    this.visible.set(false);
  }
}
