export async function onRequest(context) {
  const { request, params } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  const url = new URL(request.url);
  const path = Array.isArray(params.path)
    ? params.path.map(encodeURIComponent).join('/')
    : '';
  const target = `https://api.supadata.ai/v1/${path}${url.search}`;

  const headers = new Headers();
  const apiKey = request.headers.get('x-api-key');
  if (apiKey) headers.set('x-api-key', apiKey);
  headers.set('Accept', 'application/json');

  const res = await fetch(target, {
    method: request.method,
    headers,
  });

  const outHeaders = new Headers();
  const ct = res.headers.get('content-type');
  if (ct) outHeaders.set('content-type', ct);

  return new Response(res.body, {
    status: res.status,
    headers: outHeaders,
  });
}
