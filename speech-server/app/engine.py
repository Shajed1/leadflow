"""
Whisper inference engine wrapper using faster-whisper.
Handles model lifecycle, CPU thread allocation, graceful fallback (small -> base),
warmup, concurrency locking, and resource metrics.
"""

import asyncio
import logging
import time
from typing import Optional, List, Dict, Any, Tuple
import numpy as np
import psutil
import re
from fastapi import HTTPException, status
from app.config import settings
from app.schemas import SegmentItem

logger = logging.getLogger("speech_server.engine")


def clean_repetitive_hallucinations(text: str) -> str:
    """
    Conservatively collapses runaway identical repetition loops.
    E.g. 'ক ক ক ক ক' -> 'ক' or 'স্ট্যাটাস স্ট্যাটাস স্ট্যাটাস স্ট্যাটাস' -> 'স্ট্যাটাস স্ট্যাটাস'.
    Preserves natural phrasing without altering legitimate vocabulary or guessing entities.
    """
    if not text:
        return text

    # 1. Collapse 4+ consecutive identical single characters separated by whitespace
    cleaned = re.sub(r'(\b\S\b)(?:\s+\1){3,}', r'\1', text)

    # 2. Collapse 4+ consecutive identical words
    cleaned = re.sub(r'(\b[\w\u0980-\u09FF-]+\b)(?:\s+\1){3,}', r'\1 \1', cleaned)

    # Clean redundant spaces
    cleaned = re.sub(r'\s+', ' ', cleaned).strip()
    return cleaned


