"""
Pydantic schemas for the LeadFlow Speech Server API contract.
"""

from typing import List, Optional
from pydantic import BaseModel, Field


class SegmentItem(BaseModel):
    """A timestamped segment of the transcription."""
    id: int = Field(..., description="Segment sequential identifier")
    start: float = Field(..., description="Start time in seconds")
    end: float = Field(..., description="End time in seconds")
    text: str = Field(..., description="Transcribed text for this segment")
    confidence: Optional[float] = Field(None, description="Average log probability or confidence score")


class TranscribeResponse(BaseModel):
    """Structured response returned by POST /transcribe."""
    success: bool = Field(True, description="Whether the transcription succeeded")
    text: str = Field(..., description="Full combined transcribed text")
    raw_text: str = Field(..., description="Unaltered raw transcription directly from Whisper decoder")
    normalized_text: Optional[str] = Field(None, description="Cleaned transcript with runaway repetition loops collapsed")
    language: str = Field(..., description="Detected or specified language code (e.g. 'bn', 'en')")
    language_probability: float = Field(..., description="Confidence score for language detection (0.0 to 1.0)")
    duration: float = Field(..., description="Audio duration in seconds")
    processing_time: float = Field(..., description="Inference latency in seconds")
    rtf: float = Field(..., description="Real-Time Factor = processing_time / duration")
    model: str = Field(..., description="Whisper model name used (e.g. 'small', 'base')")
    compute_type: str = Field(..., description="Quantization compute type (e.g. 'int8')")
    device: str = Field(..., description="Inference device (e.g. 'cpu')")
    repetition_penalty: float = Field(1.2, description="Repetition penalty applied during beam search")
    hotwords_used: Optional[str] = Field(None, description="Context vocabulary hotwords applied")
    segments: List[SegmentItem] = Field(default_factory=list, description="Detailed timestamped segments")


class HealthResponse(BaseModel):
    """System health and resource consumption response."""
    status: str = Field("healthy", description="Service health: 'healthy', 'degraded', or 'error'")
    model: str = Field(..., description="Active Whisper model name")
    fallback_model: str = Field(..., description="Configured fallback model name")
    compute_type: str = Field("int8", description="Quantization compute type")
    device: str = Field("cpu", description="Inference hardware device")
    cpu_threads: int = Field(..., description="Threads allocated for whisper inference")
    cpu_usage_percent: float = Field(..., description="System CPU usage percentage")
    memory_process_mb: float = Field(..., description="Resident RAM used by speech server process (MB)")
    memory_total_mb: float = Field(..., description="Total system RAM (MB)")
    memory_percent: float = Field(..., description="Total system RAM usage percentage")
    active_requests: int = Field(..., description="Currently active transcription requests")
    uptime_seconds: float = Field(..., description="Seconds since service start")
    version: str = Field("1.0.0", description="API Version")


class ErrorResponse(BaseModel):
    """Standardized error response."""
    success: bool = Field(False, description="Always false for error responses")
    error: str = Field(..., description="Human-readable error description")
    detail: Optional[str] = Field(None, description="Additional debug or validation details")
    code: Optional[str] = Field(None, description="Machine-readable error code")


class InfoResponse(BaseModel):
    """Service configuration and capabilities information."""
    service: str = "LeadFlow Private AI Speech Server"
    version: str = "1.0.0"
    model: str
    compute_type: str
    device: str
    cpu_threads: int
    supported_languages: List[str] = ["bn", "en", "auto"]
    max_file_size_mb: float
    max_duration_seconds: float
    timeout_seconds: float
    auth_enabled: bool
