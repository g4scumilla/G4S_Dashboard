import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

interface ImageInput {
  mimeType: string;
  data: string;
}

interface ExtractedNidFields {
  name: string;
  nid: string;
  address: string;
  bloodGroup: string;
}

type FieldIssueCode =
  | 'ok'
  | 'front_only'
  | 'back_only'
  | 'blurry'
  | 'glare_or_dark'
  | 'cropped'
  | 'not_nid'
  | 'unreadable';

interface NidScanDiagnostics {
  frontPresent: boolean;
  backPresent: boolean;
  addressStatus: FieldIssueCode;
  frontStatus: FieldIssueCode;
  reason: string;
}

interface ExtractionOutcome {
  fields: ExtractedNidFields;
  diagnostics: NidScanDiagnostics;
}

interface RawNidJsonResponse extends Partial<ExtractedNidFields> {
  blood_group?: unknown;
  front_present?: unknown;
  frontPresent?: unknown;
  back_present?: unknown;
  backPresent?: unknown;
  address_readable?: unknown;
  addressReadable?: unknown;
  address_found_in_image?: unknown;
  address_issue?: unknown;
  addressIssue?: unknown;
  front_issue?: unknown;
  frontIssue?: unknown;
  reason?: unknown;
}

const BANGLA_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

const BLOOD_GROUP_BANGLA_MAP: Record<string, string> = {
  'A+': 'এ পজিটিভ',
  'A +': 'এ পজিটিভ',
  'A POSITIVE': 'এ পজিটিভ',
  'A-': 'এ নেগেটিভ',
  'A -': 'এ নেগেটিভ',
  'A NEGATIVE': 'এ নেগেটিভ',
  'B+': 'বি পজিটিভ',
  'B +': 'বি পজিটিভ',
  'B POSITIVE': 'বি পজিটিভ',
  'B-': 'বি নেগেটিভ',
  'B -': 'বি নেগেটিভ',
  'B NEGATIVE': 'বি নেগেটিভ',
  'O+': 'ও পজিটিভ',
  'O +': 'ও পজিটিভ',
  'O POSITIVE': 'ও পজিটিভ',
  'O-': 'ও নেগেটিভ',
  'O -': 'ও নেগেটিভ',
  'O NEGATIVE': 'ও নেগেটিভ',
  'AB+': 'এবি পজিটিভ',
  'AB +': 'এবি পজিটিভ',
  'AB POSITIVE': 'এবি পজিটিভ',
  'AB-': 'এবি নেগেটিভ',
  'AB -': 'এবি নেগেটিভ',
  'AB NEGATIVE': 'এবি নেগেটিভ',
  'এ+': 'এ পজিটিভ',
  'এ-': 'এ নেগেটিভ',
  'বি+': 'বি পজিটিভ',
  'বি-': 'বি নেগেটিভ',
  'ও+': 'ও পজিটিভ',
  'ও-': 'ও নেগেটিভ',
  'এবি+': 'এবি পজিটিভ',
  'এবি-': 'এবি নেগেটিভ',
  'এ পজিটিভ': 'এ পজিটিভ',
  'এ পিজিটিভ': 'এ পজিটিভ',
  'এ পজেটিভ': 'এ পজিটিভ',
  'এ নেগেটিভ': 'এ নেগেটিভ',
  'এ নেগেটীভ': 'এ নেগেটিভ',
  'বি পজিটিভ': 'বি পজিটিভ',
  'বি পিজিটিভ': 'বি পজিটিভ',
  'বি পজেটিভ': 'বি পজিটিভ',
  'বি নেগেটিভ': 'বি নেগেটিভ',
  'বি নেগেটীভ': 'বি নেগেটিভ',
  'ও পজিটিভ': 'ও পজিটিভ',
  'ও পিজিটিভ': 'ও পজিটিভ',
  'ও পজেটিভ': 'ও পজিটিভ',
  'ও নেগেটিভ': 'ও নেগেটিভ',
  'ও নেগেটীভ': 'ও নেগেটিভ',
  'এবি পজিটিভ': 'এবি পজিটিভ',
  'এবি পিজিটিভ': 'এবি পজিটিভ',
  'এবি পজেটিভ': 'এবি পজিটিভ',
  'এবি নেগেটিভ': 'এবি নেগেটিভ',
  'এবি নেগেটীভ': 'এবি নেগেটিভ'
};

