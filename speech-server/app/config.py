"""
Configuration management for LeadFlow Private AI Speech Server.
Loads settings from environment variables and optional .env file.
"""

import os
from pathlib import Path
from typing import Optional, Set
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings with strict validation and safe defaults."""
    
    # Network Binding (strictly localhost on VPS by default)
    HOST: str = "127.0.0.1"
    PORT: int = 8000
    
    # Security: Pre-shared API Key
    # If set, clients must supply X-API-Key or Bearer token header
    SPEECH_API_KEY: Optional[str] = None
    
    # Whisper Model Selection & Fallback
    WHISPER_MODEL: str = "small"
    WHISPER_FALLBACK_MODEL: str = "base"
    WHISPER_DEVICE: str = "cpu"
    WHISPER_COMPUTE_TYPE: str = "int8"
    
    # CPU & Thread limits tailored for Contabo 4 vCPU / 8GB RAM VPS
    # Using 2 threads leaves at least 2 cores completely free for FROZEX & n8n
    WHISPER_CPU_THREADS: int = 2
    WHISPER_NUM_WORKERS: int = 1
    
    # Model Cache Directory
    MODEL_DOWNLOAD_ROOT: str = str(Path(__file__).resolve().parent.parent / "models")
    
    # Audio Limits
    MAX_AUDIO_SIZE_BYTES: int = 15 * 1024 * 1024  # 15 MB
    MAX_AUDIO_DURATION_SECONDS: float = 120.0     # 2 minutes max for CRM voice commands
    TRANSCRIPTION_TIMEOUT_SECONDS: float = 30.0   # Inference deadline
    
    # Concurrency Control (1 worker queue prevents CPU thrashing)
    CONCURRENCY_LIMIT: int = 1
    CONCURRENCY_WAIT_TIMEOUT: float = 10.0        # Max seconds to wait for worker before 429
    
    # Decoding Quality & Anti-Hallucination Options (prevents token repetition loops in Bengali/Banglish)
    CONDITION_ON_PREVIOUS_TEXT: bool = False  # Critical: Disabling stops previous errors from cascading into loops
    REPETITION_PENALTY: float = 1.2          # Penalizes repetition in beam search (> 1.0)
    NO_REPEAT_NGRAM_SIZE: int = 3            # Forbids repeating 3-grams
    DEFAULT_BEAM_SIZE: int = 5
    DEFAULT_BEST_OF: int = 5                 # Number of candidates for decoding
    BEST_OF: int = 5                         # Backward-compatible attribute alias
    DEFAULT_TEMPERATURE: float = 0.0         # Deterministic decoding; prevents temperature-fallback hallucinations
    DEFAULT_PATIENCE: float = 1.0

    # VAD (Voice Activity Detection) Parameters
    VAD_FILTER: bool = True
    VAD_THRESHOLD: float = 0.5
    VAD_MIN_SILENCE_DURATION_MS: int = 1500  # 1500ms preserves natural pauses in Bengali/Banglish speech
    VAD_SPEECH_PAD_MS: int = 400             # 400ms padding prevents clipping initial/final consonants
    VAD_MIN_SPEECH_DURATION_MS: int = 250

    # Domain Vocabulary Biasing / Hotwords
    # Hotwords bias the decoder toward target names/terms without polluting conversational context
    DEFAULT_HOTWORDS: str = (
        "FROZEX, LeadFlow, CRM, client, lead, invoice, payment, pass, fail, status, follow-up, "
        "পেমেন্ট, ইনভয়েস, ক্লায়েন্ট, লিড"
    )

    # Natural language-specific initial prompts (avoids comma-separated keyword lists)
    DEFAULT_INITIAL_PROMPT_BN: str = "LeadFlow CRM-এ FROZEX ক্লায়েন্টের ইনভয়েস এবং পেমেন্ট স্ট্যাটাস চেক করুন।"
    DEFAULT_INITIAL_PROMPT_EN: str = "LeadFlow CRM client invoice and payment status for FROZEX."
    DEFAULT_INITIAL_PROMPT: str = "LeadFlow CRM-এ FROZEX ক্লায়েন্টের ইনভয়েস এবং পেমেন্ট স্ট্যাটাস চেক করুন।"
    
    # Allowed Audio Types
    ALLOWED_EXTENSIONS: Set[str] = {
        ".webm", ".wav", ".mp3", ".ogg", ".flac", ".m4a", ".mp4", ".aac", ".wma"
    }
    
    model_config = SettingsConfigDict(
        env_file=str(Path(__file__).resolve().parent.parent / ".env"),
        env_file_encoding="utf-8",
        extra="ignore"
    )


# Global singleton settings instance
settings = Settings()
