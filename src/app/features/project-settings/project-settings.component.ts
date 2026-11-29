import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { save } from '@tauri-apps/plugin-dialog';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop';

import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { ColorPickerModule } from 'primeng/colorpicker';
import { DialogModule } from 'primeng/dialog';
import { InputTextModule } from 'primeng/inputtext';
import { ProgressBarModule } from 'primeng/progressbar';
import { SelectModule } from 'primeng/select';
import { SelectButtonModule } from 'primeng/selectbutton';
import { TagModule } from 'primeng/tag';
import { TooltipModule } from 'primeng/tooltip';

import {
  AddImagesResult,
  EditImpact,
  ProjectEdit,
  RegressionConfig,
  RegressionType,
  ScanOptions,
  TaskKind,
} from '../../lib/api';
import { SegLabel } from '../../core/interface';
import { getDefaultColor } from '../../core/misc/colors';
import { NotificationService } from '../../services/notification.service';
import { ProjectService } from '../../services/project/project.service';
import { LabelledSwitchComponent } from '../../shared/generics/labelled-switch/labelled-switch.component';
import { FormatTogglesComponent } from '../../shared/generics/format-toggles/format-toggles.component';
import { ImportProgressComponent } from '../../shared/generics/import-progress/import-progress.component';
import { MicroscopyImportDialogComponent } from '../../shared/generics/microscopy-import/microscopy-import-dialog.component';
import { FolderDropZoneComponent } from '../launcher/folder-drop-zone/folder-drop-zone.component';
import { ProjectSettingsService } from './project-settings.service';
import { errorMessage, plural } from '../../core/misc/text';
import { LabelSchema, LabelSchemaDialogComponent } from './label-schema-dialog.component';
import { ConfigSource, DraftConfigSource, LiveConfigSource } from './config-source';
import { UserService } from '../../services/users/user.service';

/** Remembers the name last typed, so it is asked once per machine. */
const OWNER_NAME_KEY = 'didascalie_user_name';

/** The section the page shows, kept across visits to the page. */
const sectionShown = signal<SettingsSection>('general');

/** A destructive edit waiting for the user to acknowledge what it deletes. */
interface PendingDelete {
  edit: ProjectEdit;
  title: string;
  /** One sentence per thing that will be lost. */
  consequences: string[];
  resolve: (confirmed: boolean) => void;
}

/** The sections of the page, one shown at a time. */
export type SettingsSection =
  | 'general'
  | 'images'
  | 'segmentation'
  | 'classification'
  | 'regression'
  | 'text';

/** An entry of the section list, with a one-line summary of the section. */
interface NavItem {
  id: SettingsSection;
  title: string;
  icon: string;
  summary: string;
  /** Something must be filled in before the project can be created. */
  attention?: boolean;
}

/** A classification task as the page lists it, multiclass or multilabel. */
interface TaskRow {
  name: string;
  classes: string[];
  multilabel: boolean;
}

/**
 * The configuration of a project: its name, images, labels and tasks. One
 * page in two modes, from the route's `mode`:
 *
 * - `edit` (Project settings): every control applies its change at once, as
 *   one `ProjectEdit` written to the open project in a single transaction. A
 *   deletion that would erase annotations first shows what will be lost and
 *   asks for an acknowledgment.
 * - `create` (New project): the same edits go to a draft in memory (see
 *   `DraftConfigSource`), and the project is created from it at the end.
 */
@Component({
  selector: 'app-project-settings',
  imports: [
    CommonModule,
    FormsModule,
    DragDropModule,
    ButtonModule,
    CheckboxModule,
    ColorPickerModule,
    DialogModule,
    InputTextModule,
    ProgressBarModule,
    SelectModule,
    SelectButtonModule,
    TagModule,
    TooltipModule,
    LabelledSwitchComponent,
    FormatTogglesComponent,
    ImportProgressComponent,
    MicroscopyImportDialogComponent,
    FolderDropZoneComponent,
    LabelSchemaDialogComponent,
  ],
  templateUrl: './project-settings.component.html',
  styleUrl: './project-settings.component.scss',
})
export class ProjectSettingsComponent {
  private readonly microscopyDialog = viewChild.required(MicroscopyImportDialogComponent);
  readonly project = inject(ProjectService);
  private readonly settings = inject(ProjectSettingsService);
  private readonly notifications = inject(NotificationService);
  private readonly router = inject(Router);
  private readonly users = inject(UserService);

