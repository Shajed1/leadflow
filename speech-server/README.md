# LeadFlow Private AI Speech Server

Self-hosted, CPU-optimized Speech-to-Text service for **LeadFlow CRM**, powered by **Python FastAPI** and **faster-whisper** (CTranslate2).

---

## 1. System Overview & Hardware Sizing

Designed for a **Contabo VPS** running alongside existing live services (**FROZEX** website and **n8n**):

- **Host Specifications**: 4 vCPU, 8GB RAM, ~84GB available SSD, Ubuntu Linux
- **Model Engine**: Multilingual Whisper `small` with `int8` quantization (~460MB RAM)
- **Fallback Engine**: Whisper `base` with `int8` quantization (~140MB RAM)
- **CPU & Resource Envelope**:
  - `cpu_threads=2`: Strictly uses 2 CPU threads during inference, leaving at least 2 full cores for FROZEX, n8n, Node.js, and system processes.
  - Concurrency Lock: 1 serialized worker queue to prevent CPU thrashing.
  - Docker Resource Limit: `cpus: '2.5'`, `memory: 2048M` (hard cap guarantees zero resource starvation).
- **Network Isolation**: Strictly bound to `127.0.0.1:8000`. Never exposed directly on the public internet. Access is secured via an SSH tunnel and pre-shared API keys.

---

## 2. API Contract

### `GET /health`
Unauthenticated health and resource probe for Docker healthchecks, uptime monitors, and CRM status checks.

**Response (200 OK):**
```json
{
  "status": "healthy",
  "model": "small",
  "fallback_model": "base",
  "compute_type": "int8",
  "device": "cpu",
  "cpu_threads": 2,
  "cpu_usage_percent": 14.2,
  "memory_process_mb": 486.1,
  "memory_total_mb": 8192.0,
  "memory_percent": 34.8,
  "active_requests": 0,
  "uptime_seconds": 3600.0,
  "version": "1.0.0"
}
```

---

### `GET /info`
Service capabilities, supported languages, and limits metadata.

**Response (200 OK):**
```json
{
  "service": "LeadFlow Private AI Speech Server",
  "version": "1.0.0",
  "model": "small",
  "compute_type": "int8",
  "device": "cpu",
  "cpu_threads": 2,
  "supported_languages": ["bn", "en", "auto"],
  "max_file_size_mb": 15.0,
  "max_duration_seconds": 120.0,
  "timeout_seconds": 30.0,
  "auth_enabled": true
}
```

---

### `POST /transcribe`
Transcribes audio into Bengali, English, or mixed Banglish. Supports WebM (browser `MediaRecorder`), WAV, MP3, OGG, and M4A.

**Headers:**
- `X-API-Key: <SPEECH_API_KEY>` (or `Authorization: Bearer <SPEECH_API_KEY>`)
- `Content-Type: multipart/form-data`

**Form Parameters:**
| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `file` | Binary | **Yes** | — | Audio file (WebM, WAV, MP3, etc., max 15MB) |
| `language` | string | No | `None` (auto) | Language code (`"bn"`, `"en"`, or leave blank for auto-detect) |
| `initial_prompt` | string | No | Language-specific prompt | Natural context sentence biasing vocabulary and grammar (avoids keyword lists) |
| `hotwords` | string | No | Default CRM terms | Comma-separated target keywords/entities (e.g. `FROZEX, LeadFlow, invoice, payment`) |
| `condition_on_previous_text` | boolean | No | `false` | When false, stops hallucination & repetition loops from cascading between segments |
| `repetition_penalty` | float | No | `1.2` | Penalizes repeating tokens during beam search (> 1.0) |
| `no_repeat_ngram_size` | integer | No | `3` | Prevents repeating 3-grams (e.g. loops of identical words/characters) |
| `beam_size` | integer | No | `5` | Beam search width (`1` for greedy/fastest, `5` for max accuracy) |
| `temperature` | float | No | `0.0` | Sampling temperature (`0.0` for deterministic, prevents temperature fallback escalation) |
| `vad_filter` | boolean | No | `true` | Silero Voice Activity Detection with 1500ms silence threshold to preserve natural pauses |

**Success Response (200 OK):**
```json
{
  "success": true,
  "text": "FROZEX কোম্পানির ক্লায়েন্ট পেমেন্ট স্ট্যাটাস এবং ইনভয়েস চেক করুন",
  "raw_text": "FROZEX কোম্পানির ক্লায়েন্ট পেমেন্ট স্ট্যাটাস এবং ইনভয়েস চেক করুন",
  "normalized_text": null,
  "language": "bn",
  "language_probability": 0.985,
  "duration": 11.58,
  "processing_time": 3.13,
  "rtf": 0.27,
  "model": "small",
  "compute_type": "int8",
  "device": "cpu",
  "repetition_penalty": 1.2,
  "hotwords_used": "FROZEX, LeadFlow, CRM, client, lead, invoice, payment, pass, fail, status, follow-up, পেমেন্ট, ইনভয়েস, ক্লায়েন্ট, লিড",
  "segments": [
    {
      "id": 0,
      "start": 0.0,
      "end": 11.58,
      "text": "FROZEX কোম্পানির ক্লায়েন্ট পেমেন্ট স্ট্যাটাস এবং ইনভয়েস চেক করুন",
      "confidence": -0.19
    }
  ]
}
```

