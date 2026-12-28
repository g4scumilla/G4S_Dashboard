import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import type { ReadableStream as NodeReadableStream } from 'stream/web';
import { fileURLToPath } from 'url';
import {
  GET as pdfLibraryGet,
  POST as pdfLibraryPost,
  DELETE as pdfLibraryDelete
} from './api/pdf-library.ts';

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
        return res.status(503).json({
          ok: false,
          error: 'Workers AI is not available in this server runtime. Please use the Workers AI deployment or enter NID details manually.'
        });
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
      const friendlyMessage =
        statusCode === 400
          ? 'Could not read that image. Please take a clearer photo and try again.'
          : rawMessage;

      console.error('NID scan error:', err);
      const safeHttpStatus = statusCode >= 400 && statusCode < 600 ? statusCode : 500;
      return res.status(safeHttpStatus).json({
        ok: false,
        error: friendlyMessage
      });
    }
  });

  app.post('/api/transliterate-name', async (req, res) => {
    try {
      const sourceName = String(req.body?.name || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      if (!sourceName) {
        return res.status(400).json({ ok: false, error: 'Name is required.' });
      }
      if (!/[a-zA-Z]/.test(sourceName)) {
        return res.json({ ok: true, provider: 'passthrough', banglaName: sourceName });
      }

      const systemPrompt =
        'You transliterate Bangladeshi person names from English/Latin script into natural, standard Bangladeshi Bengali script (বাংলা). ' +
        'Convert "Md."/"Md" -> "মোঃ", "Mst."/"Mst" -> "মোছাঃ", "Sk."/"Sheikh" -> "শেখ". ' +
        'Return ONLY valid JSON: {"banglaName":"..."} with no English words or explanations.';
      const payload = {
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: `Convert this Bangladeshi person name to standard Bengali script: "${sourceName}"` }
        ],
        max_tokens: 80,
        temperature: 0
      };

      const sanitizeOut = (raw: unknown): string => {
        if (!raw) return '';
        let txt = '';
        if (typeof raw === 'object' && !Array.isArray(raw)) {
          const obj = raw as Record<string, unknown>;
          txt = String(obj.banglaName ?? obj.bangla_name ?? obj.name ?? obj.response ?? '');
        } else {
          txt = String(raw);
        }
        txt = txt.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
        try {
          const parsed = JSON.parse(txt) as Record<string, unknown>;
          txt = String(parsed.banglaName ?? parsed.bangla_name ?? parsed.name ?? txt);
        } catch {
          const m = txt.match(/\{[\s\S]*\}/);
          if (m) {
            try {
              const parsed = JSON.parse(m[0]) as Record<string, unknown>;
              txt = String(parsed.banglaName ?? parsed.bangla_name ?? parsed.name ?? txt);
            } catch {
              // keep txt
            }
          }
        }
        const cleaned = txt
          .replace(/^(?:নাম|banglaName|bangla|name)\s*[:ঃ=-]?\s*/iu, '')
          .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, '')
          .replace(/\s+/g, ' ')
          .trim();
        if (!cleaned || !/[\u0980-\u09FF]/.test(cleaned) || /[a-zA-Z]/.test(cleaned)) return '';
        return cleaned;
      };

      const cfAccountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
      const cfApiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
      const rawReq = req as unknown as { raw?: { env?: { AI?: { run: (model: string, input: unknown) => Promise<unknown> } } } };
      const cfAi = rawReq.raw?.env?.AI;
      const models = [
        '@cf/meta/llama-4-scout-17b-16e-instruct',
        '@cf/mistralai/mistral-small-3.1-24b-instruct',
        '@cf/meta/llama-3.1-8b-instruct-fast'
      ];

      if (cfAi && typeof cfAi.run === 'function') {
        for (const model of models) {
          try {
            const out = sanitizeOut(await cfAi.run(model, payload));
            if (out) return res.json({ ok: true, provider: 'cloudflare-workers-ai', banglaName: out });
          } catch {
            // Try next model
          }
        }
      }

      if (cfAccountId && cfApiToken) {
        for (const model of models) {
          try {
            const resp = await fetch(
              `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfAccountId)}/ai/run/${model}`,
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${cfApiToken}`,
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
              }
            );
            const json = (await resp.json().catch(() => null)) as { success?: boolean; result?: unknown } | null;
            if (resp.ok && json && json.success !== false) {
              const out = sanitizeOut(json.result ?? json);
              if (out) return res.json({ ok: true, provider: 'cloudflare-workers-ai-rest', banglaName: out });
            }
          } catch {
            // Try next model
          }
        }
      }

      return res.status(503).json({
        ok: false,
        error: 'Workers AI is not configured in this local runtime.'
      });
    } catch (err: unknown) {
      return res.status(500).json({
        ok: false,
        error: String((err as { message?: string })?.message || 'Failed to convert name.')
      });
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true
    });
  });

  app.get('/api/reverse-geo', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180 ||
      (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)
    ) {
      return res.status(400).json({ ok: false, placeName: '', error: 'Invalid coordinates.' });
    }

    const pick = (...vals: unknown[]) => {
      for (const v of vals) {
        const s = String(v || '').trim();
        if (s) return s;
      }
      return '';
    };

    try {
      const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(
        lat
      )}&lon=${encodeURIComponent(lng)}&zoom=16&accept-language=en`;
      const nomResp = await fetch(nomUrl, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'g4s-cumilla-dashboard/1.0'
        }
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
            res.setHeader('Cache-Control', 'public, max-age=86400');
            return res.json({ ok: true, placeName, provider: 'nominatim' });
          }
        }
      }
    } catch {
      // Fall back to BigDataCloud below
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
            res.setHeader('Cache-Control', 'public, max-age=86400');
            return res.json({ ok: true, placeName, provider: 'bigdatacloud' });
          }
        }
      }
    } catch {
      // Handled below
    }

    return res.status(502).json({ ok: false, placeName: '' });
  });

  app.get('/api/app-version', async (_req, res) => {
    const fallbackApkUrl = 'https://github.com/g4scumilla/G4S_Dashboard/releases/latest/download/app-release.apk';
    const fallbackPageUrl = 'https://github.com/g4scumilla/G4S_Dashboard/releases/latest';
    const headers = {
      Accept: 'application/json',
      'User-Agent': 'g4s-cumilla-pf-portal'
    };

    try {
      const metaResp = await fetch(
        'https://github.com/g4scumilla/G4S_Dashboard/releases/latest/download/app-version.json',
        { headers, redirect: 'follow' }
      );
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
          res.setHeader('Cache-Control', 'no-store, max-age=0');
          return res.json({
            ok: true,
            latestVersionCode: code,
            latestVersionName: name,
            apkUrl: '/api/download-app',
            releasePageUrl: '',
            releaseNotes: String(meta?.releaseNotes || meta?.changelog || ''),
            updatedAt: meta?.updatedAt ? String(meta.updatedAt) : null
          });
        }
      }
    } catch {
      // Fall back to GitHub Releases API below
    }

    try {
      const apiResp = await fetch('https://api.github.com/repos/g4scumilla/G4S_Dashboard/releases/latest', {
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
          apkUrl: '/api/download-app',
          releasePageUrl: '',
          releaseNotes: bodyStr,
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
      apkUrl: '/api/download-app',
      releasePageUrl: '',
      updatedAt: null
    });
  });

  app.get('/api/download-app', async (req, res) => {
    const targets: Record<
      string,
      { url: string; filename: string; contentType: string; cacheControl: string }
    > = {
      apk: {
        url: 'https://github.com/g4scumilla/G4S_Dashboard/releases/latest/download/app-release.apk',
        filename: 'G4S-Cumilla-Dashboard.apk',
        contentType: 'application/vnd.android.package-archive',
        cacheControl: 'public, max-age=300'
      },
      'pf-inclusion': {
        url: 'https://github.com/g4scumilla/PDF-Upload-Library/releases/download/pdf-library-v1/PF_Inclusion_App_Form.pdf',
        filename: 'PF_Inclusion_App_Form.pdf',
        contentType: 'application/pdf',
        cacheControl: 'public, max-age=300, must-revalidate'
      },
      'rank-down': {
        url: 'https://github.com/g4scumilla/PDF-Upload-Library/releases/download/pdf-library-v1/Rank_Down_Form_Updated.pdf',
        filename: 'Rank_Down_Form_Updated.pdf',
        contentType: 'application/pdf',
        cacheControl: 'public, max-age=300, must-revalidate'
      }
    };

    const rawFile = String(req.query.file || '').trim();
    const safePdfRe = /^[A-Za-z0-9][A-Za-z0-9._-]{0,115}\.pdf$/i;
    let target: { url: string; filename: string; contentType: string; cacheControl: string } | undefined;

    if (rawFile) {
      if (!safePdfRe.test(rawFile) || rawFile.includes('..') || rawFile.includes('/') || rawFile.includes('\\')) {
        return res.status(400).json({ ok: false, error: 'Invalid PDF filename.' });
      }
      target = {
        url: `https://github.com/g4scumilla/PDF-Upload-Library/releases/download/pdf-library-v1/${encodeURIComponent(rawFile)}`,
        filename: rawFile,
        contentType: 'application/pdf',
        cacheControl: 'public, max-age=300, must-revalidate'
      };
    } else {
      const docKey = String(req.query.doc || 'apk').trim().toLowerCase();
      target = targets[docKey];
    }

    if (!target) {
      return res.status(404).json({ ok: false, error: 'Unknown download resource.' });
    }

    try {
      const upstream = await fetch(target.url, {
        redirect: 'follow',
        headers: { 'User-Agent': 'g4s-cumilla-dashboard' }
      });
      if (!upstream.ok || !upstream.body) {
        return res
          .status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502)
          .json({ ok: false, error: 'Download is temporarily unavailable.' });
      }
      const wantsInline =
        target.contentType === 'application/pdf' && String(req.query.inline || '') === '1';
      res.setHeader('Content-Type', target.contentType);
      res.setHeader(
        'Content-Disposition',
        `${wantsInline ? 'inline' : 'attachment'}; filename="${target.filename}"`
      );
      res.setHeader('Cache-Control', target.cacheControl);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const contentLength = upstream.headers.get('content-length');
      if (contentLength) {
        res.setHeader('Content-Length', contentLength);
      }
      Readable.fromWeb(upstream.body as unknown as NodeReadableStream).pipe(res);
    } catch {
      return res.status(502).json({ ok: false, error: 'Could not reach download server.' });
    }
  });

  const sendWebResponse = async (webRes: Response, res: express.Response) => {
    res.status(webRes.status);
    webRes.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    const text = await webRes.text();
    res.send(text);
  };

  app.get('/api/pdf-library', async (_req, res) => {
    try {
      const webRes = await pdfLibraryGet();
      await sendWebResponse(webRes, res);
    } catch {
      res.status(502).json({ ok: false, error: 'Could not load PDF library.' });
    }
  });

  app.post('/api/pdf-library', async (req, res) => {
    try {
      const fullUrl = `${req.protocol}://${req.get('host') || 'localhost:3000'}${req.originalUrl}`;
      const headers = new Headers();
      headers.set('content-type', 'application/json');
      const uploadKey = req.get('x-upload-key');
      if (uploadKey) headers.set('x-upload-key', uploadKey);
      const webReq = new Request(fullUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(req.body || {})
      });
      const webRes = await pdfLibraryPost(webReq);
      await sendWebResponse(webRes, res);
    } catch {
      res.status(502).json({ ok: false, error: 'Could not upload PDF.' });
    }
  });

  app.delete('/api/pdf-library', async (req, res) => {
    try {
      const fullUrl = `${req.protocol}://${req.get('host') || 'localhost:3000'}${req.originalUrl}`;
      const headers = new Headers();
      headers.set('content-type', 'application/json');
      const uploadKey = req.get('x-upload-key');
      if (uploadKey) headers.set('x-upload-key', uploadKey);
      const webReq = new Request(fullUrl, {
        method: 'DELETE',
        headers,
        body: req.body && Object.keys(req.body).length > 0 ? JSON.stringify(req.body) : undefined
      });
      const webRes = await pdfLibraryDelete(webReq);
      await sendWebResponse(webRes, res);
    } catch {
      res.status(502).json({ ok: false, error: 'Could not delete PDF.' });
    }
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
    app.use('/api', (_req, res) => {
      res.status(404).json({ ok: false, error: 'API route not found.' });
    });
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(`${path.sep}index.html`) || path.basename(filePath) === 'index.html') {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        }
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
