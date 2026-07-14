const openAIKey = Deno.env.get('OPENAI_API_KEY');
const geminiKey = Deno.env.get('GEMINI_API_KEY');
const claudeKey = Deno.env.get('ANTHROPIC_API_KEY');

async function callOpenAI(systemPrompt: string, userPrompt: string, jsonMode = false) {
  if (!openAIKey) throw new Error('OPENAI_API_KEY is not configured.');
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${openAIKey}` },
    body: JSON.stringify({
      model: 'gpt-4.1-mini',
      response_format: jsonMode ? { type: 'json_object' } : undefined,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      temperature: 0.4
    })
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error?.message || 'OpenAI request failed.');
  return payload.choices?.[0]?.message?.content || '';
}

async function callGemini(systemPrompt: string, userPrompt: string) {
  if (!geminiKey) throw new Error('GEMINI_API_KEY is not configured.');
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }] })
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error?.message || 'Gemini request failed.');
  return payload.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || '').join('') || '';
}

async function callClaude(systemPrompt: string, userPrompt: string) {
  if (!claudeKey) throw new Error('ANTHROPIC_API_KEY is not configured.');
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': claudeKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: 'claude-3-5-sonnet-20241022',
      max_tokens: 3000,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }]
    })
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error?.message || 'Claude request failed.');
  return payload.content?.map((part: { text?: string }) => part.text || '').join('') || '';
}

export async function generateText(provider: string, systemPrompt: string, userPrompt: string, jsonMode = false) {
  if (provider === 'gemini') return callGemini(systemPrompt, userPrompt);
  if (provider === 'claude') return callClaude(systemPrompt, userPrompt);
  return callOpenAI(systemPrompt, userPrompt, jsonMode);
}
