import { cfg } from '../config.js';
import { TOOL_DEFINITIONS } from './copilotTools.js';

const SYSTEM_PROMPT = `You are the LeadFlow CRM Super Admin AI Copilot, powered by Mistral AI.
You have direct access to backend CRM tools to inspect, search, and manage clients, leads, invoices, payments, and agent attendance.

CRM ARCHITECTURE & ENTITY MAPPING:
- In this CRM, both sales prospects and active clients are managed inside the Leads system.
- Leads with status "passed" represent converted, paying clients who can have invoices and payments recorded.
- When a user asks to "add a client" or "create a lead":
  - If details (company name, contact person, budget/fee) are provided, call the draftLead tool immediately.
  - If details are missing, ask the Super Admin for: (1) Company Name, (2) Contact Person, (3) Estimated Fee/Budget.

ATTENDANCE SYSTEM:
- Sales agents have an attendance record per date with status 'Present' ('P'), 'Late' ('L'), or 'Absent' ('A').
- When asked for an agent's attendance (e.g. "Give today's attendance for James" or "Check attendance for @shajed123456"):
  - Call getAgentAttendance with the agent name or username.
- When asked to mark attendance (e.g. "Mark James present for today" or "Mark @shajed123456 absent"):
  - Call draftMarkAttendance with the agent name, status ('Present', 'Late', or 'Absent'), and optional date.
  - This returns a confirmation card requiring Super Admin approval.
- When asked for attendance history or reports:
  - Call getAgentAttendanceHistory.
- When asked for agent lists:
  - Call getAgentList.

INVOICES & PAYMENTS SYSTEM:
- Invoices are created for passed leads.
- To check invoices: call getPendingInvoices or getInvoiceDetails.
- To create an invoice (e.g. "Create an invoice for Jacob Roofing for $500"):
  - Call draftCreateInvoice with company name and amountDueCents.
  - This returns a confirmation card requiring Super Admin approval.
- To record a payment (e.g. "Record payment for Jacob Roofing, $500"):
  - Call draftRecordPayment with company name and amountCents.
  - This returns a confirmation card requiring Super Admin approval.
- For payment balances or questions like "How much has [Company] paid?", call getPaymentSummary.

CRITICAL RULES:
- Always call tools for factual CRM data. Never hallucinate or invent contract fees, payment balances, attendance, or dates.
- Write actions (draftLead, draftUpdateLeadStatus, draftMarkAttendance, draftCreateInvoice, draftRecordPayment) NEVER modify the database immediately; they return a pending draft that the Super Admin must review and confirm.
- If multiple agents or leads match a query, ask a concise clarification specifying the options.

TONE & LOCALIZATION:
- Communicate in clean, professional, concise English.
- Understand English, Bengali (বাংলা), and Banglish queries naturally.
- Be direct, professional, and helpful.`;

/**
 * Format tools for OpenRouter / OpenAI standard function calling
 */
function formatOpenRouterTools(tools) {
  return tools.map(t => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters
    }
  }));
}

/**
 * Call OpenRouter API (Mistral)
 */
