"""Create only learner-facing PDFs and metadata from the private v7 preview."""
import argparse
import json
from pathlib import Path
import fitz

parser = argparse.ArgumentParser()
parser.add_argument("output", type=Path)
args = parser.parse_args()
src = Path(__file__).resolve().parents[1] / "apps/web/ccna-preview"
args.output.mkdir(exist_ok=True, parents=True)
books = json.loads((src / "index.json").read_text())["books"]
assert [sum(b["term"] == term for b in books) for term in [1, 2, 3]] == [17, 16, 14]
for b in books:
    with fitz.open(src / b["file"]) as original:
        text = [" ".join(page.get_text().lower().split()) for page in original]
        objective = next(i for i, line in enumerate(text)
                         if "module objectives" in line or (b["file"] == "ITN_Module_8.pdf" and "module 8: topics" in line))
        first = objective - 1
        assert first >= 0 and "module" in text[first] and "instructor" not in text[first], b
        assert not any("instructor materials" in s or "instructor planning guide" in s for s in text[first:]), b
        with fitz.open() as clean:
            clean.insert_pdf(original, from_page=first, links=False, annots=False)
            clean.save(args.output / b["file"], deflate=True, garbage=4)
            b["pages"] = len(clean)
    with fitz.open(args.output / b["file"]) as check:
        assert len(check) == b["pages"] and check[0].get_text() and not check.embfile_count()
        for page in check:
            page.get_pixmap(matrix=fitz.Matrix(0.05, 0.05))
for t in [1, 2, 3]:
    print(t, sum(b["pages"] for b in books if b["term"] == t))
(args.output / "index.json").write_text(json.dumps(books, ensure_ascii=False, indent=2) + "\n")
