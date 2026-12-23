// 파일 경로: worker.js (저장소 최상위)
// Cloudflare Workers + Static Assets — FRED 매크로 지표 API (미니차트 + 3주 발표 달력 지원)

const FRED_BASE = "https://api.stlouisfed.org/fred";

const INDICATORS = [
  // 1. 금리·통화정책
  { id: "FEDFUNDS", group: "1", label: "기준금리", unit: "%", mode: "diff", polarity: "down_good", digits: 2, releaseId: 18 },
  { id: "DGS10", group: "1", label: "10Y금리", unit: "%", mode: "diff", polarity: "down_good", digits: 2, releaseId: 18 },
  { id: "T10Y2Y", group: "1", label: "10Y-2Y", unit: "%p", mode: "diff", polarity: "up_good", digits: 2, releaseId: 18 },
  { id: "DFII10", group: "1", label: "실질금리", unit: "%", mode: "diff", polarity: "down_good", digits: 2, releaseId: 18 },
  { id: "SOFR", group: "1", label: "SOFR", unit: "%", mode: "diff", polarity: "down_good", digits: 2, releaseId: 441 },

  // 2. 물가·기대인플레이션
  { id: "CPIAUCSL", group: "2", label: "CPI", unit: "index", mode: "diff", polarity: "down_good", digits: 2, releaseId: 10 },
  { id: "PCEPILFE", group: "2", label: "Core PCE", unit: "index", mode: "diff", polarity: "down_good", digits: 2, releaseId: 54 },
  { id: "T10YIE", group: "2", label: "기대물가", unit: "%", mode: "diff", polarity: "down_good", digits: 2, releaseId: 18 },

  // 3. 성장·생산
  { id: "IPMAN", group: "3", label: "제조업생산", unit: "index", mode: "diff", polarity: "up_good", digits: 2, releaseId: 13 },
  { id: "PCES", group: "3", label: "서비스소비", unit: "$B", mode: "diff", polarity: "up_good", digits: 0, releaseId: 54 },
  { id: "INDPRO", group: "3", label: "산업생산", unit: "index", mode: "diff", polarity: "up_good", digits: 2, releaseId: 13 },
  { id: "RSAFS", group: "3", label: "소매판매", unit: "$M", mode: "diff", polarity: "up_good", digits: 0, releaseId: 9 },

  // 4. 고용
  { id: "UNRATE", group: "4", label: "실업률", unit: "%", mode: "diff", polarity: "down_good", digits: 2, releaseId: 50 },
  { id: "PAYEMS", group: "4", label: "고용", unit: "천명", mode: "diff", polarity: "up_good", digits: 0, releaseId: 50 },
  { id: "ICSA", group: "4", label: "실업청구", unit: "건", mode: "diff", polarity: "down_good", digits: 0, releaseId: 180 },

  // 5. 유동성·달러
  { id: "M2SL", group: "5", label: "M2", unit: "$B", mode: "diff", polarity: "up_good", digits: 1, releaseId: 21 },
  { id: "NET_LIQ", group: "5", label: "순유동성", unit: "$B", mode: "diff", polarity: "up_good", digits: 1, computed: true, releaseId: 20 },
  { id: "DTWEXBGS", group: "5", label: "달러", unit: "index", mode: "diff", polarity: "down_good", digits: 2, releaseId: 17 },

  // 6. 신용·금융여건
  { id: "BAMLH0A0HYM2", group: "6", label: "HY스프레드", unit: "%", mode: "diff", polarity: "down_good", digits: 2, releaseId: 205 },
  { id: "DRTSCILM", group: "6", label: "SLOOS", unit: "%", mode: "diff", polarity: "down_good", digits: 2, releaseId: 124 },
  { id: "NFCI", group: "6", label: "NFCI", unit: "index", mode: "diff", polarity: "down_good", digits: 2, releaseId: 212 },
  { id: "CSUSHPINSA", group: "6", label: "주택가격", unit: "index", mode: "diff", polarity: "up_good", digits: 2, releaseId: 199 },

  // 교차요인
  { id: "GVZCLS", group: "cross", label: "금변동성", unit: "index", mode: "diff", polarity: "down_good", digits: 2, releaseId: 209 },
  { id: "PCOPPUSDM", group: "cross", label: "구리", unit: "$/MT", mode: "diff", polarity: "up_good", digits: 1, releaseId: 322 },
  { id: "DCOILWTICO", group: "cross", label: "WTI", unit: "$/bbl", mode: "diff", polarity: "down_good", digits: 2, releaseId: 245 },
  { id: "VIXCLS", group: "cross", label: "VIX", unit: "index", mode: "diff", polarity: "down_good", digits: 2, releaseId: 209 },
  { id: "UMCSENT", group: "cross", label: "소비심리", unit: "index", mode: "diff", polarity: "up_good", digits: 2, releaseId: 91 },
];