  /** Creating a new project, or editing the open one. */
  readonly creating = inject(ActivatedRoute).snapshot.data['mode'] === 'create';

  /** The project being created; null when editing. */
  private readonly draft = this.creating ? new DraftConfigSource() : null;
  private readonly source: ConfigSource = this.draft ?? new LiveConfigSource();

  readonly config = this.source.config;
  /** The image folder as this computer reaches it. */
  readonly imageFolder = computed(
    () => this.project.imageFolder()?.folder ?? this.config().input_folder,
  );

  /** An edit is being written. Only buttons react to it: disabling a text
   *  field would throw the focus out of it. */
  readonly busy = signal(false);

  /** The section shown. Kept while the app runs, so coming back to the page
   *  shows the same one. */
  readonly section = this.creating ? signal<SettingsSection>('general') : sectionShown;

  /** The section list, grouped, each entry saying what its section holds. */
  readonly navGroups = computed<{ title: string; items: NavItem[] }[]>(() => {
    const config = this.config();
    const off = (on: boolean | null | undefined, text: string) => (on ? text : `Off · ${text}`);
    return [
      {
        title: 'Project',
        items: [
          {
            id: 'general',
            title: 'General',
            icon: 'pi-cog',
            summary: this.creating
              ? config.name && this.savePath()
                ? config.name
                : 'Name and file needed'
              : config.name,
            attention: this.creating && !(config.name && this.savePath()),
          },
          {
            id: 'images',
            title: 'Images',
            icon: 'pi-images',
            summary: this.creating
              ? (baseName(this.addFolder()) ?? 'Folder needed')
              : plural(this.project.framesCount(), 'image'),
            attention: this.creating && !this.addFolder(),
          },
        ],
      },
      {
        title: 'What to annotate',
        items: [
          {
            id: 'segmentation',
            title: 'Segmentation',
            icon: 'pi-pencil',
            summary: off(config.segmentation_enabled, plural(this.labels().length, 'label')),
          },
          {
            id: 'classification',
            title: 'Classification',
            icon: 'pi-list-check',
            summary: off(config.classification_enabled, plural(this.tasks().length, 'task')),
          },
          {
            id: 'regression',
            title: 'Regression',
            icon: 'pi-sliders-h',
            summary: off(config.regression_enabled, plural(this.regressionTasks().length, 'value')),
          },
          {
            id: 'text',
            title: 'Text descriptions',
            icon: 'pi-align-left',
            summary: off(config.text_description_enabled, plural(this.textFields().length, 'field')),
          },
        ],
      },
    ];
  });

  /** Edits run one after the other, in the order they were made. */
  private queue: Promise<unknown> = Promise.resolve();

  // ── Labels ────────────────────────────────────────────────────────────────

  /** A new order shown while it is being written. */
  private readonly labelOrder = signal<SegLabel[] | null>(null);
  readonly labels = computed(() => this.labelOrder() ?? this.source.labels());

  /** Colours picked but not yet written, by label id. Committed when the
   *  picker closes. */
  private readonly draftColors = new Map<number, string>();

  // ── Tasks ─────────────────────────────────────────────────────────────────

  readonly tasks = computed<TaskRow[]>(() => {
    const config = this.config();
    const rows: TaskRow[] = (config.classification_tasks ?? []).map((t) => ({
      name: t.name,
      classes: t.classes,
      multilabel: false,
    }));
    if (config.multilabel_task) {
      rows.push({
        name: config.multilabel_task.name,
        classes: config.multilabel_task.classes,
        multilabel: true,
      });
    }
    return rows;
  });

  readonly hasMultilabelTask = computed(() => !!this.config().multilabel_task);
  readonly textFields = computed(() => this.config().text_fields ?? []);
  readonly regressionTasks = computed(() => this.config().regression_tasks ?? []);
  readonly regressionTypes: RegressionType[] = ['float32', 'float64', 'int32'];

  // ── Destructive-edit confirmation ─────────────────────────────────────────

  readonly pending = signal<PendingDelete | null>(null);
  /** The "I understand" checkbox; reset for every dialog. */
  acknowledged = false;

  // ── Adding images ─────────────────────────────────────────────────────────

