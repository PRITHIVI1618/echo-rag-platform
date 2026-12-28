from dataclasses import dataclass, field
import re

INTENT_PATTERNS: list[tuple[str, list[str]]] = [
    ("what_if_exploration", [r"\bwhat if\b", r"\bhypothetical\b", r"\bsuppose we\b", r"\bif we use\b", r"\bif we adopt\b"]),
    ("contradiction_investigation", [r"\bcontradict", r"\bconflict", r"\bdisagree", r"\binconsisten"]),
    ("recurring_mistake_investigation", [r"\brepeat", r"\brecurring\b", r"\bsame mistake", r"\bagain\b", r"\bpattern of failure"]),
    ("knowledge_gap_investigation", [r"\bmissing\b", r"\bgap\b", r"\bundocumented\b", r"\bno record\b", r"\bunknown reason"]),
    ("timeline_reconstruction", [r"\btimeline\b", r"\bchronolog", r"\bsequence of events\b", r"\bwhen did\b", r"\bhistory of\b"]),
    ("decision_investigation", [r"\bwhy was\b", r"\bwhy did we\b", r"\breject", r"\bdecision\b", r"\brationale\b", r"\bapproved\b"]),
    ("incident_investigation", [r"\bincident\b", r"\boutage\b", r"\bfail", r"\bpost[- ]mortem\b", r"\broot cause\b", r"\brolled back\b"]),
    ("comparison", [r"\bcompare\b", r"\bdifference between\b", r"\bversus\b", r"\bvs\.?\b", r"\bsimilarit"]),
    ("historical_lookup", [r"\bbefore\b", r"\bprevious", r"\bearlier\b", r"\bpast\b", r"\bhave we\b", r"\bprior\b"]),
]

_YEAR_RE = re.compile(r"\b(20\d{2})\b")
_PROJECT_RE = re.compile(r"\b(?:Project|DR)[- ]?([A-Z][A-Za-z0-9-]+|\d{4}-\d+)\b")


@dataclass
class QueryAnalysis:
    original_query: str
    intent: str
    years: list[str] = field(default_factory=list)
    entities: list[str] = field(default_factory=list)


def analyze_query(query: str) -> QueryAnalysis:
    """Deterministic query intent classification and entity/date extraction."""
    lowered = query.lower()
    detected_intent = "general_knowledge_retrieval"
    for intent, patterns in INTENT_PATTERNS:
        if any(re.search(pat, lowered) for pat in patterns):
            detected_intent = intent
            break

    years = sorted(set(_YEAR_RE.findall(query)))
    entities = sorted(set(m.group(0) for m in _PROJECT_RE.finditer(query)))
    return QueryAnalysis(
        original_query=query,
        intent=detected_intent,
        years=years,
        entities=entities,
    )