const CANONICAL_BLOOD_GROUP_MAP: Record<string, string> = {
  'A+': 'এ পজিটিভ',
  'A-': 'এ নেগেটিভ',
  'B+': 'বি পজিটিভ',
  'B-': 'বি নেগেটিভ',
  'O+': 'ও পজিটিভ',
  'O-': 'ও নেগেটিভ',
  'AB+': 'এবি পজিটিভ',
  'AB-': 'এবি নেগেটিভ'
};

const NID_EXTRACTION_PROMPT =
  'Inspect the provided Bangladesh National ID (NID) card image(s) strictly pixel-by-pixel. ' +
  'Return ONLY raw valid JSON with these exact keys: "detected_layout", "front_present", "back_present", "name", "nid", "address_readable", "address", "blood_group", "front_issue", "address_issue", "reason".\n' +
  'STEP 1 — FULL-FRAME MULTI-PAGE LAYOUT CHECK:\n' +
  '- If ONLY 1 picture is provided, ALWAYS scan the ENTIRE frame (top half, bottom half, left half, right half, and all corners) to check if BOTH pages/sides of the NID appear in that single picture (e.g., an A4 photocopy, PDF printout, collage, two cards in one shot, or side-by-side/top-bottom photo). Do NOT stop after finding one side; check the remaining area for the other side as well.\n' +
  '- Also handle 2 separate images (front + back), single-sided images (front-only or back-only), rotated cards (90/180/270 deg), Smart NID cards, and old laminated paper NID cards.\n' +
  '- Set "detected_layout" = one of "both_sides_in_one_image", "separate_front_and_back", "front_only", "back_only", "not_nid".\n' +
  '- Set "front_present" (boolean) = true if the front page (photo, নাম, Name, Date of Birth, NID No) is visible ANYWHERE.\n' +
  '- Set "back_present" (boolean) = true if the back page (ঠিকানা / Address, barcode/MRZ, Blood Group, প্রদানের তারিখ) is visible ANYWHERE.\n\n' +
  'STEP 2 — FIELD EXTRACTION:\n' +
  '1. "name": Cardholder full name in Bangla script (নাম) from whichever region shows the front page. Never return English name, father name (পিতা), mother name (মাতা), or spouse name. Omit "নাম:". If unreadable, return "".\n' +
  '2. "nid": National ID Card number (10, 13, or 17 digits) in Bangla digits (০-৯) only, no spaces or labels. If unreadable, return "".\n' +
  '3. "address_readable": Boolean (true or false). Set true ONLY if the permanent address (ঠিকানা) on the back page is visibly present AND clearly legible word-for-word; false if back page is truly absent or text is blurry, tiny, dark, glared, cropped, or uncertain.\n' +
  '4. "address": If "address_readable" is true, copy the exact printed permanent address in Bangla from under "ঠিকানা" on whichever region shows the back page (without the leading word "ঠিকানা:" and without Blood Group or Issue Date). Otherwise return "".\n' +
  '5. "blood_group": Standard blood group ("A+", "A-", "B+", "B-", "O+", "O-", "AB+", or "AB-") ONLY if clearly printed and legible on the NID card (e.g., under "Blood Group:" on the back page in English or Bangla); otherwise "". Never guess.\n\n' +
  'STEP 3 — ISSUE DIAGNOSTICS:\n' +
  '6. "front_issue": One of "none", "back_only", "blurry", "glare_or_dark", "cropped", "not_nid", "unreadable". Set "none" if both name and nid are read; set "back_only" if only the back side was provided.\n' +
  '7. "address_issue": One of "none", "front_only", "blurry", "glare_or_dark", "cropped", "not_nid", "unreadable". Set "none" if address is read; set "front_only" if only the front side was provided.\n' +
  '8. "reason": Short 1-sentence plain-English reason ONLY if any field could not be read (e.g., "Only front side visible; back side needed for address."). Otherwise "".\n' +
  'CRITICAL ANTI-HALLUCINATION RULE: NEVER guess, invent, autocomplete, or generate any random/example Bangladesh name, NID number, or address. Return ONLY raw JSON.';

