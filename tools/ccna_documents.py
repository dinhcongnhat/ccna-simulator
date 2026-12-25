"""Build a private, offline review copy from the supplied CCNA Documents tree."""
import hashlib
import json
import re
import shutil
import subprocess
import tempfile
import zipfile
from pathlib import Path

import fitz

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT.parent / "CCNA Documents"
OUT = ROOT / "apps/web/ccna-preview"
FILTER = 'pdf:impress_pdf_Export:{"ExportHiddenSlides":{"type":"boolean","value":"true"}}'


def digest(data):
    return hashlib.sha256(data).hexdigest()


def natural(path):
    return re.sub(r'\d+', lambda m: m[0].zfill(10), str(path))


def save(name, data):
    path = OUT / name
    if not path.exists() or path.read_bytes() != data:
        path.write_bytes(data)
    return name


def clips(doc, start, end, prefix):
    # All seven letter-size printouts have the same running header and footer.
    result = []
    for page in range(start[0], end[0] + 1):
        top = start[1] - 1 if page == start[0] else 27
        bottom = end[1] - 1 if page == end[0] else 765
        if bottom - top < 3:
            continue
        rect = fitz.Rect(26, top, 586, bottom)
        pix = doc[page].get_pixmap(matrix=fitz.Matrix(2.5, 2.5), clip=rect)
        if not pix.is_monochrome or not pix.is_unicolor:
            result.append(save(f'{prefix}-{page}.png', pix.tobytes('png')))
    if not result:
        raise ValueError(prefix)
    return result


def paper(path):
    part = int(path.stem.split()[-1])
    items = []
    lines = []
    with fitz.open(path) as doc:
        figures = []
        for page in doc:
            figures.extend((page.number, im['bbox'][1]) for im in page.get_image_info())
            for block in page.get_text('dict', flags=0)['blocks']:
                for line in block['lines']:
                    text = ''.join(s['text'] for s in line['spans']).strip()
                    y = line['bbox'][1]
                    if 27 <= y < 765:
                        lines.append((page.number, y, text))
        end = next(i for i, row in enumerate(lines) if row[2].startswith('Comments ('))
        markers = [i for i in range(end) if re.fullmatch(r'Question \d+', lines[i][2])]
        for number, (i, j) in enumerate(zip(markers, markers[1:] + [end]), 1):
            if lines[i][2] != f'Question {number}':
                raise ValueError((part, lines[i]))
            if any('duplicated so we removed' in row[2] for row in lines[i:j]):
                continue
            answer, = [k for k in range(i + 1, j) if lines[k][2].startswith('Answer:')]
            prompt = '\n'.join(row[2] for row in lines[i + 1:answer])
            choices = re.findall(r'^([A-H])\.', prompt, re.M)
            key = lines[answer][2].split(':', 1)[1].strip()
            valid = (re.fullmatch('[A-H]( [A-H])*', key)
                     and choices == list('ABCDEFGH'[:len(choices)]) and len(choices) >= 2
                     and set(key.split()) <= set(choices))
            prefix = f'p{part}-q{number}'
            illustrated = (any(lines[i][:2] <= pos < lines[answer][:2] for pos in figures)
                           or bool(re.search(r'exhibit|diagram|figure', prompt, re.I)))
            items.append(dict(number=number, illustrated=illustrated, page=lines[i][0]+1, text=prompt,
                              images=clips(doc, lines[i], lines[answer], prefix),
                              solution=clips(doc, lines[answer], lines[j], prefix+'-key'),
                              choices=choices if valid else [],
                              key=sorted(key.split()) if valid else []))
    file = save(f'part-{part}.json', json.dumps(items, ensure_ascii=False).encode())
    count = sum(bool(q['key']) for q in items)
    print(part, len(items), count, flush=True)
    return dict(part=part, count=len(items), graded=count, file=file)


def books(files, cache):
    slides = [p for p in files if p.suffix == '.pptx']
    cache.mkdir(exist_ok=True)
    missing = [p for p in slides if not (cache / (p.stem+'.pdf')).exists()]
    if missing:
        with tempfile.TemporaryDirectory() as profile:
            subprocess.run(['soffice', '-env:UserInstallation='+Path(profile).as_uri(),
                            '--headless', '--convert-to', FILTER, '--outdir', cache, *missing],
                           check=True, timeout=900)
    for path in files:
        if not re.fullmatch(r'(ITN|SRWE|ENSA)_Module_\d+', path.stem):
            continue
        pdf = path if path.suffix == '.pdf' else cache / (path.stem+'.pdf')
        with fitz.open(pdf) as doc:
            if path != pdf:
                with zipfile.ZipFile(path) as z:
                    slides = [n for n in z.namelist() if re.fullmatch(r'ppt/slides/slide\d+.xml', n)]
                    if len(doc) != len(slides):
                        raise ValueError(path)
            cover = ' '.join(doc[0].get_text().split())
            title = re.sub(r'^.*?(?=Module \d+:)', '', cover.split('Instructor')[0]).strip() or path.stem
            yield dict(term=int(path.relative_to(SOURCE).parts[0][-1]), title=title,
                       pages=len(doc), file=save(pdf.name, pdf.read_bytes()))


def attachments(files):
    seen = set()
    def add(path, data, archive=False):
        sha = digest(data)
        if sha in seen:
            return
        seen.add(sha)
        term = re.search('kì ([123])', str(path))
        name = ('ZIP · ' if archive else '') + path.name
        yield dict(term=int(term[1]) if term else 0, title=name,
                   file=save(sha[:24]+path.suffix, data))
    for path in files:
        if path.suffix in ('.pkt', '.pka', '.xlsx', '.jpg', '.doc') or path.parent == SOURCE and path.suffix == '.pdf':
            yield from add(path, path.read_bytes())
    for path in files:
        if path.suffix == '.zip':
            with zipfile.ZipFile(path) as z:
                for member in z.infolist():
                    if member.filename.endswith(('.pka', '.pkt')) and member.file_size <= 10000000:
                        yield from add(path.parent / member.filename, z.read(member), True)


def build(cache):
    OUT.mkdir(exist_ok=True)
    files = sorted((p for p in SOURCE.rglob('*') if p.is_file() and not p.name.startswith('~$')), key=natural)
    manifest = dict(books=list(books(files, cache)), files=list(attachments(files)),
                    papers=sorted([paper(p) for p in files if p.parent.name == 'CCNA Exam Question'],
                                  key=lambda x: x['part']))
    if len(manifest['books']) != 47 or len(manifest['papers']) != 7:
        raise ValueError('Incomplete source tree')
    save('sources.json', json.dumps({str(p.relative_to(SOURCE)): digest(p.read_bytes()) for p in files}).encode())
    save('index.json', json.dumps(manifest, ensure_ascii=False).encode())


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as temp:
        build(Path(temp))
