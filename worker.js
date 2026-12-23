// 공통 진입 라우터 (wrangler.jsonc의 main)
import economicWorker from "./worker-economic.js";
import englishWorker from "./worker-english.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/sd/")) {
      return englishWorker.fetch(request, env, ctx);
    }

    return economicWorker.fetch(request, env, ctx);
  },
};