const UNREADABLE_VALUE_RE =
  /^(n\/a|na|none|null|unknown|not visible|not available|not found|not clear|unclear|unreadable|illegible|blurry|front side|unable|cannot|missing|-+|—|নাই|নেই|পাওয়া যায়নি|পাওয়া যায়নি|দেখা যাচ্ছে না|বোঝা যাচ্ছে না|অস্পষ্ট|উল্লেখ নেই|নেই।|অজানা|তথ্য নেই|প্রযোজ্য নয়|প্রযোজ্য নয়|খালি|ফাঁকা|অনির্দিষ্ট)$/iu;

const UNREADABLE_SUBSTRING_RE =
  /(not\s*visible|not\s*available|not\s*found|not\s*clear|unable\s*to|cannot\s*(read|detect|see|understand)|unclear|unreadable|illegible|placeholder|example|sample|dummy|পাওয়া\s*যায়নি|পাওয়া\s*যায়নি|দেখা\s*যাচ্ছে\s*না|বোঝা\s*যাচ্ছে\s*না|পড়া\s*যাচ্ছে\s*না|পড়া\s*যাচ্ছে\s*না|উল্লেখ\s*নেই|সঠিক\s*তথ্য\s*নেই|তথ্য\s*পাওয়া\s*যায়নি|তথ্য\s*পাওয়া\s*যায়নি|অস্পষ্ট|উদাহরণ|নমুনা|অজানা|খালি\s*রাখা|\.\.\.|…|\*{3,}|x{3,}|\?{3,})/iu;

const FRONT_OR_HEADER_LEAK_RE =
  /(গণপ্রজাতন্ত্রী\s*বাংলাদেশ|জাতীয়\s*পরিচয়\s*পত্র|জাতীয়\s*পরিচয়\s*পত্র|নির্বাচন\s*কমিশন|date\s*of\s*birth|জন্ম\s*তারিখ|জন্মস্থান|প্রদানের\s*তারিখ|blood\s*group|রক্তের\s*গ্রুপ|signature|স্বাক্ষর|^(?:পিতা|মাতা|স্বামী|স্ত্রী)\s*[:ঃ-])/iu;

const GENERIC_CITY_ONLY_RE =
  /^(?:বাংলাদেশ|ঢাকা|কুমিল্লা|চট্টগ্রাম|সিলেট|রাজশাহী|খুলনা|বরিশাল|রংপুর|ময়মনসিংহ|ময়মনসিংহ)(?:\s*,\s*বাংলাদেশ)?$/u;

function toBanglaDigits(value: string): string {
  return String(value || '').replace(/[0-9]/g, (d) => BANGLA_DIGITS[Number(d)]);
}

function normalizeNidNumber(raw: unknown): string {
  const str = String(raw || '').trim();
  if (!str) return '';
  const banglaConverted = toBanglaDigits(str);
  const digitsOnly = banglaConverted.replace(/[^০-৯]/g, '');
  return digitsOnly || banglaConverted;
}