// 정기 발표 일정만 표시 (매 영업일 갱신되는 H.15 등은 제외)
const MAJOR_RELEASES = {
  10: { name: "CPI", time: "22:30", impact: "high", indicatorIds: ["CPIAUCSL"] },
  50: { name: "고용", time: "22:30", impact: "high", indicatorIds: ["UNRATE", "PAYEMS"] },
  54: { name: "Core PCE", time: "22:30", impact: "high", indicatorIds: ["PCEPILFE", "PCES"] },
  53: { name: "GDP", time: "22:30", impact: "high", indicatorIds: [] },
  9: { name: "소매판매", time: "22:30", impact: "high", indicatorIds: ["RSAFS"] },
  13: { name: "산업생산", time: "23:15", impact: "medium", indicatorIds: ["INDPRO", "IPMAN"] },
  20: { name: "순유동성", time: "06:30", impact: "medium", indicatorIds: ["NET_LIQ"] },
  21: { name: "M2", time: "06:15", impact: "medium", indicatorIds: ["M2SL"] },
  91: { name: "소비심리", time: "00:00", impact: "medium", indicatorIds: ["UMCSENT"] },
  124: { name: "SLOOS", time: "", impact: "medium", indicatorIds: ["DRTSCILM"] },
  180: { name: "실업청구", time: "22:30", impact: "medium", indicatorIds: ["ICSA"] },
  199: { name: "주택가격", time: "23:00", impact: "low", indicatorIds: ["CSUSHPINSA"] },
  212: { name: "NFCI", time: "23:30", impact: "low", indicatorIds: ["NFCI"] },
  322: { name: "구리", time: "", impact: "low", indicatorIds: ["PCOPPUSDM"] },
};

function jsonResponse(data, status = 200, cacheSec = 900) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control":
        status === 200 && cacheSec > 0
          ? `public, max-age=${cacheSec}, s-maxage=${cacheSec * 2}`
          : "no-store",
    },
  });
}

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

function daysAgo(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return isoDate(d);
}

async function fetchFredObservations(seriesId, apiKey, startDate, limit = 500, bypassCache = false) {
  const url = `${FRED_BASE}/series/observations?series_id=${encodeURIComponent(seriesId)}&api_key=${encodeURIComponent(apiKey)}&file_type=json&observation_start=${startDate}&sort_order=desc&limit=${limit}`;
  const res = await fetch(
    url,
    bypassCache ? { cache: "no-store" } : { cf: { cacheTtl: 1800, cacheEverything: true } }
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`FRED ${seriesId} HTTP ${res.status}: ${text.slice(0, 120)}`);
  }
  const json = await res.json();
  return (json.observations || [])
    .filter((o) => o.value !== "." && o.value !== "" && !Number.isNaN(Number(o.value)))
    .map((o) => ({ date: o.date, value: Number(o.value) }));
}

function findClosestByDays(obsDesc, latestDateStr, targetDays) {
  if (!obsDesc.length) return null;
  const targetMs = new Date(latestDateStr + "T00:00:00Z").getTime() - targetDays * 86400000;
  let best = null;
  let bestDiff = Infinity;
  for (const item of obsDesc) {
    const ms = new Date(item.date + "T00:00:00Z").getTime();
    const diff = Math.abs(ms - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = item;
    }
  }
  if (!best || bestDiff > 65 * 86400000 || best.date === latestDateStr) return null;
  return best;
}

