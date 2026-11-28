import { AfterViewInit, Component, NgZone, OnDestroy, OnInit, signal, inject, viewChild, computed } from '@angular/core';
import { CommonModule, NgComponentOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';

import { ToolbarModule } from 'primeng/toolbar';
import { PanelModule } from 'primeng/panel';
import { ButtonModule } from 'primeng/button';
import { TooltipModule } from 'primeng/tooltip';
import { SliderModule } from 'primeng/slider';
import { ToggleSwitchModule } from 'primeng/toggleswitch';
import { ToggleButtonModule } from 'primeng/togglebutton';
import { MenuModule } from 'primeng/menu';
import { MenuItem } from 'primeng/api';
import { MeterGroupModule } from 'primeng/metergroup';
import { DialogModule } from 'primeng/dialog';
import { ProgressBarModule } from 'primeng/progressbar';

import { DrawableCanvasComponent } from './drawable-canvas/component/drawable-canvas.component';
import { EditorToolbarComponent } from './editor-toolbar/editor-toolbar.component';
import { LabelsComponent } from './labels/labels.component';
import { ToolSettingComponent } from './tool-setting/tool-setting.component';
import { PythonFunctionsComponent } from './python-functions/python-functions.component';
import { PythonSegmentationService } from './python-functions/python-segmentation.service';
import { InferenceClientService } from '../../services/inference-client.service';
import { IS_ANDROID, NARROW_PORTRAIT } from '../../core/platform';
import { LabelBarComponent } from './label-bar/label-bar.component';
import { PropagationDialogComponent } from './multi-frames-options/propagation-dialog/propagation-dialog.component';
import { QuickAccessMenuComponent } from './quick-access-menu/quick-access-menu.component';
import { SequenceNavigatorComponent } from './sequence-navigator/sequence-navigator.component';
import { FrameMapComponent } from './frame-map/frame-map.component';

import { EditorService } from './services/editor.service';
import { LabelsService } from '../../services/labels/labels.service';
import { PropagationService } from '../../services/labels/propagation.service';
import { SequenceUndoService } from './services/sequence-undo.service';
import { SequenceService } from '../../services/sequence.service';
import { WorklistService } from '../../services/worklist.service';
import { UIStateService } from '../../services/uistate.service';
import { ProjectService } from '../../services/project/project.service';
import { ZoomPanService } from './drawable-canvas/service/zoom-pan.service';
import { CanvasManagerService } from './drawable-canvas/service/canvas-manager.service';
import { KeyboardShortcutService } from './services/keyboard-shortcut.service';
import { StateManagerService } from './drawable-canvas/service/state-manager.service';
import {
  DownloadProgress,
  TauriEventService,
} from '../../services/tauri-event';
import { FrameTimeService } from '../../services/frame-time.service';
import { IOService } from '../../services/io.service';
import { MaskVolumeService } from '../../services/mask-volume.service';
import { InspectionService } from '../inspect/inspection.service';
import { NotificationService } from '../../services/notification.service';
import { api } from '../../lib/api';
import { OrchestratorService } from './drawable-canvas/service/orchestrator.service';

import { VerticalMenuComponent } from '../../shared/generics/vertical-menu/vertical-menu.component';
import { MenuGroupDirective } from '../../shared/generics/vertical-menu/menu-group.directive';
import { ExperimentalDirective } from '../../experimental/experimental.directive';
import { experimentalEditorPanes } from '../../experimental/registry';

@Component({
  selector: 'app-editor',
  imports: [
    CommonModule,
    FormsModule,
    SliderModule,
    ButtonModule,
    ToolbarModule,
    PanelModule,
    TooltipModule,
    ToggleSwitchModule,
    ToggleButtonModule,
    MenuModule,
    MeterGroupModule,
    DialogModule,
    ProgressBarModule,
    DrawableCanvasComponent,
    EditorToolbarComponent,
    LabelsComponent,
    ToolSettingComponent,
    PythonFunctionsComponent,
    LabelBarComponent,
    PropagationDialogComponent,
    QuickAccessMenuComponent,
    SequenceNavigatorComponent,
    FrameMapComponent,
    VerticalMenuComponent,
    MenuGroupDirective,
    ExperimentalDirective,
    NgComponentOutlet,
  ],
  templateUrl: './editor.component.html',
  styleUrl: './editor.component.scss',
})
export class EditorComponent implements OnInit, AfterViewInit, OnDestroy {
  editorService = inject(EditorService);
  private labelService = inject(LabelsService);
  private uiStateService = inject(UIStateService);
  private inspection = inject(InspectionService);
  sequenceService = inject(SequenceService);
  projectService = inject(ProjectService);
  private zoomPanService = inject(ZoomPanService);
  private canvasManagerService = inject(CanvasManagerService);
  private stateManagerService = inject(StateManagerService);
  private keyboardService = inject(KeyboardShortcutService);
  private tauriEvents = inject(TauriEventService);
  private ioService = inject(IOService);
  private frameTime = inject(FrameTimeService);
  private orchestratorService = inject(OrchestratorService);
  private ngZone = inject(NgZone);
  propagation = inject(PropagationService);
  private sequenceUndo = inject(SequenceUndoService);
  private notifications = inject(NotificationService);
  volume = inject(MaskVolumeService);
  /** A tablet held upright: the labels go in a bar above the canvas. */
  readonly narrowPortrait = NARROW_PORTRAIT;
  private worklist = inject(WorklistService);
  /** Most frames shown one cell each in the frame bar; past it, a slider. */
  readonly maxFrameCells = 120;
  readonly isAndroid = IS_ANDROID;
  pythonSegmentation = inject(PythonSegmentationService);
  private inferenceClient = inject(InferenceClientService);

  readonly canvas = viewChild(DrawableCanvasComponent);
  readonly quickAccessMenu = viewChild<QuickAccessMenuComponent>('quickAccessMenu');

  public displayDownloadDialog = false;
  public downloadProgress = 0;

  public labelsCollapsed = false;
  public settingsCollapsed = false;

  private destroy$ = new Subject<void>();
  private mousePosition: { x: number; y: number } = { x: 0, y: 0 };
  private navInFlight = false;
  public globalReviewed = 0;
  public globalTotal = 0;

  readonly experimentalPanes = experimentalEditorPanes();

  readonly propagationVisible = signal(false);
  /** The copy button is hovered: its target frames are marked. */
  readonly copyPreview = signal(false);
  /** The frames Copy would write to. */
  readonly copyTargets = computed(
    () => new Set(this.propagation.targetFrameIds(this.propagation.settings().scope)),
  );
  /** The frame bar's ⋯ menu. */
  readonly sequenceMenuItems: MenuItem[] = [
    {
      label: 'Copy settings…',
      icon: 'pi pi-copy',
      command: () => this.propagationVisible.set(true),
    },
    {
      label: 'Play the sequence',
      icon: 'pi pi-play',
      command: () => void this.inspectSequence(),
    },
    { separator: true },
    {
      label: 'Clear the sequence…',
      icon: 'pi pi-trash',
      styleClass: 'menu-item--danger',
      command: () => this.clearSequenceVisible.set(true),
    },
  ];
  readonly clearSequenceVisible = signal(false);
  readonly clearingSequence = signal(false);

  /** Erase every annotation in the open sequence, then reload the frame.
   *  One undo step. */
  async clearSequence(): Promise<void> {
    const sequence = this.sequenceService.currentSequence();
    if (!sequence || this.clearingSequence()) return;

    this.clearingSequence.set(true);
    try {
      const frameIds = this.sequenceService.frames().map((f) => f.id);
      const frames = await this.sequenceUndo.record('clear sequence', frameIds, async () => {
        // A pending autosave landing afterwards would restore the frame.
        await this.ioService.discardPendingSave();
        const erased = await api.clearSequenceAnnotations(sequence.id);
        // Before reloading the canvas, which would read its stale slice.
        this.volume.reload();
        await this.loadCanvas();
        return erased;
      });
      this.clearSequenceVisible.set(false);
      this.notifications.notify({
        severity: 'success',
        summary: 'Sequence cleared',
        detail: `${frames} annotated frame${frames === 1 ? '' : 's'} erased. Ctrl+Z to undo.`,
        life: 4000,
      });
    } catch (error) {
      this.notifications.error('Failed to clear sequence', String(error));
    } finally {
      this.clearingSequence.set(false);
    }
  }

  get propagateTooltip(): string {
    const count = this.propagation.pendingTargetCount();
    if (count === 0) return 'No other frames to copy labels to';

    const { scope, labelScope } = this.propagation.settings();
    const frames = `${count} ${scope === 'following' ? 'following' : 'other'} frame${count === 1 ? '' : 's'}`;
    const labels =
      labelScope === 'active'
        ? `"${this.labelService.activeLabel?.label ?? 'active label'}"`
        : 'all labels';
    return `Copy ${labels} to the ${frames}`;
  }

  /** One-click propagation, with the settings last confirmed in the dialog. */
  public async propagateLabels(): Promise<void> {
    await this.propagation.propagate();
  }

  async ngOnInit() {
    // Look for the user's Python server while the editor is open. Before the
    // first await, so that ngOnDestroy always balances it.
    if (!IS_ANDROID) this.inferenceClient.startDiscovery();
    // Time spent counts for the frame whose annotations the canvas holds. Subscribed
    // before the first await, so the first load is not missed.
    this.ioService.loaded$
      .pipe(takeUntil(this.destroy$))
      .subscribe(() =>
        this.frameTime.setFrame(this.sequenceService.currentFrame()?.id ?? null),
      );
    await this.tauriEvents.initialize();
    this.initSubscriptions();
    this.ngZone.runOutsideAngular(() => {
      window.addEventListener('mousemove', this.updateMousePosition);
    });
  }

  async ngAfterViewInit() {
    if (this.projectService.isOpen()) {
      const frameImage = this.sequenceService.currentFrameImage();

      if (frameImage) {
        await this.initializeCanvas();
      }
    }
  }

  ngOnDestroy() {
    this.destroy$.next();
    this.destroy$.complete();
    if (!IS_ANDROID) this.inferenceClient.stopDiscovery();
    this.volume.disable();
    window.removeEventListener('mousemove', this.updateMousePosition);
    this.frameTime.setFrame(null);
  }

  private initSubscriptions() {

    this.keyboardService.action$
      .pipe(takeUntil(this.destroy$))
      .subscribe((action) => this.handleShortcutAction(action));
    this.keyboardService.tool$
      .pipe(takeUntil(this.destroy$))
      .subscribe((tool) => this.editorService.selectTool(tool));

    this.ioService.requestedReload
      .pipe(takeUntil(this.destroy$))
      .subscribe((shouldReload) => {
        if (shouldReload) {
          this.loadCanvas();
        }
      });

    // Propagation writes other frames straight to the project.
    this.propagation.propagated$
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => this.volume.reload());

    this.volume.sliceStepRequested$
      .pipe(takeUntil(this.destroy$))
      .subscribe((step) => this.stepSlice(step));

    this.volume.sliceSelectRequested$
      .pipe(takeUntil(this.destroy$))
      .subscribe((z) => this.goToSlice(z));

    this.tauriEvents.downloadProgress$
      .pipe(takeUntil(this.destroy$))
      .subscribe((info) => this.handleDownloadProgress(info));

    this.tauriEvents.segmentationStarted$
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => {
        this.uiStateService.setLoading(
          true,
          'Performing mask segmentation (first call may take longer)',
        );
      });

    this.tauriEvents.segmentationCompleted$
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => {
        this.uiStateService.endLoading();
      });
  }

  private handleShortcutAction(action: string) {
    const actionHandlers: Record<string, () => void | Promise<void>> = {
      undo: () => this.editorService.requestUndo(),
      redo: () => this.editorService.requestRedo(),

      toggleAllVisibility: () => {
        this.labelService.switchVisibilityAllSegLabels();
        this.editorService.requestCanvasRedraw();
      },
      nextLabel: () => this.labelService.cycleActive(1),
      previousLabel: () => this.labelService.cycleActive(-1),
      toggleEdges: () => {
        this.editorService.edgesOnly = !this.editorService.edgesOnly;
        this.editorService.requestCanvasRedraw();
      },
      toggleImageProcessing: () => {
        this.editorService.useProcessing = !this.editorService.useProcessing;
        this.editorService.requestCanvasRedraw();
      },
      togglePostProcessing: () => this.togglePostProcessing(),
      zoomIn: () => this.zoomPanService.zoomIn(1.2),
      zoomOut: () => this.zoomPanService.zoomOut(1.2),

      save: async () => {
        await this.save();
      },
      nextSequence: () => this.navigateNext(),
      previousSequence: () => this.navigatePrevious(),
      nextFrame: () => this.stepFrame(1),
      previousFrame: () => this.stepFrame(-1),

      'panMode:start': () => this.editorService.activatePanMode(),
      'panMode:end': () => this.editorService.restoreLastTool(),
      // Alt is held: aiming at an entry selects it on release; a tap without
      // aiming flips to the previous tool.
      'quickMenu:start': () => {
        // The shortcut is bound at the window and can fire before this view exists.
        this.quickAccessMenu()?.open(this.mousePosition);
      },
      'quickMenu:end': () => {
        const menu = this.quickAccessMenu();
        if (!menu) return;
        if (!menu.close()) this.editorService.swapToPreviousTool();
      },
    };

    const handler = actionHandlers[action];
    if (handler) {
      handler();
    }
  }

  // ── Canvas Initialization & Loading ──────────────────────────────────────

  private async initializeCanvas(): Promise<void> {
    const frameImage = this.sequenceService.currentFrameImage();
    if (!frameImage) {
      console.warn('No frame image available');
      return;
    }

    this.stateManagerService.width = frameImage.frame.width;
    this.stateManagerService.height = frameImage.frame.height;
    await this.canvasManagerService.updateCanvasesDimensions();
    // The history may still be that of the frame open when the editor last was.
    this.orchestratorService.resetHistory();
    await this.loadCanvas();
  }

  public async loadCanvas(): Promise<void> {
    const frame = this.sequenceService.currentFrame();
    if (!this.canvas() || !frame) {
      console.warn('Canvas or current frame not available');
      return;
    }

    try {
      // Overtaken by a later load, which records the history.
      if (!(await this.ioService.load())) return;

      // The same frame, reloaded: its history is rebased on what was loaded.
      await this.orchestratorService.captureInitialHistory();

      this.orchestratorService.requestRedraw();
      await this.updateProgressDisplay();
    } catch (error) {
      console.error('Error loading canvas:', error);
    }
  }

  // ── Navigation ───────────────────────────────────────────────────────────

  public async navigateNext(): Promise<void> {
    // One navigation at a time: save, clear and load share the canvas.
    if (this.navInFlight) return;
    this.navInFlight = true;
    this.uiStateService.setLoading(true, 'Loading next sequence');

    try {
      if (!(await this.ioService.saveIfDirty())) return;

      const moved = await this.sequenceService.nextSequence();

      if (moved) {
        await this.handleNavigationSuccess();
      }
    } catch (error) {
      console.error('Error navigating to next:', error);
    } finally {
      this.uiStateService.endLoading();
      this.navInFlight = false;
    }
  }

  public async navigatePrevious(): Promise<void> {
    if (this.navInFlight) return;
    this.navInFlight = true;
    this.uiStateService.setLoading(true, 'Loading previous sequence');

    try {
      if (!(await this.ioService.saveIfDirty())) return;

      const moved = await this.sequenceService.prevSequence();

      if (moved) {
        await this.handleNavigationSuccess();
      }
    } catch (error) {
      console.error('Error navigating to previous:', error);
    } finally {
      this.uiStateService.endLoading();
      this.navInFlight = false;
    }
  }

  /** Move `step` frames within the open sequence, wrapping at either end. */
  public stepFrame(step: number): void {
    const total = this.sequenceService.frameCount();
    if (total < 2) return;
    const from = this.sequenceService.currentFrameIndex();
    void this.changedOfFrame((((from + step) % total) + total) % total);
  }

  /** Move `step` slices in 3D mode, without wrapping. */
  private stepSlice(step: number): void {
    const target = this.sequenceService.currentFrameIndex() + step;
    if (target < 0 || target >= this.sequenceService.frameCount()) return;
    void this.changedOfFrame(target);
  }

  /** Latest slice asked for while a navigation was running (see goToSlice). */
  private pendingSlice: number | null = null;

  /** Go to the frame a slider is being dragged over. Frames are asked for
   *  faster than they load; the latest request wins (see `goToSlice`). */
  public scrubToFrame(index: number): void {
    void this.goToSlice(index);
  }

  /** Go to the frame typed in the frame bar (1-based); a bad entry is reset. */
  public jumpToFrame(field: HTMLInputElement): void {
    const typed = Math.round(Number(field.value));
    if (!Number.isFinite(typed) || typed < 1 || typed > this.totalFrames) {
      field.value = String(this.currentFrameIndex + 1);
      return;
    }
    this.scrubToFrame(typed - 1);
  }

  private async goToSlice(z: number): Promise<void> {
    if (this.navInFlight) {
      this.pendingSlice = z;
      return;
    }
    this.pendingSlice = null;
    if (z !== this.sequenceService.currentFrameIndex()) {
      await this.changedOfFrame(z); // picks up a pending slice when done
    }
  }

  public async inspectSequence(): Promise<void> {
    const sequence = this.sequenceService.currentSequence();
    if (!sequence) return;
    // The inspector reads the project.
    if (!(await this.ioService.saveIfDirty())) return;
    await this.inspection.open(
      [sequence.id],
      this.sequenceService.currentFrameIndex(),
    );
  }

  public setVolumeMode(on: boolean): void {
    if (on) this.volume.enable();
    else this.volume.disable();
  }

  public async changedOfFrame(newFrameIndex: number): Promise<void> {
    if (this.navInFlight) return;
    this.navInFlight = true;
    try {
      if (!(await this.ioService.saveIfDirty())) return;
      await this.sequenceService.selectFrame(newFrameIndex);
      await this.handleNavigationSuccess();
    } catch (error) {
      console.error('Error changing frame:', error);
    } finally {
      this.navInFlight = false;
      // A slice asked for meanwhile (dragging in the 3D mode views).
      if (this.pendingSlice !== null) void this.goToSlice(this.pendingSlice);
    }
  }

  public async selectSequence(sequence: {
    id: number;
    name: string;
    frameCount: number;
    sortOrder: number;
  }): Promise<void> {
    if (this.navInFlight) return;
    this.navInFlight = true;
    try {
      if (!(await this.ioService.saveIfDirty())) return;
      await this.sequenceService.selectSequence(sequence);
      await this.handleNavigationSuccess();
    } catch (error) {
      console.error('Error selecting sequence:', error);
    } finally {
      this.navInFlight = false;
    }
  }

  public async jumpToSequence(id: number): Promise<void> {
    if (this.sequenceService.sequences().length === 0) {
      await this.sequenceService.loadSequences();
    }
    const sequence = this.sequenceService.sequences().find((s) => s.id === id);
    if (sequence) {
      await this.selectSequence(sequence);
    }
  }

  private async handleNavigationSuccess(): Promise<void> {
    const frameImage = this.sequenceService.currentFrameImage();
    if (frameImage) {
      this.stateManagerService.width = frameImage.frame.width;
      this.stateManagerService.height = frameImage.frame.height;

      await this.canvasManagerService.updateCanvasesDimensions();

      // `load()` clears the masks, except in 3D mode, where they are slices of the
      // volume.
      if (await this.ioService.load()) {
        this.orchestratorService.resetHistory();
        await this.orchestratorService.captureInitialHistory();
      }
    }

    this.orchestratorService.requestRedraw();
    await this.updateProgressDisplay();
  }

  // ── Save ─────────────────────────────────────────────────────────────────

  public async save(): Promise<boolean> {
    const success = await this.ioService.save();
    if (success) {
      await this.sequenceService.markCurrentReviewed(true);
    }
    return success;
  }

  /** Mark or unmark the open frame as reviewed, without touching its
   *  annotations. */
  public async toggleFrameReviewed(reviewed: boolean): Promise<void> {
    try {
      await this.sequenceService.markCurrentReviewed(reviewed);
      await this.updateProgressDisplay();
    } catch (error) {
      console.error('Error updating frame reviewed status:', error);
    }
  }

  get isFrameReviewed(): boolean {
    return this.sequenceService.isCurrentFrameReviewed();
  }

  public async toggleSequenceReviewed(reviewed: boolean): Promise<void> {
    try {
      await this.sequenceService.markCurrentSequenceReviewed(reviewed);
      await this.updateProgressDisplay();
    } catch (error) {
      console.error('Error updating sequence reviewed status:', error);
    }
  }

  get isSequenceReviewed(): boolean {
    return this.sequenceService.isCurrentSequenceReviewed();
  }

  // ── Label Helpers ────────────────────────────────────────────────────────

  private togglePostProcessing() {
    if (this.editorService.isDrawingTool()) {
      this.editorService.penPostProcess = !this.editorService.penPostProcess;
    }
    if (this.editorService.isEraser()) {
      this.editorService.eraserPostProcess =
        !this.editorService.eraserPostProcess;
    }
  }

  // ── Event Handlers ───────────────────────────────────────────────────────

  /** An arrow function: the same object is added and removed as a listener. */
  public readonly updateMousePosition = (event: MouseEvent): void => {
    this.mousePosition = { x: event.clientX, y: event.clientY };
  };

  private handleDownloadProgress(info: DownloadProgress) {
    this.displayDownloadDialog = !info.downloaded;
    this.downloadProgress = info.progress;
  }

  // ── Getters for Template ─────────────────────────────────────────────────

  get volumeTooltip(): string {
    if (this.volume.enabled()) {
      return 'Leave 3D mode';
    }
    const reason = this.volume.ineligibility(
      this.sequenceService.frames(),
      this.labelService.listSegmentationLabels.length,
    );
    return reason
      ? `3D mode unavailable: ${reason}`
      : '3D mode: annotate the sequence as a volume (Shift+wheel scrolls slices)';
  }

  get volumeStatusText(): string {
    switch (this.volume.status()) {
      case 'loading':
        return `3D · loading ${Math.round(this.volume.progress() * 100)}%`;
      case 'ready':
        return this.volume.imageReady() ? '3D' : '3D · loading image';
      case 'error':
        return '3D · unavailable';
      default:
        return '3D';
    }
  }

  get isMultiframeActive(): boolean {
    return this.sequenceService.frameCount() > 1;
  }

  /** The settings panel shows when something to configure is toggled. */
  get showSettingsPanel(): boolean {
    return (
      this.editorService.useProcessing ||
      this.editorService.penPostProcess ||
      this.editorService.eraserPostProcess ||
      this.editorService.touchSettingsOpen ||
      this.editorService.smoothStrokes ||
      this.editorService.edgesOnly ||
      this.editorService.showBoundingBox ||
      (this.editorService.showMaskOps && this.isSegmentationProject)
    );
  }

  /** Pixel-level projects: the mask tools apply. */
  get isSegmentationProject(): boolean {
    return (
      this.projectService.isSegmentation() ||
      this.projectService.isInstanceSegmentation()
    );
  }

  get showRightPanel(): boolean {
    return this.showSettingsPanel || this.pythonSegmentation.available();
  }

  get isLoading(): boolean {
    return this.uiStateService.isLoading() || this.sequenceService.loading();
  }

  get loadingStatus(): string {
    return this.uiStateService.loadingStatus();
  }

  get shouldShowLabels(): boolean {
    const config = this.projectService.config();
    return (
      config.segmentation_enabled ||
      config.instance_segmentation_enabled ||
      config.classification_enabled ||
      config.text_description_enabled ||
      config.regression_enabled === true
    );
  }

  get shouldShowLeftPanel(): boolean {
    return this.shouldShowLabels || this.totalSequences > 1;
  }

  get currentFrameIndex(): number {
    return this.sequenceService.currentFrameIndex();
  }

  get totalFrames(): number {
    return this.sequenceService.frameCount();
  }

  get currentSequenceName(): string {
    return this.sequenceService.currentSequence()?.name ?? 'No sequence';
  }

  get currentSequenceIndex(): number {
    const sequences = this.sequenceService.sequences();
    const current = this.sequenceService.currentSequence();
    if (!current) return 0;
    return sequences.findIndex((s) => s.id === current.id);
  }

  get totalSequences(): number {
    return this.sequenceService.sequences().length;
  }

  /** "12 / 87": the open sequence's place in the gallery's list when it is
   *  on it (next/previous follow that list), else in the project. */
  get sequencePosition(): { index: number; total: number } | null {
    const id = this.sequenceService.currentSequence()?.id;
    const inList = this.worklist.indexOf(id);
    if (inList >= 0) return { index: inList + 1, total: this.worklist.size() };
    const index = this.currentSequenceIndex;
    if (index < 0 || this.totalSequences < 2) return null;
    return { index: index + 1, total: this.totalSequences };
  }

  get hasPreviousSequence(): boolean {
    const position = this.sequencePosition;
    return !!position && position.index > 1;
  }

  get hasNextSequence(): boolean {
    const position = this.sequencePosition;
    return !!position && position.index < position.total;
  }

  get globalProgressPercent(): number {
    if (this.globalTotal === 0) return 0;
    return Math.round((this.globalReviewed / this.globalTotal) * 100);
  }

  private async updateProgressDisplay(): Promise<void> {
    const progress = await this.sequenceService.getProgress();
    this.globalReviewed = progress.reviewed;
    this.globalTotal = progress.total;
  }

  /** Off returns to the previous tool, like releasing Space. */

}