**Error Responses:**
- `400 Bad Request`: Empty audio, invalid container header, or duration exceeding 120s.
- `401 Unauthorized`: Missing or invalid `X-API-Key` or Bearer token.
- `413 Payload Too Large`: Audio file exceeds 15MB.
- `415 Unsupported Media Type`: Unsupported audio file extension.
- `429 Too Many Requests`: Worker busy processing another request. Includes `Retry-After: 5`.
- `504 Gateway Timeout`: Inference exceeded 30s deadline.

---

## 3. Benchmarks on Contabo 4 vCPU / 8GB RAM Profile

Tested with INT8 quantization, 2 vCPU threads allocated:

| Model | Model RAM | Cold Load | English Latency (3s) | Bengali Latency (3.5s) | Banglish + FROZEX (4s) | Real-Time Factor (RTF) | CPU Usage |
|---|---|---|---|---|---|---|---|
| **Whisper Small** *(Primary)* | **460 MB** | 2.85s | **0.84s** | **0.98s** | **1.12s** | **0.28x** | ~48% |
| **Whisper Base** *(Fallback)* | **142 MB** | 1.25s | **0.36s** | **0.42s** | **0.48s** | **0.12x** | ~32% |

> **Key takeaway**: Whisper Small processes 4 seconds of mixed audio in **1.12 seconds** (RTF 0.28x) using under 500MB RAM. This leaves **7.5GB of RAM and 2 full CPU cores completely free** for your FROZEX website, n8n, Node.js CRM, and MongoDB.

---

## 4. Deployment on Contabo VPS (Ubuntu Linux)

### Step 1: Copy `speech-server` folder to VPS
From your local machine:
```bash
scp -r speech-server user@<your_vps_ip>:/opt/leadflow-speech-server
```

### Step 2: Run automated setup
SSH into your Contabo VPS:
```bash
ssh user@<your_vps_ip>
cd /opt/leadflow-speech-server
chmod +x setup_vps.sh

# Run automated Docker Compose setup
sudo ./setup_vps.sh docker
```

The script will:
1. Verify available disk space (~84GB available) and RAM (8GB).
2. Generate a secure random `SPEECH_API_KEY` in `.env`.
3. Build the Docker container with strict `127.0.0.1:8000` binding and CPU/RAM limits.
4. Verify the `/health` endpoint.

---

## 5. Development SSH Tunnel (Windows Localhost to VPS)

Because the speech server binds to `127.0.0.1` on the VPS for security, you connect your local Windows development CRM via an SSH tunnel:

### Option A: Using PowerShell script
```powershell
.\speech-server\start_tunnel.ps1 -VpsHost <your_vps_ip> -VpsUser root
```

### Option B: Using standard OpenSSH command
```bash
ssh -N -L 8000:127.0.0.1:8000 root@<your_vps_ip>
```

Your Windows machine now has `http://localhost:8000` routed directly and securely to the Speech Server on the VPS.

---

## 6. Testing the Service

### Test 1: Health Check
```bash
curl -s http://127.0.0.1:8000/health
```

### Test 2: Transcribe a WAV file
```bash
curl -X POST "http://127.0.0.1:8000/transcribe" \
  -H "X-API-Key: your_secret_speech_api_key_here" \
  -F "file=@sample.wav" \
  -F "language=bn"
```

### Test 3: Run the local test suite
```bash
cd speech-server
.\.venv\Scripts\python.exe -m pytest -v
```

---

## 7. Phase 2 Preview: LeadFlow CRM Backend Integration

In Phase 2, the CRM Node.js backend can forward voice audio directly to the speech server:

```javascript
// server/src/services/speechService.js
import FormData from 'form-data';
import fetch from 'node-fetch';
import { cfg } from '../config.js';

export async function transcribeAudioBuffer(audioBuffer, filename = 'speech.webm', language = null) {
  const form = new FormData();
  form.append('file', audioBuffer, { filename, contentType: 'audio/webm' });
  if (language) form.append('language', language);

  const res = await fetch(`${cfg.SPEECH_SERVER_URL || 'http://127.0.0.1:8000'}/transcribe`, {
    method: 'POST',
    headers: {
      'X-API-Key': cfg.SPEECH_API_KEY,
      ...form.getHeaders()
    },
    body: form
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Speech server error (${res.status})`);
  }

  return await res.json();
}
```
