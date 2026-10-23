"""
Integration tests for POST /transcribe validation, limits, auth, and cleanup.
"""

import os
import wave
import io
import pytest
from httpx import AsyncClient, ASGITransport
from app.main import app
from app.config import settings
from app.engine import engine


def create_test_wav(duration_sec: float = 1.0, sample_rate: int = 16000) -> bytes:
    """Generate in-memory valid PCM WAV audio bytes."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        num_frames = int(sample_rate * duration_sec)
        wf.writeframes(b"\x00\x00" * num_frames)
    return buf.getvalue()


@pytest.mark.asyncio
async def test_transcribe_rejects_empty_file():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        files = {"file": ("empty.wav", b"", "audio/wav")}
        response = await ac.post("/transcribe", files=files)
        assert response.status_code == 400
        data = response.json()
        assert data["success"] is False
        assert "empty" in data["error"].lower()


@pytest.mark.asyncio
async def test_transcribe_rejects_unsupported_extension():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        files = {"file": ("malicious.exe", b"MZ\x90\x00\x03\x00", "application/octet-stream")}
        response = await ac.post("/transcribe", files=files)
        assert response.status_code == 415
        data = response.json()
        assert data["success"] is False
        assert "unsupported" in data["error"].lower()


@pytest.mark.asyncio
async def test_transcribe_rejects_fake_header():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        files = {"file": ("fake.wav", b"This is plain text pretending to be WAV audio content", "audio/wav")}
        response = await ac.post("/transcribe", files=files)
        assert response.status_code == 400
        data = response.json()
        assert data["success"] is False
        assert "header" in data["error"].lower()


@pytest.mark.asyncio
async def test_transcribe_rejects_oversized_file(monkeypatch):
    # Temporarily set max size to 500 bytes for test
    monkeypatch.setattr(settings, "MAX_AUDIO_SIZE_BYTES", 500)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        large_wav = create_test_wav(duration_sec=0.2)  # ~6.4 KB
        files = {"file": ("oversized.wav", large_wav, "audio/wav")}
        response = await ac.post("/transcribe", files=files)
        assert response.status_code == 413
        data = response.json()
        assert data["success"] is False
        assert "exceeds" in data["error"].lower()


@pytest.mark.asyncio
async def test_transcribe_auth_enforcement(monkeypatch):
    monkeypatch.setattr(settings, "SPEECH_API_KEY", "secret-test-key-xyz")

    transport = ASGITransport(app=app)
    wav_bytes = create_test_wav(0.5)

    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        # 1. Missing header -> 401
        res1 = await ac.post("/transcribe", files={"file": ("test.wav", wav_bytes, "audio/wav")})
        assert res1.status_code == 401

        # 2. Wrong header -> 401
        res2 = await ac.post(
            "/transcribe",
            files={"file": ("test.wav", wav_bytes, "audio/wav")},
            headers={"X-API-Key": "wrong-key"}
        )
        assert res2.status_code == 401

        # 3. Correct X-API-Key header -> Accepted (mock engine transcribe)
        original_transcribe = engine.transcribe

        async def mock_transcribe(*args, **kwargs):
            return {
                "success": True,
                "text": "LeadFlow CRM payment received",
                "raw_text": "LeadFlow CRM payment received",
                "normalized_text": None,
                "language": "en",
                "language_probability": 0.99,
                "duration": 0.5,
                "processing_time": 0.05,
                "rtf": 0.1,
                "model": "small",
                "compute_type": "int8",
                "device": "cpu",
                "repetition_penalty": 1.2,
                "hotwords_used": "FROZEX, LeadFlow",
                "segments": []
            }

        monkeypatch.setattr(engine, "transcribe", mock_transcribe)

        res3 = await ac.post(
            "/transcribe",
            files={"file": ("test.wav", wav_bytes, "audio/wav")},
            headers={"X-API-Key": "secret-test-key-xyz"}
        )
        assert res3.status_code == 200
        assert res3.json()["success"] is True
        assert res3.json()["text"] == "LeadFlow CRM payment received"

        # 4. Correct Bearer token header -> Accepted
        res4 = await ac.post(
            "/transcribe",
            files={"file": ("test.wav", wav_bytes, "audio/wav")},
            headers={"Authorization": "Bearer secret-test-key-xyz"}
        )
        assert res4.status_code == 200
        assert res4.json()["success"] is True
