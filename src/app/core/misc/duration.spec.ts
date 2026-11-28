import { formatDuration } from './duration';

describe('formatDuration', () => {
  it('shows nothing for no time', () => {
    expect(formatDuration(0)).toBe('');
    expect(formatDuration(0.6)).toBe('');
    expect(formatDuration(Number.NaN)).toBe('');
  });

  it('picks the unit', () => {
    expect(formatDuration(45.9)).toBe('45 s');
    expect(formatDuration(60)).toBe('1 min');
    expect(formatDuration(59 * 60 + 59)).toBe('59 min');
    expect(formatDuration(3 * 3600 + 5 * 60 + 30)).toBe('3 h 05 min');
  });
});
