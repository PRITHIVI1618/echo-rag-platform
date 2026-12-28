import hashlib
import re
from pathlib import Path
from typing import Tuple

ALLOWED_EXTENSIONS = {".pdf", ".docx", ".txt", ".md"}

ALLOWED_DOCUMENT_TYPES = {
    "report",
    "post_mortem",
    "incident",
    "decision_record",
    "proposal",
    "policy",
    "meeting_minutes",
    "research",
    "other",
}


class FileValidationError(ValueError):
    """Raised when an uploaded file fails security or format validation."""


def sanitize_filename(filename: str) -> str:
    base = Path(filename).name
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", base).strip("._")
    return cleaned or "document"


def validate_upload(filename: str, content: bytes, max_size_mb: int = 25) -> Tuple[str, str]:
    """Validate extension, non-empty content, and size. Returns (extension, sha256_hex)."""
    if not filename:
        raise FileValidationError("Filename is required.")

    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        allowed = ", ".join(sorted(ALLOWED_EXTENSIONS))
        raise FileValidationError(f"Unsupported file type '{ext or 'none'}'. Allowed: {allowed}.")

    if not content:
        raise FileValidationError("Uploaded file is empty.")

    max_bytes = max_size_mb * 1024 * 1024
    if len(content) > max_bytes:
        raise FileValidationError(
            f"File exceeds maximum allowed size of {max_size_mb} MB ({len(content)} bytes)."
        )

    # Basic magic-byte sanity checks for binary formats
    if ext == ".pdf" and not content.lstrip().startswith(b"%PDF"):
        raise FileValidationError("File extension is .pdf but content does not look like a valid PDF.")
    if ext == ".docx" and not content.startswith(b"PK"):
        raise FileValidationError("File extension is .docx but content does not look like a valid DOCX archive.")

    sha256_hash = hashlib.sha256(content).hexdigest()
    return ext, sha256_hash
