import { useState, useEffect, useRef } from 'react';
import { api } from './api';
import { useA } from './ui';

// Crisp SVG Icons (no raw emojis)
const SparkleIcon = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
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

export function AICopilot() {
  const { toast } = useA();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState([]);
  const [voiceReply, setVoiceReply] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [confirmingId, setConfirmingId] = useState(null);

  const messagesEndRef = useRef(null);
  const recognitionRef = useRef(null);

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

  // Auto-scroll
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  // Clean up speech recognition & synthesis
  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try { recognitionRef.current.stop(); } catch {}
      }
      if (window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Web Speech API - Voice Recognition (Chrome)
  const toggleListening = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      toast('Speech recognition requires Google Chrome.');
      return;
    }

    if (isListening) {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
      setIsListening(false);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognitionRef.current = recognition;
      recognition.lang = 'en-US';
      recognition.continuous = false;
      recognition.interimResults = true;

      recognition.onstart = () => setIsListening(true);
      recognition.onresult = (event) => {
        let transcript = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        setInput(transcript);
      };

      recognition.onerror = (event) => {
        setIsListening(false);
        if (event.error === 'not-allowed') {
          toast('Microphone access denied. Please allow microphone in Chrome settings.');
        } else if (event.error !== 'no-speech') {
          toast(`Voice input error: ${event.error}`);
        }
      };

      recognition.onend = () => setIsListening(false);
      recognition.start();
    } catch {
      setIsListening(false);
      toast('Could not start speech recognition');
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
          <SparkleIcon size={18} />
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
            width: 'min(420px, calc(100vw - 28px))',
            height: 'min(610px, calc(100vh - 44px))',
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
                <SparkleIcon size={18} />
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
                  <SparkleIcon size={24} />
                </div>
                <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--t)', marginBottom: 4 }}>
                  How can I help you today?
                </div>
                <p style={{ fontSize: 12, color: 'var(--m)', margin: '0 0 16px', lineHeight: 1.4 }}>
                  Ask about verified payments, draft clients, or check dashboard metrics.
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

          {/* Listening State Banner */}
          {isListening && (
            <div
              style={{
                background: 'rgba(238, 93, 80, 0.12)',
                color: '#EE5D50',
                padding: '7px 16px',
                fontSize: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontWeight: 600
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#EE5D50' }} />
                <span>Listening... Speak now</span>
              </div>
              <button
                type="button"
                onClick={toggleListening}
                style={{
                  border: 0,
                  background: 'transparent',
                  color: '#EE5D50',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Done
              </button>
            </div>
          )}

          {/* Input Area */}
          <form
            onSubmit={handleSend}
            style={{
              padding: '12px 16px',
              borderTop: '1px solid var(--l)',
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
                padding: '4px 6px 4px 14px'
              }}
            >
              <input
                type="text"
                placeholder="Ask Copilot or dictate..."
                value={input}
                onChange={e => setInput(e.target.value)}
                disabled={loading}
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

              {/* Microphone Push-to-Talk Button */}
              <button
                type="button"
                onClick={toggleListening}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 10,
                  border: 0,
                  background: isListening ? '#EE5D50' : 'transparent',
                  color: isListening ? '#fff' : 'var(--m)',
                  cursor: 'pointer',
                  display: 'grid',
                  placeItems: 'center',
                  transition: 'background 0.15s ease'
                }}
                title={isListening ? 'Stop recording' : 'Dictate using microphone'}
              >
                <MicIcon size={16} />
              </button>

              {/* Send Button */}
              <button
                type="submit"
                disabled={!input.trim() || loading}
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
