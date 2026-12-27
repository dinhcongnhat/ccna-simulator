// The home page uses this file: it must not import the engine (2 MB).

/**
 * A chapter of the catalogue. Both editions share the address, the labs and the shelf; pages differ.
 * Documents added on the admin page have number 0 and one file for both languages.
 */
export interface Chapter {
  term: number;
  no: number;
  title: string;
  en: string;
  icon: string;
  pages: number;
  enPages: number;
  file: string;
}
type Mark = { position: number; furthest: number; completed: boolean; updatedAtUtc: string };

export const bookTitle = (book: Pick<Chapter, 'no' | 'title' | 'en'>, vi: boolean) =>
  !book.no ? (vi ? book.title : book.en) : vi ? `Chương ${book.no}. ${book.title}` : `Chapter ${book.no}. ${book.en}`;

/** The PDF, page count and console file of a chapter in the language of the reader. */
export const edition = (book: Pick<Chapter, 'file' | 'pages' | 'enPages'>, vi: boolean) => ({
  file: vi || book.file.startsWith('doc-') ? book.file : book.file.replace('.pdf', '-en.pdf'),
  pages: vi ? book.pages : book.enPages,
  desk: './books/' + book.file.replace(/^ONL-(.*)\.pdf$/, '$1') + (vi ? '' : '.en') + '.json',
});

/** Reading progress of a chapter, in pages of this edition. A place kept in the other language carries over. */
export function placeIn<T extends Mark>(marks: Partial<Record<string, T>>, book: Pick<Chapter, 'file' | 'pages' | 'enPages'>, vi: boolean): Mark | undefined {
  const own = edition(book, vi);
  const other = edition(book, !vi);
  const [here, there] = [marks['book:' + own.file], marks['book:' + other.file]];
  const page = (n: number) => Math.min(own.pages, Math.max(1, Math.round((n / other.pages) * own.pages)));
  const moved = there && { ...there, position: page(there.position), furthest: page(there.furthest) };
  if (!here || !moved) return here ?? moved;
  const last = here.updatedAtUtc >= moved.updatedAtUtc ? here : moved;
  return { ...last, furthest: Math.max(here.furthest, moved.furthest), completed: here.completed || moved.completed };
}
