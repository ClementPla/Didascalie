import { Signal, computed, inject, signal } from '@angular/core';

import type { EditImpact, ProjectConfig, ProjectEdit } from '../../lib/api';
import type { LabelConfig } from '../../lib/generated/LabelConfig';
import type { SegLabel } from '../../core/interface';
import { LabelsService } from '../../services/labels/labels.service';
import { DEFAULT_PROJECT_CONFIG, ProjectService } from '../../services/project/project.service';
import { ProjectSettingsService } from './project-settings.service';
import { schemaProblem } from './label-schema-dialog.component';

/**
 * Where the project configuration page reads the configuration and sends its
 * edits: the open project (editing it) or a draft in memory (creating one).
 * The page is the same either way; only this differs.
 */
export interface ConfigSource {
  readonly config: Signal<ProjectConfig>;
  readonly labels: Signal<SegLabel[]>;
  /** Apply one edit; rejects with a message to show when it is refused. */
  apply(edit: ProjectEdit): Promise<void>;
  /** What the edit would permanently delete. */
  impact(edit: ProjectEdit): Promise<EditImpact>;
}

/** Nothing would be lost. */
export const NO_IMPACT: EditImpact = {
  maskFrames: 0,
  shapeFrames: 0,
  classificationFrames: 0,
  textFrames: 0,
  regressionFrames: 0,
  discardsModel: false,
};

// ── The open project ─────────────────────────────────────────────────────────

/** Edits written to the open project, one transaction each. Create in an
 *  injection context. */
export class LiveConfigSource implements ConfigSource {
  private readonly project = inject(ProjectService);
  private readonly settings = inject(ProjectSettingsService);
  private readonly labelsService = inject(LabelsService);

  readonly config = this.project.config;

  /** Snapshot of the label list, which `LabelsService` replaces after every
   *  edit. */
  private readonly _labels = signal<SegLabel[]>([...this.labelsService.listSegmentationLabels]);
  readonly labels = this._labels.asReadonly();

  async apply(edit: ProjectEdit): Promise<void> {
    try {
      await this.settings.apply(edit);
    } finally {
      this._labels.set([...this.labelsService.listSegmentationLabels]);
    }
  }

  impact(edit: ProjectEdit): Promise<EditImpact> {
    return this.settings.impact(edit);
  }
}

// ── A project being created ──────────────────────────────────────────────────

/** A project not created yet: its configuration and its labels. */
export interface Draft {
  config: ProjectConfig;
  labels: SegLabel[];
}

export function emptyDraft(): Draft {
  return { config: structuredClone(DEFAULT_PROJECT_CONFIG), labels: [] };
}

/** Edits kept in memory until the project is created. Nothing is annotated
 *  yet, so nothing an edit deletes is ever lost. */
export class DraftConfigSource implements ConfigSource {
  private readonly draft = signal<Draft>(emptyDraft());
  readonly config = computed(() => this.draft().config);
  readonly labels = computed(() => this.draft().labels);

  async apply(edit: ProjectEdit): Promise<void> {
    this.draft.set(applyDraftEdit(this.draft(), edit));
  }

  async impact(): Promise<EditImpact> {
    return NO_IMPACT;
  }

  /** Settings that are not edits of an existing project: the import options,
   *  the kind of segmentation. */
  update(partial: Partial<ProjectConfig>): void {
    this.draft.update((d) => ({ ...d, config: { ...d.config, ...partial } }));
  }

  /** The configuration to create the project with, its labels included. */
  toConfig(): ProjectConfig {
    const { config, labels } = this.draft();
    return { ...config, segmentation_labels: labels.map(toLabelConfig) };
  }
}

function toLabelConfig(label: SegLabel): LabelConfig {
  const out: LabelConfig = { name: label.label, color: label.color, shades: null };
  if (label.attributes?.length) out.attributes = label.attributes;
  if (label.keypoints) out.keypoints = label.keypoints;
  return out;
}

