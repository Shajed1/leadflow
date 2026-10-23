# Multi-stage / lightweight CPU-optimized Python container for faster-whisper
FROM python:3.11-slim-bookworm

# Avoid interactive prompts during apt install
ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    MODEL_DOWNLOAD_ROOT=/app/models

# Install OS dependencies: ffmpeg for multi-format audio decoding, libsndfile, curl for healthcheck
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    libsndfile1 \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Create dedicated non-root application user
RUN groupadd -g 10001 speechgroup && \
    useradd -u 10001 -g speechgroup -s /bin/bash -m speechuser

WORKDIR /app

# Install Python requirements
COPY requirements.txt /app/
RUN pip install --upgrade pip && \
    pip install -r requirements.txt

# Copy application source code
COPY app /app/app

# Create cache directory for models and assign ownership to non-root user
RUN mkdir -p /app/models && chown -R speechuser:speechgroup /app

# Switch to non-root user
USER speechuser

# Expose internal port (bound to localhost via Docker Compose)
EXPOSE 8000

# Docker healthcheck querying /health endpoint
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD curl -f http://127.0.0.1:8000/health || exit 1

# Start Uvicorn worker
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
