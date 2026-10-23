import { cfg } from '../config.js';

/**
 * Speech Service to communicate with the private Contabo Whisper Speech Server
 * over the local SSH tunnel (default: http://127.0.0.1:18000).
 */

const DEFAULT_HOTWORDS = 'FROZEX, LeadFlow, CRM, client, lead, invoice, payment, pass, fail, status, follow-up, পেমেন্ট, ইনভয়েস, ক্লায়েন্ট, লিড';

/**
 * Return safe runtime configuration diagnostics without exposing secret values.
 */
export function getSpeechDiagnostics() {
  const hasKey = Boolean(cfg.SPEECH_API_KEY && cfg.SPEECH_API_KEY.trim());
  return {
    speechServerUrl: cfg.SPEECH_SERVER_URL || 'http://127.0.0.1:18000',
    apiKeyConfigured: hasKey,
    authMode: hasKey ? 'API_KEY' : 'UNAUTHENTICATED'
  };
}

/**
 * Check health of the speech server over the SSH tunnel
 */
export async function checkSpeechServerHealth() {
  const url = `${cfg.SPEECH_SERVER_URL || 'http://127.0.0.1:18000'}/health`;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 8000);

  const headers = {};
  if (cfg.SPEECH_API_KEY && cfg.SPEECH_API_KEY.trim()) {
    headers['X-API-Key'] = cfg.SPEECH_API_KEY.trim();
  }

  try {
    const res = await fetch(url, { headers, signal: ac.signal });
    clearTimeout(timer);
    if (!res.ok) {
      return { ok: false, status: res.status, error: `Speech server returned HTTP ${res.status}` };
    }
    const data = await res.json();
    return { ok: true, data };
  } catch (err) {
    clearTimeout(timer);
    const isConnRefused = err.cause?.code === 'ECONNREFUSED' || err.message?.includes('fetch failed');
    return {
      ok: false,
      isConnRefused,
      error: isConnRefused
        ? `Speech server unreachable at ${cfg.SPEECH_SERVER_URL || 'http://127.0.0.1:18000'}. Please ensure your SSH tunnel is running.`
        : err.message
    };
  }
}

/**
 * Forward recorded audio buffer to Whisper's POST /transcribe endpoint.
 *
 * @param {Buffer} audioBuffer - Binary audio buffer (WebM, WAV, MP4, etc.)
 * @param {Object} options - Transcription options
 * @param {string} [options.mimeType='audio/webm'] - Audio MIME type
 * @param {string} [options.filename] - Virtual filename
 * @param {string} [options.language] - Optional language code ('bn', 'en', or 'auto')
 * @param {string} [options.initialPrompt] - Optional initial prompt
 * @param {string} [options.hotwords] - Optional hotwords
 */
export async function transcribeAudio(audioBuffer, options = {}) {
  if (!audioBuffer || audioBuffer.length === 0) {
    const err = new Error('No audio data received. Please try speaking again.');
    err.status = 400;
    throw err;
  }

  const mimeType = (options.mimeType || 'audio/webm').split(';')[0].trim();
  let ext = '.webm';
  if (mimeType.includes('mp4') || mimeType.includes('m4a') || mimeType.includes('aac')) ext = '.mp4';
  else if (mimeType.includes('ogg')) ext = '.ogg';
  else if (mimeType.includes('wav')) ext = '.wav';
  else if (mimeType.includes('mp3') || mimeType.includes('mpeg')) ext = '.mp3';

  const filename = options.filename || `recording${ext}`;
  const speechUrl = `${cfg.SPEECH_SERVER_URL || 'http://127.0.0.1:18000'}/transcribe`;

  // Construct standard FormData using native Node 20/22 Blob and FormData
  const formData = new FormData();
  const audioBlob = new Blob([audioBuffer], { type: mimeType });
  formData.append('file', audioBlob, filename);

  if (options.language && options.language !== 'auto') {
    formData.append('language', options.language);
  }

  if (options.initialPrompt) {
    formData.append('initial_prompt', options.initialPrompt);
  }

  // Supply target hotwords for domain biasing (FROZEX, LeadFlow, CRM terms)
  formData.append('hotwords', options.hotwords || DEFAULT_HOTWORDS);

  const headers = {};
  if (cfg.SPEECH_API_KEY && cfg.SPEECH_API_KEY.trim()) {
    headers['X-API-Key'] = cfg.SPEECH_API_KEY.trim();
  }

  const ac = new AbortController();
  const timeoutMs = 35000;
  const timer = setTimeout(() => ac.abort(), timeoutMs);

  try {
    const res = await fetch(speechUrl, {
      method: 'POST',
      headers,
      body: formData,
      signal: ac.signal
    });

    clearTimeout(timer);

    if (res.status === 401) {
      const hasKey = Boolean(cfg.SPEECH_API_KEY && cfg.SPEECH_API_KEY.trim());
      const errMsg = hasKey
        ? 'Speech server authentication failed. The configured SPEECH_API_KEY was rejected by Whisper.'
        : 'Speech server authentication failed. SPEECH_API_KEY is missing from server environment.';
      const err = new Error(errMsg);
      err.status = 502;
      err.code = 'SPEECH_AUTH_FAILED';
      throw err;
    }

    if (res.status === 429) {
      const err = new Error('Speech server is currently busy processing another audio request. Please retry in a moment.');
      err.status = 429;
      throw err;
    }

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      const errMsg = errBody.error || errBody.detail || `Speech server error (HTTP ${res.status})`;
      const err = new Error(errMsg);
      err.status = res.status >= 500 ? 502 : res.status;
      err.code = errBody.code || `SPEECH_HTTP_${res.status}`;
      throw err;
    }

    const data = await res.json();
    return data;

  } catch (err) {
    clearTimeout(timer);

    if (err.name === 'AbortError') {
      const timeoutErr = new Error(`Speech transcription timed out after ${timeoutMs / 1000} seconds.`);
      timeoutErr.status = 504;
      throw timeoutErr;
    }

    const isConnRefused = err.cause?.code === 'ECONNREFUSED' || err.message?.includes('fetch failed');
    if (isConnRefused) {
      const connErr = new Error(
        `Voice AI server is unreachable at ${cfg.SPEECH_SERVER_URL || 'http://127.0.0.1:18000'}. Please ensure your SSH tunnel to the Contabo VPS is active (run start_tunnel.ps1). You can still type your request manually.`
      );
      connErr.status = 503;
      connErr.code = 'SPEECH_TUNNEL_DISCONNECTED';
      throw connErr;
    }

    throw err;
  }
}
