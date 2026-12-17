export async function GET(): Promise<Response> {
  const hasCfAccountId = Boolean((process.env.CLOUDFLARE_ACCOUNT_ID || '').trim());
  const hasCfApiToken = Boolean((process.env.CLOUDFLARE_API_TOKEN || '').trim());
  return Response.json({
    ok: true,
    runtime: 'vercel-nodejs',
    vercelEnv: process.env.VERCEL_ENV || null,
    hasWorkersAiRest: hasCfAccountId && hasCfApiToken,
    hasCfAccountId,
    hasCfApiToken,
    hasCustomNidKey: Boolean((process.env.NID_GEMINI_API_KEY || '').trim()),
    hasDefaultKey: Boolean((process.env.GEMINI_API_KEY || '').trim())
  });
}
