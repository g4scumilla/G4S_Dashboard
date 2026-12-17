export async function GET(): Promise<Response> {
  return Response.json({
    ok: true,
    runtime: 'vercel-nodejs',
    hasCustomNidKey: Boolean((process.env.NID_GEMINI_API_KEY || '').trim()),
    hasDefaultKey: Boolean((process.env.GEMINI_API_KEY || '').trim())
  });
}
