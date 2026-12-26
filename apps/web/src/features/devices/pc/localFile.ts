import { DATA_BYTES, TEXT_LIMIT, isDataFile, typeOfFile, type Pc } from '@ccna-sim/engine';

/** A file of the visitor's own computer: text as it is, pictures, fonts, sounds and films as a data URL. */
export async function readLocalFile(file: File): Promise<string> {
  if (file.size > DATA_BYTES) throw new Error('too large');
  const type = typeOfFile(file.name);
  if (/^(?:image|font|audio|video)\/(?!svg)/.test(type) || /^image\/(?:png|jpeg|gif|webp)$/.test(file.type)) {
    const content = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    // The browser may not know the type of a font: the name of the file says it.
    const known = isDataFile(content) ? content : `data:${type};base64,${content.slice(content.indexOf(',') + 1)}`;
    if (!isDataFile(known)) throw new Error('not a picture, font or sound');
    return known;
  }
  const content = await file.text();
  if (content.includes('\0') || content.length > TEXT_LIMIT) throw new Error('not text, or too large');
  return content;
}

const web = /\.(?:html?|css|m?js|json|xml|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp3|wav|ogg|mp4|webm)$/i;
/** What belongs to a web site in a folder of the lab computer and in the folders below it, by address. */
export function webFiles(pc: Pc, folder: string, base = '/', depth = 0): { path: string; content: string }[] {
  const dir = pc.shares.directory(folder);
  if (!dir) return [];
  return [
    ...dir.files.filter((f) => web.test(f.name)).map((f) => ({ path: base + encodeURIComponent(f.name), content: f.content })),
    ...(depth < 6 ? dir.folders.flatMap((name) => webFiles(pc, folder + '\\' + name, base + encodeURIComponent(name) + '/', depth + 1)) : []),
  ];
}