class WhisperEngine:
    """
    Singleton wrapper around faster-whisper WhisperModel.
    Thread-safe and async-safe with semaphore-controlled concurrency.
    """

    def __init__(self):
        self.model = None
        self.model_name: str = settings.WHISPER_MODEL
        self.fallback_model: str = settings.WHISPER_FALLBACK_MODEL
        self.compute_type: str = settings.WHISPER_COMPUTE_TYPE
        self.device: str = settings.WHISPER_DEVICE
        self.cpu_threads: int = settings.WHISPER_CPU_THREADS
        self.is_ready: bool = False
        self.start_time: float = time.time()
        self.active_requests: int = 0
        self.total_processed: int = 0
        self._semaphore: Optional[asyncio.Semaphore] = None
        self._process = psutil.Process()

    def get_semaphore(self) -> asyncio.Semaphore:
        """Lazy initialization of asyncio Semaphore inside the running event loop."""
        if self._semaphore is None:
            self._semaphore = asyncio.Semaphore(settings.CONCURRENCY_LIMIT)
        return self._semaphore

    def load_model(self) -> None:
        """
        Load Whisper model with INT8 quantization on CPU.
        Attempts primary model ('small'); falls back to 'base' on failure.
        """
        from faster_whisper import WhisperModel

        target_model = settings.WHISPER_MODEL
        logger.info(
            f"Loading Whisper model '{target_model}' (device={self.device}, "
            f"compute_type={self.compute_type}, cpu_threads={self.cpu_threads})..."
        )

        try:
            self.model = WhisperModel(
                target_model,
                device=self.device,
                compute_type=self.compute_type,
                cpu_threads=self.cpu_threads,
                num_workers=settings.WHISPER_NUM_WORKERS,
                download_root=settings.MODEL_DOWNLOAD_ROOT,
            )
            self.model_name = target_model
            logger.info(f"Successfully loaded primary Whisper model '{target_model}'.")
        except Exception as primary_err:
            logger.warning(
                f"Failed to load primary Whisper model '{target_model}': {primary_err}. "
                f"Attempting fallback to '{self.fallback_model}'..."
            )
            try:
                self.model = WhisperModel(
                    self.fallback_model,
                    device=self.device,
                    compute_type=self.compute_type,
                    cpu_threads=self.cpu_threads,
                    num_workers=settings.WHISPER_NUM_WORKERS,
                    download_root=settings.MODEL_DOWNLOAD_ROOT,
                )
                self.model_name = self.fallback_model
                logger.info(f"Successfully loaded fallback Whisper model '{self.fallback_model}'.")
            except Exception as fallback_err:
                logger.critical(f"Failed to load fallback Whisper model: {fallback_err}")
                raise RuntimeError(f"Could not load any Whisper model: {fallback_err}") from fallback_err

        self.warmup()
        self.is_ready = True

    def warmup(self) -> None:
        """
        Run a 0.5s synthetic silence array through the model.
        Pre-initializes model weights, computation graphs, and tokenizers in RAM
        so the first real user voice request doesn't suffer cold-start latency.
        """
        logger.info("Executing model warmup on synthetic silence...")
        try:
            # 16kHz mono audio (8000 samples = 0.5 seconds)
            silent_audio = np.zeros(8000, dtype=np.float32)
            segments, info = self.model.transcribe(
                silent_audio,
                beam_size=1,
                language="en",
                temperature=0.0
            )
            # Consume generator
            list(segments)
            logger.info("Warmup complete. Speech server is primed and ready.")
        except Exception as e:
            logger.warning(f"Model warmup encountered a non-critical notice: {e}")

    def _sync_transcribe(
        self,
        audio_path: str,
        language: Optional[str],
        initial_prompt: Optional[str],
        hotwords: Optional[str],
        beam_size: int,
        temperature: float,
        condition_on_previous_text: bool,
        repetition_penalty: float,
        no_repeat_ngram_size: int,
        vad_filter: bool,
    ) -> Tuple[List[Dict[str, Any]], Any]:
        """Synchronous CPU transcription called inside thread pool."""
        # 1. Smart Language Prompt Selection
        lang = language.strip().lower() if language and language.strip().lower() not in ("auto", "") else None

        if initial_prompt:
            prompt = initial_prompt
        elif lang == "en":
            prompt = settings.DEFAULT_INITIAL_PROMPT_EN
        else:
            # For Bengali ('bn') or auto-detected mixed Banglish speech
            prompt = settings.DEFAULT_INITIAL_PROMPT_BN

        effective_hotwords = hotwords or settings.DEFAULT_HOTWORDS

        # 2. Relaxed VAD parameters (prevents aggressive 500ms speech slicing)
        vad_params = dict(
            threshold=settings.VAD_THRESHOLD,
            min_silence_duration_ms=settings.VAD_MIN_SILENCE_DURATION_MS,
            speech_pad_ms=settings.VAD_SPEECH_PAD_MS,
            min_speech_duration_ms=settings.VAD_MIN_SPEECH_DURATION_MS,
        ) if vad_filter else None

        # 3. Transcribe with anti-repetition decoding
        segments_gen, info = self.model.transcribe(
            audio_path,
            language=lang,
            task="transcribe",
            initial_prompt=prompt,
            hotwords=effective_hotwords,
            beam_size=beam_size,
            best_of=getattr(settings, "DEFAULT_BEST_OF", getattr(settings, "BEST_OF", 5)),
            patience=getattr(settings, "DEFAULT_PATIENCE", 1.0),
            repetition_penalty=repetition_penalty,
            no_repeat_ngram_size=no_repeat_ngram_size,
            temperature=temperature,
            compression_ratio_threshold=2.4,
            condition_on_previous_text=condition_on_previous_text,
            vad_filter=vad_filter,
            vad_parameters=vad_params,
        )

        segments_list = []
        for s in segments_gen:
            segments_list.append({
                "id": s.id,
                "start": round(s.start, 2),
                "end": round(s.end, 2),
                "text": s.text.strip(),
                "confidence": round(s.avg_logprob, 3) if hasattr(s, "avg_logprob") else None,
            })

        return segments_list, info

    async def transcribe(
        self,
        audio_path: str,
        probed_duration: float = 0.0,
        language: Optional[str] = None,
        initial_prompt: Optional[str] = None,
        hotwords: Optional[str] = None,
        beam_size: Optional[int] = None,
        temperature: float = 0.0,
        condition_on_previous_text: Optional[bool] = None,
        repetition_penalty: Optional[float] = None,
        no_repeat_ngram_size: Optional[int] = None,
        vad_filter: Optional[bool] = None,
    ) -> Dict[str, Any]:
        """
        Execute transcription asynchronously with concurrency control and timeout protection.
        """
        if not self.is_ready or self.model is None:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Speech inference model is not initialized or still warming up.",
            )

        sem = self.get_semaphore()

        # Acquire concurrency semaphore with timeout
        try:
            await asyncio.wait_for(sem.acquire(), timeout=settings.CONCURRENCY_WAIT_TIMEOUT)
        except asyncio.TimeoutError:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Speech server is currently busy processing another audio request. Please retry in a few moments.",
                headers={"Retry-After": "5"},
            )

        self.active_requests += 1
        t_start = time.perf_counter()

        try:
            effective_beam = beam_size if beam_size is not None else settings.DEFAULT_BEAM_SIZE
            effective_cond = condition_on_previous_text if condition_on_previous_text is not None else settings.CONDITION_ON_PREVIOUS_TEXT
            effective_rep_penalty = repetition_penalty if repetition_penalty is not None else settings.REPETITION_PENALTY
            effective_ngram = no_repeat_ngram_size if no_repeat_ngram_size is not None else settings.NO_REPEAT_NGRAM_SIZE
            effective_vad = vad_filter if vad_filter is not None else settings.VAD_FILTER
            effective_hotwords = hotwords or settings.DEFAULT_HOTWORDS

            # Run in worker thread so event loop remains free for /health and status checks
            task = asyncio.to_thread(
                self._sync_transcribe,
                audio_path,
                language,
                initial_prompt,
                effective_hotwords,
                effective_beam,
                temperature,
                effective_cond,
                effective_rep_penalty,
                effective_ngram,
                effective_vad,
            )

            segments_data, info = await asyncio.wait_for(
                task,
                timeout=settings.TRANSCRIPTION_TIMEOUT_SECONDS,
            )

            latency = round(time.perf_counter() - t_start, 3)
            audio_duration = round(info.duration if info.duration > 0 else probed_duration, 2)
            rtf = round(latency / audio_duration, 3) if audio_duration > 0 else 0.0

            # Combined raw transcript text directly from decoder tokens
            raw_text = " ".join(s["text"] for s in segments_data).strip()

            # Cleaned text with runaway repetition loops collapsed (conservative safety net)
            normalized_text = clean_repetitive_hallucinations(raw_text)

            # Primary display text uses normalized_text if available, else raw_text
            final_text = normalized_text if normalized_text else raw_text

            self.total_processed += 1

            return {
                "success": True,
                "text": final_text,
                "raw_text": raw_text,
                "normalized_text": normalized_text if normalized_text != raw_text else None,
                "language": info.language,
                "language_probability": round(info.language_probability, 3),
                "duration": audio_duration,
                "processing_time": latency,
                "rtf": rtf,
                "model": self.model_name,
                "compute_type": self.compute_type,
                "device": self.device,
                "repetition_penalty": effective_rep_penalty,
                "hotwords_used": effective_hotwords,
                "segments": [SegmentItem(**s) for s in segments_data],
            }

        except asyncio.TimeoutError:
            logger.error(f"Transcription exceeded {settings.TRANSCRIPTION_TIMEOUT_SECONDS}s deadline.")
            raise HTTPException(
                status_code=status.HTTP_504_GATEWAY_TIMEOUT,
                detail=f"Transcription inference timed out after {settings.TRANSCRIPTION_TIMEOUT_SECONDS}s.",
            )
        except Exception as err:
            logger.error(f"Inference error during transcription: {err}", exc_info=True)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Transcription error: {str(err)}",
            )
        finally:
            self.active_requests = max(0, self.active_requests - 1)
            sem.release()

    def get_metrics(self) -> Dict[str, Any]:
        """Fetch current process RAM, system RAM, CPU usage, and queue status."""
        try:
            mem_info = self._process.memory_info()
            process_ram_mb = round(mem_info.rss / (1024 * 1024), 2)
        except Exception:
            process_ram_mb = 0.0

        sys_mem = psutil.virtual_memory()
        cpu_pct = psutil.cpu_percent(interval=None)

        return {
            "status": "healthy" if self.is_ready else "degraded",
            "model": self.model_name,
            "fallback_model": self.fallback_model,
            "compute_type": self.compute_type,
            "device": self.device,
            "cpu_threads": self.cpu_threads,
            "cpu_usage_percent": cpu_pct,
            "memory_process_mb": process_ram_mb,
            "memory_total_mb": round(sys_mem.total / (1024 * 1024), 2),
            "memory_percent": sys_mem.percent,
            "active_requests": self.active_requests,
            "uptime_seconds": round(time.time() - self.start_time, 1),
            "version": "1.0.0",
        }


# Singleton engine instance
engine = WhisperEngine()
