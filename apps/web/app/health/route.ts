/** Railway's health check (railway.toml healthcheckPath applies to the website too). */
export const dynamic = 'force-static';

export function GET() {
  return new Response('ok', { headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' } });
}