function normalizeBloodGroup(raw: unknown): string {
  const str = String(raw || '').trim();
  if (!str) return '';
  const upper = str.toUpperCase().replace(/\s+/g, ' ').trim();
  if (BLOOD_GROUP_BANGLA_MAP[upper]) return BLOOD_GROUP_BANGLA_MAP[upper];
  const compact = upper.replace(/\s+/g, '');
  if (BLOOD_GROUP_BANGLA_MAP[compact]) return BLOOD_GROUP_BANGLA_MAP[compact];
  const signMatch = str.replace(/\s+/g, '');
  if (BLOOD_GROUP_BANGLA_MAP[signMatch]) return BLOOD_GROUP_BANGLA_MAP[signMatch];

  const cleaned = str
    .replace(/(?:blood\s*group|blood|group|rh|রক্তের\s*গ্রুপ|ব্লাড\s*গ্রুপ|গ্রুপ)/giu, ' ')
    .replace(/[()[\]{}:ঃ.,/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  const bnMatch = cleaned.match(
    /(এবি|এ|বি|ও)\s*(পজিটিভ|পজেটিভ|পিজিটিভ|পসিটিভ|\+|নেগেটিভ|নেগেটীভ|নেগেটিব|-)/u
  );
  if (bnMatch) {
    const groupMap: Record<string, string> = { এবি: 'AB', এ: 'A', বি: 'B', ও: 'O' };
    const abo = groupMap[bnMatch[1]];
    const rh = /(\+|পজি|পজে|পিজি|পসি)/u.test(bnMatch[2]) ? '+' : '-';
    return CANONICAL_BLOOD_GROUP_MAP[abo + rh] || '';
  }

  const en = cleaned
    .toUpperCase()
    .replace(/\bPOSITIVE\b|\bPOS\b|\+\s*VE\b|VE\s*\+/g, '+')
    .replace(/\bNEGATIVE\b|\bNEG\b|-\s*VE\b|VE\s*-/g, '-')
    .replace(/(?:^|\s)0(?=\s*[+-])/g, ' O')
    .replace(/\s+/g, ' ')
    .trim();

  const enMatch =
    en.match(/(?:^|[^A-Z])(AB|A|B|O)\s*([+-])/) ||
    en.match(/([+-])\s*(AB|A|B|O)(?:[^A-Z]|$)/);
  if (enMatch) {
    const abo = enMatch[1] === '+' || enMatch[1] === '-' ? enMatch[2] : enMatch[1];
    const rh = enMatch[1] === '+' || enMatch[1] === '-' ? enMatch[1] : enMatch[2];
    return CANONICAL_BLOOD_GROUP_MAP[abo + rh] || '';
  }

  return '';
}

function cleanExtractedText(value: unknown): string {
  const str = String(value || '').trim();
  if (!str) return '';
  if (UNREADABLE_VALUE_RE.test(str) || UNREADABLE_SUBSTRING_RE.test(str)) {
    return '';
  }
  return str;
}

function cleanBanglaName(value: unknown): string {
  const cleaned = cleanExtractedText(value)
    .replace(/^নাম\s*[:ঃ-]?\s*/u, '')
    .trim();
  if (!cleaned || !/[\u0980-\u09FF]/.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function cleanBanglaAddress(value: unknown, extractedName = ''): string {
  const cleaned = cleanExtractedText(value)
    .replace(/^স্থায়ী\s*ঠিকানা\s*[:ঃ-]?\s*/u, '')
    .replace(/^ঠিকানা\s*[:ঃ-]?\s*/u, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  if (
    UNREADABLE_VALUE_RE.test(cleaned) ||
    UNREADABLE_SUBSTRING_RE.test(cleaned) ||
    FRONT_OR_HEADER_LEAK_RE.test(cleaned) ||
    GENERIC_CITY_ONLY_RE.test(cleaned)
  ) {
    return '';
  }
  if (extractedName && cleaned === extractedName) {
    return '';
  }
  const strippedLabels = cleaned
    .replace(
      /(?:বাসা|হোল্ডিং|গ্রাম|রাস্তা|মহল্লা|ডাকঘর|পোস্ট|পোঃ|উপজেলা|থানা|জেলা|ওয়ার্ড|ওয়ার্ড|পৌরসভা|নং|রোড|সড়ক|সড়ক|সেক্টর|ব্লক|বাংলাদেশ|[:ঃ,.\-\/\s])/gu,
      ''
    )
    .trim();
  const remainingBangla = strippedLabels.match(/[\u0980-\u09FF]/g) || [];
  if (remainingBangla.length < 4) {
    return '';
  }
  const banglaLetters = cleaned.match(/[\u0980-\u09FF]/g) || [];
  if (banglaLetters.length < 8) {
    return '';
  }
  const tokens = cleaned.split(/[\s,]+/).filter(Boolean);
  if (tokens.length < 2) {
    return '';
  }
  return cleaned;
}

function parseJsonFromAiResponse(raw: unknown): RawNidJsonResponse {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    if ('name' in obj || 'nid' in obj || 'address' in obj) {
      return obj as RawNidJsonResponse;
    }
    if (typeof obj.response === 'string') {
      return parseJsonFromAiResponse(obj.response);
    }
    if (obj.response && typeof obj.response === 'object') {
      return obj.response as RawNidJsonResponse;
    }
    if (Array.isArray(obj.choices) && obj.choices[0]) {
      const choice = obj.choices[0] as { message?: { content?: unknown } };
      return parseJsonFromAiResponse(choice.message?.content);
    }
  }
  const text = String(raw).trim();
  if (!text) return {};
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(cleaned) as RawNidJsonResponse;
  } catch {
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]) as RawNidJsonResponse;
      } catch {
        return {};
      }
    }
  }
  return {};
}