  readonly addFolder = signal<string | null>(null);
  addExtensions = this.config().extensions;
  addRegex = this.config().input_regex;
  addRecursive = this.config().recursive;
  addFoldersAsSequences = this.config().folders_as_sequences;
  addEmbed = this.config().images_embedded;
  /** Keep one frame out of this many from each added video. */
  addVideoFrameStep = 1;
  readonly adding = signal(false);
  readonly lastImport = signal<AddImagesResult | null>(null);

  /** Whether the chosen folder lies outside the project's image folder, in
   *  which case its images are embedded. Only for display: the backend decides. */
  readonly addFolderIsOutside = computed(() => {
    const folder = this.addFolder();
    if (!folder || this.creating) return false;
    const root = this.imageFolder();
    if (!root) return true;
    const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
    const f = norm(folder);
    const r = norm(root);
    return f !== r && !f.startsWith(r + '/');
  });

  // ── Project ──────────────────────────────────────────────────────────────

  async renameProject(input: HTMLInputElement): Promise<void> {
    const name = input.value.trim();
    if (name !== this.config().name) {
      await this.run({ type: 'renameProject', name });
    }
    input.value = this.config().name;
  }

  // ── Labels ───────────────────────────────────────────────────────────────

  async addLabel(): Promise<void> {
    const taken = this.labels().map((l) => l.label);
    await this.run({
      type: 'addLabel',
      name: this.freeName('Class', taken),
      color: getDefaultColor(taken.length + 1),
    });
  }

  async renameLabel(label: SegLabel, input: HTMLInputElement): Promise<void> {
    const name = input.value.trim();
    if (name !== label.label) {
      await this.run({ type: 'renameLabel', id: label.id, name });
    }
    // A refused rename leaves the list unchanged: put the old name back.
    input.value = this.labels().find((l) => l.id === label.id)?.label ?? name;
  }

  async reorderLabels(event: CdkDragDrop<unknown>): Promise<void> {
    if (event.previousIndex === event.currentIndex) return;
    const labels = [...this.labels()];
    moveItemInArray(labels, event.previousIndex, event.currentIndex);
    // Shown at once, until the edit lands.
    this.labelOrder.set(labels);
    await this.run({ type: 'reorderLabels', ids: labels.map((l) => l.id) });
  }

  colorOf(label: SegLabel): string {
    return this.draftColors.get(label.id) ?? label.color;
  }

  draftColor(label: SegLabel, color: string): void {
    this.draftColors.set(label.id, color);
  }

  async commitColor(label: SegLabel): Promise<void> {
    const color = this.draftColors.get(label.id);
    this.draftColors.delete(label.id);
    if (!color || color.toLowerCase() === label.color.toLowerCase()) return;
    await this.run({ type: 'recolorLabel', id: label.id, color });
  }

  /** The label whose attributes and keypoint template are being edited. */
  readonly schemaLabel = signal<SegLabel | null>(null);
  readonly schemaVisible = signal(false);

  editSchema(label: SegLabel): void {
    this.schemaLabel.set(label);
    this.schemaVisible.set(true);
  }

  async saveSchema(schema: LabelSchema): Promise<void> {
    const label = this.schemaLabel();
    if (!label) return;
    await this.run({
      type: 'setLabelSchema',
      id: label.id,
      attributes: schema.attributes,
      keypoints: schema.keypoints,
    });
  }

  /** How many attributes and templates the label has, for its button. */
  schemaBadge(label: SegLabel): string | undefined {
    const n = (label.attributes?.length ?? 0) + (label.keypoints ? 1 : 0);
    return n > 0 ? String(n) : undefined;
  }

  /** What the label's schema button says it holds. */
  schemaSummary(label: SegLabel): string {
    const parts: string[] = [];
    const n = label.attributes?.length ?? 0;
    if (n > 0) parts.push(`${n} field${n === 1 ? '' : 's'}`);
    const points = label.keypoints?.points.length ?? 0;
    if (points > 0) parts.push(`${points} named keypoints`);
    return parts.length ? parts.join(', ') : 'No fields, free keypoints';
  }

  deleteLabel(label: SegLabel): Promise<void> {
    return this.runDestructive(
      { type: 'deleteLabel', id: label.id },
      `Delete the label “${label.label}”?`,
      (impact) => [
        impact.maskFrames > 0 &&
          `Its painted masks on ${plural(impact.maskFrames, 'frame')} will be erased.`,
        impact.shapeFrames > 0 &&
          `Its vector shapes on ${plural(impact.shapeFrames, 'frame')} will be erased.`,
        impact.discardsModel &&
          'The trained segmentation model predicts this label and will be discarded. It will have to be trained again.',
      ],
    );
  }

