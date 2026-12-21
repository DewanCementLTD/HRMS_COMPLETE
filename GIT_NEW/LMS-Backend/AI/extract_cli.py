"""
One-shot CV text extraction for the careers portal (called by Node).

    python extract_cli.py <file>

Prints one JSON line: {"ok", "text", "method", "page_count", "detected_job_title", "error"}.
PDFs go through the existing cv_extractor (text-first, Tesseract OCR fallback).
DOCX is read from its XML (stdlib only). Legacy .doc has no extractor: ok=false.
"""

from __future__ import annotations

import json
import re
import sys
import zipfile
from pathlib import Path


def _docx_text(path: Path) -> str:
    with zipfile.ZipFile(path) as z:
        xml = z.read("word/document.xml").decode("utf-8", errors="ignore")
    xml = re.sub(r"</w:p>|<w:br/>|</w:tc>", "\n", xml)
    text = re.sub(r"<[^>]+>", "", xml)
    for ent, ch in (("&amp;", "&"), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", '"'), ("&apos;", "'")):
        text = text.replace(ent, ch)
    return re.sub(r"\n\s*\n+", "\n", text).strip()


def main(arg: str) -> dict:
    path = Path(arg)
    ext = path.suffix.lower()
    if ext == ".pdf":
        from cv_extractor import extract_text
        r = extract_text(path)
        return {"ok": bool(r.text.strip()), "text": r.text, "method": r.method,
                "page_count": r.page_count, "detected_job_title": r.detected_job_title}
    if ext == ".docx":
        from cv_extractor import parse_sections, detect_job_title
        text = _docx_text(path)
        return {"ok": bool(text), "text": text, "method": "docx", "page_count": None,
                "detected_job_title": detect_job_title(text, parse_sections(text)) if text else None}
    return {"ok": False, "text": "", "method": "unsupported", "page_count": None,
            "detected_job_title": None, "error": f"No text extractor for {ext or 'this'} files"}


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        out = main(sys.argv[1])
    except Exception as e:  # corrupt / encrypted / unreadable file
        out = {"ok": False, "text": "", "method": "error", "page_count": None,
               "detected_job_title": None, "error": f"{type(e).__name__}: {e}"}
    print(json.dumps(out, ensure_ascii=False))