/**
 * `edit` applied to a draft, with the checks the backend makes on an open
 * project (`apply_edit` in `project_edit.rs`), so creating and editing refuse
 * the same things. Throws an Error with the message to show.
 */
export function applyDraftEdit(draft: Draft, edit: ProjectEdit): Draft {
  const config: ProjectConfig = structuredClone(draft.config);
  let labels: SegLabel[] = draft.labels.map((l) => ({ ...l }));

  const labelById = (id: number): SegLabel => {
    const label = labels.find((l) => l.id === id);
    if (!label) throw new Error('This label no longer exists.');
    return label;
  };
  const labelNameFree = (name: string, except?: number) => {
    if (labels.some((l) => l.label === name && l.id !== except)) throw taken('label', name);
  };
  const taskNameFree = (name: string) => {
    const multiclass = (config.classification_tasks ?? []).some((t) => t.name === name);
    if (multiclass || config.multilabel_task?.name === name) throw taken('task', name);
  };
  const classesOf = (task: string): string[] => {
    if (config.multilabel_task?.name === task) return config.multilabel_task.classes;
    const found = (config.classification_tasks ?? []).find((t) => t.name === task);
    if (!found) throw missing('task', task);
    return found.classes;
  };
  const regression = (name: string) => {
    const found = (config.regression_tasks ?? []).find((t) => t.name === name);
    if (!found) throw missing('regression value', name);
    return found;
  };

  switch (edit.type) {
    case 'renameProject':
      config.name = cleanName(edit.name, 'project');
      break;

    case 'addLabel': {
      const name = cleanName(edit.name, 'label');
      labelNameFree(name);
      labels.push({
        id: Math.max(0, ...labels.map((l) => l.id)) + 1,
        label: name,
        color: cleanColor(edit.color),
        isVisible: true,
        shades: null,
        attributes: [],
        keypoints: null,
      });
      break;
    }
    case 'renameLabel': {
      const name = cleanName(edit.name, 'label');
      const label = labelById(edit.id);
      labelNameFree(name, label.id);
      label.label = name;
      break;
    }
    case 'recolorLabel':
      labelById(edit.id).color = cleanColor(edit.color);
      break;
    case 'setLabelSchema': {
      const label = labelById(edit.id);
      const attributes = edit.attributes.map((a) => ({ ...a, name: a.name.trim() }));
      const problem = schemaProblem({ attributes, keypoints: edit.keypoints ?? null });
      if (problem) throw new Error(problem);
      label.attributes = attributes;
      label.keypoints = edit.keypoints ?? null;
      break;
    }
    case 'deleteLabel':
      labelById(edit.id);
      labels = labels.filter((l) => l.id !== edit.id);
      break;
    case 'reorderLabels': {
      const current = labels.map((l) => l.id).sort((a, b) => a - b);
      const wanted = [...edit.ids].sort((a, b) => a - b);
      if (current.join() !== wanted.join()) {
        throw new Error('The label list changed in the meantime; nothing was reordered.');
      }
      labels = edit.ids.map((id) => labelById(id));
      break;
    }

    case 'setTaskEnabled':
      switch (edit.task) {
        case 'classification':
          config.classification_enabled = edit.enabled;
          break;
        case 'segmentation':
          config.segmentation_enabled = edit.enabled;
          break;
        case 'textDescription':
          config.text_description_enabled = edit.enabled;
          break;
        case 'regression':
          config.regression_enabled = edit.enabled;
          break;
      }
      break;

    case 'addMulticlassTask': {
      const name = cleanName(edit.name, 'task');
      taskNameFree(name);
      (config.classification_tasks ??= []).push({ name, classes: [], default: null });
      break;
    }
    case 'addMultilabelTask': {
      const name = cleanName(edit.name, 'task');
      if (config.multilabel_task) throw new Error('This project already has a multilabel task.');
      taskNameFree(name);
      config.multilabel_task = { name, classes: [], default: null };
      break;
    }
    case 'renameTask': {
      const newName = cleanName(edit.newName, 'task');
      if (newName === edit.name) break;
      taskNameFree(newName);
      if (config.multilabel_task?.name === edit.name) {
        config.multilabel_task.name = newName;
      } else {
        const task = (config.classification_tasks ?? []).find((t) => t.name === edit.name);
        if (!task) throw missing('task', edit.name);
        task.name = newName;
      }
      break;
    }
    case 'deleteTask':
      classesOf(edit.name);
      if (config.multilabel_task?.name === edit.name) {
        config.multilabel_task = null;
      } else {
        config.classification_tasks = (config.classification_tasks ?? []).filter(
          (t) => t.name !== edit.name,
        );
      }
      break;

    case 'addClass': {
      const name = cleanName(edit.name, 'class');
      const classes = classesOf(edit.task);
      if (classes.includes(name)) throw taken('class', name);
      classes.push(name);
      break;
    }
    case 'renameClass': {
      const newName = cleanName(edit.newName, 'class');
      if (newName === edit.name) break;
      const classes = classesOf(edit.task);
      if (classes.includes(newName)) throw taken('class', newName);
      const i = classes.indexOf(edit.name);
      if (i < 0) throw missing('class', edit.name);
      classes[i] = newName;
      break;
    }
    case 'deleteClass': {
      const classes = classesOf(edit.task);
      const i = classes.indexOf(edit.name);
      if (i < 0) throw missing('class', edit.name);
      classes.splice(i, 1);
      break;
    }

    case 'addTextField': {
      const name = cleanName(edit.name, 'text field');
      const fields = (config.text_fields ??= []);
      if (fields.includes(name)) throw taken('text field', name);
      fields.push(name);
      break;
    }
    case 'renameTextField': {
      const newName = cleanName(edit.newName, 'text field');
      if (newName === edit.name) break;
      const fields = (config.text_fields ??= []);
      if (fields.includes(newName)) throw taken('text field', newName);
      const i = fields.indexOf(edit.name);
      if (i < 0) throw missing('text field', edit.name);
      fields[i] = newName;
      break;
    }
    case 'deleteTextField': {
      const fields = config.text_fields ?? [];
      if (!fields.includes(edit.name)) throw missing('text field', edit.name);
      config.text_fields = fields.filter((f) => f !== edit.name);
      break;
    }

    case 'addRegressionTask': {
      const name = cleanName(edit.name, 'regression value');
      if ((config.regression_tasks ?? []).some((t) => t.name === name)) {
        throw taken('regression value', name);
      }
      (config.regression_tasks ??= []).push({ name, dtype: 'float32', min: null, max: null });
      break;
    }
    case 'renameRegressionTask': {
      const newName = cleanName(edit.newName, 'regression value');
      if (newName === edit.name) break;
      if ((config.regression_tasks ?? []).some((t) => t.name === newName)) {
        throw taken('regression value', newName);
      }
      regression(edit.name).name = newName;
      break;
    }
    case 'setRegressionTask': {
      const { min, max } = edit;
      if ([min, max].some((b) => b !== null && !Number.isFinite(b))) {
        throw new Error('A range bound must be a finite number.');
      }
      if (min !== null && max !== null && min >= max) {
        throw new Error(`The minimum (${min}) must be below the maximum (${max}).`);
      }
      Object.assign(regression(edit.name), { dtype: edit.dtype, min, max });
      break;
    }
    case 'deleteRegressionTask':
      regression(edit.name);
      config.regression_tasks = (config.regression_tasks ?? []).filter(
        (t) => t.name !== edit.name,
      );
      break;
  }

  return { config, labels };
}

function cleanName(name: string, what: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new Error(`A ${what} needs a name.`);
  return trimmed;
}

function cleanColor(color: string): string {
  const trimmed = color.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(trimmed)) throw new Error(`“${trimmed}” is not a #rrggbb colour.`);
  return trimmed.toLowerCase();
}

function missing(what: string, name: string): Error {
  return new Error(`This project has no ${what} named “${name}”.`);
}

function taken(what: string, name: string): Error {
  return new Error(`There is already a ${what} named “${name}”.`);
}
