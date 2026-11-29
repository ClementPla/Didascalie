import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';
import { SegInstance, SegLabel } from '../../core/interface';
import { constructLabelTreeNode } from './labelTreeNode';
import { TreeNode } from 'primeng/api';
import { MulticlassTask, MultilabelTask } from '../../core/task';
import {TextLabel} from "../../core/interface";
import { api, ProjectConfig } from '../../lib/api';
import { generate_shades } from '../../core/misc/colors';
import { ProjectScoped } from '../../core/project-scoped';
@Injectable({
  providedIn: 'root',
})
export class LabelsService implements ProjectScoped {
  listSegmentationLabels: SegLabel[] = [];

  listClassificationTasks: MulticlassTask[] = [];

  listTextLabels: TextLabel[] = [];

  multiLabelTask: MultilabelTask | null = null;

  private _treeNode: TreeNode[] | null = null;

  private _activeLabel: SegLabel | null = null;
  /** The active segmentation label changed. */
  readonly activeLabelChanged$ = new Subject<SegLabel | null>();

  get activeLabel(): SegLabel | null {
    return this._activeLabel;
  }
  set activeLabel(label: SegLabel | null) {
    if (this._activeLabel === label) return;
    this._activeLabel = label;
    this.activeLabelChanged$.next(label);
  }

  activeSegInstance: SegInstance | null = null;
  showAllLabels = true;

  maxID = 0;

  constructor() {}

  generateNewSegLabelID(): number {
    this.maxID += 1;
    return this.maxID;
  }

  addClassificationTask(task: MulticlassTask) {
    if (
      this.listClassificationTasks.find((t) => t.taskName === task.taskName)
    ) {
      return;
    }

    this.listClassificationTasks.push(task);
  }

  addMultilabelTask(task: MultilabelTask) {
    if (this.multiLabelTask) {
      task.taskLabels.forEach((label) => {
        if (!this.multiLabelTask!.taskLabels.find((l) => l === label)) {
          this.multiLabelTask!.taskLabels.push(label);
        }
      });

      return;
    }

    this.multiLabelTask = task;
  }

  addNewClassificationTask() {
    const classTask = new MulticlassTask(
      'Task ' + (this.listClassificationTasks.length + 1),
      []
    );
    this.listClassificationTasks.push(classTask);
  }

  addSegLabel(label: SegLabel) {
    if (this.listSegmentationLabels.find((l) => l.label === label.label)) {
      return;
    }

    this.listSegmentationLabels.push(label);
    if (!this.activeLabel) {
      this.activeLabel = label;
    }
  }

  addTextLabel(label: TextLabel) {
    if (this.listTextLabels.find((l) => l.name === label.name)) {
      return;
    }

    this.listTextLabels.push(label);
  }

  removeSegLabel(SegLabel: SegLabel) {
    if (this.activeLabel && this.activeLabel.label === SegLabel.label) {
      this.activeLabel = null;
    }
    this.listSegmentationLabels = this.listSegmentationLabels.filter(
      (label) => label.label !== SegLabel.label
    );
    this._treeNode = constructLabelTreeNode(this.listSegmentationLabels);
  }

  /** Mask value a stroke writes on the active label: the selected instance id
   *  in an instance project, 1 otherwise. */
  paintValue(instanceProject: boolean): number {
    if (!instanceProject) return 1;
    const instance = this.activeSegInstance?.instance ?? 1;
    return Math.min(255, Math.max(1, Math.round(instance)));
  }

  /**
   * Make `label` the active one, with its instance state. Every change of
   * active label goes through here. `instance` -1 is the label as a whole.
   */
  activate(label: SegLabel, instance = -1, shade = label.color): void {
    this.activeLabel = label;
    this.activeSegInstance = { label, instance, shade, id: label.id };
  }

  activateById(id: number): void {
    const label = this.listSegmentationLabels.find((l) => l.id === id);
    if (label) this.activate(label);
  }

  /** Move the active label `step` places through the list, wrapping. */
  cycleActive(step: number): void {
    const labels = this.listSegmentationLabels;
    const n = labels.length;
    if (n === 0) return;
    const from = this.getActiveIndex();
    if (from < 0) {
      this.activate(labels[step > 0 ? 0 : n - 1]);
      return;
    }
    this.activate(labels[(((from + step) % n) + n) % n]);
  }