function isExplicitFalse(val: unknown): boolean {
  return val === false || String(val).trim().toLowerCase() === 'false';
}

function normalizeIssueCode(raw: unknown, fallback: FieldIssueCode): FieldIssueCode {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'none' || val === 'ok') return 'ok';
  if (val === 'front_only' || val === 'front-only' || val === 'missing_back') return 'front_only';
  if (val === 'back_only' || val === 'back-only' || val === 'missing_front') return 'back_only';
  if (val === 'blurry' || val === 'blur' || val === 'low_resolution' || val === 'low-resolution') return 'blurry';
  if (val === 'glare_or_dark' || val === 'glare' || val === 'dark' || val === 'shadow' || val === 'lighting') {
    return 'glare_or_dark';
  }
  if (val === 'cropped' || val === 'cut_off' || val === 'cutoff' || val === 'partial') return 'cropped';
  if (val === 'not_nid' || val === 'invalid_card' || val === 'not_id') return 'not_nid';
  if (val === 'unreadable' || val === 'unclear') return 'unreadable';
  return fallback;
}

function sanitizeReason(raw: unknown): string {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 180) return '';
  if (/^(none|n\/a|na|null|ok)$/i.test(s)) return '';
  return s;
}

function finalizeOutcome(parsed: RawNidJsonResponse): ExtractionOutcome {
  const name = cleanBanglaName(parsed.name);
  const nid = normalizeNidNumber(cleanExtractedText(parsed.nid));
  const addressFlagFalse =
    isExplicitFalse(parsed.address_readable) ||
    isExplicitFalse(parsed.addressReadable) ||
    isExplicitFalse(parsed.address_found_in_image);
  const address = addressFlagFalse ? '' : cleanBanglaAddress(parsed.address, name);
  const bloodGroup = normalizeBloodGroup(parsed.blood_group ?? parsed.bloodGroup);

  const frontExplicitFalse =
    isExplicitFalse(parsed.front_present) || isExplicitFalse(parsed.frontPresent);
  const backExplicitFalse =
    isExplicitFalse(parsed.back_present) || isExplicitFalse(parsed.backPresent);

  const rawFrontIssue = normalizeIssueCode(
    parsed.front_issue ?? parsed.frontIssue,
    frontExplicitFalse ? 'back_only' : 'unreadable'
  );
  const rawAddressIssue = normalizeIssueCode(
    parsed.address_issue ?? parsed.addressIssue,
    backExplicitFalse ? 'front_only' : 'unreadable'
  );

  const frontStatus: FieldIssueCode =
    name && nid
      ? 'ok'
      : rawFrontIssue === 'ok'
        ? frontExplicitFalse
          ? 'back_only'
          : 'unreadable'
        : rawFrontIssue;
  const addressStatus: FieldIssueCode = address
    ? 'ok'
    : rawAddressIssue === 'ok'
      ? backExplicitFalse
        ? 'front_only'
        : 'unreadable'
      : rawAddressIssue;

  return {
    fields: { name, nid, address, bloodGroup },
    diagnostics: {
      frontPresent: !frontExplicitFalse || Boolean(name || nid),
      backPresent: !backExplicitFalse || Boolean(address || bloodGroup),
      addressStatus,
      frontStatus,
      reason: sanitizeReason(parsed.reason)
    }
  };
}

