import { Injectable, signal, computed, inject } from '@angular/core';
import { open } from '@tauri-apps/plugin-dialog';
import { listen } from '@tauri-apps/api/event';
import {
  api,
  AddImagesResult,
  ImageFolderStatus,
  ImportProgress,
  ProjectConfig,
  ReferencedProgress,
  ProjectEdit,
  ScanOptions,
  ScanResult,
} from '../../lib/api';
import { ALL_EXTENSIONS } from '../../lib/file-formats';
import type { MicroscopyImport } from '../../lib/generated/MicroscopyImport';
import { LabelsService } from '../labels/labels.service';
import { NotificationService } from '../notification.service';
import { ProjectLifecycleService } from './project-lifecycle.service';
import { FrameTimeService } from '../frame-time.service';
import {
  RecentProject,
  RecentProjectStats,
  describeProjectType,
  parseRecentProjects,
  relocateRecentProject,
  removeRecentProject,
  setRecentPinned,
  touchRecentProject,
  updateRecentStats,
} from './recent-projects';
// ── Types ──────────────────────────────────────────────────────────────────

export const DEFAULT_PROJECT_CONFIG: ProjectConfig = {
  name: '',
  input_folder: null,
  images_embedded: false,
  segmentation_enabled: true,
  classification_enabled: false,
  instance_segmentation_enabled: false,
  text_description_enabled: false, // Add this
  extensions: ALL_EXTENSIONS,
  input_regex: '.*',
  recursive: true,
  folders_as_sequences: false,
  segmentation_labels: [],
  classification_tasks: [],
  multilabel_task: undefined,
  text_fields: [],
  regression_enabled: false,
  regression_tasks: [],
};

export type { RecentProject, RecentProjectStats } from './recent-projects';

// ── Service ────────────────────────────────────────────────────────────────

@Injectable({ providedIn: 'root' })
export class ProjectService {
  private labelService = inject(LabelsService);
  private lifecycle = inject(ProjectLifecycleService);
  private frameTime = inject(FrameTimeService);
  private notifications = inject(NotificationService);

  private readonly STORAGE_KEY = 'didascalie_recent_projects';
  private readonly _config = signal<ProjectConfig>(DEFAULT_PROJECT_CONFIG);
  private readonly _projectPath = signal<string | null>(null);
  private readonly _isOpen = signal(false);
  private readonly _framesCount = signal(0);
  private readonly _sequencesCount = signal(0);
  private readonly _imageFolder = signal<ImageFolderStatus | null>(null);
  /** The image folder as this computer reaches it; null until a project is open. */
  readonly imageFolder = this._imageFolder.asReadonly();
  readonly isTextDescriptionEnabled = computed(
    () => this._config().text_description_enabled,
  );

  readonly isRegressionEnabled = computed(
    () => this._config().regression_enabled === true,
  );

  readonly config = this._config.asReadonly();
  readonly projectPath = this._projectPath.asReadonly();
  readonly isOpen = this._isOpen.asReadonly();
  readonly framesCount = this._framesCount.asReadonly();
  readonly sequencesCount = this._sequencesCount.asReadonly();

  readonly projectName = computed(() => this._config().name);
  readonly inputFolder = computed(() => this._config().input_folder);
  readonly isSegmentation = computed(() => this._config().segmentation_enabled);
  readonly isClassification = computed(
    () => this._config().classification_enabled,
  );
  readonly isInstanceSegmentation = computed(
    () => this._config().instance_segmentation_enabled,
  );
  readonly extensions = computed(() => this._config().extensions);
  readonly inputRegex = computed(() => this._config().input_regex);
  readonly recursive = computed(() => this._config().recursive);
  readonly foldersAsSequences = computed(
    () => this._config().folders_as_sequences,
  );
  readonly imagesEmbedded = computed(() => this._config().images_embedded);

  updateConfig(partial: Partial<ProjectConfig>): void {
    this._config.update((current) => ({ ...current, ...partial }));
  }

  setName(name: string): void {
    this.updateConfig({ name });
  }

  setInputFolder(folder: string): void {
    this.updateConfig({ input_folder: folder });
    if (!this._config().name) {
      const folderName = folder.split(/[/\\]/).pop() ?? 'Project';
      this.updateConfig({ name: folderName });
    }
  }

  setSegmentationEnabled(enabled: boolean): void {
    this.updateConfig({ segmentation_enabled: enabled });
  }

  setClassificationEnabled(enabled: boolean): void {
    this.updateConfig({ classification_enabled: enabled });
  }

  setInstanceSegmentationEnabled(enabled: boolean): void {
    this.updateConfig({ instance_segmentation_enabled: enabled });
  }

  setExtensions(extensions: string[]): void {
    this.updateConfig({ extensions });
  }

  setInputRegex(regex: string): void {
    this.updateConfig({ input_regex: regex });
  }

  /** Keep one frame out of this many from each video of the input folder. An
   *  import option, not part of the saved config. */
  readonly videoFrameStep = signal(1);

