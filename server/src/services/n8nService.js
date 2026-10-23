import crypto from 'crypto';
import { cfg } from '../config.js';

const ALLOWED_WORKFLOW_EVENTS = [
  'lead_followup_reminder_scheduled',
  'admin_alert',
  'email_notification_requested'
];

/**
 * Trigger an approved n8n workflow event securely from the CRM backend.
 * Disabled by default until N8N_WEBHOOK_URL is explicitly configured.
 */
export async function triggerN8nWorkflow({ eventType, data, actor }) {
  if (!cfg.N8N_WEBHOOK_URL) {
    return {
      triggered: false,
      reason: 'n8n integration is disabled (N8N_WEBHOOK_URL not configured)'
    };
  }

  if (!ALLOWED_WORKFLOW_EVENTS.includes(eventType)) {
    throw new Error(`Invalid or unapproved n8n workflow event type: "${eventType}"`);
  }

  const idempotencyKey = crypto.randomUUID();
  const payload = {
    idempotencyKey,
    eventType,
    timestamp: new Date().toISOString(),
    source: 'LeadFlow CRM AI Copilot',
    actor: actor ? { id: actor.id, username: actor.username } : undefined,
    data: data || {}
  };

  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': 'LeadFlow-CRM/1.0'
  };

  if (cfg.N8N_WEBHOOK_SECRET) {
    headers['X-Webhook-Secret'] = cfg.N8N_WEBHOOK_SECRET;
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 5000);

  try {
    const res = await fetch(cfg.N8N_WEBHOOK_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: ac.signal
    });

    return {
      triggered: true,
      statusCode: res.status,
      idempotencyKey
    };
  } catch (err) {
    return {
      triggered: false,
      error: `Failed to reach n8n webhook: ${err.message}`
    };
  } finally {
    clearTimeout(timer);
  }
}