function hasAnyField(fields: ExtractedNidFields): boolean {
  return Boolean(fields.name || fields.nid || fields.address || fields.bloodGroup);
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

async function runCloudflareWorkersAiRest(
  accountId: string,
  apiToken: string,
  images: ImageInput[]
): Promise<ExtractionOutcome> {
  const imageParts = images.map((img) => ({
    type: 'image_url',
    image_url: {
      url: `data:${img.mimeType};base64,${img.data}`
    }
  }));

  const messagesPayload = {
    messages: [
      {
        role: 'system',
        content:
          'You are a strict, literal OCR extractor for Bangladesh National ID (NID) cards. When given a single picture, ALWAYS inspect the entire frame (top, bottom, left, right, and rotated orientations) to see whether BOTH the front page and the back page appear in that one picture, and extract fields from both pages together before concluding either side is missing. Return ONLY raw valid JSON. Extract ONLY text clearly legible in the image(s). NEVER invent, guess, or recall any sample address.'
      },
      {
        role: 'user',
        content: [{ type: 'text', text: NID_EXTRACTION_PROMPT }, ...imageParts]
      }
    ],
    max_tokens: 512,
    temperature: 0
  };

  const visionModels = [
    '@cf/meta/llama-4-scout-17b-16e-instruct',
    '@cf/mistralai/mistral-small-3.1-24b-instruct',
    '@cf/meta/llama-3.2-11b-vision-instruct'
  ];

  let lastError: unknown = null;
  let lastDiagnosticOutcome: ExtractionOutcome | null = null;

  for (const model of visionModels) {
    try {
      const rawRes = await callCloudflareWorkersAiModel(accountId, apiToken, model, messagesPayload);
      const outcome = finalizeOutcome(parseJsonFromAiResponse(rawRes));
      if (hasAnyField(outcome.fields)) {
        return outcome;
      }
      if (outcome.diagnostics.reason || outcome.diagnostics.frontStatus !== 'unreadable') {
        lastDiagnosticOutcome = outcome;
      }
    } catch (err) {
      lastError = err;
      const msg = String((err as { message?: string })?.message || err || '');

      if (/5016|agree|license|acceptable use/i.test(msg)) {
        try {
          await callCloudflareWorkersAiModel(accountId, apiToken, model, { prompt: 'agree' });
          const retryRes = await callCloudflareWorkersAiModel(accountId, apiToken, model, messagesPayload);
          const outcome = finalizeOutcome(parseJsonFromAiResponse(retryRes));
          if (hasAnyField(outcome.fields)) {
            return outcome;
          }
          if (outcome.diagnostics.reason || outcome.diagnostics.frontStatus !== 'unreadable') {
            lastDiagnosticOutcome = outcome;
          }
        } catch (agreeErr) {
          lastError = agreeErr;
        }
      }
    }
  }

  if (lastDiagnosticOutcome) {
    return lastDiagnosticOutcome;
  }

  if (lastError) {
    throw lastError;
  }

  return {
    fields: { name: '', nid: '', address: '', bloodGroup: '' },
    diagnostics: {
      frontPresent: false,
      backPresent: false,
      addressStatus: 'unreadable',
      frontStatus: 'unreadable',
      reason: ''
    }
  };
}

const GEMINI_SCAN_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];