  // ── Tasks ────────────────────────────────────────────────────────────────

  setTaskEnabled(task: TaskKind, enabled: boolean): Promise<boolean> {
    return this.run({ type: 'setTaskEnabled', task, enabled });
  }

  addMulticlassTask(): Promise<boolean> {
    return this.run({ type: 'addMulticlassTask', name: this.freeTaskName('Task') });
  }

  addMultilabelTask(): Promise<boolean> {
    return this.run({ type: 'addMultilabelTask', name: this.freeTaskName('Multilabel') });
  }

  async renameTask(task: TaskRow, input: HTMLInputElement): Promise<void> {
    const newName = input.value.trim();
    let renamed = false;
    if (newName !== task.name) {
      renamed = await this.run({ type: 'renameTask', name: task.name, newName });
    }
    if (!renamed) input.value = task.name;
  }

  deleteTask(task: TaskRow): Promise<void> {
    return this.runDestructive(
      { type: 'deleteTask', name: task.name },
      `Delete the task “${task.name}”?`,
      (impact) => [
        impact.classificationFrames > 0 &&
          `The answers given for it on ${plural(impact.classificationFrames, 'frame')} will be erased.`,
      ],
    );
  }

  addClass(task: TaskRow): Promise<boolean> {
    return this.run({
      type: 'addClass',
      task: task.name,
      name: this.freeName('Class', task.classes),
    });
  }

  async renameClass(task: TaskRow, name: string, input: HTMLInputElement): Promise<void> {
    const newName = input.value.trim();
    let renamed = false;
    if (newName !== name) {
      renamed = await this.run({ type: 'renameClass', task: task.name, name, newName });
    }
    if (!renamed) input.value = name;
  }

  deleteClass(task: TaskRow, name: string): Promise<void> {
    return this.runDestructive(
      { type: 'deleteClass', task: task.name, name },
      `Delete the class “${name}” of “${task.name}”?`,
      (impact) => [
        impact.classificationFrames > 0 &&
          (task.multilabel
            ? `It will be unselected on the ${plural(impact.classificationFrames, 'frame')} that carry it.`
            : `The ${plural(impact.classificationFrames, 'frame')} classified as “${name}” will go back to unclassified.`),
      ],
    );
  }

  // ── Text fields ──────────────────────────────────────────────────────────

  addTextField(): Promise<boolean> {
    return this.run({
      type: 'addTextField',
      name: this.freeName('Field', this.textFields()),
    });
  }

  async renameTextField(name: string, input: HTMLInputElement): Promise<void> {
    const newName = input.value.trim();
    let renamed = false;
    if (newName !== name) {
      renamed = await this.run({ type: 'renameTextField', name, newName });
    }
    if (!renamed) input.value = name;
  }

  deleteTextField(name: string): Promise<void> {
    return this.runDestructive(
      { type: 'deleteTextField', name },
      `Delete the text field “${name}”?`,
      (impact) => [
        impact.textFrames > 0 &&
          `The text written in it on ${plural(impact.textFrames, 'frame')} will be erased.`,
      ],
    );
  }

  // ── Regression values ────────────────────────────────────────────────────

  addRegressionTask(): Promise<boolean> {
    return this.run({
      type: 'addRegressionTask',
      name: this.freeName(
        'Value',
        this.regressionTasks().map((t) => t.name),
      ),
    });
  }

  async renameRegressionTask(task: RegressionConfig, input: HTMLInputElement): Promise<void> {
    const newName = input.value.trim();
    let renamed = false;
    if (newName !== task.name) {
      renamed = await this.run({ type: 'renameRegressionTask', name: task.name, newName });
    }
    if (!renamed) input.value = task.name;
  }

  setRegressionType(task: RegressionConfig, dtype: RegressionType): Promise<boolean> {
    return this.run({
      type: 'setRegressionTask',
      name: task.name,
      dtype,
      min: task.min ?? null,
      max: task.max ?? null,
    });
  }

