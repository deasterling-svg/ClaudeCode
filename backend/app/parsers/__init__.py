"""Format detection: pick a parser from the file's content and extension."""
from __future__ import annotations

from ..models import ParseError, ParseResult

NATIVE_EXT = {"mpp", "mpx", "xer", "xml", "pmxml", "pp", "ppx", "gan", "planner", "fts", "pod", "cdpx", "stx", "sp"}
SHEET_EXT = {"xlsx", "xlsm", "csv", "tsv", "txt"}


def parse_file(data: bytes, filename: str) -> ParseResult:
    ext = filename.lower().rsplit(".", 1)[-1] if "." in filename else ""
    head = data[:512]

    if head.startswith(b"%PDF") or ext == "pdf":
        from .pdf_schedule import parse_pdf
        return parse_pdf(data, filename)

    if ext == "xls":
        raise ParseError("Old .xls files aren't supported; re-save as .xlsx or CSV.")

    if ext in SHEET_EXT and not head.startswith(b"ERMHDR"):
        from .tabular import parse_tabular
        return parse_tabular(data, filename)

    if ext in NATIVE_EXT or head.startswith(b"ERMHDR") or head.lstrip().startswith(b"<"):
        from .mpxj_reader import parse_with_mpxj
        return parse_with_mpxj(data, filename)

    # Unknown extension: let MPXJ sniff the content.
    from .mpxj_reader import parse_with_mpxj
    return parse_with_mpxj(data, filename)
