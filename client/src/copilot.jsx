import { useState, useEffect, useRef } from 'react';
import { api } from './api';
import { useA } from './ui';

// Crisp SVG Icons
const SparkleIcon = ({ size = 18, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
    <path d="M12 2L14.4 7.6L20 10L14.4 12.4L12 18L9.6 12.4L4 10L9.6 7.6L12 2Z" />
  </svg>
);

const MicIcon = ({ size = 16, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
    <line x1="12" y1="19" x2="12" y2="23" />
    <line x1="8" y1="23" x2="16" y2="23" />
  </svg>
);

const SendIcon = ({ size = 14, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="22" y1="2" x2="11" y2="13" />
    <polygon points="22 2 15 22 11 13 2 9 22 2" />
  </svg>
);

const SpeakerIcon = ({ size = 14, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
  </svg>
);

const RefreshIcon = ({ size = 14, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="23 4 23 10 17 10" />
    <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
  </svg>
);

const CloseIcon = ({ size = 15, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);

const CheckIcon = ({ size = 14, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const AlertTriangleIcon = ({ size = 15, color = 'currentColor' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </svg>
);

// Helper to format simple markdown bold text
function formatContent(text) {
  if (!text) return null;
  const lines = text.split('\n');

  return lines.map((line, lIdx) => {
    // Bullet list item
    if (line.trim().startsWith('•') || line.trim().startsWith('-')) {
      const bulletContent = line.replace(/^[•-]\s*/, '');
      return (
        <div key={lIdx} style={{ display: 'flex', gap: 8, marginTop: 4, marginBottom: 2 }}>
          <span style={{ color: 'var(--p)', fontWeight: 800 }}>•</span>
          <span style={{ flex: 1 }}>{renderBoldSegments(bulletContent)}</span>
        </div>
      );
    }

    return (
      <div key={lIdx} style={{ minHeight: line.trim() ? undefined : 8, marginBottom: 2 }}>
        {renderBoldSegments(line)}
      </div>
    );
  });
}

function renderBoldSegments(str) {
  const parts = str.split(/(\*\*.*?\*\*)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i} style={{ color: 'var(--t)', fontWeight: 700 }}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}

// Detect best supported MIME type cross-browser (Chrome, Firefox, Safari, Edge)
function getSupportedMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
    'audio/wav'
  ];
  for (const t of candidates) {
    if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) {
      return t;
    }
  }
  return '';
}

function formatSec(s) {
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function AICopilot() {
  const { toast } = useA();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState([]);
  const [voiceReply, setVoiceReply] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [confirmingId, setConfirmingId] = useState(null);

  // Contabo Whisper Voice AI States
  // 'idle' | 'recording' | 'transcribing' | 'review'
  const [audioState, setAudioState] = useState('idle');
  const [recSeconds, setRecSeconds] = useState(0);
  const [voiceLang, setVoiceLang] = useState('auto'); // 'auto' | 'bn' | 'en'
  const [voiceDraft, setVoiceDraft] = useState(null); // { text, raw_text, language, duration, processing_time }
  const [tunnelError, setTunnelError] = useState(null); // { message, code }
  const [checkingHealth, setCheckingHealth] = useState(false);

  const messagesEndRef = useRef(null);
  const inputRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const audioChunksRef = useRef([]);
  const timerRef = useRef(null);

  // Load chat history when opened
  useEffect(() => {
    if (open && messages.length === 0) {
      api('/copilot/history')
        .then(res => {
          if (res.conversation?.messages) {
            setMessages(res.conversation.messages);
          }
        })
        .catch(() => {});
    }
  }, [open]);

  // Auto-scroll on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  // Clean up recording tracks & speech synthesis on unmount
  useEffect(() => {
    return () => {
      clearInterval(timerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try { mediaRecorderRef.current.stop(); } catch {}
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach(t => t.stop());
      }
      if (window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Voice Language Switcher: Auto -> bn -> en -> Auto
  const cycleVoiceLang = () => {
    const cycle = { auto: 'bn', bn: 'en', en: 'auto' };
    const next = cycle[voiceLang] || 'auto';
    setVoiceLang(next);
    const labels = { auto: 'Auto (Bengali & English)', bn: 'Bengali (বাংলা)', en: 'English' };
    toast(`Speech language set to ${labels[next]}`);
  };

  // Start cross-browser MediaRecorder recording
  const startRecording = async () => {
    if (loading || audioState === 'transcribing') return;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('Audio recording is not supported in this browser or context.');
      return;
    }

    setTunnelError(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
      mediaStreamRef.current = stream;

      const mimeType = getSupportedMimeType();
      const options = mimeType ? { mimeType } : undefined;
      const recorder = new MediaRecorder(stream, options);
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        handleRecordingStop(recorder.mimeType || mimeType);
      };

      recorder.start(250);
      setAudioState('recording');
      setRecSeconds(0);

      clearInterval(timerRef.current);
      timerRef.current = setInterval(() => {
        setRecSeconds(s => {
          if (s >= 59) {
            stopRecording();
            return 60;
          }
          return s + 1;
        });
      }, 1000);

    } catch (err) {
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        toast('Microphone access denied. Please allow microphone permissions in your browser.');
      } else {
        toast(`Microphone error: ${err.message || 'Could not start recording'}`);
      }
      setAudioState('idle');
    }
  };

  // Stop recording normally and process audio
  const stopRecording = () => {
    clearInterval(timerRef.current);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }
  };

  // Cancel recording without transcribing
  const cancelRecording = () => {
    clearInterval(timerRef.current);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.ondataavailable = null;
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      } catch {}
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(t => t.stop());
      mediaStreamRef.current = null;
    }
    audioChunksRef.current = [];
    setAudioState('idle');
    setRecSeconds(0);
  };

  // Handle recorded audio blob after MediaRecorder stops
  const handleRecordingStop = async (mimeType) => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(t => t.stop());
      mediaStreamRef.current = null;
    }

    const chunks = audioChunksRef.current;
    audioChunksRef.current = [];

    if (!chunks || chunks.length === 0) {
      setAudioState('idle');
      return;
    }

    const audioBlob = new Blob(chunks, { type: mimeType || 'audio/webm' });

    if (audioBlob.size < 200) {
      toast('Recording was too short. Please try speaking again.');
      setAudioState('idle');
      return;
    }

    setAudioState('transcribing');

    try {
      const langParam = voiceLang !== 'auto' ? `?language=${voiceLang}` : '';
      const res = await api(`/copilot/voice-transcribe${langParam}`, {
        method: 'POST',
        body: audioBlob
      });

      const recognizedText = (res.text || '').trim();
      if (!recognizedText) {
        toast('No clear speech detected. Please speak closer to your microphone.');
        setAudioState('idle');
        return;
      }

      // Populate into editable review box and input
      setInput(recognizedText);
      setVoiceDraft({
        text: recognizedText,
        raw_text: res.raw_text,
        language: res.language,
        duration: res.duration,
        processing_time: res.processing_time
      });
      setAudioState('review');
      setTunnelError(null);

      // Focus input so Super Admin can immediately review/edit
      setTimeout(() => {
        inputRef.current?.focus();
      }, 80);

    } catch (err) {
      if (err.code === 'SPEECH_TUNNEL_DISCONNECTED' || err.status === 503) {
        setTunnelError({
          code: 'SPEECH_TUNNEL_DISCONNECTED',
          message: err.message || 'Voice AI server unreachable at port 18000.'
        });
      } else if (err.code === 'SPEECH_AUTH_FAILED' || err.status === 502) {
        toast(err.message || 'Speech server authentication failed. Verify SPEECH_API_KEY.');
      } else {
        toast(err.message || 'Voice transcription failed.');
      }
      setAudioState('idle');
    }
  };

  // Discard current voice draft
  const discardDraft = () => {
    setVoiceDraft(null);
    setAudioState('idle');
    setInput('');
  };

  // Ping Whisper server health via backend
  const checkVoiceHealth = async () => {
    setCheckingHealth(true);
    try {
      const res = await api('/copilot/voice-health');
      if (res.ok) {
        setTunnelError(null);
        if (res.diagnostics && !res.diagnostics.apiKeyConfigured) {
          toast('Whisper reachable, but SPEECH_API_KEY is not configured in backend.');
        } else {
          toast('Connected to Contabo Whisper AI Voice Server successfully!');
        }
      } else {
        toast('Whisper server returned unhealthy status.');
      }
    } catch (err) {
      toast(err.message || 'Speech server is still unreachable. Make sure start_tunnel.ps1 is running.');
    } finally {
      setCheckingHealth(false);
    }
  };

  // Text to Speech
  const speakText = (text) => {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();

    const cleanSpeech = text.replace(/[•*#_`]/g, '').replace(/\n+/g, '. ').trim();
    if (!cleanSpeech) return;

    const utterance = new SpeechSynthesisUtterance(cleanSpeech);
    utterance.lang = 'en-US';

    const voices = window.speechSynthesis.getVoices();
    const matchedVoice = voices.find(v => v.lang.startsWith('en'));
    if (matchedVoice) utterance.voice = matchedVoice;

    utterance.onstart = () => setIsSpeaking(true);
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);

    window.speechSynthesis.speak(utterance);
  };

  const stopSpeaking = () => {
    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
    }
  };

  // Send message
  const handleSend = async (e, textToSend) => {
    e?.preventDefault();
    const text = (textToSend || input).trim();
    if (!text || loading) return;

    // Reset voice draft and clear input
    setVoiceDraft(null);
    setAudioState('idle');
    setInput('');

    const userMsg = { role: 'user', content: text, createdAt: new Date() };
    setMessages(prev => [...prev, userMsg]);
    setLoading(true);

    try {
      const res = await api('/copilot/chat', {
        method: 'POST',
        body: { message: text }
      });

      const assistantMsg = {
        role: 'assistant',
        content: res.content,
        action: res.action,
        navigation: res.navigation,
        createdAt: new Date()
      };

      setMessages(prev => [...prev, assistantMsg]);

      if (voiceReply && res.content) {
        speakText(res.content);
      }

      if (res.navigation?.hash) {
        location.hash = res.navigation.hash;
        toast(`Opened ${res.navigation.label || 'page'}`);
      }
    } catch (err) {
      toast(err.message || 'Error communicating with AI Copilot');
      setMessages(prev => [
        ...prev,
        {
          role: 'assistant',
          content: 'Sorry, I encountered an issue. Please try again.',
          createdAt: new Date()
        }
      ]);
    } finally {
      setLoading(false);
    }
  };

  // Confirm pending action
  const confirmAction = async (actionId) => {
    try {
      setConfirmingId(actionId);
      const res = await api('/copilot/confirm-action', {
        method: 'POST',
        body: { actionId }
      });

      toast(res.message || 'Action executed successfully');

      setMessages(prev =>
        prev.map(m => {
          if (m.action?.actionId === actionId) {
            return {
              ...m,
              action: { ...m.action, status: 'confirmed' }
            };
          }
          return m;
        })
      );
    } catch (err) {
      toast(err.message || 'Failed to confirm action');
    } finally {
      setConfirmingId(null);
    }
  };

  // Cancel pending action
  const cancelAction = async (actionId) => {
    try {
      await api('/copilot/cancel-action', {
        method: 'POST',
        body: { actionId }
      });
      toast('Action cancelled');
      setMessages(prev =>
        prev.map(m => {
          if (m.action?.actionId === actionId) {
            return {
              ...m,
              action: { ...m.action, status: 'cancelled' }
            };
          }
          return m;
        })
      );
    } catch (err) {
      toast(err.message);
    }
  };

  // Reset conversation
  const handleNewChat = async () => {
    stopSpeaking();
    discardDraft();
    try {
      await api('/copilot/new', { method: 'POST' });
      setMessages([]);
      toast('Started new conversation');
    } catch (err) {
      toast(err.message);
    }
  };

  return (
    <>
      {/* Sleek Floating Launcher */}
      {!open && (
        <button
          onClick={() => setOpen(true)}
          style={{
            position: 'fixed',
            bottom: 24,
            right: 24,
            height: 50,
            padding: '0 20px',
            borderRadius: 25,
            background: 'linear-gradient(135deg, #4318FF 0%, #6AD2FF 100%)',
            color: '#ffffff',
            border: 'none',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            cursor: 'pointer',
            boxShadow: '0 10px 25px -4px rgba(67, 24, 255, 0.45), 0 4px 12px rgba(106, 210, 255, 0.25)',
            zIndex: 990,
            fontWeight: 700,
            fontSize: 13.5,
            transition: 'transform 0.18s ease, box-shadow 0.18s ease'
          }}
          onMouseEnter={e => {
            e.currentTarget.style.transform = 'translateY(-2px)';
          }}
          onMouseLeave={e => {
            e.currentTarget.style.transform = 'translateY(0)';
          }}
          title="Open AI Copilot"
        >
          <SparkleIcon size={18} color="#fff" />
          <span>AI Copilot</span>
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: '#05CD99',
              boxShadow: '0 0 6px #05CD99'
            }}
          />
        </button>
      )}

      {/* Floating Chat Modal Panel */}
      {open && (
        <div
          style={{
            position: 'fixed',
            bottom: 24,
            right: 24,
            width: 'min(440px, calc(100vw - 28px))',
            height: 'min(620px, calc(100vh - 44px))',
            background: 'var(--c)',
            borderRadius: 22,
            boxShadow: '0 24px 60px -12px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 255, 255, 0.07)',
            border: '1px solid var(--l)',
            display: 'flex',
            flexDirection: 'column',
            zIndex: 999,
            overflow: 'hidden'
          }}
        >
          {/* Header */}
          <div
            style={{
              padding: '14px 18px',
              borderBottom: '1px solid var(--l)',
              background: 'var(--c)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12
            }}
          >
            {/* Title & Badge */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 11,
                  background: 'linear-gradient(135deg, #4318FF 0%, #6AD2FF 100%)',
                  display: 'grid',
                  placeItems: 'center',
                  color: '#fff',
                  boxShadow: '0 4px 12px rgba(67, 24, 255, 0.35)'
                }}
              >
                <SparkleIcon size={18} color="#fff" />
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--t)', letterSpacing: '-0.2px' }}>
                  LeadFlow Copilot
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                  <span
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: '50%',
                      background: '#05CD99',
                      boxShadow: '0 0 6px #05CD99'
                    }}
                  />
                  <span style={{ fontSize: 11, color: '#05CD99', fontWeight: 600 }}>
                    Super Admin Exclusive
                  </span>
                </div>
              </div>
            </div>

            {/* Header Control Buttons */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {/* Voice Reply Toggle */}
              <button
                type="button"
                onClick={() => {
                  if (voiceReply) stopSpeaking();
                  setVoiceReply(v => !v);
                }}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  border: 0,
                  background: voiceReply ? 'rgba(67, 24, 255, 0.15)' : 'transparent',
                  color: voiceReply ? 'var(--p)' : 'var(--m)',
                  cursor: 'pointer',
                  display: 'grid',
                  placeItems: 'center',
                  transition: 'all 0.15s ease'
                }}
                title={voiceReply ? 'Voice reply enabled' : 'Voice reply muted'}
              >
                <SpeakerIcon size={15} />
              </button>

              {/* Clear / New Chat */}
              <button
                type="button"
                onClick={handleNewChat}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  border: 0,
                  background: 'transparent',
                  color: 'var(--m)',
                  cursor: 'pointer',
                  display: 'grid',
                  placeItems: 'center',
                  transition: 'background 0.15s ease'
                }}
                title="Start new conversation"
              >
                <RefreshIcon size={14} />
              </button>

              {/* Close Panel */}
              <button
                type="button"
                onClick={() => {
                  stopSpeaking();
                  cancelRecording();
                  setOpen(false);
                }}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  border: 0,
                  background: 'transparent',
                  color: 'var(--m)',
                  cursor: 'pointer',
                  display: 'grid',
                  placeItems: 'center',
                  transition: 'background 0.15s ease'
                }}
                title="Close"
              >
                <CloseIcon size={15} />
              </button>
            </div>
          </div>

          {/* Speaking Audio Banner */}
          {isSpeaking && (
            <div
              style={{
                background: 'rgba(5, 205, 153, 0.12)',
                color: '#05CD99',
                padding: '6px 16px',
                fontSize: 11.5,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontWeight: 600
              }}
            >
              <span>Speaking audio...</span>
              <button
                type="button"
                onClick={stopSpeaking}
                style={{
                  border: 0,
                  background: 'transparent',
                  color: '#EE5D50',
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontSize: 11
                }}
              >
                Stop ⏹
              </button>
            </div>
          )}

          {/* SSH Tunnel Disconnection Warning Banner */}
          {tunnelError && (
            <div
              style={{
                margin: '10px 14px 0',
                padding: '12px 14px',
                background: 'rgba(238, 93, 80, 0.08)',
                border: '1px solid rgba(238, 93, 80, 0.35)',
                borderRadius: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 6
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#EE5D50', fontWeight: 700, fontSize: 12.5 }}>
                  <AlertTriangleIcon size={16} color="#EE5D50" />
                  <span>Voice AI Server Unreachable (Port 18000)</span>
                </div>
                <button
                  type="button"
                  onClick={() => setTunnelError(null)}
                  style={{ border: 0, background: 'transparent', color: 'var(--m)', cursor: 'pointer', padding: 2 }}
                  title="Dismiss warning"
                >
                  <CloseIcon size={13} />
                </button>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--m)', lineHeight: 1.4 }}>
                The SSH tunnel to your Contabo Whisper service is inactive. Run this command in PowerShell to connect:
              </div>
              <div
                style={{
                  fontFamily: 'monospace',
                  fontSize: 11,
                  background: 'var(--bg)',
                  border: '1px solid var(--l)',
                  borderRadius: 8,
                  padding: '6px 10px',
                  color: 'var(--t)',
                  userSelect: 'all',
                  wordBreak: 'break-all'
                }}
              >
                powershell speech-server\start_tunnel.ps1 -VpsHost &lt;YOUR_VPS_IP&gt;
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 }}>
                <span style={{ fontSize: 11, color: 'var(--m)' }}>You can continue typing normally.</span>
                <button
                  type="button"
                  onClick={checkVoiceHealth}
                  disabled={checkingHealth}
                  style={{
                    border: '1px solid #EE5D50',
                    background: 'transparent',
                    color: '#EE5D50',
                    borderRadius: 8,
                    padding: '3px 8px',
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  {checkingHealth ? 'Checking...' : 'Check Again'}
                </button>
              </div>
            </div>
          )}

          {/* Messages Feed */}
          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '18px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: 14
            }}
          >
            {/* Empty State / Quick Prompts */}
            {messages.length === 0 && (
              <div
                style={{
                  margin: 'auto 0',
                  textAlign: 'center',
                  padding: '16px 8px'
                }}
              >
                <div
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 16,
                    background: 'linear-gradient(135deg, rgba(67, 24, 255, 0.15) 0%, rgba(106, 210, 255, 0.15) 100%)',
                    color: 'var(--p)',
                    display: 'grid',
                    placeItems: 'center',
                    margin: '0 auto 12px'
                  }}
                >
                  <SparkleIcon size={24} color="#4318FF" />
                </div>
                <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--t)', marginBottom: 4 }}>
                  How can I help you today?
                </div>
                <p style={{ fontSize: 12, color: 'var(--m)', margin: '0 0 16px', lineHeight: 1.4 }}>
                  Dictate or ask about payments, draft new clients, or check metrics.
                </p>

                {/* Quick Suggestion Chips */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                  {[
                    'Show payment details for MK Electronics',
                    'Draft a new client lead',
                    'Summarize dashboard performance',
                    'Show today’s follow-up leads'
                  ].map(prompt => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => handleSend(null, prompt)}
                      style={{
                        background: 'var(--bg)',
                        border: '1px solid var(--l)',
                        borderRadius: 12,
                        padding: '9px 13px',
                        fontSize: 12,
                        textAlign: 'left',
                        cursor: 'pointer',
                        color: 'var(--t)',
                        transition: 'border-color 0.15s ease, background 0.15s ease'
                      }}
                      onMouseEnter={e => {
                        e.currentTarget.style.borderColor = 'var(--p)';
                      }}
                      onMouseLeave={e => {
                        e.currentTarget.style.borderColor = 'var(--l)';
                      }}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Chat Messages */}
            {messages.map((m, idx) => {
              const isUser = m.role === 'user';
              return (
                <div
                  key={idx}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: isUser ? 'flex-end' : 'flex-start',
                    gap: 6
                  }}
                >
                  {/* User Bubble */}
                  {isUser && (
                    <div
                      style={{
                        maxWidth: '85%',
                        padding: '10px 15px',
                        borderRadius: '18px 18px 4px 18px',
                        background: 'linear-gradient(135deg, #4318FF 0%, #5422FF 100%)',
                        color: '#ffffff',
                        fontSize: 13.5,
                        lineHeight: 1.5,
                        wordBreak: 'break-word',
                        boxShadow: '0 4px 14px rgba(67, 24, 255, 0.22)'
                      }}
                    >
                      {m.content}
                    </div>
                  )}

                  {/* Assistant Bubble */}
                  {!isUser && (
                    <div
                      style={{
                        maxWidth: '92%',
                        padding: '12px 16px',
                        borderRadius: '18px 18px 18px 4px',
                        background: 'var(--bg)',
                        border: '1px solid var(--l)',
                        color: 'var(--t)',
                        fontSize: 13,
                        lineHeight: 1.55,
                        wordBreak: 'break-word'
                      }}
                    >
                      {formatContent(m.content)}

                      {/* Assistant audio listen button */}
                      {m.content && (
                        <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                          <button
                            type="button"
                            onClick={() => speakText(m.content)}
                            style={{
                              border: 0,
                              background: 'transparent',
                              color: 'var(--m)',
                              cursor: 'pointer',
                              fontSize: 11,
                              display: 'flex',
                              alignItems: 'center',
                              gap: 4,
                              padding: 0
                            }}
                            title="Listen aloud"
                          >
                            <SpeakerIcon size={12} />
                            <span>Listen</span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Confirmation Card for Pending Action */}
                  {m.action && m.action.actionId && (
                    <div
                      style={{
                        width: '95%',
                        background: 'var(--c)',
                        border: '1px solid rgba(255, 181, 71, 0.45)',
                        borderRadius: 16,
                        padding: '14px 16px',
                        marginTop: 2,
                        boxShadow: '0 6px 20px rgba(0, 0, 0, 0.12)'
                      }}
                    >
                      {/* Top Header */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          marginBottom: 8
                        }}
                      >
                        <span style={{ fontSize: 10.5, fontWeight: 800, color: '#FFB547', letterSpacing: '0.4px' }}>
                          ACTION CONFIRMATION
                        </span>
                        <span
                          style={{
                            fontSize: 10,
                            padding: '2px 7px',
                            borderRadius: 6,
                            background:
                              m.action.status === 'confirmed'
                                ? '#05CD99'
                                : m.action.status === 'cancelled'
                                ? '#EE5D50'
                                : '#FFB547',
                            color: '#fff',
                            fontWeight: 700
                          }}
                        >
                          {m.action.status ? m.action.status.toUpperCase() : 'PENDING'}
                        </span>
                      </div>

                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--t)', marginBottom: 10 }}>
                        {m.action.summary}
                      </div>

                      {/* Details Box */}
                      {m.action.details && (
                        <div
                          style={{
                            fontSize: 11.5,
                            color: 'var(--m)',
                            background: 'var(--bg)',
                            borderRadius: 10,
                            padding: '10px 12px',
                            marginBottom: 12,
                            display: 'grid',
                            gridTemplateColumns: '1fr 1fr',
                            gap: 6
                          }}
                        >
                          {Object.entries(m.action.details).map(([k, v]) => (
                            <div key={k}>
                              <span style={{ textTransform: 'capitalize', color: 'var(--m)' }}>{k}: </span>
                              <strong style={{ color: 'var(--t)' }}>{String(v || '-')}</strong>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Action Triggers */}
                      {(!m.action.status || m.action.status === 'pending') && (
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            type="button"
                            className="btn G"
                            disabled={confirmingId === m.action.actionId}
                            onClick={() => confirmAction(m.action.actionId)}
                            style={{
                              flex: 1,
                              padding: '8px 14px',
                              fontSize: 12,
                              borderRadius: 10,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: 6
                            }}
                          >
                            <CheckIcon size={14} color="#fff" />
                            <span>{confirmingId === m.action.actionId ? 'Executing...' : 'Confirm & Save'}</span>
                          </button>
                          <button
                            type="button"
                            className="btn o"
                            disabled={confirmingId === m.action.actionId}
                            onClick={() => cancelAction(m.action.actionId)}
                            style={{
                              padding: '8px 14px',
                              fontSize: 12,
                              borderRadius: 10
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      {m.action.status === 'confirmed' && (
                        <div style={{ color: '#05CD99', fontSize: 11.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                          <CheckIcon size={14} color="#05CD99" />
                          <span>Action confirmed and saved to MongoDB.</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Navigation Pill */}
                  {m.navigation && m.navigation.hash && (
                    <button
                      type="button"
                      onClick={() => {
                        location.hash = m.navigation.hash;
                      }}
                      style={{
                        background: 'var(--bg)',
                        border: '1px solid var(--p)',
                        borderRadius: 14,
                        padding: '5px 12px',
                        fontSize: 11.5,
                        color: 'var(--p)',
                        fontWeight: 700,
                        cursor: 'pointer',
                        marginTop: 2,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6
                      }}
                    >
                      <span>Open {m.navigation.label || 'Page'}</span>
                      <span>→</span>
                    </button>
                  )}
                </div>
              );
            })}

            {/* Loading Indicator */}
            {loading && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '10px 14px',
                  background: 'var(--bg)',
                  borderRadius: '16px 16px 16px 4px',
                  width: 'fit-content',
                  fontSize: 12,
                  color: 'var(--m)'
                }}
              >
                <span>Copilot is analyzing...</span>
                <span className="dots" style={{ display: 'inline-flex' }}>
                  <i style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--p)' }} />
                  <i style={{ width: 5, height: 5, borderRadius: '50%', background: 'var(--s)' }} />
                </span>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Active Recording State Banner */}
          {audioState === 'recording' && (
            <div
              style={{
                background: 'rgba(238, 93, 80, 0.12)',
                color: '#EE5D50',
                padding: '8px 16px',
                fontSize: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontWeight: 600,
                borderTop: '1px solid rgba(238, 93, 80, 0.25)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: '50%',
                    background: '#EE5D50',
                    boxShadow: '0 0 8px #EE5D50'
                  }}
                />
                <span>Recording audio... {formatSec(recSeconds)} / 01:00</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 2, marginLeft: 4 }}>
                  {[8, 14, 10, 16, 12, 6].map((h, i) => (
                    <span
                      key={i}
                      style={{
                        width: 3,
                        height: h,
                        background: '#EE5D50',
                        borderRadius: 2
                      }}
                    />
                  ))}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  onClick={cancelRecording}
                  style={{
                    border: 0,
                    background: 'transparent',
                    color: 'var(--m)',
                    cursor: 'pointer',
                    fontSize: 11.5,
                    fontWeight: 600
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={stopRecording}
                  style={{
                    border: 0,
                    background: '#EE5D50',
                    color: '#fff',
                    borderRadius: 8,
                    padding: '4px 10px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    fontSize: 11.5,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4
                  }}
                >
                  <CheckIcon size={12} color="#fff" />
                  <span>Done</span>
                </button>
              </div>
            </div>
          )}

          {/* Transcribing Banner */}
          {audioState === 'transcribing' && (
            <div
              style={{
                background: 'rgba(67, 24, 255, 0.1)',
                color: 'var(--p)',
                padding: '8px 16px',
                fontSize: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontWeight: 600,
                borderTop: '1px solid rgba(67, 24, 255, 0.2)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="dots" style={{ display: 'inline-flex' }}>
                  <i style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--p)' }} />
                </span>
                <span>Transcribing via Contabo Whisper...</span>
              </div>
              <span style={{ fontSize: 11, color: 'var(--m)' }}>Processing audio</span>
            </div>
          )}

          {/* Editable Review Draft Ribbon (Requirements 11 & 12) */}
          {voiceDraft && (
            <div
              style={{
                padding: '9px 16px',
                background: 'linear-gradient(135deg, rgba(67, 24, 255, 0.08) 0%, rgba(106, 210, 255, 0.08) 100%)',
                borderTop: '1px solid rgba(67, 24, 255, 0.2)',
                display: 'flex',
                flexDirection: 'column',
                gap: 4
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <SparkleIcon size={14} color="#4318FF" />
                  <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--p)' }}>Whisper AI Transcript</span>
                  {voiceDraft.language && (
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        padding: '1px 6px',
                        borderRadius: 6,
                        background: 'var(--c)',
                        border: '1px solid var(--l)',
                        color: 'var(--t)'
                      }}
                    >
                      {voiceDraft.language === 'bn' ? 'বাংলা (Bengali)' : voiceDraft.language === 'en' ? 'English' : voiceDraft.language.toUpperCase()}
                    </span>
                  )}
                  {typeof voiceDraft.processing_time === 'number' && (
                    <span style={{ fontSize: 10.5, color: 'var(--m)' }}>
                      ({voiceDraft.processing_time}s)
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={discardDraft}
                  style={{
                    border: 0,
                    background: 'transparent',
                    color: 'var(--m)',
                    cursor: 'pointer',
                    fontSize: 11,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 3,
                    padding: 0
                  }}
                  title="Discard voice draft"
                >
                  <CloseIcon size={12} />
                  <span>Discard</span>
                </button>
              </div>
              <div style={{ fontSize: 11, color: 'var(--m)' }}>
                Inspect or edit in the input box below before sending to AI Copilot:
              </div>
            </div>
          )}

          {/* Input Area */}
          <form
            onSubmit={handleSend}
            style={{
              padding: '12px 16px',
              borderTop: voiceDraft || audioState !== 'idle' ? 'none' : '1px solid var(--l)',
              background: 'var(--c)'
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                background: 'var(--bg)',
                border: '1px solid var(--l)',
                borderRadius: 16,
                padding: '4px 6px 4px 10px'
              }}
            >
              {/* Language Selector Pill */}
              <button
                type="button"
                onClick={cycleVoiceLang}
                style={{
                  border: '1px solid var(--l)',
                  background: 'var(--c)',
                  borderRadius: 8,
                  padding: '4px 7px',
                  fontSize: 11,
                  fontWeight: 600,
                  color: 'var(--m)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 3,
                  whiteSpace: 'nowrap'
                }}
                title="Click to switch voice language (Auto / Bengali / English)"
              >
                <span>{voiceLang === 'auto' ? '🌐 Auto' : voiceLang === 'bn' ? '🇧🇩 BN' : '🇺🇸 EN'}</span>
              </button>

              {/* Editable Input Field */}
              <input
                ref={inputRef}
                type="text"
                placeholder={audioState === 'recording' ? 'Listening...' : 'Ask Copilot or dictate...'}
                value={input}
                onChange={e => setInput(e.target.value)}
                disabled={loading || audioState === 'recording' || audioState === 'transcribing'}
                style={{
                  flex: 1,
                  background: 'transparent',
                  border: 'none',
                  outline: 'none',
                  fontSize: 13.5,
                  color: 'var(--t)',
                  padding: '8px 0'
                }}
              />

              {/* Microphone Button (Record / Stop) */}
              <button
                type="button"
                onClick={audioState === 'recording' ? stopRecording : startRecording}
                disabled={loading || audioState === 'transcribing'}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 10,
                  border: 0,
                  background: audioState === 'recording' ? '#EE5D50' : 'transparent',
                  color: audioState === 'recording' ? '#fff' : 'var(--m)',
                  cursor: loading || audioState === 'transcribing' ? 'default' : 'pointer',
                  display: 'grid',
                  placeItems: 'center',
                  transition: 'background 0.15s ease'
                }}
                title={
                  audioState === 'recording'
                    ? 'Stop and transcribe recording'
                    : 'Dictate using Contabo Whisper Voice AI'
                }
              >
                <MicIcon size={16} />
              </button>

              {/* Send Button */}
              <button
                type="submit"
                disabled={!input.trim() || loading || audioState === 'recording' || audioState === 'transcribing'}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  border: 0,
                  background: !input.trim() || loading ? 'var(--l)' : 'linear-gradient(135deg, #4318FF, #6AD2FF)',
                  color: !input.trim() || loading ? 'var(--m)' : '#fff',
                  cursor: !input.trim() || loading ? 'default' : 'pointer',
                  display: 'grid',
                  placeItems: 'center',
                  transition: 'opacity 0.15s ease'
                }}
                title="Send"
              >
                <SendIcon size={14} />
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
