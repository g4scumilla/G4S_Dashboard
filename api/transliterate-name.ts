import { GoogleGenAI, Type } from '@google/genai';

const TRANSLITERATE_PROMPT_SYSTEM =
  'You transliterate Bangladeshi person names from English/Latin script into natural, standard Bangladeshi Bengali script (বাংলা). ' +
  'Rules:\n' +
  '- Convert "Md." or "Md" at the start to "মোঃ".\n' +
  '- Convert "Mst." or "Mst" at the start to "মোছাঃ".\n' +
  '- Convert "Sk." or "Sheikh" to "শেখ".\n' +
  '- Use authentic standard Bangladeshi Bengali spellings (e.g., Hossain -> হোসেন, Rahman -> রহমান, Islam -> ইসলাম, Ahmed -> আহমেদ, Mia/Miah -> মিয়া, Akter -> আক্তার, Begum -> বেগম, Chowdhury -> চৌধুরী, Mondal -> মন্ডল).\n' +
  '- Return ONLY valid JSON in the exact format {"banglaName":"..."}. Do NOT add explanation, extra text, quotes inside the name, or English characters.';

const WORKERS_AI_TEXT_MODELS = [
  '@cf/meta/llama-4-scout-17b-16e-instruct',
  '@cf/mistralai/mistral-small-3.1-24b-instruct',
  '@cf/meta/llama-3.1-8b-instruct-fast'
];

const GEMINI_TEXT_MODELS = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];

function cleanSourceName(raw: unknown): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

function sanitizeBanglaOutput(raw: unknown): string {
  const s = String(raw || '')
    .replace(/^(?:নাম|banglaName|bangla|name)\s*[:ঃ=-]?\s*/iu, '')
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || !/[\u0980-\u09FF]/.test(s) || /[a-zA-Z]/.test(s)) {
    return '';
  }
  return s;
}

function extractBanglaNameFromAiResult(raw: unknown): string {
  if (!raw) return '';
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const direct = obj.banglaName ?? obj.bangla_name ?? obj.name;
    if (typeof direct === 'string') {
      const cleaned = sanitizeBanglaOutput(direct);
      if (cleaned) return cleaned;
    }
    if (typeof obj.response === 'string') {
      const nested = extractBanglaNameFromAiResult(obj.response);
      if (nested) return nested;
    }
    if (obj.response && typeof obj.response === 'object') {
      const nested = extractBanglaNameFromAiResult(obj.response);
      if (nested) return nested;
    }
    if (Array.isArray(obj.choices) && obj.choices[0]) {
      const choice = obj.choices[0] as { message?: { content?: unknown } };
      const nested = extractBanglaNameFromAiResult(choice.message?.content);
      if (nested) return nested;
    }
  }

  const text = String(raw).trim();
  if (!text) return '';
  const unfenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

  try {
    const parsed = JSON.parse(unfenced) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object') {
      const val = parsed.banglaName ?? parsed.bangla_name ?? parsed.name;
      const cleaned = sanitizeBanglaOutput(val);
      if (cleaned) return cleaned;
    }
  } catch {
    const match = unfenced.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]) as Record<string, unknown>;
        const val = parsed.banglaName ?? parsed.bangla_name ?? parsed.name;
        const cleaned = sanitizeBanglaOutput(val);
        if (cleaned) return cleaned;
      } catch {
        // Fall through to plain-text sanitization
      }
    }
  }

  return sanitizeBanglaOutput(unfenced);
}

async function callCloudflareWorkersAiModel(
  accountId: string,
  apiToken: string,
  model: string,
  payload: Record<string, unknown>
): Promise<unknown> {
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  const json = (await resp.json().catch(() => null)) as {
    success?: boolean;
    errors?: Array<{ code?: number; message?: string }>;
    result?: unknown;
  } | null;

  if (!resp.ok || !json || json.success === false) {
    const errText =
      json?.errors?.map((e) => `${e?.code ? `[${e.code}] ` : ''}${e?.message || ''}`).filter(Boolean).join('; ') ||
      `Cloudflare Workers AI HTTP ${resp.status}`;
    throw Object.assign(new Error(errText), { statusCode: resp.status });
  }

  return json.result ?? json;
}