async function runGeminiExtraction(apiKey: string, imageParts: Array<{ inlineData: { mimeType: string; data: string } }>) {
  const ai = new GoogleGenAI({ apiKey });
  const isSingleImage = imageParts.length === 1;
  let lastError: unknown;

  for (const model of GEMINI_SCAN_MODELS) {
    try {
      return await ai.models.generateContent({
        model,
        contents: {
          parts: [
            ...imageParts,
            {
              text:
                'Inspect the provided Bangladesh National ID (NID) card image(s) carefully, strictly pixel-by-pixel.\n' +
                'STEP 1 — MANDATORY FULL-FRAME MULTI-PAGE LAYOUT CHECK:\n' +
                (isSingleImage
                  ? '- The user submitted ONLY 1 picture. ALWAYS scan the ENTIRE picture (top half, bottom half, left half, right half, and all corners) to check if BOTH pages/sides of the NID appear in this single picture.\n' +
                    '- Do NOT stop after reading one NID page! After locating one side, inspect the rest of the single picture for the other side.\n'
                  : '- Check both provided images as well as whether either image contains both front and back sides.\n') +
                '- Support both Smart NID cards and older laminated paper NID cards, at any rotation (0/90/180/270 degrees).\n' +
                '- Set "detectedLayout" to one of: "both_sides_in_one_image", "separate_front_and_back", "front_only", "back_only", or "not_nid".\n' +
                '- Set "frontPresent" = true if the NID front page is visible ANYWHERE.\n' +
                '- Set "backPresent" = true if the NID back page is visible ANYWHERE.\n\n' +
                'STEP 2 — FIELD EXTRACTION (BANGLA OCR, NO GUESSING):\n' +
                '1. "name": Cardholder full name in Bangla script (নাম). Omit "নাম:".\n' +
                '2. "nid": National ID Card number in Bangla digits (০-৯) only.\n' +
                '3. "addressReadable": true ONLY if the permanent address (ঠিকানা) is visibly present and clearly legible word-for-word.\n' +
                '4. "address": Exact printed permanent address in Bangla without prefix "ঠিকানা:". Otherwise "".\n' +
                '5. "bloodGroup": Standard blood group ("A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-") if clearly legible; otherwise "".\n\n' +
                'STEP 3 — ISSUE REPORTING:\n' +
                '6. "frontIssue": One of "none", "back_only", "blurry", "glare_or_dark", "cropped", "not_nid", "unreadable".\n' +
                '7. "addressIssue": One of "none", "front_only", "blurry", "glare_or_dark", "cropped", "not_nid", "unreadable".\n' +
                '8. "reason": Short 1-sentence reason ONLY if any part could not be read; otherwise "".\n' +
                'CRITICAL ANTI-HALLUCINATION RULE: NEVER guess or invent any name, NID number, or address.'
            }
          ]
        },
        config: {
          thinkingConfig: {
            thinkingLevel:
              model === 'gemini-4-hydrogen' && isSingleImage
                ? ThinkingLevel.MEDIUM
                : ThinkingLevel.LOW
          },
          systemInstruction:
            'You are a strict, literal OCR extractor for Bangladesh National ID (NID) cards. Return clean JSON strictly following the schema. Only copy characters clearly legible in the image(s). NEVER invent or guess an address.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedLayout: { type: Type.STRING },
              frontPresent: { type: Type.BOOLEAN },
              backPresent: { type: Type.BOOLEAN },
              name: { type: Type.STRING },
              nid: { type: Type.STRING },
              addressReadable: { type: Type.BOOLEAN },
              address: { type: Type.STRING },
              bloodGroup: { type: Type.STRING },
              frontIssue: { type: Type.STRING },
              addressIssue: { type: Type.STRING },
              reason: { type: Type.STRING }
            },
            required: [
              'detectedLayout',
              'frontPresent',
              'backPresent',
              'name',
              'nid',
              'addressReadable',
              'address',
              'bloodGroup',
              'frontIssue',
              'addressIssue',
              'reason'
            ]
          }
        }
      });
    } catch (err: unknown) {
      lastError = err;
      const status = (err as { status?: number })?.status;
      const message = String((err as { message?: string })?.message || '');
      const retryNextModel =
        status === 429 ||
        status === 404 ||
        status === 503 ||
        /RESOURCE_EXHAUSTED|NOT_FOUND|UNAVAILABLE|ECONNRESET|ETIMEDOUT/i.test(message);
      if (retryNextModel) {
        continue;
      }
      throw err;
    }
  }

  throw lastError;
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json().catch(() => null)) as {
      images?: Array<{ mimeType?: string; data?: string }>;
    } | null;

    const rawImages = Array.isArray(body?.images) ? body.images : [];
    if (rawImages.length === 0 || rawImages.length > 2) {
      return Response.json(
        {
          ok: false,
          error: 'Please provide 1 or 2 NID card images (front and/or back).'
        },
        { status: 400 }
      );
    }

    const images: ImageInput[] = [];
    for (const item of rawImages) {
      const mimeType = String(item?.mimeType || '').trim().toLowerCase();
      const data = String(item?.data || '').trim();
      if (!mimeType.startsWith('image/') || !data) {
        return Response.json(
          {
            ok: false,
            error: 'Invalid image payload. Please upload a valid photo of the NID card.'
          },
          { status: 400 }
        );
      }
      images.push({ mimeType, data });
    }

    const cfAccountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const cfApiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
    const geminiKey = (process.env.NID_GEMINI_API_KEY || process.env.GEMINI_API_KEY || '').trim();

    if (cfAccountId && cfApiToken) {
      try {
        const outcome = await runCloudflareWorkersAiRest(cfAccountId, cfApiToken, images);
        return Response.json({
          ok: true,
          provider: 'cloudflare-workers-ai-rest',
          data: outcome.fields,
          diagnostics: outcome.diagnostics
        });
      } catch (cfErr) {
        if (!geminiKey) {
          throw cfErr;
        }
        console.warn('Cloudflare Workers AI REST error, falling back to Gemini:', cfErr);
      }
    }

    if (geminiKey) {
      const imageParts = images.map((img) => ({
        inlineData: {
          mimeType: img.mimeType,
          data: img.data
        }
      }));
      const response = await runGeminiExtraction(geminiKey, imageParts);
      const outcome = finalizeOutcome(parseJsonFromAiResponse(response.text ?? '{}'));
      return Response.json({
        ok: true,
        provider: 'gemini',
        data: outcome.fields,
        diagnostics: outcome.diagnostics
      });
    }

    return Response.json(
      {
        ok: false,
        error:
          'Workers AI is not configured on Vercel. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Vercel Settings > Environment Variables.'
      },
      { status: 500 }
    );
  } catch (err: unknown) {
    const statusCode =
      (err as { statusCode?: number; status?: number })?.statusCode ||
      (err as { status?: number })?.status ||
      500;
    const rawMessage = String((err as { message?: string })?.message || 'Failed to scan NID card.');
    let friendlyMessage = rawMessage;

    if (
      statusCode === 401 ||
      statusCode === 403 ||
      /Authentication error|Invalid access token|API_KEY_INVALID|PERMISSION_DENIED|UNAUTHENTICATED/i.test(rawMessage)
    ) {
      friendlyMessage =
        'AI API authentication failed. Please check CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN in Vercel Environment Variables.';
    } else if (statusCode === 400) {
      friendlyMessage = 'Could not read that image. Please take a clearer photo and try again.';
    } else if (statusCode === 429 || /RESOURCE_EXHAUSTED|daily.*limit|neuron/i.test(rawMessage)) {
      friendlyMessage = 'Free-tier quota/rate limit reached. Please wait a moment and try again.';
    } else if (statusCode === 503 || /UNAVAILABLE/i.test(rawMessage)) {
      friendlyMessage = 'AI servers are temporarily busy right now. Please try again in a few seconds.';
    }

    console.error('Vercel NID scan error:', err);
    const safeHttpStatus =
      statusCode === 502 || statusCode === 503 || statusCode === 504
        ? 429
        : statusCode >= 400 && statusCode < 600
          ? statusCode
          : 500;

    return Response.json(
      {
        ok: false,
        error: friendlyMessage
      },
      { status: safeHttpStatus }
    );
  }
}

export async function GET(): Promise<Response> {
  return Response.json({ ok: false, error: 'Method not allowed.' }, { status: 405 });
}
