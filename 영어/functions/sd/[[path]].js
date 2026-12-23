export async function onRequest(context) {
  const splat = (context.params.path || []).map(encodeURIComponent).join('/');
  const url = new URL(context.request.url);
  const target = `https://api.supadata.ai/v1/${splat}${url.search}`;

  const headers = new Headers();
  const apiKey = context.request.headers.get('x-api-key');
  if (apiKey) headers.set('x-api-key', apiKey);
  const ct = context.request.headers.get('content-type');
  if (ct) headers.set('content-type', ct);

  const res = await fetch(target, {
    method: context.request.method,
    headers,
    body: ['GET', 'HEAD'].includes(context.request.method) ? undefined : context.request.body,
  });

  return new Response(res.body, {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') || 'application/json' },
  });
}