async function runWorkersAiRestTransliterate(
  accountId: string,
  apiToken: string,
  englishName: string
): Promise<string> {
  const messagesPayload = {
    messages: [
      { role: 'system', content: TRANSLITERATE_PROMPT_SYSTEM },
      {
        role: 'user',
        content: `Convert this Bangladeshi person name to standard Bengali script: "${englishName}"`
      }
    ],
    max_tokens: 80,
    temperature: 0
  };

  let lastError: unknown = null;
  for (const model of WORKERS_AI_TEXT_MODELS) {
    try {
      const rawRes = await callCloudflareWorkersAiModel(accountId, apiToken, model, messagesPayload);
      const out = extractBanglaNameFromAiResult(rawRes);
      if (out) return out;
    } catch (err) {
      lastError = err;
      const msg = String((err as { message?: string })?.message || err || '');
      if (/5016|agree|license|acceptable use/i.test(msg)) {
        try {
          await callCloudflareWorkersAiModel(accountId, apiToken, model, { prompt: 'agree' });
          const retryRes = await callCloudflareWorkersAiModel(accountId, apiToken, model, messagesPayload);
          const out = extractBanglaNameFromAiResult(retryRes);
          if (out) return out;
        } catch (agreeErr) {
          lastError = agreeErr;
        }
      }
    }
  }

  if (lastError) throw lastError;
  return '';
}

async function runGeminiTransliterate(apiKey: string, englishName: string): Promise<string> {
  const ai = new GoogleGenAI({ apiKey });
  let lastError: unknown = null;
  for (const model of GEMINI_TEXT_MODELS) {
    try {
      const resp = await ai.models.generateContent({
        model,
        contents: `Convert this Bangladeshi person name to standard Bengali script: "${englishName}"`,
        config: {
          systemInstruction: TRANSLITERATE_PROMPT_SYSTEM,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              banglaName: { type: Type.STRING }
            },
            required: ['banglaName']
          }
        }
      });
      const out = extractBanglaNameFromAiResult(resp.text ?? '{}');
      if (out) return out;
    } catch (err) {
      lastError = err;
    }
  }
  if (lastError) throw lastError;
  return '';
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json().catch(() => null)) as { name?: unknown } | null;
    const sourceName = cleanSourceName(body?.name);
    if (!sourceName) {
      return Response.json({ ok: false, error: 'Name is required.' }, { status: 400 });
    }
    if (!/[a-zA-Z]/.test(sourceName)) {
      return Response.json({
        ok: true,
        provider: 'passthrough',
        banglaName: sourceName
      });
    }

    const cfAccountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const cfApiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
    const geminiKey = (process.env.NID_GEMINI_API_KEY || process.env.GEMINI_API_KEY || '').trim();

    if (cfAccountId && cfApiToken) {
      try {
        const banglaName = await runWorkersAiRestTransliterate(cfAccountId, cfApiToken, sourceName);
        if (banglaName) {
          return Response.json({
            ok: true,
            provider: 'cloudflare-workers-ai-rest',
            banglaName
          });
        }
      } catch (cfErr) {
        if (!geminiKey) {
          throw cfErr;
        }
        console.warn('Workers AI name transliteration failed, falling back to Gemini:', cfErr);
      }
    }

    if (geminiKey) {
      const banglaName = await runGeminiTransliterate(geminiKey, sourceName);
      if (banglaName) {
        return Response.json({
          ok: true,
          provider: 'gemini',
          banglaName
        });
      }
    }

    return Response.json(
      {
        ok: false,
        error: 'Workers AI is not configured on Vercel.'
      },
      { status: 500 }
    );
  } catch (err: unknown) {
    const statusCode =
      (err as { statusCode?: number; status?: number })?.statusCode ||
      (err as { status?: number })?.status ||
      500;
    const message = String((err as { message?: string })?.message || 'Failed to convert name.');
    const safeStatus = statusCode >= 400 && statusCode < 600 ? statusCode : 500;
    return Response.json({ ok: false, error: message }, { status: safeStatus });
  }
}