function buildSparkline(obsDesc, maxPoints = 48) {
  if (!obsDesc.length) return [];
  const latestMs = new Date(obsDesc[0].date + "T00:00:00Z").getTime();
  const cutoffMs = latestMs - 370 * 86400000;
  let recent = obsDesc.filter((o) => new Date(o.date + "T00:00:00Z").getTime() >= cutoffMs);
  if (recent.length < 4) recent = obsDesc.slice(0, Math.min(obsDesc.length, 24));
  const asc = [...recent].reverse();
  if (asc.length <= maxPoints) return asc.map((x) => x.value);

  const sampled = [];
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.round((i * (asc.length - 1)) / (maxPoints - 1));
    sampled.push(asc[idx].value);
  }
  return sampled;
}

function computeSignal(qDelta, latestVal, polarity) {
  if (qDelta == null || Number.isNaN(qDelta)) return "neutral";
  const base = Math.abs(latestVal || 0);
  const rel = base > 0 ? Math.abs(qDelta) / base : Math.abs(qDelta);
  if (Math.abs(qDelta) < 0.005 || (base >= 10 && rel < 0.001)) return "neutral";
  const isUp = qDelta > 0;
  if (polarity === "up_good") return isUp ? "good" : "bad";
  return isUp ? "bad" : "good";
}

function buildNetLiquiditySeries(walclDesc, tgaDesc, rrpDesc) {
  if (!walclDesc.length) return [];
  const findNearestOnOrBefore = (descList, dateStr) => {
    for (const item of descList) {
      if (item.date <= dateStr) return item.value;
    }
    return descList.length ? descList[descList.length - 1].value : 0;
  };
  return walclDesc.map((w) => {
    const tga = findNearestOnOrBefore(tgaDesc, w.date);
    const rrp = findNearestOnOrBefore(rrpDesc, w.date);
    const val = (w.value - tga) / 1000 - rrp;
    return { date: w.date, value: Number(val.toFixed(2)) };
  });
}

