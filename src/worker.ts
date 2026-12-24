interface WorkersAiBinding {
  run(model: string, input: Record<string, unknown>): Promise<unknown>;
}

interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  AI?: WorkersAiBinding;
  ASSETS: AssetsBinding;
}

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
  'এ নেগেটিভ': 'এ নেগেটিভ',
  'বি পজিটিভ': 'বি পজিটিভ',
  'বি নেগেটিভ': 'বি নেগেটিভ',
  'ও পজিটিভ': 'ও পজিটিভ',
  'ও নেগেটিভ': 'ও নেগেটিভ',
  'এবি পজিটিভ': 'এবি পজিটিভ',
  'এবি নেগেটিভ': 'এবি নেগেটিভ'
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
  // Reject template labels that have no actual location names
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

function base64ToByteArray(base64: string): number[] {
  const binary = atob(base64);
  const bytes = new Array<number>(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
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

function pickStrongerIssue(a: FieldIssueCode, b: FieldIssueCode, hasValue: boolean): FieldIssueCode {
  if (hasValue) return 'ok';
  const priority: Record<FieldIssueCode, number> = {
    ok: 0,
    front_only: 1,
    back_only: 1,
    unreadable: 2,
    cropped: 3,
    glare_or_dark: 4,
    blurry: 5,
    not_nid: 6
  };
  return priority[b] >= priority[a] ? b : a;
}

function mergeOutcomes(base: ExtractionOutcome, incoming: ExtractionOutcome): ExtractionOutcome {
  const fields: ExtractedNidFields = {
    name: base.fields.name || incoming.fields.name,
    nid: base.fields.nid || incoming.fields.nid,
    address: base.fields.address || incoming.fields.address,
    bloodGroup: base.fields.bloodGroup || incoming.fields.bloodGroup
  };
  return {
    fields,
    diagnostics: {
      frontPresent: base.diagnostics.frontPresent || incoming.diagnostics.frontPresent,
      backPresent: base.diagnostics.backPresent || incoming.diagnostics.backPresent,
      frontStatus: pickStrongerIssue(
        base.diagnostics.frontStatus,
        incoming.diagnostics.frontStatus,
        Boolean(fields.name && fields.nid)
      ),
      addressStatus: pickStrongerIssue(
        base.diagnostics.addressStatus,
        incoming.diagnostics.addressStatus,
        Boolean(fields.address)
      ),
      reason: base.diagnostics.reason || incoming.diagnostics.reason
    }
  };
}

function hasAnyField(fields: ExtractedNidFields): boolean {
  return Boolean(fields.name || fields.nid || fields.address || fields.bloodGroup);
}

async function runWorkersAiVision(ai: WorkersAiBinding, images: ImageInput[]): Promise<ExtractionOutcome> {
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
      const rawRes = await ai.run(model, messagesPayload);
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
          await ai.run(model, { prompt: 'agree' });
          const retryRes = await ai.run(model, messagesPayload);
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

      if (model === '@cf/meta/llama-3.2-11b-vision-instruct') {
        try {
          let combined: ExtractionOutcome = {
            fields: { name: '', nid: '', address: '', bloodGroup: '' },
            diagnostics: {
              frontPresent: false,
              backPresent: false,
              addressStatus: 'unreadable',
              frontStatus: 'unreadable',
              reason: ''
            }
          };
          for (const img of images) {
            const rawSingle = await ai.run(model, {
              prompt: NID_EXTRACTION_PROMPT,
              image: base64ToByteArray(img.data),
              max_tokens: 512,
              temperature: 0
            });
            combined = mergeOutcomes(combined, finalizeOutcome(parseJsonFromAiResponse(rawSingle)));
          }
          if (hasAnyField(combined.fields)) {
            return combined;
          }
          if (combined.diagnostics.reason || combined.diagnostics.frontStatus !== 'unreadable') {
            lastDiagnosticOutcome = combined;
          }
        } catch (singleErr) {
          lastError = singleErr;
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

const TRANSLITERATE_PROMPT_SYSTEM =
  'You transliterate Bangladeshi person names from English/Latin script into natural, standard Bangladeshi Bengali script (বাংলা). ' +
  'Rules:\n' +
  '- Convert "Md." or "Md" at the start to "মোঃ".\n' +
  '- Convert "Mst." or "Mst" at the start to "মোছাঃ".\n' +
  '- Convert "Sk." or "Sheikh" to "শেখ".\n' +
  '- Use authentic standard Bangladeshi Bengali spellings (e.g., Hossain -> হোসেন, Rahman -> রহমান, Islam -> ইসলাম, Ahmed -> আহমেদ, Mia/Miah -> মিয়া, Akter -> আক্তার, Begum -> বেগম, Chowdhury -> চৌধুরী, Mondal -> মন্ডল).\n' +
  '- Return ONLY valid JSON in the exact format {"banglaName":"..."}. Do NOT add explanation, extra text, quotes inside the name, or English characters.';

function sanitizeBanglaTranslitOutput(raw: unknown): string {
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

function extractBanglaNameFromAi(raw: unknown): string {
  if (!raw) return '';
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const direct = obj.banglaName ?? obj.bangla_name ?? obj.name;
    if (typeof direct === 'string') {
      const cleaned = sanitizeBanglaTranslitOutput(direct);
      if (cleaned) return cleaned;
    }
    if (typeof obj.response === 'string') {
      const nested = extractBanglaNameFromAi(obj.response);
      if (nested) return nested;
    }
    if (obj.response && typeof obj.response === 'object') {
      const nested = extractBanglaNameFromAi(obj.response);
      if (nested) return nested;
    }
    if (Array.isArray(obj.choices) && obj.choices[0]) {
      const choice = obj.choices[0] as { message?: { content?: unknown } };
      const nested = extractBanglaNameFromAi(choice.message?.content);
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
      const cleaned = sanitizeBanglaTranslitOutput(val);
      if (cleaned) return cleaned;
    }
  } catch {
    const match = unfenced.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]) as Record<string, unknown>;
        const val = parsed.banglaName ?? parsed.bangla_name ?? parsed.name;
        const cleaned = sanitizeBanglaTranslitOutput(val);
        if (cleaned) return cleaned;
      } catch {
        // Fall through
      }
    }
  }

  return sanitizeBanglaTranslitOutput(unfenced);
}

async function runWorkersAiTransliterate(ai: WorkersAiBinding, englishName: string): Promise<string> {
  const payload = {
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

  const models = [
    '@cf/meta/llama-4-scout-17b-16e-instruct',
    '@cf/mistralai/mistral-small-3.1-24b-instruct',
    '@cf/meta/llama-3.1-8b-instruct-fast'
  ];

  let lastError: unknown = null;
  for (const model of models) {
    try {
      const rawRes = await ai.run(model, payload);
      const out = extractBanglaNameFromAi(rawRes);
      if (out) return out;
    } catch (err) {
      lastError = err;
      const msg = String((err as { message?: string })?.message || err || '');
      if (/5016|agree|license|acceptable use/i.test(msg)) {
        try {
          await ai.run(model, { prompt: 'agree' });
          const retryRes = await ai.run(model, payload);
          const out = extractBanglaNameFromAi(retryRes);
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

const APP_APK_FALLBACK_URL =
  'https://github.com/g4scumilla/G4S_Dashboard/releases/latest/download/app-release.apk';
const APP_RELEASE_PAGE_URL = 'https://github.com/g4scumilla/G4S_Dashboard/releases/latest';
const APP_VERSION_JSON_URL =
  'https://github.com/g4scumilla/G4S_Dashboard/releases/latest/download/app-version.json';
const APP_GITHUB_API_RELEASE_URL =
  'https://api.github.com/repos/g4scumilla/G4S_Dashboard/releases/latest';

interface AppVersionPayload {
  ok: boolean;
  latestVersionCode: number | null;
  latestVersionName: string;
  apkUrl: string;
  releasePageUrl: string;
  releaseNotes?: string;
  updatedAt: string | null;
}

async function resolveLatestAppVersion(): Promise<AppVersionPayload> {
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'g4s-cumilla-pf-portal'
  };

  try {
    const metaResp = await fetch(APP_VERSION_JSON_URL, {
      headers,
      redirect: 'follow'
    });
    if (metaResp.ok) {
      const meta = (await metaResp.json()) as {
        versionCode?: unknown;
        versionName?: unknown;
        apkUrl?: unknown;
        releasePageUrl?: unknown;
        releaseNotes?: unknown;
        changelog?: unknown;
        updatedAt?: unknown;
      };
      const code = Number(meta?.versionCode);
      const name = String(meta?.versionName || '').trim();
      if (Number.isFinite(code) && code > 0 && name) {
        return {
          ok: true,
          latestVersionCode: code,
          latestVersionName: name,
          apkUrl: '/api/download-app',
          releasePageUrl: '',
          releaseNotes: String(meta?.releaseNotes || meta?.changelog || ''),
          updatedAt: meta?.updatedAt ? String(meta.updatedAt) : null
        };
      }
    }
  } catch {
    // Fall back to GitHub Releases API below
  }

  try {
    const apiResp = await fetch(APP_GITHUB_API_RELEASE_URL, { headers });
    if (apiResp.ok) {
      const rel = (await apiResp.json()) as {
        name?: unknown;
        body?: unknown;
        html_url?: unknown;
        published_at?: unknown;
        assets?: Array<{ name?: string; browser_download_url?: string; updated_at?: string }>;
      };
      const bodyStr = String(rel?.body || '');
      const nameStr = String(rel?.name || '');
      const buildMatch = bodyStr.match(/Version:\s*v?([0-9.]+)\s*\(Build\s*([0-9]+)\)/i);
      const titleVerMatch = nameStr.match(/v?([0-9]+\.[0-9]+(?:\.[0-9]+)?)/i);
      const apkAsset = Array.isArray(rel?.assets)
        ? rel.assets.find((a) => String(a?.name || '').toLowerCase().endsWith('.apk'))
        : undefined;

      const latestVersionName = buildMatch?.[1] || titleVerMatch?.[1] || '1.0.1';
      const latestVersionCode = buildMatch?.[2] ? Number(buildMatch[2]) : 2;
      return {
        ok: true,
        latestVersionCode,
        latestVersionName,
        apkUrl: '/api/download-app',
        releasePageUrl: '',
        releaseNotes: bodyStr,
        updatedAt: apkAsset?.updated_at || (rel?.published_at ? String(rel.published_at) : null)
      };
    }
  } catch {
    // Handled by fallback below
  }

  return {
    ok: false,
    latestVersionCode: null,
    latestVersionName: '',
    apkUrl: '/api/download-app',
    releasePageUrl: '',
    updatedAt: null
  };
}

const WORKER_DOWNLOAD_TARGETS: Record<
  string,
  { url: string; filename: string; contentType: string; cacheControl: string }
> = {
  apk: {
    url: APP_APK_FALLBACK_URL,
    filename: 'G4S-Cumilla-Dashboard.apk',
    contentType: 'application/vnd.android.package-archive',
    cacheControl: 'public, max-age=300'
  },
  'pf-inclusion': {
    url: 'https://github.com/g4scumilla/PDF-Upload-Library/releases/download/pdf-library-v1/PF_Inclusion_App_Form.pdf',
    filename: 'PF_Inclusion_App_Form.pdf',
    contentType: 'application/pdf',
    cacheControl: 'public, max-age=3600'
  },
  'rank-down': {
    url: 'https://github.com/g4scumilla/PDF-Upload-Library/releases/download/pdf-library-v1/Rank_Down_Form_Updated.pdf',
    filename: 'Rank_Down_Form_Updated.pdf',
    contentType: 'application/pdf',
    cacheControl: 'public, max-age=3600'
  }
};

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/download-app') {
      const docKey = (url.searchParams.get('doc') || 'apk').trim().toLowerCase();
      const target = WORKER_DOWNLOAD_TARGETS[docKey];
      if (!target) {
        return Response.json({ ok: false, error: 'Unknown download resource.' }, { status: 404 });
      }
      try {
        const upstream = await fetch(target.url, {
          redirect: 'follow',
          headers: { 'User-Agent': 'g4s-cumilla-dashboard' }
        });
        if (!upstream.ok || !upstream.body) {
          return Response.json(
            { ok: false, error: 'Download is temporarily unavailable.' },
            { status: upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502 }
          );
        }
        const headers = new Headers();
        headers.set('Content-Type', target.contentType);
        headers.set('Content-Disposition', `attachment; filename="${target.filename}"`);
        headers.set('Cache-Control', target.cacheControl);
        headers.set('X-Content-Type-Options', 'nosniff');
        const contentLength = upstream.headers.get('content-length');
        if (contentLength) headers.set('Content-Length', contentLength);
        return new Response(upstream.body, { status: 200, headers });
      } catch {
        return Response.json({ ok: false, error: 'Could not reach download server.' }, { status: 502 });
      }
    }

    if (url.pathname === '/api/health') {
      return Response.json({
        ok: true,
        runtime: 'cloudflare-workers',
        hasWorkersAi: Boolean(env.AI)
      });
    }

    if (url.pathname === '/api/reverse-geo') {
      const lat = Number(url.searchParams.get('lat'));
      const lng = Number(url.searchParams.get('lng'));
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180 ||
        (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)
      ) {
        return Response.json({ ok: false, placeName: '', error: 'Invalid coordinates.' }, { status: 400 });
      }
      const pick = (...vals: unknown[]) => {
        for (const v of vals) {
          const s = String(v || '').trim();
          if (s) return s;
        }
        return '';
      };
      const cacheHeaders = { 'Cache-Control': 'public, max-age=86400, s-maxage=86400' };
      try {
        const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
          lat
        )}&lon=${encodeURIComponent(lng)}&zoom=16&accept-language=en`;
        const nomResp = await fetch(nomUrl, {
          headers: { Accept: 'application/json', 'User-Agent': 'g4s-cumilla-dashboard/1.0' }
        });
        if (nomResp.ok) {
          const data = (await nomResp.json().catch(() => null)) as Record<string, unknown> | null;
          if (data && typeof data === 'object') {
            const addr = (data.address && typeof data.address === 'object' ? data.address : {}) as Record<
              string,
              unknown
            >;
            const primary = pick(
              addr.neighbourhood,
              addr.suburb,
              addr.road,
              addr.quarter,
              addr.village,
              addr.hamlet,
              addr.town,
              data.name
            );
            const secondary = pick(addr.city, addr.town, addr.county, addr.state_district);
            const placeName =
              primary && secondary && primary.toLowerCase() !== secondary.toLowerCase()
                ? `${primary}, ${secondary}`
                : primary ||
                  secondary ||
                  (typeof data.display_name === 'string'
                    ? data.display_name
                        .split(',')
                        .slice(0, 2)
                        .map((s) => s.trim())
                        .filter(Boolean)
                        .join(', ')
                    : '');
            if (placeName) {
              return Response.json({ ok: true, placeName, provider: 'nominatim' }, { headers: cacheHeaders });
            }
          }
        }
      } catch {
        // Fall back to BigDataCloud
      }
      try {
        const bdcUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(
          lat
        )}&longitude=${encodeURIComponent(lng)}&localityLanguage=en`;
        const bdcResp = await fetch(bdcUrl, { headers: { Accept: 'application/json' } });
        if (bdcResp.ok) {
          const data = (await bdcResp.json().catch(() => null)) as Record<string, unknown> | null;
          if (data && typeof data === 'object') {
            const locality = pick(data.locality);
            const city = pick(data.city, data.principalSubdivision);
            const placeName =
              locality && city && locality.toLowerCase() !== city.toLowerCase()
                ? `${locality}, ${city}`
                : locality || city;
            if (placeName) {
              return Response.json({ ok: true, placeName, provider: 'bigdatacloud' }, { headers: cacheHeaders });
            }
          }
        }
      } catch {
        // Handled below
      }
      return Response.json({ ok: false, placeName: '' }, { status: 502 });
    }

    if (url.pathname === '/api/app-version') {
      const info = await resolveLatestAppVersion();
      return Response.json(info, {
        status: info.ok ? 200 : 502,
        headers: {
          'Cache-Control': 'no-store, max-age=0'
        }
      });
    }

    if (url.pathname === '/api/drive-image') {
      const rawId = String(url.searchParams.get('id') || '').trim();
      if (!/^[a-zA-Z0-9_-]{10,120}$/.test(rawId)) {
        return Response.json({ ok: false, error: 'Invalid image ID.' }, { status: 400 });
      }
      const rawSize = Number(url.searchParams.get('sz'));
      const sz = Number.isFinite(rawSize) ? Math.min(1600, Math.max(40, Math.round(rawSize))) : 240;
      const candidates = [
        `https://drive.google.com/thumbnail?id=${encodeURIComponent(rawId)}&sz=w${sz}`,
        `https://lh3.googleusercontent.com/d/${encodeURIComponent(rawId)}=w${sz}`
      ];

      for (const targetUrl of candidates) {
        try {
          const upstream = await fetch(targetUrl, {
            redirect: 'follow',
            headers: {
              'User-Agent': 'g4s-cumilla-pf-portal',
              Accept: 'image/*,*/*;q=0.8'
            }
          });
          if (!upstream.ok) continue;
          const contentType = String(upstream.headers.get('content-type') || '').toLowerCase();
          if (!contentType.startsWith('image/')) continue;
          const bytes = await upstream.arrayBuffer();
          if (!bytes || bytes.byteLength === 0 || bytes.byteLength > 6 * 1024 * 1024) continue;
          return new Response(bytes, {
            status: 200,
            headers: {
              'Content-Type': contentType.split(';')[0] || 'image/jpeg',
              'Cache-Control': 'public, max-age=3600',
              'Access-Control-Allow-Origin': '*'
            }
          });
        } catch {
          // Try next candidate
        }
      }
      return Response.json({ ok: false, error: 'Image unavailable.' }, { status: 404 });
    }

    if (url.pathname === '/api/nid-scan') {
      if (request.method !== 'POST') {
        return Response.json({ ok: false, error: 'Method not allowed.' }, { status: 405 });
      }

      try {
        const body = (await request.json().catch(() => null)) as {
          images?: Array<{ mimeType?: string; data?: string }>;
        } | null;

        const rawImages = Array.isArray(body?.images) ? body.images : [];
        if (rawImages.length === 0 || rawImages.length > 2) {
          return Response.json(
            { ok: false, error: 'Please provide 1 or 2 NID card images (front and/or back).' },
            { status: 400 }
          );
        }

        const images: ImageInput[] = [];
        for (const item of rawImages) {
          const mimeType = String(item?.mimeType || '').trim().toLowerCase();
          const data = String(item?.data || '').trim();
          if (!mimeType.startsWith('image/') || !data) {
            return Response.json(
              { ok: false, error: 'Invalid image payload. Please upload a valid photo of the NID card.' },
              { status: 400 }
            );
          }
          images.push({ mimeType, data });
        }

        if (env.AI) {
          try {
            const outcome = await runWorkersAiVision(env.AI, images);
            return Response.json({
              ok: true,
              provider: 'cloudflare-workers-ai',
              data: outcome.fields,
              diagnostics: outcome.diagnostics
            });
          } catch (workersAiErr) {
            const errMsg = String((workersAiErr as { message?: string })?.message || 'Workers AI scan failed.');
            return Response.json(
              { ok: false, error: 'Cloudflare Workers AI error: ' + errMsg },
              { status: 500 }
            );
          }
        }

        return Response.json(
          {
            ok: false,
            error: 'Workers AI binding (AI) is not enabled in this Worker. Check wrangler.jsonc or Cloudflare dashboard bindings.'
          },
          { status: 500 }
        );
      } catch (err) {
        const message = String((err as { message?: string })?.message || 'Failed to scan NID card.');
        return Response.json({ ok: false, error: message }, { status: 500 });
      }
    }

    if (url.pathname === '/api/transliterate-name') {
      if (request.method !== 'POST') {
        return Response.json({ ok: false, error: 'Method not allowed.' }, { status: 405 });
      }

      try {
        const body = (await request.json().catch(() => null)) as { name?: unknown } | null;
        const sourceName = String(body?.name || '').replace(/\s+/g, ' ').trim().slice(0, 140);
        if (!sourceName) {
          return Response.json({ ok: false, error: 'Name is required.' }, { status: 400 });
        }
        if (!/[a-zA-Z]/.test(sourceName)) {
          return Response.json({ ok: true, provider: 'passthrough', banglaName: sourceName });
        }

        if (env.AI) {
          const banglaName = await runWorkersAiTransliterate(env.AI, sourceName);
          if (banglaName) {
            return Response.json({
              ok: true,
              provider: 'cloudflare-workers-ai',
              banglaName
            });
          }
          return Response.json({ ok: false, error: 'Could not convert name.' }, { status: 502 });
        }

        return Response.json(
          {
            ok: false,
            error: 'Workers AI binding (AI) is not enabled in this Worker.'
          },
          { status: 500 }
        );
      } catch (err) {
        const message = String((err as { message?: string })?.message || 'Failed to convert name.');
        return Response.json({ ok: false, error: message }, { status: 500 });
      }
    }

    return env.ASSETS.fetch(request);
  }
};
