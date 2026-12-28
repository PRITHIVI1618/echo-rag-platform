from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
import re
from typing import Any, Optional


@dataclass
class ExtractedSection:
    text: str
    page_number: Optional[int] = None
    section_title: Optional[str] = None
    heading_path: Optional[str] = None
    is_table: bool = False
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass
class ExtractedDocument:
    title: Optional[str]
    author: Optional[str]
    document_date: Optional[str]
    page_count: Optional[int]
    sections: list[ExtractedSection]
    metadata: dict[str, Any] = field(default_factory=dict)


_DATE_PATTERN = re.compile(
    r"\b(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b"
)


def _detect_first_date(text: str) -> Optional[str]:
    match = _DATE_PATTERN.search(text[:2000])
    return match.group(1) if match else None


def _parse_pdf_date(raw: Optional[str]) -> Optional[str]:
    if not raw:
        return None
    m = re.search(r"(\d{4})(\d{2})(\d{2})", raw)
    if m:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    return None


def _extract_pdf(path: Path) -> ExtractedDocument:
    import fitz  # PyMuPDF

    doc = fitz.open(str(path))
    try:
        meta = doc.metadata or {}
        title = (meta.get("title") or "").strip() or None
        author = (meta.get("author") or "").strip() or None
        doc_date = _parse_pdf_date(meta.get("modDate") or meta.get("creationDate"))
        sections: list[ExtractedSection] = []
        current_heading: Optional[str] = None

        for page_idx in range(len(doc)):
            page = doc[page_idx]
            page_num = page_idx + 1
            blocks = page.get_text("dict").get("blocks", [])

            page_lines: list[tuple[str, float, bool]] = []
            for block in blocks:
                if block.get("type") != 0:
                    continue
                for line in block.get("lines", []):
                    spans = line.get("spans", [])
                    line_text = "".join(s.get("text", "") for s in spans).strip()
                    if not line_text:
                        continue
                    max_size = max((s.get("size", 10.0) for s in spans), default=10.0)
                    is_bold = any(bool(s.get("flags", 0) & 16) for s in spans)
                    page_lines.append((line_text, max_size, is_bold))

            if not page_lines:
                raw_text = page.get_text("text").strip()
                if raw_text:
                    sections.append(
                        ExtractedSection(
                            text=raw_text,
                            page_number=page_num,
                            section_title=current_heading,
                            heading_path=current_heading,
                        )
                    )
                continue

            sizes = sorted(sz for _, sz, _ in page_lines)
            median_size = sizes[len(sizes) // 2] if sizes else 10.0
            buffer: list[str] = []

            def flush_buffer() -> None:
                if buffer:
                    joined = "\n".join(buffer).strip()
                    if joined:
                        sections.append(
                            ExtractedSection(
                                text=joined,
                                page_number=page_num,
                                section_title=current_heading,
                                heading_path=current_heading,
                            )
                        )
                    buffer.clear()

            for line_text, size, is_bold in page_lines:
                looks_heading = (
                    len(line_text) <= 120
                    and (size >= median_size + 1.8 or (is_bold and len(line_text) <= 80 and not line_text.endswith(".")))
                )
                if looks_heading:
                    flush_buffer()
                    current_heading = line_text
                    if title is None and page_num == 1:
                        title = line_text
                else:
                    buffer.append(line_text)
            flush_buffer()

        if not doc_date and sections:
            doc_date = _detect_first_date(sections[0].text)

        return ExtractedDocument(
            title=title,
            author=author,
            document_date=doc_date,
            page_count=len(doc),
            sections=sections,
            metadata={"extractor": "pymupdf"},
        )
    finally:
        doc.close()


def _extract_docx(path: Path) -> ExtractedDocument:
    import docx

    doc = docx.Document(str(path))
    props = doc.core_properties
    title = (props.title or "").strip() or None
    author = (props.author or "").strip() or None
    doc_date: Optional[str] = None
    if isinstance(props.modified, datetime):
        doc_date = props.modified.date().isoformat()
    elif isinstance(props.created, datetime):
        doc_date = props.created.date().isoformat()

    sections: list[ExtractedSection] = []
    heading_stack: list[str] = []
    buffer: list[str] = []

    def current_title() -> Optional[str]:
        return heading_stack[-1] if heading_stack else None

    def current_path() -> Optional[str]:
        return " > ".join(heading_stack) if heading_stack else None

    def flush_buffer() -> None:
        if buffer:
            joined = "\n\n".join(buffer).strip()
            if joined:
                sections.append(
                    ExtractedSection(
                        text=joined,
                        page_number=None,
                        section_title=current_title(),
                        heading_path=current_path(),
                    )
                )
            buffer.clear()

    # Walk body elements in document order to keep tables in context
    from docx.oxml.table import CT_Tbl
    from docx.oxml.text.paragraph import CT_P
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    for child in doc.element.body.iterchildren():
        if isinstance(child, CT_P):
            para = Paragraph(child, doc)
            text = para.text.strip()
            if not text:
                continue
            style_name = (para.style.name or "").lower() if para.style else ""
            if style_name.startswith("heading"):
                flush_buffer()
                level = 1
                m = re.search(r"(\d+)", style_name)
                if m:
                    level = max(1, int(m.group(1)))
                heading_stack = heading_stack[: level - 1]
                heading_stack.append(text)
                if title is None and level == 1:
                    title = text
            elif style_name == "title":
                flush_buffer()
                title = text
                heading_stack = [text]
            else:
                buffer.append(text)
        elif isinstance(child, CT_Tbl):
            flush_buffer()
            table = Table(child, doc)
            rows_text: list[str] = []
            for row in table.rows:
                cells = [c.text.strip().replace("\n", " ") for c in row.cells]
                rows_text.append(" | ".join(cells))
            if rows_text:
                sections.append(
                    ExtractedSection(
                        text="\n".join(rows_text),
                        page_number=None,
                        section_title=current_title(),
                        heading_path=current_path(),
                        is_table=True,
                    )
                )

    flush_buffer()
    if not doc_date and sections:
        doc_date = _detect_first_date(sections[0].text)

    return ExtractedDocument(
        title=title,
        author=author,
        document_date=doc_date,
        page_count=None,
        sections=sections,
        metadata={"extractor": "python-docx"},
    )


def _extract_markdown_or_text(path: Path, is_markdown: bool) -> ExtractedDocument:
    raw = path.read_text(encoding="utf-8", errors="replace")
    lines = raw.splitlines()
    sections: list[ExtractedSection] = []
    heading_stack: list[str] = []
    buffer: list[str] = []
    table_buffer: list[str] = []
    title: Optional[str] = None

    def current_title() -> Optional[str]:
        return heading_stack[-1] if heading_stack else None

    def current_path() -> Optional[str]:
        return " > ".join(heading_stack) if heading_stack else None

    def flush_text() -> None:
        if buffer:
            joined = "\n".join(buffer).strip()
            if joined:
                sections.append(
                    ExtractedSection(
                        text=joined,
                        page_number=1,
                        section_title=current_title(),
                        heading_path=current_path(),
                    )
                )
            buffer.clear()

    def flush_table() -> None:
        if table_buffer:
            sections.append(
                ExtractedSection(
                    text="\n".join(table_buffer).strip(),
                    page_number=1,
                    section_title=current_title(),
                    heading_path=current_path(),
                    is_table=True,
                )
            )
            table_buffer.clear()

    heading_re = re.compile(r"^(#{1,6})\s+(.+?)\s*$")
    for line in lines:
        stripped = line.strip()
        if is_markdown:
            m = heading_re.match(stripped)
            if m:
                flush_table()
                flush_text()
                level = len(m.group(1))
                text = m.group(2).strip()
                heading_stack = heading_stack[: level - 1]
                heading_stack.append(text)
                if title is None and level == 1:
                    title = text
                continue
            if stripped.startswith("|") and stripped.endswith("|") and "|" in stripped[1:-1]:
                flush_text()
                table_buffer.append(stripped)
                continue
            if table_buffer:
                flush_table()
        buffer.append(line)

    flush_table()
    flush_text()

    if title is None and path.stem:
        title = path.stem.replace("_", " ").replace("-", " ").strip()

    doc_date = _detect_first_date(raw)
    return ExtractedDocument(
        title=title,
        author=None,
        document_date=doc_date,
        page_count=1,
        sections=sections,
        metadata={"extractor": "markdown" if is_markdown else "text"},
    )


def extract_document(path: Path, extension: str) -> ExtractedDocument:
    ext = extension.lower()
    if ext == ".pdf":
        return _extract_pdf(path)
    if ext == ".docx":
        return _extract_docx(path)
    if ext == ".md":
        return _extract_markdown_or_text(path, is_markdown=True)
    if ext == ".txt":
        return _extract_markdown_or_text(path, is_markdown=False)
    raise ValueError(f"Unsupported extension for extraction: {ext}")
