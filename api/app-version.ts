const FALLBACK_APK_URL =
  'https://github.com/g4scumilla/G4S_Dashboard/releases/latest/download/app-release.apk';
const FALLBACK_PAGE_URL = 'https://github.com/g4scumilla/G4S_Dashboard/releases/latest';
const APP_VERSION_JSON_URL =
  'https://github.com/g4scumilla/G4S_Dashboard/releases/latest/download/app-version.json';
const GITHUB_LATEST_RELEASE_URL =
  'https://api.github.com/repos/g4scumilla/G4S_Dashboard/releases/latest';

export async function GET(): Promise<Response> {
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'g4s-cumilla-pf-portal'
  };
  const noCacheHeaders = {
    'Cache-Control': 'no-store, max-age=0'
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
        return Response.json(
          {
            ok: true,
            latestVersionCode: code,
            latestVersionName: name,
            apkUrl: '/api/download-app',
            releasePageUrl: '',
            releaseNotes: String(meta?.releaseNotes || meta?.changelog || ''),
            updatedAt: meta?.updatedAt ? String(meta.updatedAt) : null
          },
          { status: 200, headers: noCacheHeaders }
        );
      }
    }
  } catch {
    // Fall back to GitHub Releases API below
  }

  try {
    const apiResp = await fetch(GITHUB_LATEST_RELEASE_URL, { headers });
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

      return Response.json(
        {
          ok: true,
          latestVersionCode: buildMatch?.[2] ? Number(buildMatch[2]) : 2,
          latestVersionName: buildMatch?.[1] || titleVerMatch?.[1] || '1.0.1',
          apkUrl: '/api/download-app',
          releasePageUrl: '',
          releaseNotes: bodyStr,
          updatedAt: apkAsset?.updated_at || (rel?.published_at ? String(rel.published_at) : null)
        },
        { status: 200, headers: noCacheHeaders }
      );
    }
  } catch {
    // Handled below
  }

  return Response.json(
    {
      ok: false,
      latestVersionCode: null,
      latestVersionName: '',
      apkUrl: '/api/download-app',
      releasePageUrl: '',
      updatedAt: null
    },
    { status: 502, headers: noCacheHeaders }
  );
}
