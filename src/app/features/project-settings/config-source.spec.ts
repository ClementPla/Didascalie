import { Draft, applyDraftEdit, emptyDraft } from './config-source';
import type { ProjectEdit } from '../../lib/api';

function apply(draft: Draft, ...edits: ProjectEdit[]): Draft {
  return edits.reduce(applyDraftEdit, draft);
}

describe('applyDraftEdit', () => {
  it('adds, renames, recolours, reorders and deletes labels', () => {
    let d = apply(
      emptyDraft(),
      { type: 'addLabel', name: ' vessel ', color: '#FF0000' },
      { type: 'addLabel', name: 'disc', color: '#00ff00' },
    );
    expect(d.labels.map((l) => [l.id, l.label, l.color])).toEqual([
      [1, 'vessel', '#ff0000'],
      [2, 'disc', '#00ff00'],
    ]);
    d = apply(
      d,
      { type: 'renameLabel', id: 1, name: 'artery' },
      { type: 'recolorLabel', id: 2, color: '#0000ff' },
      { type: 'reorderLabels', ids: [2, 1] },
    );
    expect(d.labels.map((l) => l.label)).toEqual(['disc', 'artery']);
    d = apply(d, { type: 'deleteLabel', id: 2 });
    expect(d.labels.map((l) => l.id)).toEqual([1]);
  });

  it('refuses what the backend refuses', () => {
    const d = apply(emptyDraft(), { type: 'addLabel', name: 'a', color: '#000000' });
    expect(() => applyDraftEdit(d, { type: 'addLabel', name: 'a', color: '#111111' })).toThrowError(/already/);
    expect(() => applyDraftEdit(d, { type: 'addLabel', name: '  ', color: '#111111' })).toThrowError(/name/);
    expect(() => applyDraftEdit(d, { type: 'recolorLabel', id: 1, color: 'blue' })).toThrowError(/colour/);
    expect(() => applyDraftEdit(d, { type: 'reorderLabels', ids: [] })).toThrowError(/changed/);
  });

  it('keeps classification, text and regression edits in the config', () => {
    const d = apply(
      emptyDraft(),
      { type: 'addMulticlassTask', name: 'quality' },
      { type: 'addClass', task: 'quality', name: 'good' },
      { type: 'renameClass', task: 'quality', name: 'good', newName: 'fine' },
      { type: 'addMultilabelTask', name: 'findings' },
      { type: 'addTextField', name: 'notes' },
      { type: 'addRegressionTask', name: 'age' },
      { type: 'setRegressionTask', name: 'age', dtype: 'int32', min: 0, max: 120 },
      { type: 'setTaskEnabled', task: 'regression', enabled: true },
    );
    expect(d.config.classification_tasks).toEqual([{ name: 'quality', classes: ['fine'], default: null }]);
    expect(d.config.multilabel_task?.name).toBe('findings');
    expect(d.config.text_fields).toEqual(['notes']);
    expect(d.config.regression_tasks).toEqual([{ name: 'age', dtype: 'int32', min: 0, max: 120 }]);
    expect(d.config.regression_enabled).toBeTrue();

    expect(() => applyDraftEdit(d, { type: 'addMultilabelTask', name: 'more' })).toThrowError(/already/);
    expect(() =>
      applyDraftEdit(d, { type: 'setRegressionTask', name: 'age', dtype: 'int32', min: 5, max: 5 }),
    ).toThrowError(/below/);
  });

  it('does not change the draft it was given', () => {
    const before = apply(emptyDraft(), { type: 'addTextField', name: 'notes' });
    applyDraftEdit(before, { type: 'deleteTextField', name: 'notes' });
    expect(before.config.text_fields).toEqual(['notes']);
  });
});
