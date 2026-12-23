// 영어(Supadata) 자막·크레딧 API 프록시 (/sd/* -> https://api.supadata.ai/v1/*)
export default {
  async fetch(request) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204 });
    }

    const url = new URL(request.url);
    const target = "https://api.supadata.ai/v1/" + url.pathname.slice(4) + url.search;

    const headers = new Headers();
    const apiKey = request.headers.get("x-api-key");
    if (apiKey) headers.set("x-api-key", apiKey);
    headers.set("accept", "application/json");

    try {
      const res = await fetch(target, {
        method: request.method,
        headers,
      });

      const outHeaders = new Headers();
      const ct = res.headers.get("content-type");
      if (ct) outHeaders.set("content-type", ct);
      outHeaders.set("cache-control", "no-store");

      return new Response(res.body, {
        status: res.status,
        headers: outHeaders,
      });
    } catch (err) {
      return new Response(
        JSON.stringify({ error: err.message || "Supadata 프록시 요청 실패" }),
        {
          status: 502,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "no-store",
          },
        }
      );
    }
  },
};
