/** What a file on a computer of the lab may be, and how much of it there is room for. */

const MB = 1024 * 1024;
/** Each of the drives C: and D:. */
export const DRIVE_CAPACITY = 5 * MB;
/** Characters of a text file: a page, a style sheet, a script. */
export const TEXT_LIMIT = MB;
/** Bytes of a picture, a font or a sound, and the characters they take as a data URL. */
export const DATA_BYTES = 2 * MB;
export const DATA_LIMIT = Math.ceil(DATA_BYTES / 3) * 4 + 128;
/** Files and web pages of all computers of a lab together: more could not be saved with it. */
export const LAB_CAPACITY = 10 * MB;
export const FOLDER_FILES = 128;
export const FOLDERS = 128;

const TYPES: Record<string, string> = {
  html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', xml: 'application/xml', svg: 'image/svg+xml',
  txt: 'text/plain', csv: 'text/csv', md: 'text/markdown', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', avif: 'image/avif',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm',
};
/** Every type a web server of the lab can be set to answer with. */
export const WEB_TYPES = [...new Set(Object.values(TYPES))];

const header = /^data:([\w.+-]+\/[\w.+-]+);base64,/i;
/** The type of a file that is kept as a data URL. The content is looked at piece by piece: it can be millions of characters. */
export function dataType(content: string): string | undefined {
  const start = header.exec(content);
  if (!start) return undefined;
  const end = content.endsWith('==') ? content.length - 2 : content.endsWith('=') ? content.length - 1 : content.length;
  const from = start[0].length;
  return end > from && !/[^a-z\d+/]/i.test(content.slice(from, end)) ? start[1]!.toLowerCase() : undefined;
}
const binary = /^(?:image\/(?:png|jpeg|gif|webp|avif|x-icon|vnd\.microsoft\.icon)|font\/(?:woff2?|ttf|otf)|audio\/(?:mpeg|wav|ogg)|video\/(?:mp4|webm))$/;
export const isRasterFile = (content: string) => /^data:image\/(?:png|jpeg|webp|gif);/i.test(content) && dataType(content) !== undefined;
export const isDataFile = (content: string) => content.startsWith('data:') && binary.test(dataType(content) ?? '');
export const fitsFile = (content: string) => content.length <= TEXT_LIMIT || (content.length <= DATA_LIMIT && isDataFile(content));

export const typeOfFile = (name: string, content = ''): string => {
  const data = /^data:/i.test(content.slice(0, 5)) ? header.exec(content.slice(0, 200))?.[1] : undefined;
  return data?.toLowerCase() ?? TYPES[/\.([a-z\d]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''] ?? 'text/plain';
};
