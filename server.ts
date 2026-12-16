import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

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

  // Strip common labels, brackets, and OCR noise around blood groups
  let cleaned = str
    .replace(/(?:blood\s*group|blood|group|rh|রক্তের\s*গ্রুপ|ব্লাড\s*গ্রুপ|গ্রুপ)/giu, ' ')
    .replace(/[()[\]{}:ঃ.,/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';

  // Bangla pattern match (check এবি before এ and বি)
  const bnMatch = cleaned.match(
    /(এবি|এ|বি|ও)\s*(পজিটিভ|পজেটিভ|পিজিটিভ|পসিটিভ|\+|নেগেটিভ|নেগেটীভ|নেগেটিব|-)/u
  );
  if (bnMatch) {
    const groupMap: Record<string, string> = { এবি: 'AB', এ: 'A', বি: 'B', ও: 'O' };
    const abo = groupMap[bnMatch[1]];
    const rh = /(\+|পজি|পজে|পিজি|পসি)/u.test(bnMatch[2]) ? '+' : '-';
    return CANONICAL_BLOOD_GROUP_MAP[abo + rh] || '';
  }

  // English OCR normalization (0+ -> O+, +ve / POS -> +, -ve / NEG -> -)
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
      new Error('Gemini API key is not configured on the server. Please check Settings > Secrets.'),
      { statusCode: 500 }
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '12mb' }));

  app.post('/api/nid-scan', async (req, res) => {
    try {
      const images = Array.isArray(req.body?.images) ? req.body.images : [];
      if (images.length === 0 || images.length > 2) {
        return res.status(400).json({
          ok: false,
          error: 'Please provide 1 or 2 NID card images (front and/or back).'
        });
      }

      const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
      for (const item of images) {
        const mimeType = String(item?.mimeType || '').trim().toLowerCase();
        const data = String(item?.data || '').trim();
        if (!mimeType.startsWith('image/') || !data) {
          return res.status(400).json({
            ok: false,
            error: 'Invalid image payload. Please upload a valid photo of the NID card.'
          });
        }
        imageParts.push({
          inlineData: {
            mimeType,
            data
          }
        });
      }

      const rawReq = req as unknown as { raw?: { env?: { AI?: { run: (model: string, payload: unknown) => Promise<unknown> } } } };
      const cfEnv = rawReq.raw ? rawReq.raw.env : null;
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

      if (cfEnv && cfEnv.AI && typeof cfEnv.AI.run === 'function') {
        const imageBase64 = 'data:' + imageParts[0].inlineData.mimeType + ';base64,' + imageParts[0].inlineData.data;
        const aiRes = (await cfEnv.AI.run('@cf/meta/llama-3.2-11b-vision-instruct', {
          messages: [
            {
              role: 'system',
              content:
                'You are a strict literal NID card OCR extractor for Bangladesh. ALWAYS scan the entire single image (top, bottom, left, right) to detect whether BOTH front and back pages of the NID appear in that one picture, and extract fields from both pages together before concluding either side is missing. Return JSON with detected_layout, front_present, back_present, name, nid, address_readable, address, blood_group, front_issue, address_issue, and reason. If only front is visible, set address_issue="front_only". If only back is visible, set front_issue="back_only". Never invent an address.'
            },
            {
              role: 'user',
              content:
                'Inspect the full image for both front and back pages of the NID if present in one picture. Extract detected_layout, front_present, back_present, name (নাম), nid (জাতীয় পরিচয়পত্র নং), address_readable (boolean), address (ঠিকানা), blood_group, front_issue, address_issue, and reason. Return valid JSON only.'
            }
          ],
          image: imageBase64,
          temperature: 0
        })) as { response?: string };
        const textResp = String(aiRes?.response || '{}');
        try {
          parsedData = JSON.parse(textResp);
        } catch {
          const match = textResp.match(/\{[\s\S]*\}/);
          if (match) {
            parsedData = JSON.parse(match[0]);
          }
        }
      } else {
        const ai = getGeminiClient();
        const response = await runNidExtraction(ai, imageParts);
        const rawText = (response.text ?? '{}').trim();
        try {
          parsedData = JSON.parse(rawText);
        } catch {
          const match = rawText.match(/\{[\s\S]*\}/);
          if (match) {
            parsedData = JSON.parse(match[0]);
          }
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

      return res.json({
        ok: true,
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
      const statusCode = (err as { statusCode?: number; status?: number })?.statusCode ||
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
          'Gemini API key error. Please check your NID_GEMINI_API_KEY in the Settings > Secrets panel.';
      } else if (statusCode === 400) {
        friendlyMessage = 'Could not read that image. Please take a clearer photo and try again.';
      } else if (statusCode === 429 || /RESOURCE_EXHAUSTED/i.test(rawMessage)) {
        const retryMatch = rawMessage.match(/retry in\s+([0-9]+(?:\.[0-9]+)?s?)/i);
        if (/limit:\s*0\b/i.test(rawMessage)) {
          friendlyMessage =
            'Free-tier quota is 0 for this API key project. Check the key on aistudio.google.com or wait until quota activates.';
        } else if (retryMatch) {
          friendlyMessage =
            'Free-tier rate limit reached. Please wait ' + retryMatch[1] + ' and try again.';
        } else {
          friendlyMessage =
            'Free-tier quota/rate limit reached on your API key (' +
            rawMessage.slice(0, 140) +
            ').';
        }
      } else if (statusCode === 503 || /UNAVAILABLE/i.test(rawMessage)) {
        friendlyMessage = 'Gemini servers are temporarily busy right now. Please try again in a few seconds.';
      }

      console.error('NID scan error:', err);
      const safeHttpStatus =
        statusCode === 502 || statusCode === 503 || statusCode === 504
          ? 429
          : statusCode >= 400 && statusCode < 600
            ? statusCode
            : 500;
      return res.status(safeHttpStatus).json({
        ok: false,
        error: friendlyMessage
      });
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasCustomNidKey: Boolean((process.env.NID_GEMINI_API_KEY || '').trim()),
      hasDefaultKey: Boolean((process.env.GEMINI_API_KEY || '').trim())
    });
  });

  app.get('/api/app-version', async (_req, res) => {
    const fallbackApkUrl = 'https://github.com/g4scumilla/PF/releases/latest/download/app-release.apk';
    const fallbackPageUrl = 'https://github.com/g4scumilla/PF/releases/latest';
    const headers = {
      Accept: 'application/json',
      'User-Agent': 'g4s-cumilla-pf-portal'
    };

    try {
      const metaResp = await fetch(
        'https://github.com/g4scumilla/PF/releases/latest/download/app-version.json',
        { headers, redirect: 'follow' }
      );
      if (metaResp.ok) {
        const meta = (await metaResp.json()) as {
          versionCode?: unknown;
          versionName?: unknown;
          apkUrl?: unknown;
          releasePageUrl?: unknown;
          updatedAt?: unknown;
        };
        const code = Number(meta?.versionCode);
        const name = String(meta?.versionName || '').trim();
        if (Number.isFinite(code) && code > 0 && name) {
          res.setHeader('Cache-Control', 'no-store, max-age=0');
          return res.json({
            ok: true,
            latestVersionCode: code,
            latestVersionName: name,
            apkUrl: String(meta?.apkUrl || fallbackApkUrl),
            releasePageUrl: String(meta?.releasePageUrl || fallbackPageUrl),
            updatedAt: meta?.updatedAt ? String(meta.updatedAt) : null
          });
        }
      }
    } catch {
      // Fall back to GitHub Releases API below
    }

    try {
      const apiResp = await fetch('https://api.github.com/repos/g4scumilla/PF/releases/latest', {
        headers
      });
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

        res.setHeader('Cache-Control', 'no-store, max-age=0');
        return res.json({
          ok: true,
          latestVersionCode: buildMatch?.[2] ? Number(buildMatch[2]) : 2,
          latestVersionName: buildMatch?.[1] || titleVerMatch?.[1] || '1.0.1',
          apkUrl: String(apkAsset?.browser_download_url || fallbackApkUrl),
          releasePageUrl: String(rel?.html_url || fallbackPageUrl),
          updatedAt: apkAsset?.updated_at || (rel?.published_at ? String(rel.published_at) : null)
        });
      }
    } catch {
      // Handled below
    }

    res.setHeader('Cache-Control', 'no-store, max-age=0');
    return res.status(502).json({
      ok: false,
      latestVersionCode: null,
      latestVersionName: '',
      apkUrl: fallbackApkUrl,
      releasePageUrl: fallbackPageUrl,
      updatedAt: null
    });
  });

  app.get('/api/drive-image', async (req, res) => {
    const rawId = String(req.query.id || '').trim();
    if (!/^[a-zA-Z0-9_-]{10,120}$/.test(rawId)) {
      return res.status(400).json({ ok: false, error: 'Invalid image ID.' });
    }
    const rawSize = Number(req.query.sz);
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
        const arrayBuf = await upstream.arrayBuffer();
        if (!arrayBuf || arrayBuf.byteLength === 0 || arrayBuf.byteLength > 6 * 1024 * 1024) continue;

        res.setHeader('Content-Type', contentType.split(';')[0] || 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('Access-Control-Allow-Origin', '*');
        return res.send(Buffer.from(arrayBuf));
      } catch {
        // Try next candidate
      }
    }

    return res.status(404).json({ ok: false, error: 'Image unavailable.' });
  });

  app.use('/api', (err: { status?: number; statusCode?: number; message?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = err?.statusCode || err?.status || 500;
    res.status(status).json({
      ok: false,
      error: status === 413 ? 'Image is too large. Please try a smaller photo.' : err?.message || 'Server error.'
    });
  });

  const distDir = path.resolve(__dirname, 'dist');
  const hasBuiltDist = fs.existsSync(path.join(distDir, 'index.html'));
  const useStaticProd =
    process.env.NODE_ENV === 'production' ||
    (process.env.NODE_ENV !== 'development' && hasBuiltDist);

  if (!useStaticProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
