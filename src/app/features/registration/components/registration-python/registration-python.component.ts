import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { PanelModule } from 'primeng/panel';
import { TooltipModule } from 'primeng/tooltip';

import { IS_ANDROID } from '../../../../core/platform';
import type { PythonFunction } from '../../../../lib/api';
import { InferenceClientService } from '../../../../services/inference-client.service';
import { NotificationService } from '../../../../services/notification.service';
import { errorMessage } from '../../../../core/misc/text';
import { RegistrationStateService } from '../../registration-state.service';

/** A keypoint function as the panel lists it. */
interface KeypointFunction {
  name: string;
  doc: string;
}

/**
 * The user's Python keypoint functions, in a collapsible column on the right,
 * as the editor shows its segmentation functions. Present only while the
 * Python process serves at least one; where it listens is set from the top
 * bar's connection settings.
 */
@Component({
  selector: 'app-registration-python',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonModule, PanelModule, TooltipModule],
  template: `
    @if (functions().length) {
      <aside class="py-column" [class.py-column--collapsed]="collapsed()">
        <p-button
          class="py-column__toggle"
          [icon]="collapsed() ? 'pi pi-angle-left' : 'pi pi-angle-right'"
          size="small"
          severity="secondary"
          [text]="true"
          [rounded]="true"
          [pTooltip]="collapsed() ? 'Show the Python functions' : 'Hide the Python functions'"
          tooltipPosition="left"
          [ariaLabel]="collapsed() ? 'Show the Python functions' : 'Hide the Python functions'"
          [ariaExpanded]="!collapsed()"
          (onClick)="collapsed.set(!collapsed())"
        />
        @if (!collapsed()) {
          <p-panel>
            <ng-template #header>
              <div class="panel-title">
                <span class="p-panel-title">Python functions</span>
                <small
                  class="panel-title__endpoint"
                  pTooltip="Served by your Python process. Stop it and this panel goes away."
                  tooltipPosition="left"
                  >{{ endpoint() }}</small
                >
              </div>
            </ng-template>

            <section class="fn-group">
              <h4 class="fn-group__title">Keypoints for this pair</h4>
              @for (fn of functions(); track fn.name) {
                <article class="fn-card">
                  <div class="fn-row">
                    <div class="fn-row__text">
                      <span class="fn-row__name">{{ fn.name }}</span>
                      @if (fn.doc) {
                        <small class="fn-row__doc">{{ fn.doc }}</small>
                      }
                    </div>
                    <p-button
                      icon="pi pi-play"
                      severity="secondary"
                      [outlined]="true"
                      size="small"
                      [loading]="running() === fn.name"
                      [disabled]="running() !== null || !framesReady()"
                      [pTooltip]="runTooltip(fn)"
                      tooltipPosition="left"
                      [ariaLabel]="'Run ' + fn.name + ' on this pair'"
                      (onClick)="run(fn)"
                    />
                  </div>
                </article>
              }
            </section>
          </p-panel>
        }
      </aside>
    }
  `,
  styleUrls: [
    '../../../editor/python-functions/python-functions.component.scss',
    './registration-python.component.scss',
  ],
})
export class RegistrationPythonComponent implements OnInit, OnDestroy {
  private readonly inference = inject(InferenceClientService);
  private readonly state = inject(RegistrationStateService);
  private readonly notifications = inject(NotificationService);

  readonly framesReady = this.state.framesReady;
  readonly collapsed = signal(false);
  /** Name of the function in flight: the Python server answers one call at a
   *  time. */
  readonly running = signal<string | null>(null);

  readonly endpoint = computed(() => {
    const { host, port } = this.inference.endpoint();
    return `${host}:${port}`;
  });

  /** The keypoint functions served. Older servers list only their names. */
  readonly functions = computed<KeypointFunction[]>(() => {
    if (IS_ANDROID) return [];
    const described = this.inference
      .functions()
      .filter((f: PythonFunction) => f.kind === 'keypoints');
    if (described.length) return described.map((f) => ({ name: f.name, doc: f.doc }));
    return this.inference.registered().map((name) => ({ name, doc: '' }));
  });

  ngOnInit(): void {
    if (!IS_ANDROID) this.inference.startDiscovery();
  }

  ngOnDestroy(): void {
    if (!IS_ANDROID) this.inference.stopDiscovery();
  }

  runTooltip(fn: KeypointFunction): string {
    if (!this.framesReady()) return 'Choose a reference and a moving frame first.';
    return `Run ${fn.name} on the reference and moving frames. The pairs it finds are added to those placed.`;
  }

  async run(fn: KeypointFunction): Promise<void> {
    const ref = Number(this.state.referenceFrameId());
    const moving = Number(this.state.movingFrameId());
    if (!Number.isFinite(ref) || !Number.isFinite(moving) || this.running()) return;

    this.running.set(fn.name);
    try {
      const pairs = await this.inference.findKeypoints(fn.name, ref, moving, this.state.pairs());
      this.state.applyPrefillPairs(pairs);
    } catch (error) {
      this.notifications.error(`${fn.name} failed`, errorMessage(error));
    } finally {
      this.running.set(null);
    }
  }
}
