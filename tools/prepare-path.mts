import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const raw = (id: string) => JSON.parse(readFileSync(join(process.argv[2]!, id + '.json'), 'utf8'));
const data = raw('report').filter((r: any) => r.status === 'staged' || r.status === 'cached');
const lessons = readFileSync('tools/path-vi.txt', 'utf8')
  .trim()
  .split('\n')
  .map((line, index) => {
    const [id, titleVi, summaryVi] = line.split('|');
    const row = data.find((r: any) => r.url.split('?')[0] === '/lab/' + id);
    if (!row || row.access !== 'START') throw Error(String(id));
    const { body } = raw(id!);
    const briefing = body
      .split('SCENARIO')[1]
      .split(/\nOBJECTIVES?\b/)[0]
      .trim();
    if (!briefing || briefing.includes('TINKY')) throw Error(String(id));
    return {
      key: index + 1,
      id,
      titleVi,
      summaryVi,
      url: row.url,
      title: body.split('\n')[0],
      summary: row.description.split('\n\n')[1],
      briefing,
    };
  });
const checks = raw('knowledge');
const units = raw('foundations').map(({ unit, activities }: any) => ({
  title: unit.access.split('\n\n')[1],
  summary: unit.access.split('\n\n')[2],
  url: unit.url,
  activities: activities
    .filter((a: any) => /open activity/i.test(a.access) && /^\/activity\/[\w-]+$/.test(a.url))
    .map((a: any) => {
      const [, title, summary] = a.access.split('\n\n');
      const { screens } = raw(a.url.slice(10));
      const notes = [
        ...new Set(
          screens.flatMap((s: string) => {
            if (/member access required/i.test(s)) throw Error(a.url);
            const note = s.split('KEEP THIS\n\n')[1]?.split('\n\n')[0] ?? s.split('SCENARIO\n\n')[1]?.split('\n\n')[0];
            return note ? [note] : [];
          }),
        ),
      ];
      return { title, summary, url: a.url, notes };
    }),
}));
const all = units.flatMap((u: any) => u.activities);
if (Object.keys(checks).length !== units.length || Object.keys(checks).some((url) => !all.some((a: any) => a.url === url)))
  throw Error('Incomplete unit coverage');
writeFileSync('apps/web/src/features/academy/knowledge.json', JSON.stringify(checks, null, 2) + '\n');
writeFileSync('apps/web/src/features/academy/pathData.json', JSON.stringify({ lessons, units }, null, 2) + '\n');
