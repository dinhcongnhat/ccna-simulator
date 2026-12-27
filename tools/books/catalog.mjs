// node tools/books/catalog.mjs <release folder> [build folder …]
// Joins the index.json of the builds in both languages into the release folder, for the API,
// and writes the catalogue of the web app: one row per chapter with the page count of each edition.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [out, ...builds] = process.argv.slice(2);
const books = new Map();
for (const dir of builds.length ? builds : [out]) for (const b of JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'))) books.set(b.file, b);
const list = [...books.values()].sort((a, b) => a.term - b.term || a.no - b.no || a.file.length - b.file.length);
const missing = list.filter((b) => !existsSync(join(out, b.file)));
if (missing.length) throw Error('No PDF for ' + missing.map((b) => b.file).join(', '));
const chapters = list.filter((b) => !b.file.endsWith('-en.pdf')).map(({ term, no, title, icon, pages, file }) => {
  const english = books.get(file.replace('.pdf', '-en.pdf'));
  if (!english) throw Error('No English edition of ' + file);
  return { term, no, title, en: english.title, icon, pages, enPages: english.pages, file };
});
if (chapters.length * 2 !== list.length) throw Error('An English chapter has no Vietnamese one');
writeFileSync(join(out, 'index.json'), JSON.stringify(list, null, 1) + '\n');
writeFileSync(new URL('../../apps/web/src/features/academy/textbooks.json', import.meta.url), JSON.stringify(chapters, null, 1) + '\n');
console.log(`${chapters.length} chapters, ${chapters.reduce((n, b) => n + b.pages, 0)} pages in Vietnamese, ${chapters.reduce((n, b) => n + b.enPages, 0)} in English`);
