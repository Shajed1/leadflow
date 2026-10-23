"""
FastAPI application for LeadFlow Private AI Speech Server.
Exposes /health, /info, and /transcribe endpoints with strict validation,
resource limiting, and cleanup.
"""

import logging
from contextlib import asynccontextmanager
from typing import Optional
from fastapi import FastAPI, UploadFile, File, Form, Depends, HTTPException, status, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import settings
from app.schemas import TranscribeResponse, HealthResponse, InfoResponse, ErrorResponse
from app.audio import save_and_validate_upload, cleanup_temp_file
from app.auth import verify_api_key
from app.engine import engine

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("speech_server")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application startup and shutdown lifecycle management."""
    logger.info("Initializing LeadFlow Speech Server...")
    logger.info(f"Target model: {settings.WHISPER_MODEL} (threads={settings.WHISPER_CPU_THREADS}, device={settings.WHISPER_DEVICE})")
    
    # Load model and run warmup
    try:
        engine.load_model()
    except Exception as err:
        logger.critical(f"Fatal error during model startup: {err}")
        # Server can still boot to return degraded health status
        
    yield
    
    logger.info("Shutting down LeadFlow Speech Server...")


# FastAPI application declaration
app = FastAPI(
    title="LeadFlow Private AI Speech Server",
    description="CPU-optimized, self-hosted Speech-to-Text engine for LeadFlow CRM using faster-whisper.",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/docs" if not settings.SPEECH_API_KEY else None,  # Hide OpenAPI docs if production key set
    redoc_url=None,
)

# CORS configuration (allow CRM origin if needed)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    """Add defensive HTTP security headers to all responses."""
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
    response.headers["Pragma"] = "no-cache"
    return response


@app.exception_handler(HTTPException)
async def custom_http_exception_handler(request: Request, exc: HTTPException):
    """Format HTTP errors to match standard ErrorResponse contract."""
    return JSONResponse(
        status_code=exc.status_code,
        content=ErrorResponse(
            success=False,
            error=str(exc.detail),
            code=f"HTTP_{exc.status_code}"
        ).model_dump(),
        headers=exc.headers or {},
    )


@app.exception_handler(Exception)
async def general_exception_handler(request: Request, exc: Exception):
    """Catch-all for unhandled exceptions."""
    logger.error(f"Unhandled server error: {exc}", exc_info=True)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content=ErrorResponse(
            success=False,
            error="An internal error occurred during audio processing.",
            detail=str(exc) if not settings.SPEECH_API_KEY else None,
            code="INTERNAL_SERVER_ERROR"
        ).model_dump(),
    )


@app.get(
    "/health",
    response_model=HealthResponse,
    summary="Health check & resource monitoring",
    description="Returns service readiness, active model, CPU usage, and memory consumption."
)
async def get_health():
    """Unauthenticated health probe for Docker, uptime monitors, and CRM ping."""
    return engine.get_metrics()


@app.get(
    "/info",
    response_model=InfoResponse,
    summary="Service metadata & capabilities",
    description="Provides active limits, model name, and supported languages."
)
async def get_info():
    """Service capabilities and limits metadata."""
    return InfoResponse(
        model=engine.model_name,
        compute_type=engine.compute_type,
        device=engine.device,
        cpu_threads=engine.cpu_threads,
        max_file_size_mb=round(settings.MAX_AUDIO_SIZE_BYTES / (1024 * 1024), 1),
        max_duration_seconds=settings.MAX_AUDIO_DURATION_SECONDS,
        timeout_seconds=settings.TRANSCRIPTION_TIMEOUT_SECONDS,
        auth_enabled=bool(settings.SPEECH_API_KEY),
    )


@app.post(
    "/transcribe",
    response_model=TranscribeResponse,
    responses={
        400: {"model": ErrorResponse, "description": "Invalid audio file or excessive duration"},
        401: {"model": ErrorResponse, "description": "Missing or invalid API key"},
        413: {"model": ErrorResponse, "description": "File size exceeds limit"},
        415: {"model": ErrorResponse, "description": "Unsupported audio format"},
        429: {"model": ErrorResponse, "description": "Server busy with another request"},
        504: {"model": ErrorResponse, "description": "Inference deadline exceeded"},
    },
    summary="Transcribe audio file",
    description="Transcribe WebM, WAV, MP3, or OGG audio to Bengali, English, or auto-detected text."
)
async def transcribe_audio(
    file: UploadFile = File(..., description="Audio file binary (WebM, WAV, MP3, etc.)"),
    language: Optional[str] = Form(None, description="Optional language ISO code ('bn', 'en', or 'auto'). Defaults to auto-detect."),
    initial_prompt: Optional[str] = Form(None, description="Domain context prompt to bias vocabulary and syntax (defaults to natural LeadFlow & FROZEX prompt)."),
    hotwords: Optional[str] = Form(None, description="Comma-separated vocabulary keywords/entities to positively bias decoding (e.g. 'FROZEX, LeadFlow, invoice')."),
    beam_size: Optional[int] = Form(None, description="Whisper beam size (1 for greedy/fastest, 5 for max accuracy)."),
    temperature: float = Form(0.0, description="Sampling temperature (0.0 for deterministic)."),
    condition_on_previous_text: Optional[bool] = Form(None, description="Feed previous segment transcript to next. Defaults to False to stop repetition loops."),
    repetition_penalty: Optional[float] = Form(None, description="Penalty for repeating tokens during beam search (defaults to 1.2)."),
    no_repeat_ngram_size: Optional[int] = Form(None, description="Prevent repeating n-grams of this size (defaults to 3)."),
    vad_filter: Optional[bool] = Form(None, description="Enable Voice Activity Detection silence filtering (defaults to True with 1500ms min silence)."),
    _: bool = Depends(verify_api_key),
):
    """
    1. Validates file header and limits (size, duration, format).
    2. Streams to temporary file on disk.
    3. Executes faster-whisper CPU inference under a concurrency lock with anti-repetition decoding.
    4. Automatically deletes the temporary audio file in a finally block.
    5. Returns structured transcript JSON with raw and normalized text, latency, & segment details.
    """
    temp_path: Optional[str] = None
    try:
        # Save upload securely and probe duration
        temp_path, probed_duration = await save_and_validate_upload(file)

        # Run transcription through the Whisper engine
        result = await engine.transcribe(
            audio_path=temp_path,
            probed_duration=probed_duration,
            language=language,
            initial_prompt=initial_prompt,
            hotwords=hotwords,
            beam_size=beam_size,
            temperature=temperature,
            condition_on_previous_text=condition_on_previous_text,
            repetition_penalty=repetition_penalty,
            no_repeat_ngram_size=no_repeat_ngram_size,
            vad_filter=vad_filter,
        )

        return result

    finally:
        # Absolute guarantee: delete temporary audio file after processing or on error
        cleanup_temp_file(temp_path)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "app.main:app",
        host=settings.HOST,
        port=settings.PORT,
        log_level="info",
        reload=False,
    )
