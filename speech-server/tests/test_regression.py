"""
Regression tests for LeadFlow Speech Server:
1. End-to-end execution of _sync_transcribe exercising all decoding arguments and settings.* attributes.
2. Complete end-to-end POST /transcribe HTTP pipeline without mocking engine.transcribe.
3. Static code audit ensuring every settings.<attr> referenced in app/*.py exists on Settings.
"""

import ast
import re
from pathlib import Path
from typing import NamedTuple, List
import pytest
from httpx import AsyncClient, ASGITransport
from app.main import app
from app.config import settings
from app.engine import engine
from tests.test_transcribe import create_test_wav


class DummySegment(NamedTuple):
    id: int
    start: float
    end: float
    text: str
    avg_logprob: float


class DummyInfo(NamedTuple):
    language: str
    language_probability: float
    duration: float


class MockWhisperModel:
    """Mock faster-whisper model to verify actual kwargs received by model.transcribe."""
    def __init__(self):
        self.last_kwargs = {}

    def transcribe(self, audio_path, **kwargs):
        self.last_kwargs = kwargs
        # Return realistic generator and info tuple matching faster-whisper
        segments = [
            DummySegment(
                id=0,
                start=0.0,
                end=2.5,
                text="FROZEX এর invoice স্ট্যাটাস চেক করুন",
                avg_logprob=-0.18
            )
        ]
        info = DummyInfo(
            language=kwargs.get("language") or "bn",
            language_probability=0.985,
            duration=2.5
        )
        return iter(segments), info


def test_sync_transcribe_exercises_all_decoding_settings():
    """
    Regression test for AttributeError: 'Settings' object has no attribute 'BEST_OF'.
    Directly exercises _sync_transcribe without mocking engine.transcribe, ensuring
    every settings attribute is resolved and passed into faster-whisper.
    """
    mock_model = MockWhisperModel()
    engine.model = mock_model
    engine.is_ready = True

    # Call _sync_transcribe directly
    segments, info = engine._sync_transcribe(
        audio_path="dummy.wav",
        language="bn",
        initial_prompt=None,
        hotwords=None,
        beam_size=5,
        temperature=0.0,
        condition_on_previous_text=False,
        repetition_penalty=1.2,
        no_repeat_ngram_size=3,
        vad_filter=True,
    )

    # 1. Verify output shape
    assert len(segments) == 1
    assert segments[0]["text"] == "FROZEX এর invoice স্ট্যাটাস চেক করুন"
    assert info.language == "bn"

    # 2. Verify all kwargs received by model.transcribe
    kw = mock_model.last_kwargs
    assert kw["beam_size"] == 5
    assert kw["best_of"] == 5  # Confirms BEST_OF was resolved without AttributeError!
    assert kw["patience"] == 1.0
    assert kw["repetition_penalty"] == 1.2
    assert kw["no_repeat_ngram_size"] == 3
    assert kw["condition_on_previous_text"] is False
    assert kw["temperature"] == 0.0
    assert kw["task"] == "transcribe"
    assert "FROZEX" in kw["hotwords"]
    assert "FROZEX" in kw["initial_prompt"]

    # 3. Verify VAD parameters
    assert kw["vad_filter"] is True
    assert kw["vad_parameters"]["min_silence_duration_ms"] == 1500
    assert kw["vad_parameters"]["speech_pad_ms"] == 400


@pytest.mark.asyncio
async def test_end_to_end_post_transcribe_pipeline_unmocked(monkeypatch):
    """
    Exercises the complete HTTP endpoint down to the model without mocking engine.transcribe.
    Tests: HTTP POST -> upload validation -> engine.transcribe -> _sync_transcribe -> cleanup.
    """
    mock_model = MockWhisperModel()
    monkeypatch.setattr(engine, "model", mock_model)
    monkeypatch.setattr(engine, "is_ready", True)
    monkeypatch.setattr(settings, "SPEECH_API_KEY", None)  # Bypass auth for this test

    transport = ASGITransport(app=app)
    wav_bytes = create_test_wav(duration_sec=1.0)

    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        response = await ac.post(
            "/transcribe",
            files={"file": ("test_recording.wav", wav_bytes, "audio/wav")},
            data={"language": "bn"}
        )

        assert response.status_code == 200
        data = response.json()

        assert data["success"] is True
        assert data["text"] == "FROZEX এর invoice স্ট্যাটাস চেক করুন"
        assert data["raw_text"] == "FROZEX এর invoice স্ট্যাটাস চেক করুন"
        assert data["language"] == "bn"
        assert data["repetition_penalty"] == 1.2
        assert "FROZEX" in data["hotwords_used"]
        assert len(data["segments"]) == 1


def test_audit_all_settings_references_in_codebase():
    """
    Static code audit: Scans all python files under app/ and asserts that
    every settings.<attribute> referenced in code exists on the Settings object.
    Prevents any future AttributeError on settings.
    """
    app_dir = Path(__file__).resolve().parent.parent / "app"
    pattern = re.compile(r"settings\.([A-Z0-9_]+)")

    referenced_attrs = set()
    for py_file in app_dir.glob("*.py"):
        content = py_file.read_text(encoding="utf-8")
        matches = pattern.findall(content)
        referenced_attrs.update(matches)

    assert len(referenced_attrs) > 10, "Expected to find settings references across app"

    missing_attrs = []
    for attr in referenced_attrs:
        if not hasattr(settings, attr):
            missing_attrs.append(attr)

    assert not missing_attrs, f"Missing attributes in settings: {missing_attrs}"
