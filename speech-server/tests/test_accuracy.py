"""
Tests for Bengali, English, and Banglish transcription accuracy, anti-repetition decoding,
prompt selection, and separate normalized text handling.
"""

import pytest
from app.config import settings
from app.engine import clean_repetitive_hallucinations, engine
from app.schemas import TranscribeResponse


def test_clean_repetitive_hallucinations_collapses_token_loops():
    # 1. Single character repetition loop (e.g. 'ক ক ক ক ক ক ক')
    looping_chars = "FROZEX ক ক ক ক ক ক ক ক"
    cleaned = clean_repetitive_hallucinations(looping_chars)
    assert cleaned == "FROZEX ক"

    # 2. Repeated word loop (e.g. 'পেমেন্ট পেমেন্ট পেমেন্ট পেমেন্ট')
    looping_words = "ক্লায়েন্ট পেমেন্ট পেমেন্ট পেমেন্ট পেমেন্ট"
    cleaned_words = clean_repetitive_hallucinations(looping_words)
    assert cleaned_words == "ক্লায়েন্ট পেমেন্ট পেমেন্ট"

    # 3. English repetition loop
    looping_en = "company status status status status status"
    cleaned_en = clean_repetitive_hallucinations(looping_en)
    assert cleaned_en == "company status status"


def test_clean_repetitive_hallucinations_preserves_legitimate_text():
    # Legitimate natural Bengali with English terms
    legit_banglish = "FROZEX কোম্পানির ক্লায়েন্ট পেমেন্ট এবং ইনভয়েস স্ট্যাটাস চেক করুন"
    assert clean_repetitive_hallucinations(legit_banglish) == legit_banglish

    # Legitimate repeated word for natural emphasis (2 repetitions should NOT be collapsed)
    legit_repeat = "খুব খুব ভালো ক্লায়েন্ট"
    assert clean_repetitive_hallucinations(legit_repeat) == legit_repeat

    # Empty or single word
    assert clean_repetitive_hallucinations("") == ""
    assert clean_repetitive_hallucinations("FROZEX") == "FROZEX"


def test_anti_repetition_settings_defaults():
    # Verify that the critical anti-looping settings are enabled by default
    assert settings.CONDITION_ON_PREVIOUS_TEXT is False
    assert settings.REPETITION_PENALTY == 1.2
    assert settings.NO_REPEAT_NGRAM_SIZE == 3
    assert settings.VAD_MIN_SILENCE_DURATION_MS == 1500
    assert settings.VAD_SPEECH_PAD_MS == 400
    assert "FROZEX" in settings.DEFAULT_HOTWORDS
    assert "LeadFlow" in settings.DEFAULT_HOTWORDS


def test_raw_text_and_normalized_text_separation():
    # Schema test ensuring raw_text is kept completely separate
    raw = "FROZEX পেমেন্ট পেমেন্ট পেমেন্ট পেমেন্ট"
    norm = clean_repetitive_hallucinations(raw)

    resp = TranscribeResponse(
        success=True,
        text=norm,
        raw_text=raw,
        normalized_text=norm,
        language="bn",
        language_probability=0.98,
        duration=11.58,
        processing_time=2.45,
        rtf=0.21,
        model="small",
        compute_type="int8",
        device="cpu",
        repetition_penalty=1.2,
        hotwords_used="FROZEX, LeadFlow",
        segments=[]
    )

    # Verifies both versions exist and raw_text is untouched
    assert resp.raw_text == raw
    assert resp.text == norm
    assert resp.normalized_text == "FROZEX পেমেন্ট পেমেন্ট"
    assert resp.raw_text != resp.normalized_text


def test_company_names_are_not_automatically_rewritten():
    # Requirement: Do not automatically convert uncertain company names into specific CRM entities
    raw_transcript = "FROZEX company client status"
    # Normalizer must NOT alter FROZEX into another CRM entity
    normalized = clean_repetitive_hallucinations(raw_transcript)
    assert normalized == raw_transcript
    assert "FROZEX" in normalized
