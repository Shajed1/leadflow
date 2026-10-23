import express, { Router } from 'express';
import { z } from 'zod';
import { CopilotConversation, CopilotPendingAction, Lead } from './models.js';
import { auth, superAdminOnly } from './auth.js';
import { v, rl, audit } from './security.js';
import { cfg } from './config.js';
import { executeTool } from './services/copilotTools.js';
import { generateAIResponse } from './services/aiProvider.js';
import { transcribeAudio, checkSpeechServerHealth, getSpeechDiagnostics } from './services/speechService.js';

const r = Router();

// EXCLUSIVE: Super Admin only
r.use(auth, superAdminOnly);

// Helper to format lead output (hides money fields if not admin, though caller is super admin)
const out = (l) => {
  const o = l.toObject ? l.toObject() : { ...l };
  delete o.__v;
  return o;
};

// GET /api/v1/copilot/status - Check Copilot backend readiness
r.get('/status', (q, s) => {
  const isReal = Boolean(cfg.OPENROUTER_API_KEY);
  s.json({
    ok: true,
    provider: cfg.AI_PROVIDER || (isReal ? 'openrouter' : 'mock'),
    model: cfg.OPENROUTER_MODEL || 'mistralai/ministral-3b-2512',
    isConfigured: isReal,
    mode: isReal ? 'REAL' : 'MOCK',
    geminiConfigured: Boolean(cfg.GEMINI_API_KEY),
    n8nConfigured: Boolean(cfg.N8N_WEBHOOK_URL),
    speechRecognitionSupported: true,
    voiceServerConfigured: Boolean(cfg.SPEECH_SERVER_URL),
    voiceServerUrl: cfg.SPEECH_SERVER_URL || 'http://127.0.0.1:18000',
    voiceApiKeyConfigured: Boolean(cfg.SPEECH_API_KEY && cfg.SPEECH_API_KEY.trim()),
    user: {
      name: q.user.name,
      username: q.user.username,
      isSuperAdmin: true
    }
  });
});

// GET /api/v1/copilot/voice-health - Ping the Whisper Speech Server via SSH tunnel
r.get('/voice-health', async (q, s) => {
  const health = await checkSpeechServerHealth();
  const diagnostics = getSpeechDiagnostics();

  if (!health.ok) {
    return s.status(health.isConnRefused ? 503 : 502).json({
      ok: false,
      code: health.isConnRefused ? 'SPEECH_TUNNEL_DISCONNECTED' : 'SPEECH_SERVER_ERROR',
      error: health.error,
      diagnostics
    });
  }
  s.json({ ok: true, diagnostics, data: health.data });
});

// POST /api/v1/copilot/voice-transcribe - Transcribe audio recorded by Super Admin via Contabo Whisper
r.post(
  '/voice-transcribe',
  rl(20),
  express.raw({ limit: '15mb', type: () => true }),
  async (q, s) => {
    try {
      if (!q.body || !Buffer.isBuffer(q.body) || q.body.length === 0) {
        return s.status(400).json({ error: 'No audio data received. Please try speaking again.' });
      }

      if (q.body.length < 100) {
        return s.status(400).json({ error: 'Audio recording too short. Please try speaking again.' });
      }

      const rawContentType = q.get('content-type') || 'audio/webm';
      const mimeType = rawContentType.split(';')[0].trim();
      const language = q.query.language && ['bn', 'en', 'auto'].includes(q.query.language)
        ? q.query.language
        : undefined;

      const result = await transcribeAudio(q.body, {
        mimeType,
        language
      });

      await audit(q, 'copilot_voice_transcribe', null, {
        audioBytes: q.body.length,
        language: result.language || language || 'auto',
        duration: result.duration
      });

      return s.json({
        success: true,
        text: result.text || '',
        raw_text: result.raw_text || result.text || '',
        language: result.language,
        duration: result.duration,
        processing_time: result.processing_time
      });
    } catch (err) {
      if (err.code === 'SPEECH_TUNNEL_DISCONNECTED' || err.status === 503) {
        return s.status(503).json({
          error: err.message,
          code: 'SPEECH_TUNNEL_DISCONNECTED'
        });
      }

      if (err.code === 'SPEECH_AUTH_FAILED' || err.status === 502) {
        return s.status(502).json({
          error: err.message,
          code: 'SPEECH_AUTH_FAILED'
        });
      }

      const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
      return s.status(status).json({
        error: err.message || 'Speech transcription failed',
        code: err.code || `SPEECH_HTTP_${status}`
      });
    }
  }
);

