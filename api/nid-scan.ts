import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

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
  if (BLOOD_GROUP_BANGLA_MAP[upper]) {
    return BLOOD_GROUP_BANGLA_MAP[upper];
  }
  const compact = upper.replace(/\s+/g, '');
  if (BLOOD_GROUP_BANGLA_MAP[compact]) {
    return BLOOD_GROUP_BANGLA_MAP[compact];
  }
  const signMatch = str.replace(/\s+/g, '');
  if (BLOOD_GROUP_BANGLA_MAP[signMatch]) {
    return BLOOD_GROUP_BANGLA_MAP[signMatch];
  }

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

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.NID_GEMINI_API_KEY || process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw Object.assign(
      new Error('Gemini API key is not configured on the server. Set NID_GEMINI_API_KEY or GEMINI_API_KEY in Vercel Environment Variables.'),
      { statusCode: 500 }
    );
  }
  return new GoogleGenAI({ apiKey });
}

const NID_SCAN_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'];

const UNREADABLE_VALUE_RE =
  /^(n\/a|na|none|null|unknown|not visible|not available|not found|not clear|unclear|unreadable|illegible|blurry|front side|unable|cannot|missing|-+|—|নাই|নেই|পাওয়া যায়নি|পাওয়া যায়নি|দেখা যাচ্ছে না|বোঝা যাচ্ছে না|অস্পষ্ট|উল্লেখ নেই|নেই।|অজানা|তথ্য নেই|প্রযোজ্য নয়|প্রযোজ্য নয়|খালি|ফাঁকা|অনির্দিষ্ট)$/iu;

const UNREADABLE_SUBSTRING_RE =
  /(not\s*visible|not\s*available|not\s*found|not\s*clear|unable\s*to|cannot\s*(read|detect|see|understand)|unclear|unreadable|illegible|placeholder|example|sample|dummy|পাওয়া\s*যায়নি|পাওয়া\s*যায়নি|দেখা\s*যাচ্ছে\s*না|বোঝা\s*যাচ্ছে\s*না|পড়া\s*যাচ্ছে\s*না|পড়া\s*যাচ্ছে\s*না|উল্লেখ\s*নেই|সঠিক\s*তথ্য\s*নেই|তথ্য\s*পাওয়া\s*যায়নি|তথ্য\s*পাওয়া\s*যায়নি|অস্পষ্ট|উদাহরণ|নমুনা|অজানা|খালি\s*রাখা|\.\.\.|…|\*{3,}|x{3,}|\?{3,})/iu;

const FRONT_OR_HEADER_LEAK_RE =
  /(গণপ্রজাতন্ত্রী\s*বাংলাদেশ|জাতীয়\s*পরিচয়\s*পত্র|জাতীয়\s*পরিচয়\s*পত্র|নির্বাচন\s*কমিশন|date\s*of\s*birth|জন্ম\s*তারিখ|জন্মস্থান|প্রদানের\s*তারিখ|blood\s*group|রক্তের\s*গ্রুপ|signature|স্বাক্ষর|^(?:পিতা|মাতা|স্বামী|স্ত্রী)\s*[:ঃ-])/iu;

const GENERIC_CITY_ONLY_RE =
  /^(?:বাংলাদেশ|ঢাকা|কুমিল্লা|চট্টগ্রাম|সিলেট|রাজশাহী|খুলনা|বরিশাল|রংপুর|ময়মনসিংহ|ময়মনসিংহ)(?:\s*,\s*বাংলাদেশ)?$/u;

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

type FieldIssueCode =
  | 'ok'
  | 'front_only'
  | 'back_only'
  | 'blurry'
  | 'glare_or_dark'
  | 'cropped'
  | 'not_nid'
  | 'unreadable';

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