async function runBatched(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const current = idx++;
      try {
        results[current] = { ok: true, value: await fn(items[current]) };
      } catch (err) {
        results[current] = { ok: false, error: err.message || String(err) };
      }
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

async function handleSnapshots(apiKey, bypassCache) {
  const startDate = daysAgo(450);
  const regularIds = INDICATORS.filter((i) => !i.computed).map((i) => i.id);
  const allSeriesIds = [...regularIds, "WALCL", "WDTGAL", "RRPONTSYD"];

  const fetched = await runBatched(allSeriesIds, 6, async (sid) => {
    const obs = await fetchFredObservations(sid, apiKey, startDate, 450, bypassCache);
    return { sid, obs };
  });

  const obsMap = new Map();
  let successCount = 0;
  let firstError = null;
  for (const r of fetched) {
    if (r.ok) {
      obsMap.set(r.value.sid, r.value.obs);
      if (r.value.obs.length > 0) successCount++;
    } else if (!firstError) {
      firstError = r.error;
    }
  }

  if (successCount === 0) {
    return jsonResponse(
      { error: firstError || "FRED API에서 데이터를 가져오지 못했습니다. FRED_API_KEY를 확인하세요." },
      502,
      0
    );
  }

  obsMap.set(
    "NET_LIQ",
    buildNetLiquiditySeries(
      obsMap.get("WALCL") || [],
      obsMap.get("WDTGAL") || [],
      obsMap.get("RRPONTSYD") || []
    )
  );

  const items = INDICATORS.map((meta) => {
    const obs = obsMap.get(meta.id) || [];
    const latest = obs[0] || null;
    const prevQ = latest ? findClosestByDays(obs, latest.date, 90) : null;
    const prevY = latest ? findClosestByDays(obs, latest.date, 365) : null;
    const qDelta = latest && prevQ ? latest.value - prevQ.value : null;
    const yDelta = latest && prevY ? latest.value - prevY.value : null;
    const signal = computeSignal(qDelta, latest ? latest.value : null, meta.polarity);

    return {
      id: meta.id,
      group: meta.group,
      label: meta.label,
      unit: meta.unit,
      digits: meta.digits,
      releaseId: meta.releaseId,
      computed: !!meta.computed,
      value: latest ? latest.value : null,
      date: latest ? latest.date : null,
      qDelta: qDelta != null ? Number(qDelta.toFixed(2)) : null,
      yDelta: yDelta != null ? Number(yDelta.toFixed(2)) : null,
      signal,
      spark: buildSparkline(obs, 48),
    };
  });

  const goodCount = items.filter((x) => x.signal === "good").length;
  const badCount = items.filter((x) => x.signal === "bad").length;

  return jsonResponse(
    {
      updatedAt: new Date().toISOString(),
      summary: { good: goodCount, bad: badCount, neutral: items.length - goodCount - badCount },
      items,
    },
    200,
    bypassCache ? 0 : 900
  );
}

async function handleHistory(url, apiKey) {
  const id = (url.searchParams.get("id") || "").trim().toUpperCase();
  const years = Math.min(Math.max(Number(url.searchParams.get("years") || 3), 1), 10);
  const meta = INDICATORS.find((x) => x.id === id);
  if (!meta) return jsonResponse({ error: "알 수 없는 지표 ID입니다." }, 400, 0);

  const startDate = daysAgo(Math.round(years * 365 + 15));
  let obsDesc = [];

  if (meta.id === "NET_LIQ") {
    const [walcl, tga, rrp] = await Promise.all([
      fetchFredObservations("WALCL", apiKey, startDate, 600),
      fetchFredObservations("WDTGAL", apiKey, startDate, 600),
      fetchFredObservations("RRPONTSYD", apiKey, startDate, 1200),
    ]);
    obsDesc = buildNetLiquiditySeries(walcl, tga, rrp);
  } else {
    obsDesc = await fetchFredObservations(meta.id, apiKey, startDate, 1500);
  }

  return jsonResponse(
    {
      id: meta.id,
      label: meta.label,
      unit: meta.unit,
      digits: meta.digits,
      seriesUrl: meta.computed
        ? "https://fred.stlouisfed.org/series/WALCL"
        : `https://fred.stlouisfed.org/series/${meta.id}`,
      formulaNote: meta.computed
        ? "계산식: (연준 총자산 WALCL − 재무부 TGA WDTGAL) ÷ 1000 − 역레포 RRPONTSYD"
        : null,
      points: [...obsDesc].reverse(),
    },
    200,
    1800
  );
}

async function handleReleaseDates(url, apiKey) {
  const start = url.searchParams.get("start") || daysAgo(7);
  const end = url.searchParams.get("end") || daysAgo(-14);

  const fredUrl = `${FRED_BASE}/releases/dates?api_key=${encodeURIComponent(apiKey)}&file_type=json&realtime_start=${encodeURIComponent(start)}&realtime_end=${encodeURIComponent(end)}&include_release_dates_with_no_data=true&sort_order=asc&limit=500`;
  const res = await fetch(fredUrl, { cf: { cacheTtl: 1800, cacheEverything: true } });
  if (!res.ok) {
    return jsonResponse({ error: `FRED 발표 일정 조회 실패 (HTTP ${res.status})` }, 502, 0);
  }
  const json = await res.json();
  const raw = json.release_dates || [];

  const seen = new Set();
  const events = [];
  for (const r of raw) {
    const info = MAJOR_RELEASES[r.release_id];
    if (!info) continue;
    const key = `${r.date}_${r.release_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    events.push({
      releaseId: r.release_id,
      date: r.date,
      name: info.name,
      time: info.time,
      impact: info.impact,
      indicatorIds: info.indicatorIds,
    });
  }

  events.sort((a, b) => a.date.localeCompare(b.date) || (a.impact === "high" ? -1 : 1));
  return jsonResponse({ start, end, events }, 200, 1800);
}

async function handleInvest(request, env, url) {
  const apiKey = env.FRED_API_KEY;
  if (!apiKey) {
    return jsonResponse(
      { error: "Cloudflare Worker Settings → Variables and Secrets에 FRED_API_KEY를 등록해 주세요." },
      500,
      0
    );
  }

  const route = url.pathname.replace(/^\/invest\/+/, "").replace(/\/+$/, "");
  const bypassCache = url.searchParams.get("refresh") === "1";

  try {
    if (route === "indicator-snapshots") return await handleSnapshots(apiKey, bypassCache);
    if (route === "indicator-history") return await handleHistory(url, apiKey);
    if (route === "release-dates") return await handleReleaseDates(url, apiKey);
    return jsonResponse({ error: `지원하지 않는 경로입니다: /invest/${route}` }, 404, 0);
  } catch (err) {
    return jsonResponse({ error: err.message || "서버 처리 중 오류가 발생했습니다." }, 500, 0);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/invest/")) {
      return handleInvest(request, env, url);
    }
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not Found", { status: 404 });
  },
};
