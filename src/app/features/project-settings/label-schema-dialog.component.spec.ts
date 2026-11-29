import { previewable, schemaProblem } from './label-schema-dialog.component';
import { withAttribute } from '../../core/attributes';

describe('schemaProblem', () => {
  it('accepts a sound schema', () => {
    expect(
      schemaProblem({
        attributes: [
          { name: 'grade', kind: 'choice', options: ['1', '2'] },
          { name: 'size', kind: 'number', min: 0, max: 10 },
        ],
        keypoints: { points: ['tip', 'base'], edges: [[0, 1]] },
      }),
    ).toBeNull();
  });

  it('names what is wrong', () => {
    expect(schemaProblem({ attributes: [{ name: '', kind: 'text' }], keypoints: null })).toContain('name');
    expect(
      schemaProblem({
        attributes: [{ name: 'a', kind: 'text' }, { name: 'a', kind: 'bool' }],
        keypoints: null,
      }),
    ).toContain('Two attributes');
    expect(schemaProblem({ attributes: [{ name: 'a', kind: 'choice' }], keypoints: null })).toContain('option');
    expect(
      schemaProblem({ attributes: [{ name: 'n', kind: 'number', min: 5, max: 1 }], keypoints: null }),
    ).toContain('minimum');
    expect(schemaProblem({ attributes: [], keypoints: { points: ['a', 'a'] } })).toContain('same name');
  });
});

describe('withAttribute', () => {
  it('sets, replaces and removes values', () => {
    expect(withAttribute(undefined, { name: 'a', value: 1 })).toEqual({ a: 1 });
    expect(withAttribute({ a: 1 }, { name: 'a', value: 2 })).toEqual({ a: 2 });
    expect(withAttribute({ a: 1, b: true }, { name: 'a', value: null })).toEqual({ b: true });
    expect(withAttribute({ a: 1 }, { name: 'a', value: null })).toBeUndefined();
  });
});

describe('previewable', () => {
  it('draws the fields complete enough to show, each name once', () => {
    const shown = previewable([
      { name: '', kind: 'text' },
      { name: 'source', kind: 'choice', options: ['from masks', 'checked'] },
      { name: 'grade', kind: 'choice' },
      { name: 'source', kind: 'bool' },
      { name: 'note', kind: 'text' },
    ]);
    expect(shown.map((d) => d.name)).toEqual(['source', 'note']);
  });
});
