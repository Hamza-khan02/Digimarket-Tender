"""``DocumentInspector`` - reads a standalone PDF / XLS / XLSX / ZIP for a reviewer.

It returns what is *in* the document - page text, scanned-or-not, the parsed IREPS NIT
or BOQ table (via the engine's own parsers) - plus **candidate values with evidence**
(page and snippet) for estimated value, EMD, closing date and tender reference.

Candidates are suggestions only. PRISM never writes them into a tender without a person
choosing "Apply"; each applied value is stored as a revision together with its evidence.
"""
from __future__ import annotations

import logging
import os
import re
import zipfile
from pathlib import Path

from tender_extractor.extractors.dates import parse_datetime, to_datetime_str
from tender_extractor.extractors.money import parse_amount

log = logging.getLogger("prism.inspector")

MAX_TEXT_PREVIEW = 60_000
MIN_CHARS_PER_PAGE = 40          # same scanned-PDF rule as the engine's ireps_nit
MAX_CANDIDATES_PER_FIELD = 5

_LABELS = {
    "est_amount": re.compile(
        r"(estimated|advertised|approximate)\s+(tender\s+|contract\s+|project\s+)?(value|cost|amount)"
        r"|tender\s+value|value\s+of\s+(the\s+)?(work|contract)|contract\s+value|estimated\s+rate"
        r"|valeur\s+(totale\s+)?estim[ée]e|montant\s+estim[ée]", re.I),
    "earnest_money_deposit": re.compile(r"\bE\.?\s?M\.?\s?D\b|earnest\s+money(\s+deposit)?|bid\s+security", re.I),
    "notice_deadline": re.compile(
        r"(bid|tender|offer)?\s*(submission|closing|due)\s*(end\s*)?(date|time)|last\s+date(\s+and\s+time)?"
        r"|deadline|date\s+limite", re.I),
    "notice_no": re.compile(
        r"\b(tender|nit|bid|e-?tender)\s*(no|number|id|ref(erence)?)\b\.?|\breference\s+(no|number)\b"
        r"|\bavis\s+n[°o]", re.I),
}
_CURRENCY = re.compile(r"(INR|Rs\.?|₹|EUR|€|GBP|£|USD|\$)", re.I)
_CURRENCY_CODES = {"inr": "INR", "rs": "INR", "rs.": "INR", "₹": "INR", "eur": "EUR", "€": "EUR",
                   "gbp": "GBP", "£": "GBP", "usd": "USD", "$": "USD"}
_REFERENCE_TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9/\-_.()]{3,80}")


def _kind(path: Path) -> str:
    head = path.read_bytes()[:8]
    if head.startswith(b"%PDF"):
        return "pdf"
    if head.startswith(b"\xd0\xcf\x11\xe0"):
        return "xls"
    if head.startswith(b"PK"):
        with zipfile.ZipFile(path) as archive:
            names = set(archive.namelist())
        return "xlsx" if "[Content_Types].xml" in names and any(n.startswith("xl/") for n in names) else "zip"
    raise ValueError("unsupported file type (expected PDF, XLS, XLSX or ZIP)")


def _value_after_label(line: str, match: re.Match, following: str) -> str:
    rest = line[match.end():].lstrip(" :-–=\t")
    return rest if rest.strip() else following


def find_candidates(pages: list[str]) -> list[dict]:
    found: dict[str, list[dict]] = {name: [] for name in _LABELS}
    for page_no, text in enumerate(pages, start=1):
        lines = [ln.strip() for ln in text.splitlines()]
        for i, line in enumerate(lines):
            following = lines[i + 1] if i + 1 < len(lines) else ""
            for name, pattern in _LABELS.items():
                if len(found[name]) >= MAX_CANDIDATES_PER_FIELD:
                    continue
                match = pattern.search(line)
                if not match:
                    continue
                raw = _value_after_label(line, match, following)[:200]
                candidate = _interpret(name, raw)
                if candidate is None:
                    continue
                if any(c["value"] == candidate["value"] for c in found[name]):
                    continue
                snippet = " ".join(x for x in (lines[i - 1] if i else "", line, following) if x)[:400]
                found[name].append({"field": name, **candidate, "raw": raw, "page": page_no,
                                    "evidence": snippet, "method": "label_match"})
    return [c for items in found.values() for c in items]


