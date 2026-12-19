// 파일 경로: worker.js (저장소 최상위)
// 두 번째 사진의 전체 Netlify 도메인으로 교체하세요 (끝에 / 없이)
const NETLIFY_ORIGIN = "https://여기에_전체주소_입력-eqa4.netlify.app";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 원본 React 대시보드가 호출하는 /invest/* 요청을 기존 백엔드로 그대로 전달
    if (url.pathname.startsWith("/invest/")) {
      const targetUrl = `${NETLIFY_ORIGIN}${url.pathname}${url.search}`;
      const init = {
        method: request.method,
        headers: { Accept: "application/json" },
        redirect: "follow",
      };

      if (request.method !== "GET" && request.method !== "HEAD") {
        init.body = request.body;
        const ct = request.headers.get("Content-Type");
        if (ct) init.headers["Content-Type"] = ct;
      }

      const res = await fetch(targetUrl, init);
      const headers = new Headers();
      headers.set(
        "Content-Type",
        res.headers.get("Content-Type") || "application/json; charset=utf-8"
      );
      headers.set("Cache-Control", res.headers.get("Cache-Control") || "public, max-age=300");

      return new Response(res.body, {
        status: res.status,
        headers,
      });
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not Found", { status: 404 });
  },
};
