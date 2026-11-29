import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output
} from '@angular/core';
import { FormsModule } from '@angular/forms';

import { MIN_HOMOGRAPHY_PAIRS } from '../../registration.model';
import {
  RegistrationStateService,
  RegistrationCase,
  colorForIndex,
} from '../../registration-state.service';
import { ButtonModule } from 'primeng/button';
import { DividerModule } from 'primeng/divider';
import { TagModule } from 'primeng/tag';
import { TooltipModule } from 'primeng/tooltip';

export interface FrameOption {
  id: string;
  label: string;
}

@Component({
  selector: 'app-registration-sidebar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule,
    FormsModule,
    ButtonModule,
    DividerModule,
    TagModule,
    TooltipModule,
  ],
  templateUrl: './registration-sidebar.component.html',
  styleUrl: './registration-sidebar.component.scss',
})
export class RegistrationSidebarComponent {
  public readonly state = inject(RegistrationStateService);
  public readonly canFit = this.state.canFit;
  public readonly collapsed = this.state.sidebarCollapsed;
  public readonly colorForIndex = colorForIndex;
  public readonly fitSummary = this.state.fitSummary;
  public readonly framesReady = this.state.framesReady;
  public readonly hoveredPairId = this.state.hoveredPairId;
  public readonly isAwaiting = this.state.isAwaitingMoving;
  public readonly pairCount = this.state.pairCount;

  public readonly pairs = this.state.pairs;

  // Pairs still needed to fit a homography.
  public readonly pairsNeeded = computed(() =>
    Math.max(0, MIN_HOMOGRAPHY_PAIRS - this.pairCount()),
  );
  public readonly backClicked = output<void>();
  public readonly frameOptions = input<FrameOption[]>([]);
  public readonly movingFrameChange = output<string>();
  public readonly referenceFrameChange = output<string>();

  // ── Registration cases (multiple frame pairs per sequence) ────────────────
  public readonly cases = this.state.cases;
  public readonly activeCaseKey = this.state.activeCaseKey;
  public readonly caseSelected = output<RegistrationCase>();
  public readonly caseDeleted = output<RegistrationCase>();
  public readonly newCaseRequested = output<void>();

  public frameLabel(id: string): string {
    return this.frameOptions().find((f) => f.id === id)?.label ?? `Frame ${id}`;
  }

  public isActiveCase(c: RegistrationCase): boolean {
    return this.activeCaseKey() === `${c.referenceFrameId}:${c.movingFrameId}`;
  }

  public get selectedMovingFrameId(): string {
    return this.state.movingFrameId() ?? '';
  }

  public set selectedMovingFrameId(v: string) {
    if (v) this.movingFrameChange.emit(v);
  }

  // ── Frame selector bindings (two-way) ────────────────────────────────────
  public get selectedReferenceFrameId(): string {
    return this.state.referenceFrameId() ?? '';
  }

  public set selectedReferenceFrameId(v: string) {
    if (v) this.referenceFrameChange.emit(v);
  }

  public residualColor(pairId: string): string {
    const s = this.fitSummary();
    if (!s || s.maxError === 0) return '#5fb874';
    const ratio = this.residualForPair(pairId) / s.maxError;
    if (ratio < 0.33) return '#5fb874';
    if (ratio < 0.66) return '#f0a500';
    return '#e35d6a';
  }

  // ── Residual helpers (template-facing) ──────────────────────────────────
  public residualForPair(pairId: string): number {
    const s = this.fitSummary();
    if (!s) return 0;
    return s.residuals.find((r) => r.pairId === pairId)?.error ?? 0;
  }

  public setHovered(id: string | null): void {
    this.state.setHoveredPair(id);
  }

  public toggleCollapsed(): void {
    this.state.toggleSidebar();
  }
}
