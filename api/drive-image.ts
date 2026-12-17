export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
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
      const arrayBuf = await upstream.arrayBuffer();
      if (!arrayBuf || arrayBuf.byteLength === 0 || arrayBuf.byteLength > 6 * 1024 * 1024) continue;

      return new Response(arrayBuf, {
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