// GET /api/v1/copilot/history - Get active conversation history
r.get('/history', async (q, s) => {
  let conv = await CopilotConversation.findOne({ user: q.user.id, active: true }).sort('-updatedAt');
  if (!conv) {
    conv = await CopilotConversation.create({
      user: q.user.id,
      title: 'Session Chat',
      messages: []
    });
  }
  s.json({ conversation: conv });
});

// POST /api/v1/copilot/new - Start a new clean conversation
r.post('/new', async (q, s) => {
  await CopilotConversation.updateMany({ user: q.user.id, active: true }, { $set: { active: false } });
  const newConv = await CopilotConversation.create({
    user: q.user.id,
    title: 'New Conversation',
    messages: []
  });
  s.status(201).json({ conversation: newConv });
});

// POST /api/v1/copilot/chat - Send message and receive AI response with tool calling
r.post(
  '/chat',
  rl(30),
  v(
    z
      .object({
        message: z.string().min(1).max(2000),
        conversationId: z.string().regex(/^[a-f\d]{24}$/i).optional()
      })
      .strict()
  ),
  async (q, s) => {
    const { message, conversationId } = q.body;

    let conv;
    if (conversationId) {
      conv = await CopilotConversation.findOne({ _id: conversationId, user: q.user.id, active: true });
    }
    if (!conv) {
      conv = await CopilotConversation.findOne({ user: q.user.id, active: true }).sort('-updatedAt');
      if (!conv) {
        conv = await CopilotConversation.create({ user: q.user.id, messages: [] });
      }
    }

    // Append user message
    conv.messages.push({
      role: 'user',
      content: message,
      createdAt: new Date()
    });

    // Build context for AI (up to last 15 messages)
    const contextMsgs = conv.messages.slice(-15).map(m => ({
      role: m.role,
      content: m.content,
      toolCalls: m.toolCalls
    }));

    let pendingAction = null;
    let navigation = null;
    let loopCount = 0;
    const maxLoops = 5;

    let currentMessages = [...contextMsgs];

    while (loopCount < maxLoops) {
      loopCount++;
      const aiResponse = await generateAIResponse({ messages: currentMessages });

      // If AI requested tool calls
      if (aiResponse.toolCalls && aiResponse.toolCalls.length > 0) {
        const toolCall = aiResponse.toolCalls[0]; // Process primary tool call
        const toolResult = await executeTool(toolCall.name, toolCall.args, { user: q.user });

        if (toolResult?.actionRequired === 'confirmation' && toolResult?.pendingAction) {
          pendingAction = toolResult.pendingAction;
        }
        if (toolResult?.action === 'navigate') {
          navigation = toolResult;
        }

        // Add tool execution record to conversation
        currentMessages.push({
          role: 'assistant',
          content: aiResponse.content || '',
          toolCalls: [toolCall]
        });
        currentMessages.push({
          role: 'tool',
          toolCallId: toolCall.id,
          name: toolCall.name,
          content: JSON.stringify(toolResult)
        });

        // Loop to let AI formulate final answer based on tool result
        continue;
      }

      // Final assistant response generated
      const assistantText = aiResponse.content || 'I have completed your request.';
      conv.messages.push({
        role: 'assistant',
        content: assistantText,
        action: pendingAction,
        createdAt: new Date()
      });

      await conv.save();
      await audit(q, 'copilot_chat', conv.id, { messageLength: message.length });

      return s.json({
        content: assistantText,
        action: pendingAction,
        navigation,
        conversationId: conv.id
      });
    }

    // Fallback if max loops reached
    const fallbackText = 'I processed your request, but could not finalize the response.';
    conv.messages.push({ role: 'assistant', content: fallbackText });
    await conv.save();
    s.json({ content: fallbackText, action: pendingAction, navigation, conversationId: conv.id });
  }
);

