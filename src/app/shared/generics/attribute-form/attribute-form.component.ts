import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { InputNumberModule } from 'primeng/inputnumber';
import { InputTextModule } from 'primeng/inputtext';
import { MultiSelectModule } from 'primeng/multiselect';
import { SelectModule } from 'primeng/select';
import { ToggleSwitchModule } from 'primeng/toggleswitch';

import type { AttributeDef } from '../../../lib/generated/AttributeDef';
import type { AttributeValue } from '../../../lib/generated/AttributeValue';
import { AttributeChange, AttributeValues } from '../../../core/attributes';

let nextFormId = 0;

/**
 * The form for the attributes of an object (a vector shape, a keypoint): one
 * control per definition of its label. Emits each change; the owner stores it
 * (and records it for undo). A text field reports on blur or Enter, not per
 * keystroke, so a word typed is one undo step.
 */
@Component({
  selector: 'app-attribute-form',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule,
    InputNumberModule,
    InputTextModule,
    MultiSelectModule,
    SelectModule,
    ToggleSwitchModule,
  ],
  template: `
    @for (def of defs(); track def.name) {
      @let id = fieldId(def.name);
      @let value = values()?.[def.name];
      <div class="attr" [class.attr--inline]="def.kind === 'bool'">
        <label class="attr__label" [attr.for]="id">{{ def.name }}</label>
        @switch (def.kind) {
          @case ('bool') {
            <p-toggleswitch
              [inputId]="id"
              [ngModel]="value === true"
              (ngModelChange)="emit(def, $event)"
            />
          }
          @case ('choice') {
            <p-select
              [inputId]="id"
              [options]="def.options ?? []"
              [ngModel]="value ?? null"
              (ngModelChange)="emit(def, $event)"
              [showClear]="true"
              placeholder="—"
              size="small"
              appendTo="body"
              [fluid]="true"
            />
          }
          @case ('multichoice') {
            <p-multiselect
              [inputId]="id"
              [options]="def.options ?? []"
              [ngModel]="value ?? []"
              (ngModelChange)="emit(def, $event.length ? $event : null)"
              placeholder="—"
              display="chip"
              size="small"
              appendTo="body"
              [fluid]="true"
            />
          }
          @case ('number') {
            <p-inputnumber
              [inputId]="id"
              [ngModel]="value ?? null"
              (ngModelChange)="emit(def, $event)"
              [min]="$any(def.min)"
              [max]="$any(def.max)"
              [maxFractionDigits]="def.integer ? 0 : 6"
              [useGrouping]="false"
              size="small"
              [fluid]="true"
            />
          }
          @default {
            <input
              pInputText
              [id]="id"
              [value]="value ?? ''"
              (blur)="emitText(def, $event)"
              (keydown.enter)="$any($event.target).blur()"
              pSize="small"
              class="w-full"
            />
          }
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      min-width: 12rem;
    }

    .attr {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
      min-width: 0;

      &--inline {
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem;
      }

      &__label {
        font-size: 0.8rem;
        font-weight: 600;
      }
    }
  `,
})
export class AttributeFormComponent {
  readonly defs = input.required<readonly AttributeDef[]>();
  readonly values = input<AttributeValues | undefined>();
  readonly changed = output<AttributeChange>();

  private readonly formId = nextFormId++;

  fieldId(name: string): string {
    return `attr-${this.formId}-${name.replace(/[^\w-]+/g, '_')}`;
  }

  emit(def: AttributeDef, value: AttributeValue | null | undefined): void {
    const next = value === undefined || value === '' ? null : value;
    if (next === (this.values()?.[def.name] ?? null)) return;
    this.changed.emit({ name: def.name, value: next });
  }

  emitText(def: AttributeDef, event: Event): void {
    const text = (event.target as HTMLInputElement).value.trim();
    this.emit(def, text === '' ? null : text);
  }
}