async function runNidExtraction(
  ai: GoogleGenAI,
  imageParts: Array<{ inlineData: { mimeType: string; data: string } }>
) {
  let lastError: unknown;
  const isSingleImage = imageParts.length === 1;

  for (const model of NID_SCAN_MODELS) {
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
                  ? '- The user submitted ONLY 1 picture. ALWAYS scan the ENTIRE picture (top half, bottom half, left half, right half, and all corners) to check if BOTH pages/sides of the NID appear in this single picture (for example: an A4 photocopy/printout, side-by-side layout, top-and-bottom layout, two cards placed on a desk/hand, or rotated 90/180 degrees).\n' +
                    '- Do NOT stop after reading one NID page! After locating one side (front or back), deliberately inspect the rest of the single picture for the other side and extract its data as well.\n'
                  : '- Check both provided images as well as whether either image contains both front and back sides.\n') +
                '- Support both Smart NID cards and older laminated paper NID cards, at any rotation (0/90/180/270 degrees).\n' +
                '- Set "detectedLayout" to one of: "both_sides_in_one_image", "separate_front_and_back", "front_only", "back_only", or "not_nid".\n' +
                '- Set "frontPresent" = true if the NID front page (photo, নাম, Name, Date of Birth, ID NO/NID No) is visible ANYWHERE in the image(s).\n' +
                '- Set "backPresent" = true if the NID back page (ঠিকানা / Address, barcode/MRZ, Blood Group, প্রদানের তারিখ) is visible ANYWHERE in the image(s).\n\n' +
                'STEP 2 — FIELD EXTRACTION (BANGLA OCR, NO GUESSING):\n' +
                '1. "name": Cardholder full name in Bangla script (নাম) from whichever region shows the front page. Never return English name, father name (পিতা), mother name (মাতা), or spouse name (স্বামী/স্ত্রী), and omit the "নাম:" prefix.\n' +
                '2. "nid": National ID Card number (10, 13, or 17 digits) in Bangla digits (০-৯) only, with no spaces, hyphens, or labels.\n' +
                '3. "addressReadable": true ONLY if the permanent address (ঠিকানা) on the back page is visibly present in the image(s) AND clearly legible word-for-word; false if the back page is truly absent from the entire image(s) or if the address text is blurry, tiny, dark, glared, cut off, or uncertain.\n' +
                '4. "address": If addressReadable is true, copy the exact printed permanent address in Bangla from under "ঠিকানা" on whichever region shows the back page (include বাসা/হোল্ডিং, গ্রাম/রাস্তা, ডাকঘর, উপজেলা/থানা, জেলা as printed), without the leading label "ঠিকানা:" or "স্থায়ী ঠিকানা:" and without Blood Group, Issue Date, or MRZ text. If addressReadable is false or uncertain, return "".\n' +
                '5. "bloodGroup": Standard blood group ("A+", "A-", "B+", "B-", "O+", "O-", "AB+", or "AB-") ONLY if clearly printed and legible on the NID card (e.g., under "Blood Group:" on the back page in English or Bangla); otherwise "". Never guess.\n\n' +
                'STEP 3 — ISSUE REPORTING FOR USER GUIDANCE:\n' +
                '6. "frontIssue": One of "none", "back_only", "blurry", "glare_or_dark", "cropped", "not_nid", "unreadable". Set "none" if both name and nid are clearly extracted. If only the back side was uploaded ("backPresent"=true, "frontPresent"=false), set "back_only".\n' +
                '7. "addressIssue": One of "none", "front_only", "blurry", "glare_or_dark", "cropped", "not_nid", "unreadable". Set "none" if address is clearly extracted. If only the front side was uploaded ("frontPresent"=true, "backPresent"=false), set "front_only".\n' +
                '8. "reason": Short 1-sentence plain-English reason ONLY if any part could not be read (e.g. "Only front side visible; please provide the back side for address." or "Back-side address text is too blurry to read clearly."). Return "" if name, nid, and address are all clear.\n' +
                'CRITICAL ANTI-HALLUCINATION RULE: NEVER guess, invent, autocomplete, or generate any random/example Bangladesh name, NID number, or address.'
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
            'You are a strict, literal OCR extractor for Bangladesh National ID (NID) cards. When given a single picture, ALWAYS inspect the entire frame (top, bottom, left, right, and rotated orientations) to see whether BOTH the front page and the back page of the NID are present in that one picture, and extract fields from both pages together before concluding either page is missing. Return clean JSON strictly following the schema. Only copy characters clearly legible in the image(s). NEVER invent or guess an address.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedLayout: {
                type: Type.STRING,
                description:
                  'One of: both_sides_in_one_image, separate_front_and_back, front_only, back_only, not_nid.'
              },
              frontPresent: {
                type: Type.BOOLEAN,
                description: 'true if the front side of the Bangladesh NID card appears anywhere in the image(s).'
              },
              backPresent: {
                type: Type.BOOLEAN,
                description: 'true if the back side of the Bangladesh NID card appears anywhere in the image(s).'
              },
              name: {
                type: Type.STRING,
                description: 'Cardholder full name in Bangla script, or empty string "" if not visible.'
              },
              nid: {
                type: Type.STRING,
                description: 'NID number in Bangla digits (০-৯), or empty string "" if not visible.'
              },
              addressReadable: {
                type: Type.BOOLEAN,
                description:
                  'true ONLY if the permanent address (ঠিকানা) on the back side is visibly present and clearly legible word-for-word; otherwise false.'
              },
              address: {
                type: Type.STRING,
                description:
                  'Exact full address in Bangla without prefix ঠিকানা:, or empty string "" if addressReadable is false or not clearly legible.'
              },
              bloodGroup: {
                type: Type.STRING,
                description:
                  'Standard blood group like A+, B+, O+, AB+ if clearly printed on the NID card, or "" if not visible.'
              },
              frontIssue: {
                type: Type.STRING,
                description:
                  'One of: none, back_only, blurry, glare_or_dark, cropped, not_nid, unreadable.'
              },
              addressIssue: {
                type: Type.STRING,
                description:
                  'One of: none, front_only, blurry, glare_or_dark, cropped, not_nid, unreadable.'
              },
              reason: {
                type: Type.STRING,
                description:
                  'Short 1-sentence plain-English reason if any field could not be extracted, or "" if all fields succeeded.'
              }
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

    const images = Array.isArray(body?.images) ? body.images : [];
    if (images.length === 0 || images.length > 2) {
      return Response.json(
        {
          ok: false,
          error: 'Please provide 1 or 2 NID card images (front and/or back).'
        },
        { status: 400 }
      );
    }

    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
    for (const item of images) {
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
      imageParts.push({
        inlineData: {
          mimeType,
          data
        }
      });
    }

    const ai = getGeminiClient();
    const response = await runNidExtraction(ai, imageParts);
    const rawText = (response.text ?? '{}').trim();
    let parsedData: {
      detectedLayout?: unknown;
      name?: string;
      nid?: string;
      address?: string;
      bloodGroup?: unknown;
      blood_group?: unknown;
      frontPresent?: unknown;
      front_present?: unknown;
      backPresent?: unknown;
      back_present?: unknown;
      addressReadable?: unknown;
      address_readable?: unknown;
      frontIssue?: unknown;
      front_issue?: unknown;
      addressIssue?: unknown;
      address_issue?: unknown;
      reason?: unknown;
    } = {};

    try {
      parsedData = JSON.parse(rawText);
    } catch {
      const match = rawText.match(/\{[\s\S]*\}/);
      if (match) {
        parsedData = JSON.parse(match[0]);
      }
    }

    const cleanedName = cleanBanglaName(parsedData.name);
    const cleanedNid = normalizeNidNumber(cleanExtractedText(parsedData.nid));
    const addressUnreadable =
      isExplicitFalse(parsedData.addressReadable) || isExplicitFalse(parsedData.address_readable);
    const cleanedAddress = addressUnreadable ? '' : cleanBanglaAddress(parsedData.address, cleanedName);
    const cleanedBloodGroup = normalizeBloodGroup(parsedData.bloodGroup ?? parsedData.blood_group);

    const frontPresentExplicitFalse =
      isExplicitFalse(parsedData.frontPresent) || isExplicitFalse(parsedData.front_present);
    const backPresentExplicitFalse =
      isExplicitFalse(parsedData.backPresent) || isExplicitFalse(parsedData.back_present);

    const rawFrontIssue = normalizeIssueCode(
      parsedData.frontIssue ?? parsedData.front_issue,
      frontPresentExplicitFalse ? 'back_only' : 'unreadable'
    );
    const rawAddressIssue = normalizeIssueCode(
      parsedData.addressIssue ?? parsedData.address_issue,
      backPresentExplicitFalse ? 'front_only' : 'unreadable'
    );

    const frontStatus: FieldIssueCode =
      cleanedName && cleanedNid
        ? 'ok'
        : rawFrontIssue === 'ok'
          ? frontPresentExplicitFalse
            ? 'back_only'
            : 'unreadable'
          : rawFrontIssue;
    const addressStatus: FieldIssueCode = cleanedAddress
      ? 'ok'
      : rawAddressIssue === 'ok'
        ? backPresentExplicitFalse
          ? 'front_only'
          : 'unreadable'
        : rawAddressIssue;

    return Response.json({
      ok: true,
      provider: 'gemini',
      data: {
        name: cleanedName,
        nid: cleanedNid,
        address: cleanedAddress,
        bloodGroup: cleanedBloodGroup
      },
      diagnostics: {
        frontPresent: !frontPresentExplicitFalse || Boolean(cleanedName || cleanedNid),
        backPresent: !backPresentExplicitFalse || Boolean(cleanedAddress || cleanedBloodGroup),
        addressStatus,
        frontStatus,
        reason: sanitizeReason(parsedData.reason)
      }
    });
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
      /API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAUTHENTICATED/i.test(rawMessage)
    ) {
      friendlyMessage =
        'Gemini API key error. Please check NID_GEMINI_API_KEY / GEMINI_API_KEY in Vercel Environment Variables.';
    } else if (statusCode === 400) {
      friendlyMessage = 'Could not read that image. Please take a clearer photo and try again.';
    } else if (statusCode === 429 || /RESOURCE_EXHAUSTED/i.test(rawMessage)) {
      const retryMatch = rawMessage.match(/retry in\s+([0-9]+(?:\.[0-9]+)?s?)/i);
      if (/limit:\s*0\b/i.test(rawMessage)) {
        friendlyMessage =
          'Free-tier quota is 0 for this API key project. Check the key on aistudio.google.com or wait until quota activates.';
      } else if (retryMatch) {
        friendlyMessage = 'Free-tier rate limit reached. Please wait ' + retryMatch[1] + ' and try again.';
      } else {
        friendlyMessage =
          'Free-tier quota/rate limit reached on your API key (' + rawMessage.slice(0, 140) + ').';
      }
    } else if (statusCode === 503 || /UNAVAILABLE/i.test(rawMessage)) {
      friendlyMessage = 'Gemini servers are temporarily busy right now. Please try again in a few seconds.';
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