  getActiveIndex(): number {
    if (this.activeLabel) {
      return this.listSegmentationLabels.findIndex(
        (label) => label.label === this.activeLabel!.label
      );
    }
    return -1;
  }

  getTreeNode(): TreeNode[] {
    if (!this._treeNode) {
      this._treeNode = constructLabelTreeNode(this.listSegmentationLabels);
    }

    return this._treeNode;
  }

  rebuildTreeNodes() {
    this._treeNode = constructLabelTreeNode(this.listSegmentationLabels);
  }

  /** Hide every segmentation label, or show them all when all are hidden. */
  switchVisibilityAllSegLabels() {
    const labels = this.listSegmentationLabels;
    this.showAllLabels = labels.length > 0 && labels.every((l) => !l.isVisible);
    labels.forEach((label) => {
      label.isVisible = this.showAllLabels;
    });
  }

  incrementActiveInstance() {
    if (!this.activeLabel) {
      return;
    }
    if (!this.activeSegInstance) {
      this.activate(
        this.activeLabel,
        1,
        this.activeLabel.shades?.[1] ?? this.activeLabel.color,
      );
    } else {
      let current_instance = this.activeSegInstance.instance;
      // Instance ids are pixel values: wrap back to 1, never 0.
      if (current_instance >= this.activeLabel.shades!.length - 1) {
        current_instance = 0;
      }
      current_instance++;
      this.activate(
        this.activeLabel,
        current_instance,
        this.activeLabel.shades![current_instance],
      );
    }
  }

  resetAll() {
    this.listSegmentationLabels = [];
    this.listClassificationTasks = [];
    this.listTextLabels = [];
    this.multiLabelTask = null;
    this._treeNode = null;
    this.activeLabel = null;
    this.activeSegInstance = null;
    this.showAllLabels = true;
    this.maxID = 0;
  }

  private generateShades(baseColor: string, count = 256): string[] {
    // One shade per instance id (1..255). Index 0 is unused.
    return generate_shades(baseColor, count);
  }
  getDefinitions(): Pick<
    ProjectConfig,
    | 'segmentation_labels'
    | 'classification_tasks'
    | 'multilabel_task'
    | 'text_fields'
  > {
    return {
      segmentation_labels: this.listSegmentationLabels.map((l) => ({
        name: l.label,
        color: l.color,
        shades: l.shades ?? undefined,
        attributes: l.attributes?.length ? l.attributes : undefined,
        keypoints: l.keypoints ?? undefined,
      })),
      classification_tasks: this.listClassificationTasks.map((t) => ({
        name: t.taskName,
        classes: t.classLabels,
      })),
      multilabel_task: this.multiLabelTask
        ? {
            name: this.multiLabelTask.taskName,
            classes: this.multiLabelTask.taskLabels,
          }
        : undefined,
      text_fields: this.listTextLabels.map((l) => l.name),
    };
  }

  async setDefinitions(config: ProjectConfig): Promise<void> {
    this.resetAll();
    
    const dbLabels = await api.getLabels();

    // The project flag too: older builds derived `is_instance` from the presence
    // of `shades`.
    const instanceProject = config.instance_segmentation_enabled === true;
    // The config holds what the table does not: attributes, keypoint template.
    const configOf = new Map(
      (config.segmentation_labels ?? []).map((l) => [l.name, l]),
    );

    for (const label of dbLabels) {
      const stored = configOf.get(label.name);
      this.addSegLabel({
        id: label.id,
        label: label.name,
        color: label.color,
        isVisible: true,
        shades:
          label.isInstance || instanceProject
            ? this.generateShades(label.color)
            : null,
        attributes: stored?.attributes ?? [],
        keypoints: stored?.keypoints ?? null,
      });
    }

    for (const task of config.classification_tasks ?? []) {
      this.addClassificationTask(new MulticlassTask(task.name, task.classes));
    }

    if (config.multilabel_task) {
      this.addMultilabelTask(
        new MultilabelTask(
          config.multilabel_task.name,
          config.multilabel_task.classes
        )
      );
    }

    for (const name of config.text_fields ?? []) {
      this.addTextLabel({ name: name, content: '' });
    }

    this.rebuildTreeNodes();
  }

  /** @see ProjectScoped */
  resetForProject(): void {
    this.resetAll();
  }
}