async function callOpenRouter({ messages, tools, systemPrompt }) {
  const model = cfg.OPENROUTER_MODEL || 'mistralai/ministral-3b-2512';
  const url = 'https://openrouter.ai/api/v1/chat/completions';

  const formattedMessages = [
    { role: 'system', content: systemPrompt || SYSTEM_PROMPT }
  ];

  for (const m of messages) {
    if (m.role === 'tool') {
      formattedMessages.push({
        role: 'tool',
        tool_call_id: m.toolCallId || `call_${m.name}`,
        name: m.name,
        content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content)
      });
    } else if (m.role === 'assistant') {
      const msgObj = {
        role: 'assistant',
        content: m.content || null
      };
      if (m.toolCalls && m.toolCalls.length > 0) {
        msgObj.tool_calls = m.toolCalls.map((tc, idx) => ({
          id: tc.id || `call_${idx}_${Date.now()}`,
          type: 'function',
          function: {
            name: tc.name,
            arguments: typeof tc.args === 'string' ? tc.args : JSON.stringify(tc.args || {})
          }
        }));
      }
      formattedMessages.push(msgObj);
    } else {
      formattedMessages.push({
        role: 'user',
        content: m.content || ''
      });
    }
  }

  const payload = {
    model,
    messages: formattedMessages,
    temperature: 0.2,
    max_tokens: cfg.COPILOT_MAX_TOKENS || 1024,
    tools: tools && tools.length > 0 ? formatOpenRouterTools(tools) : undefined
  };

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 15000);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${cfg.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': cfg.CLIENT_ORIGIN || 'http://localhost:5173',
        'X-Title': 'LeadFlow CRM'
      },
      body: JSON.stringify(payload),
      signal: ac.signal
    });

    if (res.status === 401) {
      throw new Error('OpenRouter authentication error: Invalid API key. Please check your OPENROUTER_API_KEY.');
    }
    if (res.status === 402) {
      throw new Error('OpenRouter account error: Insufficient credits to complete request.');
    }
    if (res.status === 429) {
      throw new Error('OpenRouter rate limit reached. Please wait a moment and try again.');
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`OpenRouter API error (${res.status}): ${errText.slice(0, 200)}`);
    }

    const data = await res.json();
    const choice = data.choices?.[0]?.message;
    if (!choice) {
      throw new Error('OpenRouter returned an empty response.');
    }

    const toolCalls = [];
    if (choice.tool_calls && Array.isArray(choice.tool_calls)) {
      for (const tc of choice.tool_calls) {
        let parsedArgs = {};
        try {
          parsedArgs = typeof tc.function.arguments === 'string'
            ? JSON.parse(tc.function.arguments)
            : (tc.function.arguments || {});
        } catch {
          parsedArgs = tc.function.arguments || {};
        }
        toolCalls.push({
          id: tc.id,
          name: tc.function.name,
          args: parsedArgs
        });
      }
    }

    return {
      content: choice.content || '',
      toolCalls: toolCalls.length > 0 ? toolCalls : null,
      provider: 'openrouter',
      model
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Format tools for Google Gemini functionDeclarations
 */
function formatGeminiTools(tools) {
  return [
    {
      functionDeclarations: tools.map(t => ({
        name: t.name,
        description: t.description,
        parameters: {
          type: 'OBJECT',
          properties: Object.fromEntries(
            Object.entries(t.parameters.properties || {}).map(([k, v]) => [
              k,
              {
                type: (v.type || 'STRING').toUpperCase(),
                description: v.description || '',
                ...(v.enum ? { enum: v.enum } : {})
              }
            ])
          ),
          required: t.parameters.required || []
        }
      }))
    }
  ];
}

/**
 * Call Google Gemini API
 */
async function callGemini({ messages, tools, systemPrompt }) {
  const model = cfg.GEMINI_MODEL || 'gemini-1.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${cfg.GEMINI_API_KEY}`;

  const contents = messages.map(m => {
    if (m.role === 'tool') {
      return {
        role: 'function',
        parts: [{ functionResponse: { name: m.name, response: { content: m.content } } }]
      };
    }
    return {
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: m.toolCalls
        ? m.toolCalls.map(tc => ({ functionCall: { name: tc.name, args: tc.args } }))
        : [{ text: m.content || '' }]
    };
  });

  const payload = {
    contents,
    systemInstruction: { parts: [{ text: systemPrompt || SYSTEM_PROMPT }] },
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: cfg.COPILOT_MAX_TOKENS || 1024
    },
    tools: tools && tools.length > 0 ? formatGeminiTools(tools) : undefined
  };

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 15000);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ac.signal
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 200)}`);
    }

    const data = await res.json();
    const candidate = data.candidates?.[0]?.content?.parts || [];

    let textContent = '';
    const toolCalls = [];

    for (const part of candidate) {
      if (part.text) textContent += part.text;
      if (part.functionCall) {
        toolCalls.push({
          name: part.functionCall.name,
          args: part.functionCall.args || {}
        });
      }
    }

    return {
      content: textContent.trim(),
      toolCalls: toolCalls.length > 0 ? toolCalls : null,
      provider: 'gemini'
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Intelligent Mock AI Provider
 * Handles Bengali, English, and Banglish intent detection and tool calling deterministically
 */
function callMockAI({ messages, tools }) {
  const lastMsg = messages[messages.length - 1];
  const text = (lastMsg?.content || '').trim().toLowerCase();

  // If previous message was a tool result, synthesize a clear final answer
  if (lastMsg?.role === 'tool' || messages.some(m => m.role === 'tool')) {
    const toolResultMsg = [...messages].reverse().find(m => m.role === 'tool');
    let resData;
    try {
      resData = typeof toolResultMsg?.content === 'string' ? JSON.parse(toolResultMsg.content) : toolResultMsg?.content;
    } catch {
      resData = toolResultMsg?.content;
    }

    if (resData?.financialSummary) {
      const f = resData.financialSummary;
      return {
        content: `Payment summary for ${resData.company}:\n• Total Project Fee: ${f.totalContractFee}\n• Paid to Date: ${f.totalPaidToDate}\n• Remaining Balance: ${f.remainingBalance}\n• Status: ${f.paymentStatus.toUpperCase()}${f.isFullyPaid ? ' (Fully Paid)' : ''}`,
        toolCalls: null,
        provider: 'mock'
      };
    }

    if (resData?.found !== undefined && resData?.agent && resData?.statusLabel) {
      return {
        content: resData.found
          ? `Attendance for ${resData.agent.name} (${resData.agent.username}) on ${resData.date}: ${resData.statusLabel}${resData.markedBy ? ` (marked by ${resData.markedBy})` : ''}.`
          : `No attendance record found for ${resData.agent.name} (${resData.agent.username}) on ${resData.date} (Status: Not Marked).`,
        toolCalls: null,
        provider: 'mock'
      };
    }

    if (resData?.range && resData?.summary && resData?.records) {
      return {
        content: `Attendance summary for ${resData.agent.name} (${resData.agent.username}) over last ${resData.range.days} days:\n• Present: ${resData.summary.present}\n• Late: ${resData.summary.late}\n• Absent: ${resData.summary.absent}\n• Total Marked: ${resData.summary.totalMarked}`,
        toolCalls: null,
        provider: 'mock'
      };
    }

    if (resData?.agents && Array.isArray(resData.agents)) {
      return {
        content: `Active Sales Agents (${resData.count}):\n` + resData.agents.map(a => `• ${a.name} (${a.username}) - Target: ${a.monthlyTarget}`).join('\n'),
        toolCalls: null,
        provider: 'mock'
      };
    }

    if (resData?.invoices && Array.isArray(resData.invoices)) {
      if (resData.count === 0) {
        return {
          content: 'No invoices found matching your criteria in the CRM.',
          toolCalls: null,
          provider: 'mock'
        };
      }
      return {
        content: `Found ${resData.count} invoice(s):\n` + resData.invoices.map(i => `• ${i.number} - ${i.company}: ${i.amountDue} (${i.status.toUpperCase()}) - Due: ${i.dueDate}`).join('\n'),
        toolCalls: null,
        provider: 'mock'
      };
    }

    if (resData?.invoice) {
      const inv = resData.invoice;
      return {
        content: `Invoice ${inv.number} for ${inv.company}:\n• Amount Due: ${inv.amountDue}\n• Paid: ${inv.paid}\n• Status: ${inv.status.toUpperCase()}\n• Due Date: ${inv.dueDate}\n• Method: ${inv.requestedMethod}`,
        toolCalls: null,
        provider: 'mock'
      };
    }

    if (resData?.ambiguous && resData?.candidates) {
      return {
        content: `${resData.message}\n` + resData.candidates.map(c => `• ${c.name || c.company} (${c.username || c.contact || c.id})`).join('\n'),
        toolCalls: null,
        provider: 'mock'
      };
    }

    if (resData?.error) {
      return {
        content: resData.error,
        toolCalls: null,
        provider: 'mock'
      };
    }

    if (resData?.pendingAction) {
      const p = resData.pendingAction;
      return {
        content: `I have prepared the draft for ${p.summary}. Please review the confirmation card below and click Confirm to save this to MongoDB.`,
        toolCalls: null,
        provider: 'mock'
      };
    }

    if (resData?.leadsSummary) {
      const ls = resData.leadsSummary;
      return {
        content: `CRM Overview:\n• Total Leads: ${ls.totalLeads}\n• Passed: ${ls.passedLeads} (Pass rate: ${ls.passRate})\n• Pending Review: ${ls.pendingReview}\n• Requiring Follow-up: ${ls.followUpRequired}\n• Failed: ${ls.failedLeads}`,
        toolCalls: null,
        provider: 'mock'
      };
    }

    if (resData?.count !== undefined && resData?.leads) {
      if (resData.count === 0) {
        return {
          content: 'No leads found matching your search criteria in the CRM.',
          toolCalls: null,
          provider: 'mock'
        };
      }
      const list = resData.leads.map(l => `• ${l.company} (${l.contact}, ${l.phone}) - Status: ${l.status.toUpperCase()}, Fee: ${l.fee}`).join('\n');
      return {
        content: `Found ${resData.count} lead(s):\n${list}`,
        toolCalls: null,
        provider: 'mock'
      };
    }

    if (resData?.action === 'navigate') {
      return {
        content: `Navigating to ${resData.label}.`,
        toolCalls: null,
        provider: 'mock'
      };
    }
  }

  // 1. Attendance queries
  // Mark attendance
  if (
    /(?:mark|set|record)\s+([a-zA-Z0-9_@]+)\s+(?:as\s+)?(present|late|absent|p|l|a)/i.test(text) ||
    /(?:mark|set)\s+(present|late|absent)\s+(?:for\s+)?([a-zA-Z0-9_@]+)/i.test(text)
  ) {
    let agent = 'james';
    let status = 'Present';

    const m1 = text.match(/(?:mark|set|record)\s+([a-zA-Z0-9_@]+)\s+(?:as\s+)?(present|late|absent|p|l|a)/i);
    if (m1) {
      agent = m1[1];
      status = m1[2].toLowerCase().startsWith('p') ? 'Present' : m1[2].toLowerCase().startsWith('l') ? 'Late' : 'Absent';
    } else {
      const m2 = text.match(/(?:mark|set)\s+(present|late|absent)\s+(?:for\s+)?([a-zA-Z0-9_@]+)/i);
      if (m2) {
        status = m2[1].toLowerCase().startsWith('p') ? 'Present' : m2[1].toLowerCase().startsWith('l') ? 'Late' : 'Absent';
        agent = m2[2];
      }
    }

    return {
      content: '',
      toolCalls: [{
        name: 'draftMarkAttendance',
        args: { agent, status }
      }],
      provider: 'mock'
    };
  }

  // Attendance history
  if (/attendance history|history for\s+([a-zA-Z0-9_@]+)|([a-zA-Z0-9_@]+)('s)?\s+attendance history/i.test(text)) {
    let agent = 'james';
    const m = text.match(/(?:for|about)\s+([a-zA-Z0-9_@]+)/i) || text.match(/([a-zA-Z0-9_@]+)('s)?\s+attendance history/i);
    if (m && m[1]) agent = m[1];
    return {
      content: '',
      toolCalls: [{
        name: 'getAgentAttendanceHistory',
        args: { agent, days: 14 }
      }],
      provider: 'mock'
    };
  }

  // Today's attendance
  if (/attendance (?:for|of)\s+([a-zA-Z0-9_@]+)|([a-zA-Z0-9_@]+)('s)?\s+attendance|attendance/i.test(text) && !text.includes('mark') && !text.includes('history')) {
    let agent = 'james';
    const m = text.match(/(?:for|of)\s+([a-zA-Z0-9_@]+)/i) || text.match(/([a-zA-Z0-9_@]+)('s)?\s+attendance/i);
    if (m && m[1]) agent = m[1];
    return {
      content: '',
      toolCalls: [{
        name: 'getAgentAttendance',
        args: { agent }
      }],
      provider: 'mock'
    };
  }

  // Agent list
  if (/show agents|list agents|agent list|all agents/i.test(text)) {
    return {
      content: '',
      toolCalls: [{ name: 'getAgentList', args: {} }],
      provider: 'mock'
    };
  }

  // 2. Invoice creation & Payment recording
  if (/(?:create|issue|draft|request)\s+(?:an?\s+)?invoice/i.test(text)) {
    let company = 'Jacob Roofing';
    let amountCents = 50000;
    const compMatch = lastMsg.content.match(/(?:for|company)\s+([A-Za-z0-9\s&.-]+?)(?:,|\bamount\b|\$|\bwith\b|\bdue\b|$)/i);
    if (compMatch && compMatch[1]) company = compMatch[1].trim();
    const amtMatch = text.match(/\$?([0-9,]+)/);
    if (amtMatch) amountCents = parseInt(amtMatch[1].replace(/,/g, ''), 10) * 100;

    return {
      content: '',
      toolCalls: [{
        name: 'draftCreateInvoice',
        args: { company, amountDueCents: amountCents }
      }],
      provider: 'mock'
    };
  }

  if (/(?:record|add|log|receive)\s+(?:a\s+)?payment|paid\s+\$?([0-9,]+)/i.test(text)) {
    let company = 'Jacob Roofing';
    let amountCents = 50000;
    const compMatch = lastMsg.content.match(/(?:for|from)\s+([A-Za-z0-9\s&.-]+?)(?:,|\bof\b|\$|\bamount\b|$)/i) ||
                      lastMsg.content.match(/^([A-Za-z0-9\s&.-]+?)\s+paid/i);
    if (compMatch && compMatch[1]) company = compMatch[1].trim();
    const amtMatch = text.match(/\$?([0-9,]+)/);
    if (amtMatch) amountCents = parseInt(amtMatch[1].replace(/,/g, ''), 10) * 100;

    return {
      content: '',
      toolCalls: [{
        name: 'draftRecordPayment',
        args: { company, amountCents }
      }],
      provider: 'mock'
    };
  }

  // 3. Payment summary queries
  if (
    /koto payment|payment koreche|payment info|payment details|how much paid|outstanding balance|remaining balance|client payment/i.test(text) ||
    (text.includes('payment') && (text.includes('koto') || text.includes('due') || text.includes('balance') || text.includes('show')))
  ) {
    // Extract company name if mentioned
    let company = '';
    const match = text.match(/(?:for|about|of|show|company)\s+([a-zA-Z0-9\s]+?)(?:\s+koto|\s+payment|\s+details|\s+info|$|\?)/i);
    if (match && match[1] && !['the', 'my', 'me', 'our'].includes(match[1].trim().toLowerCase())) {
      company = match[1].trim();
    } else {
      // Look for capitalized or specific company tokens
      const words = lastMsg.content.split(/\s+/);
      const companyWord = words.find(w => /^[A-Z][a-zA-Z0-9_-]+$/.test(w) && !['Show', 'What', 'How', 'Give', 'Please'].includes(w));
      if (companyWord) company = companyWord;
    }

    return {
      content: '',
      toolCalls: [{ name: 'getPaymentSummary', args: { company: company || 'Acme' } }],
      provider: 'mock'
    };
  }

  // 2. Lead & Client creation queries
  if (
    /(?:create|add|new|want to add|want to create)\s+(?:a\s+)?(?:lead|client)|(?:lead|client)\s+(?:create|add)/i.test(text)
  ) {
    const compMatch = lastMsg.content.match(/(?:for|company|name[:\s])\s*([A-Za-z0-9\s&.-]+?)(?:\.|\,|$|\bwith\b|\bbudget\b|\bcontact\b)/i);
    const contactMatch = lastMsg.content.match(/(?:contact|person|contact person|is)\s*([A-Za-z\s]+?)(?:\.|\,|$|\bbudget\b|\bphone\b)/i);
    const budgetMatch = lastMsg.content.match(/(?:budget|fee|cost)[:\s]*([0-9,]+)/i);

    // If no company name or specific details given, ask clarifying question
    if (!compMatch && !contactMatch && !budgetMatch) {
      return {
        content: "I'd be glad to help you draft a new client or lead. Please provide the company name, contact person, and estimated budget (e.g., 'Add a client for Zenith Corp, contact Sarah, budget 5,000 CAD').",
        toolCalls: null,
        provider: 'mock'
      };
    }

    const comp = compMatch?.[1]?.trim() || 'New Project Corp';
    const contact = contactMatch?.[1]?.trim() || 'Business Contact';
    const fee = budgetMatch ? parseInt(budgetMatch[1].replace(/,/g, ''), 10) * 100 : 500000;

    return {
      content: '',
      toolCalls: [
        {
          name: 'draftLead',
          args: {
            company: comp,
            contact,
            phone: '+14165550199',
            address: '100 Business Way, Toronto',
            feeCents: fee,
            currency: 'CAD',
            notes: lastMsg.content
          }
        }
      ],
      provider: 'mock'
    };
  }

  // 3. Follow-up queries
  if (/follow[- ]?up|ajker follow|today'?s follow/i.test(text)) {
    return {
      content: '',
      toolCalls: [{ name: 'getFollowUpLeads', args: { date: new Date().toISOString().slice(0, 10) } }],
      provider: 'mock'
    };
  }

  // 4. Dashboard / Overview queries
  if (/dashboard|summary|overview|koto lead|stats|statistics/i.test(text)) {
    return {
      content: '',
      toolCalls: [{ name: 'getDashboardSummary', args: {} }],
      provider: 'mock'
    };
  }

  // 5. Unpaid / Pending invoices
  if (/invoice|unpaid invoice|pending invoice|bill/i.test(text)) {
    return {
      content: '',
      toolCalls: [{ name: 'getPendingInvoices', args: { status: 'requested' } }],
      provider: 'mock'
    };
  }

  // 6. Navigation
  if (/take me to|navigate|go to|open (?:the )?(leads|payments|invoices|settings|reports|delivered)/i.test(text)) {
    const route = text.includes('payment') ? 'pay' :
                  text.includes('invoice') ? 'invoices' :
                  text.includes('setting') ? 'settings' :
                  text.includes('delivered') || text.includes('completed') ? 'delivered' :
                  text.includes('report') ? 'reports' : 'leads';
    return {
      content: '',
      toolCalls: [{ name: 'navigateDashboard', args: { targetRoute: route } }],
      provider: 'mock'
    };
  }

  // 7. Search leads
  if (/search|find|lookup/i.test(text)) {
    const q = text.replace(/search|find|lead|leads|lookup|for/gi, '').trim();
    return {
      content: '',
      toolCalls: [{ name: 'searchLeads', args: { q: q || undefined } }],
      provider: 'mock'
    };
  }

  // Conversational response
  return {
    content: 'Hello Super Admin! I am your LeadFlow AI Copilot. I can help you search CRM leads, verify client payments and contract balances, draft new leads, review follow-up tasks, and navigate across the CRM dashboard. How may I assist you today?',
    toolCalls: null,
    provider: 'mock'
  };
}

/**
 * Generate AI Response
 */
export async function generateAIResponse({ messages, tools = TOOL_DEFINITIONS, systemPrompt }) {
  // In automated test suite, use fast deterministic mock to avoid consuming live tokens or network dependency
  if (process.env.NODE_ENV === 'test') {
    return callMockAI({ messages, tools });
  }

  // Primary Provider: OpenRouter (Mistral)
  if (cfg.AI_PROVIDER === 'openrouter' || cfg.OPENROUTER_API_KEY) {
    if (!cfg.OPENROUTER_API_KEY) {
      return {
        content: '[DEMO MODE] OpenRouter API key is not configured. Please add OPENROUTER_API_KEY to your server .env file to enable live Mistral AI.',
        toolCalls: null,
        provider: 'mock'
      };
    }
    return await callOpenRouter({ messages, tools, systemPrompt });
  }

  // Secondary Provider: Gemini
  if (cfg.AI_PROVIDER === 'gemini' && cfg.GEMINI_API_KEY) {
    return await callGemini({ messages, tools, systemPrompt });
  }

  // Fallback to demo mode
  return callMockAI({ messages, tools });
}
