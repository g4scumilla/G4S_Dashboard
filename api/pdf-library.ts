import { createHash, timingSafeEqual } from 'node:crypto';

const GITHUB_OWNER = 'g4scumilla';
const GITHUB_REPO = 'PDF-Upload-Library';
const RELEASE_TAG = 'pdf-library-v1';
const RELEASE_API_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/tags/${RELEASE_TAG}`;
const MAX_PDF_BYTES = 4 * 1024 * 1024; // 4 MB (fits safely under Vercel hobby 4.5 MB limit)
const SAFE_PDF_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,115}\.pdf$/i;

interface PdfAssetItem {
  id: number | null;
  name: string;
  size: number;
  updatedAt: string;
  downloadUrl: string;
  builtIn?: boolean;
}

const FALLBACK_PDFS: PdfAssetItem[] = [
  {
    id: null,
    name: 'PF_Inclusion_App_Form.pdf',
    size: 0,
    updatedAt: '',
    downloadUrl: '/api/download-app?doc=pf-inclusion',
    builtIn: true
  },
  {
    id: null,
    name: 'Rank_Down_Form_Updated.pdf',
    size: 0,
    updatedAt: '',
    downloadUrl: '/api/download-app?doc=rank-down',
    builtIn: true
  }
];

function sanitizePdfFilename(raw: unknown): string {
  const base = String(raw || '')
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .pop() || '';
  const cleaned = base
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9._-]/g, '')
    .replace(/\.{2,}/g, '_')
    .replace(/^[._-]+/, '');
  if (!cleaned) return '';
  const withExt = cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
  if (withExt.length > 120) {
    const stem = withExt.slice(0, -4).slice(0, 116);
    return `${stem}.pdf`;
  }
  return SAFE_PDF_FILENAME_RE.test(withExt) ? withExt : '';
}

function isStrictSafeFilename(name: string): boolean {
  if (!SAFE_PDF_FILENAME_RE.test(name)) return false;
  if (name.includes('..') || name.includes('/') || name.includes('\\')) return false;
  return true;
}

function getPdfEnv(): { token: string; passcode: string } {
  const token = String(process.env.GITHUB_PDF_TOKEN || '').trim();
  const passcode = String(process.env.PDF_UPLOAD_PASSCODE || '').trim();
  return { token, passcode };
}

function sha256Digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function verifyUploadPasscode(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = sha256Digest(provided);
  const b = sha256Digest(expected);
  return timingSafeEqual(a, b);
}

function hasPdfMagicHeader(buf: Buffer): boolean {
  if (buf.length < 5) return false;
  return buf.subarray(0, 5).toString('ascii') === '%PDF-';
}

function buildGithubHeaders(token: string, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'g4s-cumilla-dashboard',
    'X-GitHub-Api-Version': '2022-11-28',
    ...extra
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

interface GithubReleaseAsset {
  id: number;
  name: string;
  size?: number;
  updated_at?: string;
}

interface GithubRelease {
  id: number;
  upload_url: string;
  assets?: GithubReleaseAsset[];
}

async function fetchRelease(token: string): Promise<GithubRelease> {
  const resp = await fetch(RELEASE_API_URL, {
    headers: buildGithubHeaders(token)
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    const err = new Error(
      resp.status === 404
        ? `Release "${RELEASE_TAG}" was not found in ${GITHUB_OWNER}/${GITHUB_REPO}.`
        : resp.status === 401 || resp.status === 403
          ? 'GitHub token is invalid or missing Contents write permission.'
          : `GitHub API error (${resp.status}). ${errText.slice(0, 120)}`
    ) as Error & { status?: number };
    err.status = resp.status >= 400 && resp.status < 600 ? resp.status : 502;
    throw err;
  }
  return (await resp.json()) as GithubRelease;
}

function mapReleaseAssets(release: GithubRelease): PdfAssetItem[] {
  const assets = Array.isArray(release.assets) ? release.assets : [];
  return assets
    .filter((a) => a && typeof a.name === 'string' && isStrictSafeFilename(a.name))
    .map((a) => ({
      id: a.id,
      name: a.name,
      size: Number(a.size || 0),
      updatedAt: String(a.updated_at || ''),
      downloadUrl: `/api/download-app?file=${encodeURIComponent(a.name)}`,
      builtIn: a.name === 'PF_Inclusion_App_Form.pdf' || a.name === 'Rank_Down_Form_Updated.pdf'
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function jsonNoStore(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

function requireWriteAuth(request: Request): { ok: true; token: string } | { ok: false; response: Response } {
  const { token, passcode } = getPdfEnv();
  if (!token) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          ok: false,
          code: 'TOKEN_MISSING',
          error: 'GITHUB_PDF_TOKEN is not configured on the server yet.'
        },
        503
      )
    };
  }
  if (!passcode) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          ok: false,
          code: 'PASSCODE_MISSING',
          error: 'PDF_UPLOAD_PASSCODE is not configured on the server yet.'
        },
        503
      )
    };
  }
  const provided = String(request.headers.get('x-upload-key') || '').trim();
  if (!verifyUploadPasscode(provided, passcode)) {
    return {
      ok: false,
      response: jsonNoStore(
        {
          ok: false,
          code: 'UNAUTHORIZED',
          error: 'Invalid or missing Upload Passcode.'
        },
        401
      )
    };
  }
  return { ok: true, token };
}

export async function GET(): Promise<Response> {
  const { token, passcode } = getPdfEnv();
  const uploadConfigured = Boolean(token);
  const authConfigured = Boolean(passcode);

  try {
    const release = await fetchRelease(token);
    const items = mapReleaseAssets(release);
    return Response.json(
      {
        ok: true,
        source: 'github',
        repo: `${GITHUB_OWNER}/${GITHUB_REPO}`,
        tag: RELEASE_TAG,
        maxBytes: MAX_PDF_BYTES,
        uploadConfigured,
        authConfigured,
        files: items.length > 0 ? items : FALLBACK_PDFS
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'public, max-age=120, s-maxage=300',
          'X-Content-Type-Options': 'nosniff'
        }
      }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Could not fetch PDF list from GitHub.';
    return Response.json(
      {
        ok: true,
        source: 'fallback',
        warning: msg,
        repo: `${GITHUB_OWNER}/${GITHUB_REPO}`,
        tag: RELEASE_TAG,
        maxBytes: MAX_PDF_BYTES,
        uploadConfigured,
        authConfigured,
        files: FALLBACK_PDFS
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        }
      }
    );
  }
}

export async function POST(request: Request): Promise<Response> {
  const auth = requireWriteAuth(request);
  if (!auth.ok) return auth.response;

  let body: { filename?: unknown; dataBase64?: unknown; replace?: unknown };
  try {
    body = (await request.json()) as { filename?: unknown; dataBase64?: unknown; replace?: unknown };
  } catch {
    return jsonNoStore({ ok: false, error: 'Invalid JSON request body.' }, 400);
  }

  const filename = sanitizePdfFilename(body?.filename);
  if (!filename || !isStrictSafeFilename(filename)) {
    return jsonNoStore(
      { ok: false, error: 'Please use a valid .pdf filename (letters, numbers, dash, underscore).' },
      400
    );
  }

  const rawB64 = String(body?.dataBase64 || '').trim();
  const strippedB64 = rawB64
    .replace(/^data:[^;,]+;base64,/i, '')
    .replace(/\s+/g, '');
  if (!strippedB64 || !/^[A-Za-z0-9+/=]+$/.test(strippedB64)) {
    return jsonNoStore({ ok: false, error: 'Invalid PDF file data.' }, 400);
  }

  const approxBytes = Math.floor((strippedB64.length * 3) / 4);
  if (approxBytes > MAX_PDF_BYTES + 1024) {
    return jsonNoStore({ ok: false, error: 'PDF must be 4 MB or smaller.' }, 413);
  }

  const fileBuffer = Buffer.from(strippedB64, 'base64');
  if (fileBuffer.length === 0) {
    return jsonNoStore({ ok: false, error: 'PDF file is empty.' }, 400);
  }
  if (fileBuffer.length > MAX_PDF_BYTES) {
    return jsonNoStore({ ok: false, error: 'PDF must be 4 MB or smaller.' }, 413);
  }
  if (!hasPdfMagicHeader(fileBuffer)) {
    return jsonNoStore({ ok: false, error: 'Only real PDF files (%PDF-) are allowed.' }, 400);
  }

  const replace = Boolean(body?.replace);

  try {
    const release = await fetchRelease(auth.token);
    const existing = (release.assets || []).find(
      (a) => a && typeof a.name === 'string' && a.name.toLowerCase() === filename.toLowerCase()
    );

    if (existing) {
      if (!replace) {
        return jsonNoStore(
          {
            ok: false,
            code: 'ALREADY_EXISTS',
            error: `"${existing.name}" already exists. Enable "Replace if same filename exists" to overwrite it.`
          },
          409
        );
      }
      const delResp = await fetch(
        `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/assets/${encodeURIComponent(String(existing.id))}`,
        {
          method: 'DELETE',
          headers: buildGithubHeaders(auth.token)
        }
      );
      if (!delResp.ok && delResp.status !== 404) {
        return jsonNoStore(
          { ok: false, error: `Could not replace existing file (${delResp.status}).` },
          502
        );
      }
    }

    const baseUploadUrl = String(release.upload_url || '').replace(/\{.*$/, '');
    if (!baseUploadUrl.startsWith('https://uploads.github.com/')) {
      return jsonNoStore({ ok: false, error: 'Unexpected GitHub upload endpoint.' }, 502);
    }

    const uploadResp = await fetch(`${baseUploadUrl}?name=${encodeURIComponent(filename)}`, {
      method: 'POST',
      headers: buildGithubHeaders(auth.token, {
        'Content-Type': 'application/pdf',
        'Content-Length': String(fileBuffer.length)
      }),
      body: new Uint8Array(fileBuffer)
    });

    if (!uploadResp.ok) {
      const detail = await uploadResp.text().catch(() => '');
      return jsonNoStore(
        {
          ok: false,
          error:
            uploadResp.status === 401 || uploadResp.status === 403
              ? 'GitHub token lacks write permission to Contents for this repository.'
              : `GitHub upload failed (${uploadResp.status}). ${detail.slice(0, 120)}`
        },
        uploadResp.status >= 400 && uploadResp.status < 600 ? uploadResp.status : 502
      );
    }

    const uploaded = (await uploadResp.json()) as GithubReleaseAsset;
    return jsonNoStore(
      {
        ok: true,
        file: {
          id: uploaded.id,
          name: uploaded.name || filename,
          size: Number(uploaded.size || fileBuffer.length),
          updatedAt: String(uploaded.updated_at || new Date().toISOString()),
          downloadUrl: `/api/download-app?file=${encodeURIComponent(uploaded.name || filename)}`
        },
        message: existing ? `Replaced "${filename}".` : `Uploaded "${filename}".`
      },
      200
    );
  } catch (err) {
    const status = (err as { status?: number })?.status || 502;
    const msg = err instanceof Error ? err.message : 'Upload failed.';
    return jsonNoStore({ ok: false, error: msg }, status);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const auth = requireWriteAuth(request);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  let targetName = (url.searchParams.get('name') || '').trim();
  let targetId = Number(url.searchParams.get('id') || 0);

  if (!targetName && !targetId) {
    try {
      const body = (await request.json()) as { name?: unknown; id?: unknown };
      targetName = String(body?.name || '').trim();
      targetId = Number(body?.id || 0);
    } catch {
      // Ignore empty body
    }
  }

  if (targetName && !isStrictSafeFilename(targetName)) {
    return jsonNoStore({ ok: false, error: 'Invalid PDF filename.' }, 400);
  }

  try {
    const release = await fetchRelease(auth.token);
    const asset = (release.assets || []).find((a) => {
      if (!a || !isStrictSafeFilename(a.name)) return false;
      if (targetId > 0 && a.id === targetId) return true;
      if (targetName && a.name.toLowerCase() === targetName.toLowerCase()) return true;
      return false;
    });

    if (!asset) {
      return jsonNoStore({ ok: false, error: 'PDF file not found in release.' }, 404);
    }

    const delResp = await fetch(
      `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/assets/${encodeURIComponent(String(asset.id))}`,
      {
        method: 'DELETE',
        headers: buildGithubHeaders(auth.token)
      }
    );

    if (!delResp.ok && delResp.status !== 404) {
      return jsonNoStore({ ok: false, error: `Delete failed (${delResp.status}).` }, 502);
    }

    return jsonNoStore({
      ok: true,
      removedName: asset.name,
      removedId: asset.id,
      message: `Deleted "${asset.name}".`
    });
  } catch (err) {
    const status = (err as { status?: number })?.status || 502;
    const msg = err instanceof Error ? err.message : 'Delete failed.';
    return jsonNoStore({ ok: false, error: msg }, status);
  }
}
