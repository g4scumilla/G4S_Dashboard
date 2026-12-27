const DOWNLOAD_TARGETS: Record<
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

const PDF_RELEASE_BASE =
  'https://github.com/g4scumilla/PDF-Upload-Library/releases/download/pdf-library-v1/';
const SAFE_PDF_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,115}\.pdf$/i;

function isSafePdfFilename(name: string): boolean {
  if (!SAFE_PDF_FILENAME_RE.test(name)) return false;
  if (name.includes('..') || name.includes('/') || name.includes('\\')) return false;
  return true;
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const rawFile = (url.searchParams.get('file') || '').trim();

  let target: { url: string; filename: string; contentType: string; cacheControl: string } | undefined;

  if (rawFile) {
    if (!isSafePdfFilename(rawFile)) {
      return Response.json({ ok: false, error: 'Invalid PDF filename.' }, { status: 400 });
    }
    target = {
      url: `${PDF_RELEASE_BASE}${encodeURIComponent(rawFile)}`,
      filename: rawFile,
      contentType: 'application/pdf',
      cacheControl: 'public, max-age=300, must-revalidate'
    };
  } else {
    const docKey = (url.searchParams.get('doc') || 'apk').trim().toLowerCase();
    target = DOWNLOAD_TARGETS[docKey];
  }

  if (!target) {
    return Response.json({ ok: false, error: 'Unknown download resource.' }, { status: 404 });
  }

  try {
    const upstream = await fetch(target.url, {
      redirect: 'follow',
      headers: {
        'User-Agent': 'g4s-cumilla-dashboard'
      }
    });

    if (!upstream.ok || !upstream.body) {
      return Response.json(
        { ok: false, error: 'Download is temporarily unavailable.' },
        { status: upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502 }
      );
    }

    const wantsInline =
      target.contentType === 'application/pdf' && url.searchParams.get('inline') === '1';
    const headers = new Headers();
    headers.set('Content-Type', target.contentType);
    headers.set(
      'Content-Disposition',
      `${wantsInline ? 'inline' : 'attachment'}; filename="${target.filename}"`
    );
    headers.set('Cache-Control', target.cacheControl);
    headers.set('X-Content-Type-Options', 'nosniff');

    const contentLength = upstream.headers.get('content-length');
    if (contentLength) {
      headers.set('Content-Length', contentLength);
    }

    return new Response(upstream.body, {
      status: 200,
      headers
    });
  } catch {
    return Response.json(
      { ok: false, error: 'Could not reach download server.' },
      { status: 502 }
    );
  }
}