  setVideoFrameStep(step: number): void {
    this.videoFrameStep.set(Math.max(1, Math.floor(Number(step)) || 1));
  }

  setRecursive(recursive: boolean): void {
    this.updateConfig({ recursive });
  }

  setFoldersAsSequences(asSequences: boolean): void {
    this.updateConfig({ folders_as_sequences: asSequences });
  }

  setImagesEmbedded(embedded: boolean): void {
    this.updateConfig({ images_embedded: embedded });
  }

  // ── Project Lifecycle ────────────────────────────────────────────────────

  /**
   * Create a project, replacing whatever was open. The draft is captured before
   * `close()`, which resets the labels, then merged over the defaults.
   */
  async create(path: string, complete?: ProjectConfig): Promise<void> {
    // A complete configuration (from the project page's draft) is taken as
    // it is; otherwise the labels come from `LabelsService`.
    const draft = complete ?? { ...this._config(), ...this.labelService.getDefinitions() };

    await this.close();

    const config = { ...DEFAULT_PROJECT_CONFIG, ...draft };
    this._config.set(config);

    try {
      await api.createProject(config.name, path, config);
    } catch (error) {
      console.error('Failed to create project:', error);
      throw error;
    }

    // After the project exists: `setDefinitions` reads the labels back from the
    // database.
    await this.labelService.setDefinitions(config);

    this._projectPath.set(path);
    this._isOpen.set(true);
    await this.refreshImageFolder();

    this.addToRecentProjects(config.name, path);
  }

  /** Open a project, replacing whatever was open. The close comes first: ids
   *  restart at 1 in every project, and caches keyed by them would be reused. */
  async open(path: string): Promise<void> {
    await this.close();
    const config = await api.openProject(path);
    // Merged over the defaults: a file written by an older version can lack a
    // field.
    this._config.set({ ...DEFAULT_PROJECT_CONFIG, ...config });
    await this.labelService.setDefinitions(config); // Now async
    this._projectPath.set(path);
    this._isOpen.set(true);
    // A project made on another computer may name a folder this one reaches by
    // another path.
    await this.refreshImageFolder();
    if (this._imageFolder()?.missing && !(await this.locateImageFolder())) {
      this.notifications.warn(
        'Image folder not found',
        'Images will not load. Locate the folder from the project settings.',
      );
    }
    await this.refreshCounts();
    this.addToRecentProjects(config.name, path, {
      sequences: this._sequencesCount(),
      frames: this._framesCount(),
      type: describeProjectType(config),
    });
    if (!this._imageFolder()?.missing) {
      // Not awaited: the project is usable meanwhile.
      void this.prepareReferencedFrames();
    }
  }

  /** Where the conversion of the microscopy files the open project refers to
   *  stands; null when none runs. */
  readonly microscopyProgress = signal<ReferencedProgress | null>(null);
  /** Bumped by every pass, so that one left over from a closed project no
   *  longer touches `microscopyProgress`. */
  private microscopyRun = 0;

  /**
   * Convert, in the background and one at a time, the microscopy frames the
   * project refers to without holding (written by DNAi's export, for one),
   * and give their sequences the file's channels. Opening such a frame would
   * otherwise wait for its conversion, and the gallery, asking for all of
   * them at once, would look frozen.
   */
  private async prepareReferencedFrames(): Promise<void> {
    const run = ++this.microscopyRun;
    const current = () => run === this.microscopyRun;
    const unlisten = await listen<ReferencedProgress>('microscopy-progress', (e) => {
      if (current()) this.microscopyProgress.set(e.payload);
    });
    try {
      const result = await api.prepareReferencedFrames();
      if (current() && !result.interrupted && result.errors.length) {
        const shown = result.errors.slice(0, 3).join('; ');
        const more = result.errors.length > 3 ? `; and ${result.errors.length - 3} more` : '';
        this.notifications.warn('Some microscopy files could not be read', shown + more);
      }
    } catch (error) {
      console.error('Failed to prepare the microscopy frames:', error);
    } finally {
      unlisten();
      if (current()) this.microscopyProgress.set(null);
    }
  }

  private async refreshImageFolder(): Promise<void> {
    try {
      this._imageFolder.set(await api.getImageFolder());
    } catch (error) {
      console.error('Failed to read the image folder:', error);
      this._imageFolder.set(null);
    }
  }

  /** Ask where the project's image folder is on this computer. False when
   *  nothing was chosen, or the folder is not the project's. */
  async locateImageFolder(): Promise<boolean> {
    const known = this._imageFolder()?.folder;
    const picked = await open({
      directory: true,
      title: known
        ? `Locate the image folder (${known})`
        : 'Locate the image folder',
    });
    if (typeof picked !== 'string' || !picked) return false;
    try {
      this._imageFolder.set(await api.setImageFolder(picked));
      return true;
    } catch (error) {
      this.notifications.error(
        'Could not use this folder',
        typeof error === 'string'
          ? error
          : ((error as { message?: string })?.message ?? String(error)),
      );
      return false;
    }
  }