  /** Set or, with an empty field, remove one bound of a value's range. */
  async setRegressionBound(
    task: RegressionConfig,
    bound: 'min' | 'max',
    input: HTMLInputElement,
  ): Promise<void> {
    const text = input.value.trim();
    const value = text === '' ? null : Number(text);
    const current = task[bound] ?? null;
    let applied = true;
    if (value !== current) {
      applied =
        (value === null || Number.isFinite(value)) &&
        (await this.run({
          type: 'setRegressionTask',
          name: task.name,
          dtype: task.dtype,
          min: bound === 'min' ? value : (task.min ?? null),
          max: bound === 'max' ? value : (task.max ?? null),
        }));
    }
    // A refused range leaves the task unchanged: put the old bound back.
    if (!applied) input.value = current === null ? '' : String(current);
  }

  deleteRegressionTask(task: RegressionConfig): Promise<void> {
    return this.runDestructive(
      { type: 'deleteRegressionTask', name: task.name },
      `Delete the regression value “${task.name}”?`,
      (impact) => [
        impact.regressionFrames > 0 &&
          `The values entered for it on ${plural(impact.regressionFrames, 'frame')} will be erased.`,
      ],
    );
  }

  // ── Images ───────────────────────────────────────────────────────────────

  onAddFolderChange(path: string): void {
    this.addFolder.set(path || null);
    this.lastImport.set(null);
    // A new project is named after its folder until it is given a name.
    if (this.draft && path && !this.config().name) {
      this.draft.update({ name: baseName(path) ?? '' });
    }
  }

  async addImages(): Promise<void> {
    const folder = this.addFolder();
    if (!folder || this.adding()) return;

    this.adding.set(true);
    try {
      const options: ScanOptions = {
        folderPath: folder,
        embedImages: this.addEmbed || this.addFolderIsOutside(),
        extensions: this.addExtensions,
        inputRegex: this.addRegex,
        recursive: this.addRecursive,
        foldersAsSequences: this.addFoldersAsSequences,
        videoFrameStep: Math.max(1, Math.floor(Number(this.addVideoFrameStep)) || 1),
      };
      const microscopy = await this.microscopyDialog().chooseFor(options);
      if (microscopy === null) return;
      const result = await this.settings.addImages({ ...options, microscopy });
      this.lastImport.set(result);
      if (result.framesImported > 0) {
        this.notifications.success(
          'Images added',
          `${plural(result.framesImported, 'image')} in ${plural(result.sequencesCreated, 'new sequence')}`,
        );
      } else if (result.errors.length === 0) {
        this.notifications.info(
          'Nothing to add',
          result.framesSkipped > 0
            ? 'Every matching image is already in the project.'
            : 'No file in this folder matches the filename pattern.',
        );
      }
    } catch (error) {
      this.notifications.error('Could not add images', String(error));
    } finally {
      this.adding.set(false);
    }
  }

  // ── Creating ─────────────────────────────────────────────────────────────

  /** The kinds of segmentation a new project can have. */
  readonly segmentationKinds = [
    { label: 'Semantic', value: false },
    { label: 'Instance', value: true },
  ];

  setInstanceSegmentation(instance: boolean): void {
    this.draft?.update({ instance_segmentation_enabled: instance });
  }

  /** Name of the project's first account, its administrator. Optional. */
  ownerName = localStorage.getItem(OWNER_NAME_KEY) ?? '';

  readonly savePath = signal<string | null>(null);
  readonly creatingProject = signal(false);

  /** What is still needed before the project can be created. */
  readonly missing = computed(() =>
    [
      !this.config().name.trim() && 'a name',
      !this.savePath() && 'where to save it',
      !this.addFolder() && 'an image folder',
    ].filter((m): m is string => !!m),
  );

  /** The new project's name. An empty one is kept while typing: creating
   *  asks for one. */
  renameDraft(input: HTMLInputElement): void {
    this.draft?.update({ name: input.value.trim() });
  }

  async chooseSavePath(): Promise<void> {
    const name = this.config().name.trim() || 'untitled';
    const path = await save({
      defaultPath: `${name}.dida`,
      filters: [{ name: 'Didascalie Project', extensions: ['dida'] }],
    });
    if (path) this.savePath.set(path);
  }

  goBack(): void {
    this.router.navigate(['/']);
  }

