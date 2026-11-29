import { TestBed } from '@angular/core/testing';

import { KeypointEditorService, nextSlot } from './keypoint-editor.service';
import { ZoomPanService } from './zoom-pan.service';
import { LabelsService } from '../../../../services/labels/labels.service';
import type { SegLabel } from '../../../../core/interface';
import type { ExternalAction } from './undo-redo.service';

const HAND: SegLabel = {
  id: 1,
  label: 'hand',
  color: '#ff0000',
  isVisible: true,
  shades: null,
  attributes: [{ name: 'occluded', kind: 'bool' }],
  keypoints: { points: ['wrist', 'thumb', 'index'], edges: [[0, 1], [0, 2]] },
};

const CELL: SegLabel = {
  id: 2,
  label: 'cell',
  color: '#00ff00',
  isVisible: true,
  shades: null,
};

describe('KeypointEditorService', () => {
  let service: KeypointEditorService;
  const labels = { activeLabel: HAND as SegLabel | null, listSegmentationLabels: [HAND, CELL] };
  let actions: ExternalAction[];

  beforeEach(() => {
    labels.activeLabel = HAND;
    TestBed.configureTestingModule({
      providers: [
        { provide: LabelsService, useValue: labels },
        { provide: ZoomPanService, useValue: { scale: 1 } },
      ],
    });
    service = TestBed.inject(KeypointEditorService);
    actions = [];
    service.committed$.subscribe((a) => actions.push(a));
  });

  function click(x: number, y: number): void {
    service.onPointerDown({ x, y });
    service.onPointerUp();
  }

  it('places a template set point by point, then starts the next set', () => {
    click(10, 10);
    click(50, 10);
    click(90, 10);
    expect(service.sets().length).toBe(1);
    expect(service.sets()[0].points.map((p) => p.slot)).toEqual([0, 1, 2]);
    expect(service.progress()?.placed).toBe(0);

    click(10, 90);
    expect(service.sets().length).toBe(2);
    expect(service.progress()?.next).toBe('thumb');
  });

  it('finishes a set early, and places free points one set each', () => {
    click(10, 10);
    expect(service.finishSet()).toBeTrue();
    click(60, 60);
    expect(service.sets().length).toBe(2);

    labels.activeLabel = CELL;
    click(100, 100);
    click(140, 140);
    const free = service.sets().filter((s) => s.labelId === CELL.id);
    expect(free.length).toBe(2);
    expect(free.every((s) => s.points.length === 1 && s.points[0].slot == null)).toBeTrue();
  });

  it('drags a point instead of placing one, as one undoable step', () => {
    click(10, 10);
    service.finishSet();
    service.onPointerDown({ x: 12, y: 11 });
    service.onPointerMove({ x: 30, y: 40 });
    service.onPointerUp();
    expect(service.sets().length).toBe(1);
    expect(service.sets()[0].points[0]).toEqual(jasmine.objectContaining({ x: 30, y: 40 }));
    expect(actions.length).toBe(2);

    actions[1].undo();
    expect(service.sets()[0].points[0]).toEqual(jasmine.objectContaining({ x: 10, y: 10 }));
    actions[1].redo();
    expect(service.sets()[0].points[0]).toEqual(jasmine.objectContaining({ x: 30, y: 40 }));
  });

  it('gives the selected point attributes, and saves the labels that changed', () => {
    click(10, 10);
    service.setSelectedAttribute({ name: 'occluded', value: true });
    expect(service.sets()[0].points[0].attributes).toEqual({ occluded: true });
    service.setSelectedAttribute({ name: 'occluded', value: null });
    expect(service.sets()[0].points[0].attributes).toBeUndefined();

    const dirty = service.takeDirty();
    expect(dirty.map((d) => d.labelId)).toEqual([HAND.id]);
    expect(service.hasDirty()).toBeFalse();
  });

  it('deletes a point, and its set with the last point', () => {
    click(10, 10);
    click(50, 10);
    expect(service.deleteSelected()).toBeTrue();
    expect(service.sets()[0].points.length).toBe(1);
    service.onPointerDown({ x: 10, y: 10 });
    service.onPointerUp();
    service.deleteSelected();
    expect(service.sets().length).toBe(0);
  });

  it('ignores an undo step recorded before the frame was reloaded', () => {
    click(10, 10);
    service.setSets([]);
    expect(actions[0].undo()).toBeNull();
  });

  it('finds the first missing slot', () => {
    const set = { id: 's', labelId: 1, points: [{ slot: 0, x: 0, y: 0 }, { slot: 2, x: 0, y: 0 }] };
    expect(nextSlot(set, 3)).toBe(1);
    expect(nextSlot({ ...set, points: [...set.points, { slot: 1, x: 0, y: 0 }] }, 3)).toBeNull();
  });
});
