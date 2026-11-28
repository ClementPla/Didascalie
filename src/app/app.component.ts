import { Component, OnInit, OnDestroy, inject } from '@angular/core';
import { openUrl } from '@tauri-apps/plugin-opener';
import { ToolbarModule } from 'primeng/toolbar';
import { LoadingComponent } from './features/loading/loading.component';
import { Router, RouterOutlet, RouterModule } from '@angular/router';
import { save } from '@tauri-apps/plugin-dialog';
import { confirmDiscardUnsaved } from './guards/unsaved-changes.guard';
import { api } from './lib/api';
import { EditorService } from './features/editor/services/editor.service';
import { TauriEventService } from './services/tauri-event';
import { ThemeService } from './services/theme.service';
import { Button } from 'primeng/button';
import { TooltipModule } from 'primeng/tooltip';
import { BlockUIModule } from 'primeng/blockui';
import { DividerModule } from 'primeng/divider';
import { ToastModule } from 'primeng/toast';
import { MessageService } from 'primeng/api';
import { Subject, takeUntil } from 'rxjs';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { UIStateService } from './services/uistate.service';
import { NotificationService } from './services/notification.service';
import { IOService } from './services/io.service';
import { FrameTimeService } from './services/frame-time.service';
import { FpsDisplayComponent } from "./shared/fps-display/fps-display.component";
import { ProjectService } from './services/project/project.service';
import { UpdateService } from './services/update.service';
import { UserService } from './services/users/user.service';
import { ExperimentalSettingsComponent } from './experimental/experimental-settings/experimental-settings.component';
import { IS_ANDROID } from './core/platform';
import { ConnectionSettingsComponent } from './shared/connection-settings/connection-settings.component';
@Component({
  selector: 'app-root',
  imports: [
    ToolbarModule,
    LoadingComponent,
    RouterOutlet,
    Button,
    TooltipModule,
    RouterModule,
    BlockUIModule,
    DividerModule,
    ToastModule,
    FpsDisplayComponent,
    ExperimentalSettingsComponent,
    ConnectionSettingsComponent,
],
  providers: [MessageService],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent implements OnInit, OnDestroy {
  /** The tablet build has no training stack and no Python bridge. */
  readonly isAndroid = IS_ANDROID;
  private router = inject(Router);
  uiStateService = inject(UIStateService);
  editorService = inject(EditorService);
  notificationService = inject(NotificationService);
  private tauriEvents = inject(TauriEventService);
  private themeService = inject(ThemeService);
  private messageService = inject(MessageService);
  private ioService = inject(IOService);
  private frameTime = inject(FrameTimeService);
  projectService = inject(ProjectService);
  updateService = inject(UpdateService);
  userService = inject(UserService);

  title = 'Didascalie';

  private static readonly DOCS_URL = 'https://didascalie.readthedocs.io/';

  async openDocumentation(): Promise<void> {
    try {
      await openUrl(AppComponent.DOCS_URL);
    } catch (error) {
      console.error('[app] could not open the documentation', error);
    }
  }

  private readonly destroy$ = new Subject<void>();
  private unlistenClose: (() => void) | null = null;

  constructor() {
    this.themeService.init();
  }

  async ngOnInit(): Promise<void> {
    if (IS_ANDROID) {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
      void this.openIncomingProject();
    }
    this.notificationService.toast$
      .pipe(takeUntil(this.destroy$))
      .subscribe((n) =>
        this.messageService.add({
          severity: n.severity,
          summary: n.summary,
          detail: n.detail,
          life: n.life ?? (n.severity === 'error' ? 8000 : 4000),
        }),
      );

    await this.setupCloseGuard();

    try {
      await this.tauriEvents.initialize();
    } catch (error) {
      console.error('Application initialization failed:', error);
      const detail = error instanceof Error ? error.message : String(error);
      this.notificationService.setCriticalError(
        `The application failed to start: ${detail}`,
      );
    }
  }

  /** Save unsaved annotations before the window closes. */
  private async setupCloseGuard(): Promise<void> {
    try {
      const appWindow = getCurrentWindow();
      this.unlistenClose = await appWindow.onCloseRequested(async (event) => {
        // The window closes once this handler returns, unless it prevents it.
        await this.frameTime.flush();
        if (!this.ioService.isDirty()) return;
        event.preventDefault();
        let saved = false;
        try {
          saved = await this.ioService.saveIfDirty();
        } catch (error) {
          console.error('Failed to save before closing:', error);
        }
        if (saved || (await confirmDiscardUnsaved('Close'))) {
          await appWindow.destroy();
        }
      });
    } catch {
      // Not running under Tauri.
    }
  }

  /**
   * Android has no "window is closing" moment: leaving the foreground saves,
   * and coming back checks whether the app was reopened with a project file.
   */
  private readonly onVisibilityChange = (): void => {
    if (document.hidden) {
      void this.frameTime.flush();
      void this.ioService.saveIfDirty();
    } else {
      void this.openIncomingProject();
    }
  };

  /** Open the project the app was launched with ("Open with Didascalie"). */
  private async openIncomingProject(): Promise<void> {
    try {
      const path = await api.takeIncomingProject();
      if (!path) return;
      await this.ioService.saveIfDirty();
      await this.projectService.open(path);
      await this.router.navigate(['/gallery']);
    } catch (error) {
      this.notificationService.error('Could not open project', String(error));
    }
  }

  /** Android: write the open project, annotations included, to a file the
   *  user picks, so it can be sent back. */
  async saveProjectCopy(): Promise<void> {
    try {
      await this.ioService.saveIfDirty();
      const name = this.projectService.projectName() || 'project';
      const location = await save({ defaultPath: `${name}.dida` });
      if (!location) return;
      await api.exportProjectFile(location);
      this.notificationService.success('Copy saved');
    } catch (error) {
      this.notificationService.error('Could not save a copy', String(error));
    }
  }

  ngOnDestroy(): void {
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.unlistenClose?.();
    this.destroy$.next();
    this.destroy$.complete();
    void api.closeProject();
  }

  public reload(): void {
    window.location.reload();
  }

  public isProjectStarted(): boolean {
    return this.projectService.isOpen();
  }

  /** A project is open and someone is logged in. */
  public canWork(): boolean {
    return this.projectService.isOpen() && this.userService.current() !== null;
  }
}