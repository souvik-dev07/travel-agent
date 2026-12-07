"""State schema for the Media Location Workflow."""

from typing import Any, NotRequired, TypedDict

from contracts.media import (
    AsrObservation,
    MediaAnalyzed,
    MediaExtractionResult,
    MediaLocationGraph,
    VerifiedPlace,
)


class MediaLocationState(TypedDict):
    url: str
    uploaded_media_id: NotRequired[str | None]
    uploaded_filename: NotRequired[str | None]
    extraction_result: MediaExtractionResult | None
    caption_observation: AsrObservation | None
    media_metadata: NotRequired[dict[str, Any] | None]
    analyzed: MediaAnalyzed | None
    location_graph: MediaLocationGraph | None
    verified_places: list[VerifiedPlace]
    attempt_count: int
