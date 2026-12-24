function formatNominatimName(data: Record<string, unknown> | null): string {
  if (!data || typeof data !== 'object') return '';
  const addr = (data.address && typeof data.address === 'object' ? data.address : {}) as Record<
    string,
    unknown
  >;
  const pick = (...vals: unknown[]) => {
    for (const v of vals) {
      const s = String(v || '').trim();
      if (s) return s;
    }
    return '';
  };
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
  if (primary && secondary && primary.toLowerCase() !== secondary.toLowerCase()) {
    return `${primary}, ${secondary}`;
  }
  if (primary) return primary;
  if (secondary) return secondary;
  if (typeof data.display_name === 'string' && data.display_name.trim()) {
    return data.display_name
      .split(',')
      .slice(0, 2)
      .map((s) => s.trim())
      .filter(Boolean)
      .join(', ');
  }
  return '';
}

function formatBigDataCloudName(data: Record<string, unknown> | null): string {
  if (!data || typeof data !== 'object') return '';
  const pick = (...vals: unknown[]) => {
    for (const v of vals) {
      const s = String(v || '').trim();
      if (s) return s;
    }
    return '';
  };
  const locality = pick(data.locality);
  const city = pick(data.city, data.principalSubdivision);
  if (locality && city && locality.toLowerCase() !== city.toLowerCase()) {
    return `${locality}, ${city}`;
  }
  return locality || city;
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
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

  const cacheHeaders = {
    'Cache-Control': 'public, max-age=86400, s-maxage=86400'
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
      const nomJson = (await nomResp.json().catch(() => null)) as Record<string, unknown> | null;
      const placeName = formatNominatimName(nomJson);
      if (placeName) {
        return Response.json({ ok: true, placeName, provider: 'nominatim' }, { headers: cacheHeaders });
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
      const bdcJson = (await bdcResp.json().catch(() => null)) as Record<string, unknown> | null;
      const placeName = formatBigDataCloudName(bdcJson);
      if (placeName) {
        return Response.json({ ok: true, placeName, provider: 'bigdatacloud' }, { headers: cacheHeaders });
      }
    }
  } catch {
    // Handled below
  }

  return Response.json({ ok: false, placeName: '' }, { status: 502 });
}
