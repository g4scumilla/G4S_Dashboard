export async function GET(): Promise<Response> {
  const hasWorkersAiRest = Boolean(
    (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim() &&
      (process.env.CLOUDFLARE_API_TOKEN || '').trim()
  );
  return Response.json({
    ok: true,
    runtime: 'vercel-nodejs',
    hasWorkersAiRest,
    hasCustomNidKey: Boolean((process.env.NID_GEMINI_API_KEY || '').trim()),
    hasDefaultKey: Boolean((process.env.GEMINI_API_KEY || '').trim())
  });
}