// POST /api/v1/copilot/confirm-action - Confirm and execute a pending CRM mutation
r.post(
  '/confirm-action',
  rl(30),
  v(
    z
      .object({
        actionId: z.string().min(5).max(64)
      })
      .strict()
  ),
  async (q, s) => {
    const { actionId } = q.body;
    const pending = await CopilotPendingAction.findOne({ actionId, user: q.user.id });

    if (!pending) {
      return s.status(404).json({ error: 'Pending action not found or unauthorized.' });
    }

    if (pending.status !== 'pending') {
      return s.status(400).json({ error: `This action has already been ${pending.status}.` });
    }

    if (new Date() > pending.expiresAt) {
      pending.status = 'expired';
      await pending.save();
      return s.status(410).json({ error: 'This confirmation request has expired. Please request the action again.' });
    }

    let result;

    if (pending.actionType === 'create_lead') {
      const p = pending.payload;
      const lead = await Lead.create({
        agent: q.user.id,
        createdBy: q.user.id,
        company: p.company,
        contact: p.contact,
        jobTitle: p.jobTitle || 'Business Owner',
        phone: p.phone,
        email: p.email || undefined,
        address: p.address,
        country: p.country || 'Canada',
        currency: p.currency || 'CAD',
        feeCents: p.feeCents || 500000,
        paidCents: 0,
        payStatus: 'unpaid',
        meetingDate: p.meetingDate,
        meetingTime: p.meetingTime,
        status: 'pending',
        notes: p.notes,
        log: [{ by: `${q.user.name} (via AI Copilot)`, text: 'Lead created via confirmed AI action' }]
      });

      result = { leadId: String(lead._id), company: lead.company };
      await audit(q, 'lead_created', lead.id, { via: 'copilot' });
    } else if (pending.actionType === 'update_lead_status') {
      const p = pending.payload;
      const lead = await Lead.findOne({ _id: p.leadId, deleted: false }).select('+feeCents +paidCents +payStatus');
      if (!lead) return s.status(404).json({ error: 'Target lead not found.' });

      lead.status = p.newStatus;
      if (p.followUpDate) lead.followUpDate = p.followUpDate;
      if (p.reason) lead.followUpReason = p.reason;
      lead.reviewedBy = q.user.id;
      lead.reviewedAt = new Date();
      lead.log.push({ by: `${q.user.name} (via AI Copilot)`, text: `Status updated to ${p.newStatus}: ${p.reason}` });
      await lead.save();

      result = { leadId: String(lead._id), status: lead.status };
      await audit(q, 'lead_status', lead.id, { status: p.newStatus, via: 'copilot' });
    } else {
      return s.status(400).json({ error: `Unknown action type: ${pending.actionType}` });
    }

    pending.status = 'confirmed';
    pending.executedAt = new Date();
    pending.executionResult = result;
    await pending.save();

    await audit(q, 'copilot_action_confirmed', actionId, { actionType: pending.actionType });

    s.json({
      ok: true,
      message: `Action confirmed and successfully executed: ${pending.summary}`,
      record: result
    });
  }
);

// POST /api/v1/copilot/cancel-action - Cancel a pending mutation
r.post(
  '/cancel-action',
  rl(30),
  v(z.object({ actionId: z.string().min(5).max(64) }).strict()),
  async (q, s) => {
    const pending = await CopilotPendingAction.findOne({ actionId: q.body.actionId, user: q.user.id });
    if (!pending) return s.status(404).json({ error: 'Pending action not found.' });

    if (pending.status === 'pending') {
      pending.status = 'cancelled';
      await pending.save();
    }

    s.json({ ok: true, message: 'Action cancelled.' });
  }
);

export default r;