def _interpret(name: str, raw: str) -> dict | None:
    if name in ("est_amount", "earnest_money_deposit"):
        amount = parse_amount(raw)
        if amount is None or amount <= 0:
            return None
        currency = _CURRENCY.search(raw)
        value: float | str = amount if name == "est_amount" else re.sub(r"[,\s ]", "", f"{amount:.2f}")
        out = {"value": value}
        if currency:
            out["currency"] = _CURRENCY_CODES.get(currency.group(1).lower())
        return out
    if name == "notice_deadline":
        parsed = parse_datetime(raw)
        return {"value": to_datetime_str(parsed)} if parsed else None
    token = _REFERENCE_TOKEN.search(raw)
    return {"value": token.group(0).rstrip(".")} if token and any(ch.isdigit() for ch in token.group(0)) else None


def _inspect_pdf(path: Path) -> dict:
    import pdfplumber

    pages: list[str] = []
    with pdfplumber.open(path) as pdf:
        for page in pdf.pages:
            try:
                pages.append(page.extract_text() or "")
            except Exception as exc:        # one broken page must not hide the rest
                log.warning("page text failed: %s", exc)
                pages.append("")
    total = sum(len(p.strip()) for p in pages)
    scanned = total < MIN_CHARS_PER_PAGE * max(1, len(pages))
    result: dict = {"kind": "pdf", "pages": len(pages), "scanned": scanned,
                    "page_chars": [len(p.strip()) for p in pages]}
    if scanned and os.environ.get("OCR_ENABLED", "false").lower() == "true":
        try:
            text = ocr_pdf(path)
            pages = text.split("\f") if text else pages
            result["ocr"] = True
        except Exception as exc:
            result["ocr_error"] = f"{type(exc).__name__}: {exc}"
    try:
        from tender_extractor.attachments.ireps_nit import parse_nit

        nit = parse_nit(path)
        if nit.get("status") == "ok" and nit.get("format"):
            result["ireps_nit"] = {k: nit.get(k) for k in
                                   ("format", "org_name", "header", "items", "schedules", "delivery", "eligibility")}
    except Exception as exc:
        log.info("not an IREPS NIT (%s)", exc)
    result["text"] = "\n\f\n".join(pages)[:MAX_TEXT_PREVIEW]
    result["candidates"] = find_candidates(pages)
    return result


def _boq_result(name: str, content: bytes, kind: str) -> dict:
    from tender_extractor.attachments.boq_reader import boq_text, parse_boq

    boq = parse_boq(content, name)
    result = {"kind": kind, "boq": {"status": boq.get("status"), "filename": name, "items": boq.get("items", [])[:500],
                                    "total": boq.get("total"), "meta": boq.get("meta")}}
    candidates = []
    if boq.get("status") == "ok" and boq.get("total"):
        candidates.append({"field": "est_amount", "value": float(boq["total"]), "raw": str(boq["total"]),
                           "page": None, "evidence": f"BOQ {name}: Total in Figures {boq['total']}",
                           "method": "boq_total"})
    result["candidates"] = candidates
    result["text"] = boq_text(boq)[:MAX_TEXT_PREVIEW] if boq.get("status") == "ok" else ""
    return result


def inspect(path: str | Path) -> dict:
    path = Path(path)
    kind = _kind(path)
    if kind == "pdf":
        return _inspect_pdf(path)
    if kind in ("xls", "xlsx"):
        return _boq_result(path.name, path.read_bytes(), kind)
    from tender_extractor.attachments.zip_reader import read_boq_bytes

    with zipfile.ZipFile(path) as archive:      # listing only - nothing is extracted to disk
        members = [{"name": i.filename, "size": i.file_size} for i in archive.infolist()[:200]]
    try:
        name, content = read_boq_bytes(path)     # the engine's safe reader (traversal, bomb, size limits)
        result = _boq_result(name, content, "zip")
    except Exception as exc:
        result = {"kind": "zip", "boq": {"status": "unreadable", "error": f"{type(exc).__name__}: {exc}"},
                  "candidates": [], "text": ""}
    result["members"] = members
    return result


def ocr_available() -> bool:
    try:
        import pytesseract

        pytesseract.get_tesseract_version()
        return True
    except Exception:
        return False


def ocr_pdf(path: Path, max_pages: int = 30) -> str:
    """Render pages with pypdfium2 (already a pdfplumber dependency) and OCR them."""
    import pypdfium2 as pdfium
    import pytesseract

    document = pdfium.PdfDocument(str(path))
    texts = []
    for index in range(min(len(document), max_pages)):
        image = document[index].render(scale=300 / 72).to_pil()
        texts.append(pytesseract.image_to_string(image))
    return "\f".join(texts)
