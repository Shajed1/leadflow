"""
Audio file handling, validation, magic-byte inspection, duration probe, and cleanup.
"""

import os
import logging
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Tuple, Optional
from fastapi import UploadFile, HTTPException, status
from app.config import settings

logger = logging.getLogger("speech_server.audio")

# Known audio container magic signatures
MAGIC_SIGNATURES = {
    "webm": b"\x1a\x45\xdf\xa3",    # EBML header (WebM / Matroska)
    "wav": b"RIFF",                # RIFF header (offset 0), WAVE at offset 8
    "ogg": b"OggS",                # Ogg container
    "flac": b"fLaC",               # FLAC stream
    "mp3_id3": b"ID3",             # MP3 ID3v2 tag
}


def validate_magic_bytes(header: bytes, filename: str) -> bool:
    """
    Validate that the leading bytes of the uploaded file match known audio headers.
    Returns True if valid or recognized; False if clearly non-audio (e.g. text/html/exe).
    """
    if len(header) < 12:
        return False

    # Check WebM / MKV
    if header.startswith(MAGIC_SIGNATURES["webm"]):
        return True

    # Check WAV (RIFF....WAVE)
    if header.startswith(b"RIFF") and header[8:12] == b"WAVE":
        return True

    # Check Ogg
    if header.startswith(MAGIC_SIGNATURES["ogg"]):
        return True

    # Check FLAC
    if header.startswith(MAGIC_SIGNATURES["flac"]):
        return True

    # Check MP3 ID3 tag
    if header.startswith(MAGIC_SIGNATURES["mp3_id3"]):
        return True

    # Check MP3 sync frames (0xFF 0xFB, 0xFF 0xF3, 0xFF 0xF2)
    if header[0] == 0xFF and (header[1] & 0xE0) == 0xE0:
        return True

    # Check MP4 / M4A (ftyp at offset 4)
    if len(header) >= 8 and header[4:8] == b"ftyp":
        return True

    # No known audio container signature found
    return False


def probe_audio_duration(file_path: str) -> float:
    """
    Probe audio file to calculate duration in seconds.
    Uses PyAV (available via faster-whisper dependency) or wave.
    """
    # 1. Try native wave module for WAV files first (fastest)
    try:
        import wave
        with wave.open(file_path, "rb") as wf:
            frames = wf.getnframes()
            rate = wf.getframerate()
            if rate > 0:
                return float(frames) / float(rate)
    except Exception:
        pass

    # 2. Try PyAV container duration
    try:
        import av
        with av.open(file_path) as container:
            if container.duration is not None:
                # av container duration is in microseconds
                return float(container.duration) / 1_000_000.0
            # If container duration is unset, inspect the primary audio stream
            for stream in container.streams.audio:
                if stream.duration is not None and stream.time_base is not None:
                    return float(stream.duration * stream.time_base)
    except Exception as e:
        logger.debug(f"PyAV duration probe fallback: {e}")

    # If duration could not be strictly probed in advance, return 0.0 (let whisper process)
    return 0.0


async def save_and_validate_upload(file: UploadFile) -> Tuple[str, float]:
    """
    Stream upload to a temporary file while verifying size and header constraints.
    Returns (temp_file_path, probed_duration_seconds).
    Raises HTTPException on validation failures.
    """
    filename = file.filename or "recording.webm"
    ext = Path(filename).suffix.lower()

    if not ext:
        ext = ".webm"

    if ext not in settings.ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported file format '{ext}'. Supported formats: {', '.join(sorted(settings.ALLOWED_EXTENSIONS))}",
        )

    # Create temporary file
    temp_file = NamedTemporaryFile(delete=False, suffix=ext)
    temp_path = temp_file.name
    bytes_written = 0
    header_bytes = b""

    try:
        # Read initial chunk for magic byte validation
        chunk = await file.read(1024 * 64)
        if not chunk:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Uploaded audio file is empty (0 bytes).",
            )

        header_bytes = chunk[:64]
        if not validate_magic_bytes(header_bytes, filename):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid audio content. File header did not match recognized audio formats (WebM, WAV, OGG, MP3, M4A).",
            )

        temp_file.write(chunk)
        bytes_written += len(chunk)
        if bytes_written > settings.MAX_AUDIO_SIZE_BYTES:
            raise HTTPException(
                status_code=getattr(status, "HTTP_413_CONTENT_TOO_LARGE", 413),
                detail=f"Audio file exceeds maximum size of {settings.MAX_AUDIO_SIZE_BYTES // (1024 * 1024)}MB.",
            )

        # Stream remaining chunks
        while True:
            chunk = await file.read(1024 * 64)
            if not chunk:
                break
            bytes_written += len(chunk)
            if bytes_written > settings.MAX_AUDIO_SIZE_BYTES:
                raise HTTPException(
                    status_code=getattr(status, "HTTP_413_CONTENT_TOO_LARGE", 413),
                    detail=f"Audio file exceeds maximum size of {settings.MAX_AUDIO_SIZE_BYTES // (1024 * 1024)}MB.",
                )
            temp_file.write(chunk)

        temp_file.flush()
        temp_file.close()

        # Probe duration
        duration = probe_audio_duration(temp_path)
        if duration > settings.MAX_AUDIO_DURATION_SECONDS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Audio duration ({duration:.1f}s) exceeds maximum allowed duration of {settings.MAX_AUDIO_DURATION_SECONDS}s.",
            )

        return temp_path, duration

    except Exception:
        # Clean up immediately if error occurs during upload
        temp_file.close()
        cleanup_temp_file(temp_path)
        raise


def cleanup_temp_file(path: Optional[str]) -> None:
    """Safely delete a temporary file if it exists."""
    if not path:
        return
    try:
        if os.path.exists(path):
            os.unlink(path)
    except OSError as err:
        logger.warning(f"Failed to delete temporary audio file {path}: {err}")
