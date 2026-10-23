"""
Unit tests for audio validation, magic byte checking, duration probing, and cleanup.
"""

import os
import wave
import pytest
from app.audio import validate_magic_bytes, probe_audio_duration, cleanup_temp_file


def test_validate_magic_bytes_webm():
    # EBML header
    webm_header = b"\x1a\x45\xdf\xa3\x01\x00\x00\x00\x00\x00\x00\x00"
    assert validate_magic_bytes(webm_header, "speech.webm") is True


def test_validate_magic_bytes_wav():
    # RIFF header with WAVE format marker
    wav_header = b"RIFF\x24\x08\x00\x00WAVEfmt \x10\x00\x00\x00"
    assert validate_magic_bytes(wav_header, "speech.wav") is True


def test_validate_magic_bytes_ogg():
    ogg_header = b"OggS\x00\x02\x00\x00\x00\x00\x00\x00\x00\x00"
    assert validate_magic_bytes(ogg_header, "speech.ogg") is True


def test_validate_magic_bytes_mp3_id3():
    mp3_header = b"ID3\x03\x00\x00\x00\x00\x0f\x76\x00\x00"
    assert validate_magic_bytes(mp3_header, "speech.mp3") is True


def test_validate_magic_bytes_m4a():
    m4a_header = b"\x00\x00\x00\x1cftypM4A \x00\x00\x00\x00"
    assert validate_magic_bytes(m4a_header, "speech.m4a") is True


def test_reject_executable_and_html():
    exe_header = b"MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00"
    assert validate_magic_bytes(exe_header, "malicious.wav") is False

    html_header = b"<!DOCTYPE html><html><body>hello</body></html>"
    assert validate_magic_bytes(html_header, "fake.webm") is False

    too_short = b"RIFF"
    assert validate_magic_bytes(too_short, "short.wav") is False


def test_probe_wav_duration(tmp_path):
    wav_path = str(tmp_path / "test_1sec.wav")
    sample_rate = 16000
    duration_sec = 1.5
    num_frames = int(sample_rate * duration_sec)

    # Generate valid mono 16kHz PCM WAV
    with wave.open(wav_path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(b"\x00\x00" * num_frames)

    probed = probe_audio_duration(wav_path)
    assert abs(probed - 1.5) < 0.05


def test_cleanup_temp_file(tmp_path):
    file_path = str(tmp_path / "temp_to_delete.tmp")
    with open(file_path, "w") as f:
        f.write("temporary content")

    assert os.path.exists(file_path)
    cleanup_temp_file(file_path)
    assert not os.path.exists(file_path)

    # Calling cleanup on non-existent file should safely not raise error
    cleanup_temp_file(file_path)
    cleanup_temp_file(None)
