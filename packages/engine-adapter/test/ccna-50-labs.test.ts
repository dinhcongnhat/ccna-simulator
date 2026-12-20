import { describe, expect, it } from 'vitest';
import { LABS, LabRun, findLab } from '@ccna-sim/engine';
import { ImportQuestionItemSchema } from '@ccna-sim/contracts';
import { wrapUpstreamLabRun } from '../src/fixtures';
import { CORE_50_CCNA_LAB_IDS } from '../../../apps/web/src/features/academy/ccnaLabsVi';
import pdfQuestionsRaw from '../../../apps/web/src/features/academy/pdfQuestionsData.json';

describe('Curated 50 Core CCNA Labs (2D + 3D Rack) & 246 PDF Question Bank', () => {
  it('mounts every single one of the 50 Core CCNA Labs into 3D Rack Data Center without error', () => {
    expect(CORE_50_CCNA_LAB_IDS).toHaveLength(50);
    expect(new Set(CORE_50_CCNA_LAB_IDS).size).toBe(50);
    expect(LABS.length).toBeGreaterThanOrEqual(84);

    for (const id of CORE_50_CCNA_LAB_IDS) {
      const lab = findLab(id);
      expect(lab, `Lab ${id} must exist in @ccna-sim/engine`).toBeDefined();
      const run = new LabRun(lab!);
      const { physical, adapter } = wrapUpstreamLabRun(run);
      expect(physical.devices.length).toBeGreaterThan(0);
      expect(adapter.topology.devices.size).toBe(run.topology.devices.size);
    }
  });

  it('validates all 246 processed PDF questions (answers, explanations, recreated SVG topologies) against Zod schema', () => {
    const items = pdfQuestionsRaw as unknown[];
    expect(items).toHaveLength(246);

    let topoCount = 0;
    let cliCount = 0;
    let matchCount = 0;

    items.forEach((raw, idx) => {
      const parsed = ImportQuestionItemSchema.safeParse(raw);
      expect(parsed.success, `Q${idx + 1} failed schema: ${parsed.success ? '' : parsed.error.message}`).toBe(true);
      if (!parsed.success) return;
      const q = parsed.data;
      expect(q.explanation.length).toBeGreaterThan(15);
      if (q.type === 'matching') {
        expect((q.matchingPairs ?? []).length).toBeGreaterThanOrEqual(2);
        matchCount++;
      } else {
        expect(q.choices.length).toBeGreaterThanOrEqual(2);
        expect(q.correctChoiceIds.length).toBeGreaterThanOrEqual(1);
        const ids = new Set(q.choices.map((c) => c.id));
        for (const cid of q.correctChoiceIds) expect(ids.has(cid)).toBe(true);
      }
      if (q.topology) {
        topoCount++;
        const nodeIds = new Set(q.topology.nodes.map((n) => n.id));
        for (const lk of q.topology.links) {
          expect(nodeIds.has(lk.from)).toBe(true);
          expect(nodeIds.has(lk.to)).toBe(true);
        }
      }
      if (q.cliExhibit) cliCount++;
    });

    expect(topoCount).toBeGreaterThanOrEqual(25);
    expect(cliCount).toBeGreaterThanOrEqual(50);
    expect(matchCount).toBeGreaterThanOrEqual(15);
  });
});
