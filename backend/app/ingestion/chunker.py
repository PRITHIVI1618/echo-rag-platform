from dataclasses import dataclass, field
import hashlib
import re
from typing import Any, Optional

from app.ingestion.extractors import ExtractedDocument, ExtractedSection


@dataclass
class ChunkPayload:
    chunk_index: int
    content: str
    content_hash: str
    token_count: int
    page_number: Optional[int]
    section_title: Optional[str]
    heading_path: Optional[str]
    source_location: str
    metadata: dict[str, Any] = field(default_factory=dict)


def estimate_tokens(text: str) -> int:
    # Fast deterministic approximation (~1.3 tokens per whitespace word)
    words = len(text.split())
    return max(1, int(round(words * 1.3))) if words else 0


def _split_long_text(text: str, max_chars: int, overlap_chars: int) -> list[str]:
    """Split text along paragraph, then sentence, then word boundaries with overlap."""
    text = text.strip()
    if len(text) <= max_chars:
        return [text] if text else []

    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]
    units: list[str] = []
    for para in paragraphs:
        if len(para) <= max_chars:
            units.append(para)
        else:
            sentences = re.split(r"(?<=[.!?])\s+", para)
            for sent in sentences:
                sent = sent.strip()
                if not sent:
                    continue
                if len(sent) <= max_chars:
                    units.append(sent)
                else:
                    # Hard wrap by words
                    words = sent.split()
                    cur: list[str] = []
                    cur_len = 0
                    for w in words:
                        if cur and cur_len + len(w) + 1 > max_chars:
                            units.append(" ".join(cur))
                            cur = [w]
                            cur_len = len(w)
                        else:
                            cur.append(w)
                            cur_len += len(w) + (1 if cur_len else 0)
                    if cur:
                        units.append(" ".join(cur))

    chunks: list[str] = []
    current = ""
    for unit in units:
        if not current:
            current = unit
        elif len(current) + len(unit) + 2 <= max_chars:
            current = f"{current}\n\n{unit}"
        else:
            chunks.append(current)
            if overlap_chars > 0:
                tail = current[-overlap_chars:].lstrip()
                # Snap overlap forward to next word boundary to avoid broken words
                space_idx = tail.find(" ")
                if space_idx != -1 and space_idx < len(tail) // 2:
                    tail = tail[space_idx + 1 :]
                current = f"{tail}\n\n{unit}" if tail else unit
            else:
                current = unit
    if current:
        chunks.append(current)
    return chunks


def _format_source_location(section: ExtractedSection, chunk_idx: int) -> str:
    parts: list[str] = []
    if section.page_number is not None:
        parts.append(f"p.{section.page_number}")
    if section.section_title:
        parts.append(section.section_title[:80])
    parts.append(f"chunk:{chunk_idx}")
    return " | ".join(parts)


def chunk_document(
    extracted: ExtractedDocument,
    chunk_size_chars: int = 750,
    chunk_overlap_chars: int = 120,
) -> list[ChunkPayload]:
    """Structure-aware chunking preserving headings, pages, tables, and provenance."""
    chunk_size_chars = max(200, chunk_size_chars)
    chunk_overlap_chars = max(0, min(chunk_overlap_chars, chunk_size_chars // 2))

    chunks: list[ChunkPayload] = []
    idx = 0

    for sec in extracted.sections:
        sec_text = sec.text.strip()
        if not sec_text:
            continue

        header_prefix = ""
        if sec.heading_path:
            header_prefix = f"[Section: {sec.heading_path}]\n"

        if sec.is_table:
            pieces = _split_long_text(sec_text, max_chars=chunk_size_chars, overlap_chars=0)
        else:
            pieces = _split_long_text(
                sec_text,
                max_chars=max(150, chunk_size_chars - len(header_prefix)),
                overlap_chars=chunk_overlap_chars,
            )

        for piece in pieces:
            content = f"{header_prefix}{piece}" if header_prefix and not piece.startswith("[Section:") else piece
            content_hash = hashlib.sha256(content.encode("utf-8")).hexdigest()
            chunks.append(
                ChunkPayload(
                    chunk_index=idx,
                    content=content,
                    content_hash=content_hash,
                    token_count=estimate_tokens(content),
                    page_number=sec.page_number,
                    section_title=sec.section_title,
                    heading_path=sec.heading_path,
                    source_location=_format_source_location(sec, idx),
                    metadata={"is_table": sec.is_table},
                )
            )
            idx += 1

    return chunks
