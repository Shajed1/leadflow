import { useState, useEffect, useRef } from 'react';
import { api } from './api';
import { useA } from './ui';
import { Icon } from './charts';

export function AICopilot() {
  const { user, toast } = useA();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState([]);
  const [lang, setLang] = useState('bn-BD'); // 'bn-BD' or 'en-US'
  const [voiceReply, setVoiceReply] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [confirmingId, setConfirmingId] = useState(null);

  const messagesEndRef = useRef(null);
  const recognitionRef = useRef(null);

  // Load history when opened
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

  // Auto-scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  // Clean up speech recognition & synthesis on unmount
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

  // Web Speech API - Voice to Text
  const toggleListening = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      toast('Voice recognition is not supported in this browser. Please use Google Chrome.');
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
      recognition.lang = lang;
      recognition.continuous = false;
      recognition.interimResults = true;

      recognition.onstart = () => {
        setIsListening(true);
      };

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
          toast('Microphone access was denied. Please allow microphone in browser settings.');
        } else if (event.error !== 'no-speech') {
          toast(`Voice input error: ${event.error}`);
        }
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognition.start();
    } catch (err) {
      setIsListening(false);
      toast('Could not start speech recognition');
    }
  };

  // Text to Speech
  const speakText = (text) => {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();

    // Clean markdown/bullet points for smooth speech
    const cleanSpeech = text
      .replace(/[•*#_`]/g, '')
      .replace(/\n+/g, '. ')
      .trim();

    if (!cleanSpeech) return;

    const utterance = new SpeechSynthesisUtterance(cleanSpeech);
    utterance.lang = lang;

    // Pick suitable voice if available
    const voices = window.speechSynthesis.getVoices();
    const voicePrefix = lang.startsWith('bn') ? 'bn' : 'en';
    const matchedVoice = voices.find(v => v.lang.startsWith(voicePrefix));
    if (matchedVoice) {
      utterance.voice = matchedVoice;
    }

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

  // Send message to AI backend
  const handleSend = async (e) => {
    e?.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || loading) return;

    setInput('');
    const userMsg = { role: 'user', content: trimmed, createdAt: new Date() };
    setMessages(prev => [...prev, userMsg]);
    setLoading(true);

    try {
      const res = await api('/copilot/chat', {
        method: 'POST',
        body: { message: trimmed }
      });

      const assistantMsg = {
        role: 'assistant',
        content: res.content,
        action: res.action,
        navigation: res.navigation,
        createdAt: new Date()
      };

      setMessages(prev => [...prev, assistantMsg]);

      // If voice reply is on, speak response
      if (voiceReply && res.content) {
        speakText(res.content);
      }

      // If navigation requested, apply it
      if (res.navigation?.hash) {
        location.hash = res.navigation.hash;
        toast(`Navigated to ${res.navigation.label || 'page'}`);
      }
    } catch (err) {
      toast(err.message || 'Error communicating with AI Copilot');
      setMessages(prev => [
        ...prev,
        {
          role: 'assistant',
          content: 'Sorry, I encountered an error processing your request. Please try again.',
          createdAt: new Date()
        }
      ]);
    } finally {
      setLoading(false);
    }
  };

  // Action Confirmation
  const confirmAction = async (actionId) => {
    try {
      setConfirmingId(actionId);
      const res = await api('/copilot/confirm-action', {
        method: 'POST',
        body: { actionId }
      });

      toast(res.message || 'Action executed successfully');

      // Update message action status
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

  // Start fresh conversation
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
      {/* Floating Action Button */}
      {!open && (
        <button
          onClick={() => setOpen(true)}
          style={{
            position: 'fixed',
            bottom: 24,
            right: 24,
            height: 54,
            padding: '0 20px',
            borderRadius: 27,
            background: 'linear-gradient(135deg, #4318FF 0%, #6AD2FF 100%)',
            color: '#fff',
            border: 'none',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            cursor: 'pointer',
            boxShadow: '0 12px 30px rgba(67, 24, 255, 0.35)',
            zIndex: 990,
            fontWeight: 700,
            fontSize: 14,
            transition: 'transform 0.2s, box-shadow 0.2s'
          }}
          title="Open Super Admin AI Copilot"
        >
          <span style={{ fontSize: 18 }}>✨</span>
          <span>AI Copilot</span>
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              background: '#05CD99',
              display: 'inline-block'
            }}
          />
        </button>
      )}

      {/* Floating Expandable Chat Panel */}
      {open && (
        <div
          style={{
            position: 'fixed',
            bottom: 24,
            right: 24,
            width: 'min(440px, calc(100vw - 32px))',
            height: 'min(620px, calc(100vh - 48px))',
            background: 'var(--c)',
            borderRadius: 24,
            boxShadow: '0 20px 50px rgba(112, 144, 176, 0.25)',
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
              background: 'linear-gradient(135deg, rgba(67, 24, 255, 0.04) 0%, rgba(106, 210, 255, 0.08) 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  background: 'linear-gradient(135deg, var(--p), var(--s))',
                  display: 'grid',
                  placeItems: 'center',
                  color: '#fff',
                  fontSize: 16
                }}
              >
                ✨
              </div>
              <div>
                <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--t)' }}>
                  LeadFlow Copilot
                </div>
                <div style={{ fontSize: 11, color: '#05CD99', fontWeight: 600 }}>
                  ● Super Admin Exclusive
                </div>
              </div>
            </div>

            {/* Quick Controls */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {/* Language Switcher */}
              <button
                type="button"
                onClick={() => setLang(l => (l === 'bn-BD' ? 'en-US' : 'bn-BD'))}
                className="tab"
                style={{
                  padding: '4px 8px',
                  fontSize: 11,
                  borderRadius: 8,
                  background: 'var(--bg)'
                }}
                title="Toggle Speech Recognition Language"
              >
                {lang === 'bn-BD' ? '🇧🇩 বাংলা' : '🇺🇸 English'}
              </button>

              {/* Voice Reply Toggle */}
              <button
                type="button"
                onClick={() => {
                  if (voiceReply) stopSpeaking();
                  setVoiceReply(v => !v);
                }}
                className={`tab ${voiceReply ? 'on' : ''}`}
                style={{
                  padding: '4px 8px',
                  fontSize: 11,
                  borderRadius: 8
                }}
                title="Toggle Text-to-Speech Voice Replies"
              >
                {voiceReply ? '🔊 Voice On' : '🔇 Voice Off'}
              </button>

              {/* New Chat */}
              <button
                type="button"
                onClick={handleNewChat}
                className="ib"
                style={{ padding: 4 }}
                title="Start New Conversation"
              >
                <Icon n="plus" />
              </button>

              {/* Close Button */}
              <button
                type="button"
                onClick={() => {
                  stopSpeaking();
                  setOpen(false);
                }}
                className="ib"
                style={{ padding: 4 }}
                title="Close Copilot"
              >
                <Icon n="x" />
              </button>
            </div>
          </div>

          {/* Speaking Banner */}
          {isSpeaking && (
            <div
              style={{
                background: 'rgba(5, 205, 153, 0.12)',
                color: '#05CD99',
                padding: '4px 16px',
                fontSize: 11,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontWeight: 600
              }}
            >
              <span>Speaking response...</span>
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

          {/* Messages List */}
          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: '16px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: 12
            }}
          >
            {messages.length === 0 && (
              <div style={{ textAlign: 'center', margin: 'auto', color: 'var(--m)', padding: 20 }}>
                <div style={{ fontSize: 32, marginBottom: 8 }}>✨</div>
                <div style={{ fontWeight: 700, color: 'var(--t)', marginBottom: 4 }}>
                  Welcome, Super Admin
                </div>
                <p style={{ fontSize: 12, lineHeight: 1.5, margin: 0 }}>
                  Ask in English or বাংলা. Try:
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 12 }}>
                  {[
                    'Apex Global koto payment koreche?',
                    'Give me a summary of dashboard leads',
                    'Create a lead for Zenith Solutions with budget 5000',
                    'Take me to invoices'
                  ].map(prompt => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => {
                        setInput(prompt);
                      }}
                      style={{
                        background: 'var(--bg)',
                        border: '1px solid var(--l)',
                        borderRadius: 10,
                        padding: '6px 10px',
                        fontSize: 11,
                        textAlign: 'left',
                        cursor: 'pointer',
                        color: 'var(--t)'
                      }}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m, idx) => {
              const isUser = m.role === 'user';
              return (
                <div
                  key={idx}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: isUser ? 'flex-end' : 'flex-start',
                    gap: 4
                  }}
                >
                  <div
                    style={{
                      maxWidth: '85%',
                      padding: '10px 14px',
                      borderRadius: isUser ? '16px 16px 4px 16px' : '16px 16px 16px 4px',
                      background: isUser ? 'var(--p)' : 'var(--bg)',
                      color: isUser ? '#fff' : 'var(--t)',
                      fontSize: 13,
                      lineHeight: 1.45,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-word',
                      boxShadow: isUser ? '0 4px 12px rgba(67, 24, 255, 0.2)' : 'none'
                    }}
                  >
                    {m.content}

                    {/* Spoken Action Button for Assistant */}
                    {!isUser && m.content && (
                      <div style={{ marginTop: 6, display: 'flex', gap: 8, alignItems: 'center' }}>
                        <button
                          type="button"
                          onClick={() => speakText(m.content)}
                          style={{
                            border: 0,
                            background: 'transparent',
                            color: 'var(--m)',
                            cursor: 'pointer',
                            fontSize: 11,
                            padding: 0
                          }}
                          title="Listen to this message"
                        >
                          🔊 Listen
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Confirmation Card for Pending Action */}
                  {m.action && m.action.actionId && (
                    <div
                      style={{
                        width: '90%',
                        background: 'var(--c)',
                        border: '1.5px solid #FFB547',
                        borderRadius: 14,
                        padding: '12px 14px',
                        marginTop: 4,
                        boxShadow: '0 4px 16px rgba(255, 181, 71, 0.15)'
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          marginBottom: 8
                        }}
                      >
                        <span style={{ fontSize: 11, fontWeight: 700, color: '#FFB547' }}>
                          ⚡ ACTION CONFIRMATION REQUIRED
                        </span>
                        <span
                          style={{
                            fontSize: 10,
                            padding: '2px 6px',
                            borderRadius: 6,
                            background: m.action.status === 'confirmed' ? '#05CD99' : m.action.status === 'cancelled' ? '#EE5D50' : '#FFB547',
                            color: '#fff',
                            fontWeight: 700
                          }}
                        >
                          {m.action.status ? m.action.status.toUpperCase() : 'PENDING'}
                        </span>
                      </div>

                      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--t)', marginBottom: 8 }}>
                        {m.action.summary}
                      </div>

                      {m.action.details && (
                        <div
                          style={{
                            fontSize: 11,
                            color: 'var(--m)',
                            background: 'var(--bg)',
                            borderRadius: 8,
                            padding: 8,
                            marginBottom: 10,
                            display: 'grid',
                            gridTemplateColumns: '1fr 1fr',
                            gap: 4
                          }}
                        >
                          {Object.entries(m.action.details).map(([k, v]) => (
                            <div key={k}>
                              <b>{k}:</b> {String(v || '-')}
                            </div>
                          ))}
                        </div>
                      )}

                      {(!m.action.status || m.action.status === 'pending') && (
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button
                            type="button"
                            className="btn G"
                            disabled={confirmingId === m.action.actionId}
                            onClick={() => confirmAction(m.action.actionId)}
                            style={{ flex: 1, padding: '7px 12px', fontSize: 12 }}
                          >
                            {confirmingId === m.action.actionId ? 'Executing...' : '✓ Confirm & Save'}
                          </button>
                          <button
                            type="button"
                            className="btn o"
                            disabled={confirmingId === m.action.actionId}
                            onClick={() => cancelAction(m.action.actionId)}
                            style={{ padding: '7px 12px', fontSize: 12 }}
                          >
                            ✕ Cancel
                          </button>
                        </div>
                      )}

                      {m.action.status === 'confirmed' && (
                        <div style={{ color: '#05CD99', fontSize: 11, fontWeight: 600 }}>
                          ✓ Confirmed and saved to MongoDB.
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
                        borderRadius: 16,
                        padding: '4px 10px',
                        fontSize: 11,
                        color: 'var(--p)',
                        fontWeight: 700,
                        cursor: 'pointer',
                        marginTop: 2
                      }}
                    >
                      🔗 Open {m.navigation.label || 'Page'}
                    </button>
                  )}
                </div>
              );
            })}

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
                <span>AI is thinking...</span>
                <span className="dots" style={{ display: 'inline-flex' }}>
                  <i style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--p)' }} />
                  <i style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--s)' }} />
                </span>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Listening Indicator */}
          {isListening && (
            <div
              style={{
                background: 'rgba(238, 93, 80, 0.12)',
                color: '#EE5D50',
                padding: '6px 14px',
                fontSize: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontWeight: 600
              }}
            >
              <span>🎙️ Listening in {lang === 'bn-BD' ? 'বাংলা' : 'English'}... Speak now</span>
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
              padding: '10px 14px',
              borderTop: '1px solid var(--l)',
              background: 'var(--c)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6
            }}
          >
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                type="text"
                placeholder={lang === 'bn-BD' ? 'এখানে মেসেজ লিখুন বা বলুন...' : 'Ask or tell AI Copilot...'}
                value={input}
                onChange={e => setInput(e.target.value)}
                disabled={loading}
                style={{
                  flex: 1,
                  padding: '9px 12px',
                  fontSize: 13,
                  borderRadius: 12
                }}
              />

              {/* Microphone Push-to-Talk Button */}
              <button
                type="button"
                onClick={toggleListening}
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 12,
                  border: 0,
                  background: isListening ? '#EE5D50' : 'var(--bg)',
                  color: isListening ? '#fff' : 'var(--t)',
                  cursor: 'pointer',
                  display: 'grid',
                  placeItems: 'center',
                  fontSize: 16,
                  transition: 'background 0.2s'
                }}
                title={isListening ? 'Stop listening' : 'Start voice recognition'}
              >
                🎙️
              </button>

              {/* Send Button */}
              <button
                type="submit"
                disabled={!input.trim() || loading}
                className="btn"
                style={{
                  padding: '9px 14px',
                  borderRadius: 12,
                  opacity: !input.trim() || loading ? 0.5 : 1
                }}
              >
                Send
              </button>
            </div>

            {/* Privacy notice */}
            <div style={{ fontSize: 10, color: 'var(--m)', textAlign: 'center' }}>
              Web Speech API runs inside Chrome. Audio is not saved to server.
            </div>
          </form>
        </div>
      )}
    </>
  );
}
