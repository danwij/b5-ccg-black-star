"""Extract the dated R2 packet without changing its wording or adjudicating precedence.

Usage: python tools/import/src/extract-rulings.py path/to/Rulings.pdf
Requires PyMuPDF. The checked-in JSON makes normal imports independent of Python/network.
"""
import hashlib
import json
from pathlib import Path
import re
import sys
import pymupdf

path = Path(sys.argv[1])
document = pymupdf.open(path)
entries = []
for page_index, page in enumerate(document):
    text = page.get_text()
    # The PDF's logical stream places each date before its subject and related cards.
    matches = list(re.finditer(r"(?m)^(\d{4}/\d{2}/\d{2})\s*\n", text))
    for index, match in enumerate(matches):
        chunk = text[match.end():matches[index + 1].start() if index + 1 < len(matches) else len(text)]
        header, body = chunk.split("Relates to:", 1)
        lines = body.splitlines()
        related = lines[0].strip()
        body = "\n".join(lines[1:]).split("Rule/Card:")[0].strip()
        # A merged Rule/Card block can precede the body in extraction order.
        entries.append({
            "id": f"R2:p{page_index + 1}:e{index + 1}",
            "subject": header.strip(), "related": related,
            "text": re.sub(r"\s+", " ", body),
            "rulingDate": match[1].replace("/", "-"), "page": page_index + 1,
        })

output = Path(__file__).resolve().parents[3] / "packages/card-catalog/data/rulings-r2.json"
output.parent.mkdir(parents=True, exist_ok=True)
output.write_text(json.dumps({
    "sourceTitle": "Babylon 5 Rulings Update (compiled 2001-07-17)",
    "sourceUrl": "https://obj.vassalengine.org/images/b/b1/Rulings.pdf",
    "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    "entries": entries,
}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(f"Extracted {len(entries)} entries from {len(document)} pages")