  async createProject(): Promise<void> {
    const draft = this.draft;
    const path = this.savePath();
    const folder = this.addFolder();
    if (!draft || !path || !folder || this.missing().length || this.creatingProject()) return;

    draft.update({
      input_folder: folder,
      images_embedded: this.addEmbed,
      extensions: this.addExtensions,
      input_regex: this.addRegex,
      recursive: this.addRecursive,
      folders_as_sequences: this.addFoldersAsSequences,
    });
    const config = draft.toConfig();
    this.creatingProject.set(true);
    try {
      this.project.setVideoFrameStep(this.addVideoFrameStep);
      // Microscopy files are chosen before the project exists: cancelling
      // leaves nothing behind.
      const microscopy = await this.microscopyDialog().chooseFor({
        folderPath: folder,
        embedImages: config.images_embedded,
        extensions: config.extensions,
        inputRegex: config.input_regex,
        recursive: config.recursive,
        foldersAsSequences: config.folders_as_sequences,
        videoFrameStep: this.project.videoFrameStep(),
      });
      if (microscopy === null) return;
      await this.project.create(path, config);
      await this.nameOwner();
      const result = await this.project.scanFolder(microscopy);
      this.notifications.success(
        'Project created',
        `Imported ${plural(result.framesImported, 'image')} in ${plural(result.sequencesCreated, 'sequence')}`,
      );
      this.router.navigate(['/gallery']);
    } catch (error) {
      this.notifications.error('Could not create the project', errorMessage(error));
    } finally {
      this.creatingProject.set(false);
    }
  }

  /** Rename the project's first account after its creator. A failure is
   *  reported, not thrown: the project is already created. */
  private async nameOwner(): Promise<void> {
    const name = this.ownerName.trim();
    if (!name) return;
    try {
      if (!(await this.users.ensureSession())) return;
      const me = this.users.current()!;
      if (me.name !== name) {
        await this.users.update(me.id, { type: 'rename', name });
      }
      localStorage.setItem(OWNER_NAME_KEY, name);
    } catch (error) {
      console.error('[project-settings] could not name the first account', error);
    }
  }

  // ── Confirmation dialog ──────────────────────────────────────────────────

  answer(confirmed: boolean): void {
    this.pending()?.resolve(confirmed);
  }

  // ── Internals ────────────────────────────────────────────────────────────

  /** Apply one edit. Returns whether it went through. */
  private run(edit: ProjectEdit): Promise<boolean> {
    const result = this.queue.then(() => this.execute(edit));
    this.queue = result;
    return result;
  }

  /** Never rejects: one failed edit must not break the queue. */
  private async execute(edit: ProjectEdit): Promise<boolean> {
    this.busy.set(true);
    try {
      await this.source.apply(edit);
      return true;
    } catch (error) {
      this.notifications.error('Could not change the project', errorMessage(error));
      return false;
    } finally {
      this.labelOrder.set(null);
      this.busy.set(false);
    }
  }

  /** Apply a deletion, asking first when it would erase annotations. */
  private async runDestructive(
    edit: ProjectEdit,
    title: string,
    describe: (impact: EditImpact) => (string | false)[],
  ): Promise<void> {
    // One at a time, checked before any await: a second one would replace the
    // first's dialog, whose promise would then never settle.
    if (this.destructiveInFlight) return;
    this.destructiveInFlight = true;
    try {
      // Edits under way land first, so that the count is right.
      await this.queue;

      let consequences: string[];
      try {
        const impact = await this.source.impact(edit);
        consequences = describe(impact).filter((line): line is string => !!line);
      } catch (error) {
        this.notifications.error('Could not change the project', errorMessage(error));
        return;
      }

      if (consequences.length > 0) {
        this.acknowledged = false;
        const confirmed = await new Promise<boolean>((resolve) =>
          this.pending.set({ edit, title, consequences, resolve }),
        );
        this.pending.set(null);
        if (!confirmed) return;
      }
      await this.run(edit);
    } finally {
      this.destructiveInFlight = false;
    }
  }

  /** A deletion is being confirmed or applied (see runDestructive). */
  private destructiveInFlight = false;

  private freeTaskName(base: string): string {
    return this.freeName(
      base,
      this.tasks().map((t) => t.name),
    );
  }

  /** `base N`, for the first N past the current count that is not in `taken`. */
  private freeName(base: string, taken: readonly string[]): string {
    for (let n = taken.length + 1; ; n++) {
      const candidate = `${base} ${n}`;
      if (!taken.includes(candidate)) return candidate;
    }
  }
}

/** The last part of a path, or null without one. */
function baseName(path: string | null): string | null {
  if (!path) return null;
  return path.split(/[/\\]/).filter(Boolean).pop() ?? null;
}
