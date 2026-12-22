import { describe, expect, it } from 'vitest';
import { ANNOTATION_LIMITS, LabRun, MAX_ANNOTATIONS, readAnnotations, type LabDefinition } from '../src';
import sample from '../../../docs/examples/enterprise-operations.cnetlab.json';

describe('zones and notes', () => {
  it('come with the lab, in order and untouched', () => {
    const run = new LabRun(sample as unknown as LabDefinition);
    expect(run.annotations).toEqual(sample.topology.annotations);
  });

  it('from a file edited by hand are put right, or left out', () => {
    expect(readAnnotations('nonsense')).toEqual([]);
    const [zone, note, ...rest] = readAnnotations([
      { type: 'zone', id: 'a b', at: ['x', 5], size: [1, 1e9], color: 'red; background:url(x)', opacity: 9, title: 'T'.repeat(500), shape: 'star' },
      { type: 'note', id: 'n', at: [1.4, 2.6], text: 7, fontSize: 900 },
      { type: 'script', id: 'x' }, null, 3,
    ]);
    expect(zone).toEqual({ type: 'zone', id: 'a1', at: [0, 5], size: [ANNOTATION_LIMITS.minSize, ANNOTATION_LIMITS.maxSize], color: '#2563eb', opacity: 1, title: 'T'.repeat(ANNOTATION_LIMITS.title), shape: 'rect', border: 'solid' });
    expect(note).toMatchObject({ type: 'note', id: 'n', at: [1, 3], text: '7', fontSize: ANNOTATION_LIMITS.maxFont });
    expect(rest).toEqual([]);
    const many = readAnnotations(Array.from({ length: MAX_ANNOTATIONS + 50 }, () => ({ type: 'note', id: 'same', text: 'x' })));
    expect(many).toHaveLength(MAX_ANNOTATIONS);
    expect(new Set(many.map((a) => a.id)).size).toBe(MAX_ANNOTATIONS);
  });
});
