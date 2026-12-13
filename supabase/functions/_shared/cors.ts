const ALLOWED_ORIGINS = [
  Deno.env.get('PUBLIC_SITE_URL'),
  'http://localhost:5173',
].filter(Boolean) as string[];

export function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  const isVercelPreview = /^https:\/\/[a-zA-Z0-9-]+\.vercel\.app$/.test(origin);
  const allowOrigin =
    ALLOWED_ORIGINS.includes(origin) || isVercelPreview
      ? origin
      : (ALLOWED_ORIGINS[0] ?? 'https://turnos.novaproc.com');
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
}

export function handleCorsPreflightRequest(req: Request): Response | null {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }
  return null;
}