  async close(): Promise<void> {
    if (this._isOpen()) {
      await this.frameTime.flush();
      await api.closeProject();
    }
    // This service is not in the project-scoped list: it drives the lifecycle.
    this.lifecycle.resetAll();
    this.reset();
  }

  // ── Folder Scanning ──────────────────────────────────────────────────────

  /** The scan the configured folder gets. */
  scanOptions(): ScanOptions {
    const config = this._config();
    if (!config.input_folder) {
      throw new Error('No input folder set');
    }
    return {
      folderPath: config.input_folder,
      embedImages: config.images_embedded,
      extensions: config.extensions,
      inputRegex: config.input_regex,
      recursive: config.recursive,
      foldersAsSequences: config.folders_as_sequences,
      videoFrameStep: this.videoFrameStep(),
    };
  }

  /** Import the configured folder, with what to take of its microscopy files
   *  (see `MicroscopyImportDialogComponent`; default picks when omitted). */
  async scanFolder(microscopy?: MicroscopyImport[]): Promise<ScanResult> {
    const result = await this.withImportProgress(() =>
      api.scanAndImportFolder({ ...this.scanOptions(), microscopy }),
    );

    await this.refreshCounts();

    return result;
  }

  /** Add a folder's images to the open project. See `add_images_to_project`. */
  async addImages(options: ScanOptions): Promise<AddImagesResult> {
    const result = await this.withImportProgress(() => api.addImagesToProject(options));
    await this.refreshCounts();
    return result;
  }

  /** Where the running import stands, from its `import-progress` events; null
   *  when none runs or none came yet. */
  readonly importProgress = signal<ImportProgress | null>(null);

  private async withImportProgress<T>(run: () => Promise<T>): Promise<T> {
    this.importProgress.set(null);
    const unlisten = await listen<ImportProgress>('import-progress', (e) =>
      this.importProgress.set(e.payload),
    );
    try {
      return await run();
    } finally {
      unlisten();
      this.importProgress.set(null);
    }
  }

  // ── Editing an open project ──────────────────────────────────────────────

  /**
   * Apply one configuration change to the open project. The backend returns the
   * resulting configuration, which replaces the local copy. Callers go through
   * `ProjectSettingsService`, which flushes and drops the editor's in-memory
   * state around the edit.
   */
  async applyEdit(edit: ProjectEdit): Promise<void> {
    const config = await api.applyProjectEdit(edit);
    this._config.set({ ...DEFAULT_PROJECT_CONFIG, ...config });
    await this.labelService.setDefinitions(config);

    const path = this._projectPath();
    if (edit.type === 'renameProject' && path) {
      this.addToRecentProjects(config.name, path);
    }
  }

  async refreshCounts(): Promise<void> {
    if (!this._isOpen()) return;

    const framesCount = await api.getFramesCount();
    const sequencesCount = await api.getSequencesCount();

    this._framesCount.set(framesCount);
    this._sequencesCount.set(sequencesCount);
  }

  // ── Recent Projects (localStorage) ───────────────────────────────────────

  getRecentProjects(): RecentProject[] {
    try {
      return parseRecentProjects(localStorage.getItem(this.STORAGE_KEY));
    } catch {
      return [];
    }
  }

  private saveRecentProjects(projects: RecentProject[]): void {
    try {
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify(projects));
    } catch (error) {
      console.error('Could not save the recent projects:', error);
    }
  }

  addToRecentProjects(
    name: string,
    path: string,
    stats?: Partial<RecentProjectStats>,
  ): void {
    this.saveRecentProjects(
      touchRecentProject(this.getRecentProjects(), name, path, Date.now(), stats),
    );
  }

  /** Refresh what the launcher shows about the open project. */
  updateOpenProjectStats(stats: Partial<RecentProjectStats>): void {
    const path = this._projectPath();
    if (!path) return;
    this.saveRecentProjects(
      updateRecentStats(this.getRecentProjects(), path, stats),
    );
  }

  setRecentPinned(path: string, pinned: boolean): void {
    this.saveRecentProjects(
      setRecentPinned(this.getRecentProjects(), path, pinned),
    );
  }

  /** The project file was moved: its entry follows it. */
  relocateRecentProject(from: string, to: string): void {
    this.saveRecentProjects(
      relocateRecentProject(this.getRecentProjects(), from, to),
    );
  }

  removeFromRecentProjects(path: string): void {
    this.saveRecentProjects(
      removeRecentProject(this.getRecentProjects(), path),
    );
  }

  // ── Validation ───────────────────────────────────────────────────────────

  isConfigValid(): boolean {
    const config = this._config();
    return !!(config.name && config.input_folder && config.extensions.length);
  }

  // ── Reset ────────────────────────────────────────────────────────────────

  reset(): void {
    this.microscopyRun++;
    this.microscopyProgress.set(null);
    this._config.set(DEFAULT_PROJECT_CONFIG);
    this._projectPath.set(null);
    this._isOpen.set(false);
    this._imageFolder.set(null);
    this._framesCount.set(0);
    this._sequencesCount.set(0);
  }

}
