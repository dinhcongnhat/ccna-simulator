import { fileLimit } from '@ccna-sim/engine';
export async function readLocalFile(file: File) {
  if (file.size > 32768) throw Error();
  let content: string;
  if (/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
    content = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  } else {
    content = await file.text();
    if (content.includes('\0') || content.length > fileLimit(file.name)) throw Error();
  }
  return content;
}
