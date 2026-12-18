const $ = (id) => document.getElementById(id);
const { parseTranscript, blockTexts, alignSentences, fmt } = Transcript;
const PREFIX = 'ytsv:';
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models/';
// 앞 모델이 붐비면(503) 다음 모델로 자동 전환
const MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-flash-latest', 'gemini-3.1-flash-lite'];

let record = null;      // { videoId, title, items, updated }
let player = null, ready = false, pending = null;
let active = -1, follow = true, job = 0, touchedAt = 0;
let userScroll = false, lastTop = 0, lockUntil = 0;

const store = {
  get(k) { try { return localStorage.getItem(PREFIX + k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(PREFIX + k, v); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(PREFIX + k); } catch {} },
  videos() {
    try {
      return Object.keys(localStorage).filter((k) => k.startsWith(PREFIX + 'v:'))
        .map((k) => JSON.parse(localStorage.getItem(k))).sort((a, b) => b.updated - a.updated);
    } catch { return []; }
  },
};

let statusHas = false, statusPeek = false;
// 상태칸(크레딧 등): 스크립트가 있으면 맨 위에서 한 번 더 내릴 때만 보이고, 아래로 스크롤하면 숨김
function syncStatus() {
  const hasList = !!(record && record.items && record.items.length);
  $('status').classList.toggle('show', statusHas && (statusPeek || !hasList));
}
function peekStatus(on) { if (statusPeek !== on) { statusPeek = on; syncStatus(); } }
function status(msg) { $('status').textContent = msg || ''; statusHas = !!msg; syncStatus(); }

/* ---------- 영상 ---------- */
function videoIdOf(input) {
  const s = (input || '').trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  const m = s.match(/(?:[?&]v=|youtu\.be\/|shorts\/|embed\/|live\/)([\w-]{11})/);
  return m ? m[1] : null;
}

window.onYouTubeIframeAPIReady = () => { ready = true; if (pending) cue(pending); };

function cue(id) {
  pending = id;
  if (!ready) return;
  if (player) { if (player.cueVideoById) player.cueVideoById(id); return; }
  player = new YT.Player('player', {
    videoId: id,
    host: 'https://www.youtube.com',   // 로그인(프리미엄) 쿠키가 적용되는 주소
    playerVars: { playsinline: 1, rel: 0, hl: 'ko', origin: location.origin },
    events: {
      onReady: () => { if (pending !== id) player.cueVideoById(pending); saveTitle(); },
      onStateChange: saveTitle,
      onError: (e) => status(`영상을 재생할 수 없습니다 (오류 ${e.data}). 퍼가기가 제한된 영상일 수 있습니다.`),
    },
  });
}

function saveTitle() {
  const d = player && player.getVideoData && player.getVideoData();
  if (d && d.title && record && record.videoId === d.video_id) {
    let dirty = false;
    if (record.title !== d.title) { record.title = d.title; dirty = true; }
    if (d.author && !record.channel) { record.channel = { id: '', name: d.author, icon: '' }; dirty = true; }
    const sec = Math.round((player.getDuration && player.getDuration()) || 0);
    if (sec > 0 && !record.duration) { record.duration = sec; if (record.items.length && !dirty) save(); }
    if (dirty && record.items.length) { save(); push(record); }
    if (!record.views && ytKey()) fetchMeta([record.videoId]).then(() => { if (record.items.length) save(); });
  }
}

function open(id) {
  job++;
  status('');
  const saved = store.get('v:' + id);
  record = saved ? JSON.parse(saved) : { videoId: id, title: '', items: [], updated: Date.now() };
  record.items.forEach((i) => { if (i.ko && i.ko.includes('[object Object]')) i.ko = ''; });
  $('url').value = 'https://youtu.be/' + id;
  store.set('last', id);
  cue(id);
  render();
  const rec = record, my = job;
  if (record.items.some((i) => !i.ko)) translate().then(() => push(rec));
  Cloud.get(id).then((remote) => {
    if (my === job && remote && validRecord(remote) && fromCloud(remote)) open(id);
  }).catch(() => {}).finally(() => { if (my === job) offerAuto(id); });
  if (!record.items.length) status('저장된 자막 확인 중…');
}

function save() {
  record.updated = Date.now();
  if (!record.saved) record.saved = record.updated;
  if (!store.set('v:' + record.videoId, JSON.stringify(record))) status('저장 공간이 부족합니다. 저장목록에서 오래된 항목을 지워주세요.');
}

/* ---------- 화면 ---------- */
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function render() {
  const list = $('list');
  list.replaceChildren();
  active = -1;
  if (!record || !record.items.length) {
    list.append(el('div', 'empty', record
      ? "위의 버튼으로 자막을 가져오거나, 'Script입력'에 영어 스크립트를 붙여넣으세요."
      : "① 위에 유튜브 주소를 넣고 '열기'\n② 'Script입력'에 영어 스크립트 붙여넣기"));
    list.firstChild.style.whiteSpace = 'pre-line';
    syncStatus();
    return;
  }
  record.items.forEach((it, i) => {
    if (it.chapter) {
      const c = it.chapter;
      list.append(el('h3', 'chapter', `챕터 ${c.no}: ${c.en}${c.ko ? ` (${c.ko})` : ''}`));
    }
    const row = el('div', 'row'), body = el('div');
    row.id = 'r' + i;
    body.append(el('div', 'en', it.en), el('div', 'ko', it.ko || '…'));
    row.append(el('span', 'time', fmt(it.start)), body);
    row.onclick = () => {
      if (!player || !player.seekTo) return;
      touchedAt = 0;
      player.seekTo(it.start, true);
      player.playVideo();
      highlight(i);
    };
    list.append(row);
  });
  userScroll = false;
  list.scrollTop = 0;
  statusPeek = false;
  syncStatus();
  showHeader(true);
}

function highlight(i) {
  if (i === active) return;
  const old = $('r' + active);
  if (old) old.classList.remove('active');
  active = i;
  const row = $('r' + i);
  if (!row) return;
  row.classList.add('active');
  // 손으로 스크롤 중일 때는 4초 동안 자동 이동을 멈춤
  if (follow && Date.now() - touchedAt > 4000) {
    userScroll = false;   // 자동 이동은 주소창 숨김에 영향 없음
    $('list').scrollTo({ top: row.offsetTop - $('list').clientHeight * 0.25, behavior: 'smooth' });
  }
}

setInterval(() => {
  if (!record || !player || !player.getPlayerState || player.getPlayerState() !== 1) return;
  const t = player.getCurrentTime() + 0.3;
  let found = -1;
  for (let i = 0; i < record.items.length && record.items[i].start <= t; i++) found = i;
  if (found >= 0) highlight(found);
}, 300);

['touchstart', 'touchmove', 'wheel'].forEach((ev) =>
  $('list').addEventListener(ev, () => { touchedAt = Date.now(); userScroll = true; }, { passive: true }));

/* 맨 위에서 한 번 더 아래로 끌면 상태칸 표시, 위로 밀면(아래로 스크롤) 숨김 */
(() => {
  const list = $('list');
  let y0 = 0, atTop = false;
  list.addEventListener('touchstart', (e) => { y0 = e.touches[0].clientY; atTop = list.scrollTop <= 0; }, { passive: true });
  list.addEventListener('touchmove', (e) => {
    const dy = e.touches[0].clientY - y0;
    if (atTop && dy > 24) peekStatus(true);
    else if (dy < -8) peekStatus(false);
  }, { passive: true });
  list.addEventListener('wheel', (e) => {
    if (e.deltaY < 0 && list.scrollTop <= 0) peekStatus(true);
    else if (e.deltaY > 0) peekStatus(false);
  }, { passive: true });
})();

/* ---------- 주소창 숨김/표시, 메뉴 접기 ---------- */
function showHeader(show) {
  const head = document.querySelector('header');
  if (head.classList.contains('hide') !== show) return;
  head.classList.toggle('hide', !show);
  lockUntil = Date.now() + 300;   // 높이 변화로 생기는 스크롤 이벤트는 무시(깜빡임 방지)
}

$('list').addEventListener('scroll', () => {
  const top = $('list').scrollTop;
  if (!userScroll || Date.now() < lockUntil) { lastTop = top; return; }
  const diff = top - lastTop;
  if (Math.abs(diff) < 8 && top > 8) return;
  showHeader(diff < 0 || top <= 8);
  lastTop = top;
}, { passive: true });

function fold(folded) {
  $('bar').classList.toggle('folded', folded);
  $('bFold').textContent = folded ? '‹' : '›';
  $('bFold').setAttribute('aria-expanded', !folded);
  $('bFold').setAttribute('aria-label', folded ? '메뉴 펴기' : '메뉴 접기');
  store.set('fold', folded ? '1' : '0');
}
$('bFold').onclick = () => fold(!$('bar').classList.contains('folded'));

/* ---------- 번역 ---------- */
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchT(url, opt, ms) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { ...opt, signal: c.signal });
    if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
    return await r.json();
  } finally { clearTimeout(t); }
}

async function googleFree(text) {
  const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ko&dt=t&q=' + encodeURIComponent(text);
  const d = await fetchT(url, {}, 15000);
  return (d[0] || []).map((s) => s[0] || '').join('').trim();
}

async function askGemini(prompt, key) {
  const body = JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'ARRAY', items: { type: 'STRING' } } } });
  const last = store.get('model');   // 마지막으로 성공한 모델부터
  const models = MODELS.includes(last) ? [last, ...MODELS.filter((m) => m !== last)] : MODELS;
  let error;
  for (const model of models) {
    for (let tries = 0; tries < 2; tries++) {
      try {
        const d = await fetchT(GEMINI + model + ':generateContent', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-goog-api-key': key }, body,
        }, 45000);
        const out = JSON.parse(d.candidates[0].content.parts.filter((p) => !p.thought).map((p) => p.text || '').join(''));
        store.set('model', model);
        return out;
      } catch (e) {
        error = e;
        if (e.status === 401 || e.status === 403) throw e;          // 키 문제는 재시도 무의미
        if (![500, 502, 503, 504].includes(e.status)) break;          // 그 외는 바로 다음 모델
        if (!tries) await wait(1500);
      }
    }
  }
  throw error;
}

/* AI 응답에서 문장 n개의 번역 문자열만 꺼냄. 형식이 다르면 오류 → 무료 번역으로 대체 */
function toStrings(out, n) {
  let v = out;
  while (v && typeof v === 'object' && !Array.isArray(v) && !('0' in v)) v = Object.values(v).find((x) => x && typeof x === 'object');
  const pick = (x) => {
    if (typeof x === 'string') return x.trim();
    if (!x || typeof x !== 'object') return '';
    const named = x.ko || x.translation || x['번역'];
    return pick(named || Object.values(x).find((y) => typeof y === 'string' && /[가-힣]/.test(y)));
  };
  if (!v || (Array.isArray(v) && v.length !== n)) throw new Error('번역 응답 형식 오류');
  return Array.from({ length: n }, (_, i) => pick(v[i]));
}

async function gemini(texts, context, key) {
  const input = Object.fromEntries(texts.map((t, i) => [i, t]));
  const prompt = [
    '당신은 전문 영한 영상 자막 번역가입니다.',
    '아래 "번역대상" JSON의 각 번호 문장을 자연스러운 한국어로 번역하세요.',
    '음성인식 오류(고유명사 등)는 문맥으로 바로잡아 번역하세요.',
    '문장을 합치거나 생략하지 말고, 번호 순서대로 한국어 번역 문자열만 담은 JSON 배열을 출력하세요.',
    context ? '앞 문맥(번역하지 않음): ' + context : '',
    '번역대상: ' + JSON.stringify(input),
  ].join('\n');
  const out = await askGemini(prompt, key);
  return toStrings(out, texts.length);
}

/* 긴 본문은 문장 시작처럼 보이는 곳에서 약 3000자씩 나눠 보냄 */
function chunks(text, max = 3000) {
  const out = [];
  while (text.length > max) {
    const win = text.slice(0, max);
    let cut = -1;
    for (const m of win.matchAll(/ (?=(?:The|This|That|But|And|So|It|In|We|They|Now) )|[.?!] /g)) cut = m.index + m[0].length;
    if (cut < max / 2) cut = win.lastIndexOf(' ') + 1 || max;
    out.push(text.slice(0, cut).trim());
    text = text.slice(cut);
  }
  if (text.trim()) out.push(text.trim());
  return out;
}

async function aiSplit(texts, key) {
  const result = [];
  let failed = 0;
  for (const text of texts) {
    const all = [];
    for (const part of chunks(text)) {
      let list = null;
      try {
        const out = await askGemini([
          '아래는 온점이 빠진 영어 영상 스크립트입니다. 문법과 의미를 분석해 문장 단위로 나누세요.',
          '단어를 추가·삭제·수정·재배열하지 말고 원문 그대로 순서대로 나누기만 하세요.',
          '문장 문자열의 JSON 배열만 출력하세요.',
          '원문: ' + JSON.stringify(part),
        ].join('\n'), key);
        if (Array.isArray(out) && alignSentences(part, out)) list = out;
      } catch {}
      if (!list) { failed++; list = [part]; all.push(...parseTranscript('0:00 ' + part, false).map((i) => i.en)); }
      else all.push(...list);
    }
    result.push(all);
  }
  return { result, failed };
}

async function translate(target) {
  // target 이 있으면 화면과 무관하게 그 영상만 번역 (일괄 처리용)
  const my = target ? job : ++job, rec = target || record;
  const stale = () => !target && my !== job;
  const say = (m) => { if (!target) status(m); };
  const keep = () => { if (!target) save(); };
  const key = (store.get('key') || '').trim();
  const todo = rec.items.map((it, i) => i).filter((i) => !rec.items[i].ko);
  const chapters = rec.items.filter((i) => i.chapter && !i.chapter.ko).map((i) => i.chapter);
  if (!todo.length && !chapters.length) return;
  let done = 0, note = '';
  const put = (i, ko) => {
    if (!ko) return;
    rec.items[i].ko = ko;
    const row = rec === record && $('r' + i);
    if (row) row.querySelector('.ko').textContent = ko;
  };

  for (const c of chapters) {
    try { c.ko = await googleFree(c.en); } catch {}
    if (stale()) return;
  }
  if (chapters.length && !target) {
    const top = $('list').scrollTop;
    render();
    $('list').scrollTop = top;
  }

  const size = key ? 30 : 4;
  for (let at = 0; at < todo.length; at += size) {
    const ids = todo.slice(at, at + size);
    say(`번역 중… ${done}/${todo.length}${note}${sdLeft ? ' · ' + sdLeft : ''}`);
    let ok = false;
    if (key && !note) {
      try {
        const prev = rec.items.slice(Math.max(0, ids[0] - 3), ids[0]).map((i) => i.en).join(' ');
        const ko = await gemini(ids.map((i) => rec.items[i].en), prev, key);
        if (stale()) return;
        ids.forEach((i, n) => put(i, ko[n]));
        ok = ids.every((i) => rec.items[i].ko);
      } catch (e) {
        note = ` (Gemini 실패: ${e.message} → 무료 번역 사용)`;
      }
    }
    if (!ok) {
      const rest = ids.filter((i) => !rec.items[i].ko);
      for (let n = 0; n < rest.length; n += 4) {
        await Promise.all(rest.slice(n, n + 4).map(async (i) => {
          for (let tries = 0; tries < 2; tries++) {
            try { const ko = await googleFree(rec.items[i].en); if (!stale()) put(i, ko); return; }
            catch { await wait(1200); }
          }
        }));
        if (stale()) return;
        await wait(150);
      }
    }
    if (stale()) return;
    done += ids.length;
    keep();
  }
  keep();
  const missing = rec.items.filter((i) => !i.ko).length;
  say(missing ? `${missing}문장 번역 실패. 영상을 다시 '열기' 하면 이어서 번역합니다.${note}` : note ? '번역 완료' + note : '');
}

/* ---------- 공유 저장소 ---------- */
const validRecord = (v) => v && typeof v === 'object' && /^[\w-]{11}$/.test(v.videoId) && Array.isArray(v.items) &&
  v.items.every((i) => i && typeof i.en === 'string' && Number.isFinite(i.start));

function fromCloud(remote) {
  const local = JSON.parse(store.get('v:' + remote.videoId) || 'null');
  // 아직 못 올린 내 수정본은 보존, 그 외에는 공유본이 바뀌면 받아옴
  if (local && (local.pending || local.cloudAt === remote.updated)) return false;
  store.set('v:' + remote.videoId, JSON.stringify({ ...remote, cloudAt: remote.updated }));
  return true;
}

/* 편집자일 때만 공유 저장소에 올림 */
async function push(rec) {
  if (!Cloud.isEditor() || !rec || !rec.items.length || !store.get('v:' + rec.videoId)) return false;
  try {
    await Cloud.put(rec);
    rec.cloudAt = rec.updated; delete rec.pending;
    store.set('v:' + rec.videoId, JSON.stringify(rec));
    return true;
  } catch (e) {
    rec.pending = true;
    store.set('v:' + rec.videoId, JSON.stringify(rec));
    status('공유 저장 실패: ' + e.message);
    return false;
  }
}

async function sync() {
  try {
    const remote = (await Cloud.list()).filter(validRecord);
    const ids = new Set(remote.map((v) => v.videoId));
    remote.forEach(fromCloud);
    // 공유 저장소에서 삭제된 항목은 이 휴대폰에서도 삭제
    store.videos().filter((v) => v.cloudAt && !v.pending && !ids.has(v.videoId)).forEach((v) => store.del('v:' + v.videoId));
    for (const v of store.videos().filter((x) => x.pending)) await push(v);
    if (record) {
      const fresh = JSON.parse(store.get('v:' + record.videoId) || 'null');
      if (fresh && fresh.items.length && (!record.items.length || fresh.cloudAt !== record.cloudAt)) { job++; record = fresh; render(); }
    }
    if ($('dLib').open) renderLib();
  } catch (e) { console.warn('공유 저장소 연결 실패', e); }
}

/* 편집 암호 확인 (한 번 맞으면 이 휴대폰에서는 다시 묻지 않음) */
function ensureEditor() {
  if (Cloud.isEditor()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const d = $('dPw');
    let ok = false;
    $('pw').value = ''; $('pwMsg').textContent = '';
    $('pwForm').onsubmit = async (e) => {
      e.preventDefault();
      $('pwMsg').textContent = '확인 중…';
      try { await Cloud.login($('pw').value); ok = true; d.close(); }
      catch (err) {
        $('pwMsg').textContent = /PASSWORD|CREDENTIAL|EMAIL/.test(err.message) ? '암호가 맞지 않습니다.'
          : /TOO_MANY/.test(err.message) ? '시도가 너무 많습니다. 잠시 후 다시 해주세요.' : '확인 실패: ' + err.message;
      }
    };
    d.addEventListener('close', () => resolve(ok), { once: true });
    d.showModal();
  });
}

/* ---------- 버튼 ---------- */
$('load').onclick = () => {
  const id = videoIdOf($('url').value);
  if (!id) return status('유튜브 주소를 확인해 주세요.');
  $('url').blur();
  open(id);
};
$('url').onkeydown = (e) => { if (e.key === 'Enter') $('load').click(); };

document.querySelectorAll('[data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });

$('bPaste').onclick = async () => {
  const id = videoIdOf($('url').value);
  if (!id) { showHeader(true); return status('먼저 유튜브 주소를 넣어주세요.'); }
  if (!(await ensureEditor())) return;
  if (!record || record.videoId !== id) open(id);
  $('raw').value = '';
  $('dPaste').showModal();
};
/* 원문 → 문장 목록 (키가 있으면 AI 분리) */
async function analyze(raw, filler) {
  const items = parseTranscript(raw, filler);
  const key = (store.get('key') || '').trim();
  if (!key || !items.length || items.some((i) => i.ko)) return items;
  const { result } = await aiSplit(blockTexts(raw, filler), key);
  return parseTranscript(raw, filler, result);
}

/* 저장해 둔 원문, 없으면(이전 버전 저장분) 저장된 영어 문장으로 원문을 다시 만듦 */
function sourceOf(rec) {
  if (rec.raw && parseTranscript(rec.raw, false).every((i) => !i.ko)) return rec.raw;
  return rec.items.map((it) => (it.chapter ? `챕터 ${it.chapter.no}: ${it.chapter.en}\n` : '') + `${fmt(it.start)} ${it.en}`).join('\n');
}

let busy = false;
async function redoAll(records) {
  if (busy) return status('이미 다시 처리하는 중입니다.');
  busy = true;
  job++;                       // 진행 중인 번역 중단
  let n = 0, fail = 0;
  for (const old of records) {
    status(`다시 분석·번역 중… ${++n}/${records.length} (화면을 닫지 마세요)`);
    try {
      const raw = sourceOf(old);
      const items = await analyze(raw, old.filler !== false);
      if (!items.length) throw new Error('empty');
      const rec = { ...old, items };
      await translate(rec);
      if (!store.get('v:' + rec.videoId)) continue;      // 그사이 삭제한 항목
      rec.updated = Date.now();
      if (!store.set('v:' + rec.videoId, JSON.stringify(rec))) throw new Error('storage');
      if (rec.items.some((i) => !i.ko)) fail++;
      if (!(await push(rec))) fail++;
      if (record && record.videoId === rec.videoId) { job++; record = rec; render(); }
    } catch (e) { console.warn(e); fail++; }
  }
  busy = false;
  status(fail ? `${records.length}개 중 ${fail}개는 일부 실패했습니다. 다시 시도해 주세요.` : `${records.length}개 다시 분석·번역 완료`);
}

$('apply').onclick = async () => {
  const raw = $('raw').value, filler = $('filler').checked;
  let items = parseTranscript(raw, filler);
  if (!items.length) return alert("시간(예: 0:05)이 포함된 스크립트를 붙여넣어 주세요.");
  const my = ++job, rec = record;
  const key = (store.get('key') || '').trim();
  $('dPaste').close();
  // 한글 번역이 이미 있는 정리본은 AI 분리를 하지 않음
  if (key && items.every((i) => !i.ko)) {
    status('AI가 문장을 나누는 중…');
    items = await analyze(raw, filler);
    if (my !== job || rec !== record) return;
  }
  rec.raw = raw;
  rec.filler = filler;
  rec.items = items;
  save();
  status('');
  render();
  await translate();
  if (await push(rec)) { if (record === rec && rec.items.every((i) => i.ko)) status('공유 저장 완료'), setTimeout(() => status(''), 2000); }
};

$('bFollow').onclick = () => {
  follow = !follow;
  touchedAt = 0;
  $('bFollow').setAttribute('aria-pressed', follow);
};

const MODES = [['', '영+한'], ['mode-en', '영어만'], ['mode-ko', '한글만']];
let mode = Number(store.get('mode')) || 0;
function applyMode() { $('list').className = MODES[mode][0]; $('bMode').textContent = MODES[mode][1]; }
$('bMode').onclick = () => { mode = (mode + 1) % 3; store.set('mode', mode); applyMode(); };

let size = Number(store.get('fs')) || 16;
function applySize(step) {
  size = Math.min(24, Math.max(12, size + step));
  document.documentElement.style.setProperty('--fs', size + 'px');
  store.set('fs', size);
}
$('bSmall').onclick = () => applySize(-1);
$('bBig').onclick = () => applySize(1);

const ytKey = () => (store.get('ykey') || '').trim();

/* YouTube Data API: 채널·조회수·업로드일 (50개씩 일괄 조회) */
async function fetchMeta(ids) {
  const key = ytKey();
  if (!key || !ids.length) return 0;
  const api = (path, q) => fetchT(`https://www.googleapis.com/youtube/v3/${path}?key=${encodeURIComponent(key)}&${q}`, {}, 20000);
  const done = [];
  for (let i = 0; i < ids.length; i += 50) {
    const part = ids.slice(i, i + 50);
    const vs = (await api('videos', 'part=snippet,statistics,contentDetails&id=' + part.join(','))).items || [];
    const cids = [...new Set(vs.map((v) => v.snippet.channelId))];
    const icons = {}, subs = {};
    for (let k = 0; k < cids.length; k += 50) {
      const cs = (await api('channels', 'part=snippet,statistics&id=' + cids.slice(k, k + 50).join(','))).items || [];
      cs.forEach((c) => {
        const t = c.snippet.thumbnails, st = c.statistics || {};
        icons[c.id] = (t.default || t.medium || {}).url || '';
        subs[c.id] = st.hiddenSubscriberCount ? -1 : Number(st.subscriberCount || 0);   // -1 = 비공개
      });
    }
    for (const v of vs) {
      const rec = record && record.videoId === v.id ? record : JSON.parse(store.get('v:' + v.id) || 'null');
      if (!rec) continue;
      rec.channel = { id: v.snippet.channelId, name: v.snippet.channelTitle, icon: icons[v.snippet.channelId] || '', subs: subs[v.snippet.channelId] };
      rec.views = Number(v.statistics.viewCount || 0);
      rec.published = v.snippet.publishedAt;
      rec.duration = isoSec(v.contentDetails && v.contentDetails.duration) || rec.duration;
      if (store.get('v:' + v.id)) store.set('v:' + v.id, JSON.stringify(rec));
      done.push(rec);
    }
  }
  return done;
}

/* "PT1H2M3S" → 초 */
function isoSec(t) {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(t || '');
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0;
}

/* 정보를 가져온 뒤, 편집자라면 공유본에도 반영 (키가 없는 기기에서도 보이도록) */
async function updateMeta(ids) {
  const done = await fetchMeta(ids);
  if (!Cloud.isEditor()) return;
  for (const rec of done) {
    if (!rec.cloudAt || rec.pending) continue;
    rec.saved = rec.saved || rec.updated;   // 저장 날짜는 유지
    rec.updated = Date.now();
    await push(rec);
  }
}

/* 저장목록을 열 때 빠진 정보만 자동으로 채움 (영상당 한 번만 시도) */
const tried = new Set();
const lacks = (v) => !v.views || !v.duration || !v.channel || v.channel.subs == null;
async function fillMeta() {
  const ids = store.videos().filter((v) => lacks(v) && !tried.has(v.videoId)).map((v) => v.videoId);
  if (!ytKey() || !ids.length) return;
  ids.forEach((id) => tried.add(id));
  try { await updateMeta(ids); if ($('dLib').open) renderLib(); }
  catch (e) { console.warn('영상 정보 불러오기 실패', e); }
}

const chKey = (v) => (v.channel ? v.channel.id || v.channel.name : '');
const SORTS = [['saved', '저장한 날짜'], ['published', '업로드 날짜'], ['views', '조회수']];
let libCh = 'all', libSort = store.get('libSort') || 'saved', libDesc = store.get('libDesc') !== '0';
const sortVal = (v) => libSort === 'views' ? v.views : libSort === 'published' ? Date.parse(v.published) : (v.saved || v.updated);
const compact = (n) => n >= 1e8 ? (n / 1e8).toFixed(1) + '억' : n >= 1e4 ? (n / 1e4).toFixed(1) + '만' : String(n);
const subsText = (n) => n == null ? '-' : n < 0 ? '비공개'
  : n < 1e4 ? `${n.toLocaleString('ko-KR')}명`
  : `${(n / 1e4).toLocaleString('ko-KR', { maximumFractionDigits: n < 1e6 ? 1 : 0 })}만명`;
const p2 = (x) => String(x).padStart(2, '0');
const hms = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), c = s % 60; return h ? `${h}:${p2(m)}:${p2(c)}` : `${p2(m)}:${p2(c)}`; };
const ymd = (t) => { const d = new Date(t); return `${p2(d.getFullYear() % 100)}.${p2(d.getMonth() + 1)}.${p2(d.getDate())}`; };

function renderLib() {
  const all = store.videos();
  // 채널 아이콘 줄
  const groups = new Map();
  all.forEach((v) => {
    const k = chKey(v), g = groups.get(k) || { name: v.channel ? v.channel.name : '미확인', icon: v.channel && v.channel.icon, n: 0 };
    g.n++; if (v.channel && v.channel.icon) g.icon = v.channel.icon;
    if (g.subs == null && v.channel) g.subs = v.channel.subs;
    groups.set(k, g);
  });
  if (libCh !== 'all' && !groups.has(libCh)) libCh = 'all';
  const chips = $('chips'), chipTop = chips.scrollTop;
  chips.replaceChildren();
  const avatar = (k, name, icon) => {
    const av = el('div', 'av', k === 'all' ? '전체' : (name[0] || '?').toUpperCase());
    if (k === 'all') av.style.fontSize = '12px';
    if (icon) { const im = el('img'); im.src = icon; im.alt = ''; im.referrerPolicy = 'no-referrer'; im.onerror = () => im.remove(); av.append(im); }
    return av;
  };
  const chip = (k, name, icon, n) => {
    const b = el('button', 'chip' + (libCh === k ? ' on' : ''));
    const av = avatar(k, name, icon);
    av.append(el('b', '', n));
    b.title = name;
    b.setAttribute('aria-label', `${name}, 영상 ${n}개`);
    b.setAttribute('aria-pressed', libCh === k);
    b.append(av);
    b.onclick = () => { libCh = k; $('lib').scrollTop = 0; renderLib(); };
    chips.append(b);
  };
  chip('all', '전체', '', all.length);
  [...groups].sort((x, y) => y[1].n - x[1].n).forEach(([k, g]) => chip(k, g.name, g.icon, g.n));
  // 선택한 채널 정보 (상단)
  const sel = groups.get(libCh), who = el('div', 'who');
  who.append(
    el('span', 'nm', sel ? sel.name : '저장목록'),
    el('span', 'subs', sel ? `구독자 ${subsText(sel.subs)}` : `전체 영상 ${all.length}개`));
  $('chHead').replaceChildren(avatar(libCh, sel ? sel.name : '전체', sel && sel.icon), who);
  chips.scrollTop = chipTop;
  // 정렬 버튼
  const sorts = $('sorts');
  sorts.replaceChildren();
  SORTS.forEach(([k, label]) => {
    const b = el('button', '', label + (libSort === k ? (libDesc ? ' ↓' : ' ↑') : ''));
    b.setAttribute('aria-pressed', libSort === k);
    b.onclick = () => {
      if (libSort === k) libDesc = !libDesc; else { libSort = k; libDesc = true; }
      store.set('libSort', libSort); store.set('libDesc', libDesc ? '1' : '0'); renderLib();
    };
    sorts.append(b);
  });
  // 목록
  const box = $('lib');
  box.replaceChildren();
  let rows = all.filter((v) => libCh === 'all' || chKey(v) === libCh);
  rows.sort((x, y) => {
    const a = sortVal(x), b = sortVal(y), ma = !a && a !== 0, mb = !b && b !== 0;
    if (ma || mb) return ma - mb;   // 값 없는 항목은 항상 뒤로
    return libDesc ? b - a : a - b;
  });
  if (!rows.length) box.append(el('p', '', '저장된 영상이 없습니다.'));
  rows.forEach((v) => {
    const row = el('div', 'item');
    const go = el('button', 'go', v.title || v.videoId), del = el('button', 'del', '🗑️');
    del.setAttribute('aria-label', '삭제');
    del.title = '삭제';
    const info = el('span', 'meta');
    info.append(el('span', '', [
      v.views != null ? '조회 ' + compact(v.views) : '조회 -',
      v.duration ? hms(v.duration) : '-',
      v.published ? '업로드 ' + ymd(v.published) : '업로드 -',
      '저장 ' + ymd(v.saved || v.updated)].join(' · ')));
    go.append(info);
    go.onclick = () => { $('dLib').close(); open(v.videoId); };
    del.onclick = async () => {
      if (!confirm(v.cloudAt ? '모든 사람의 저장목록에서 삭제할까요?' : '이 스크립트를 삭제할까요?')) return;
      if (v.cloudAt) {
        if (!(await ensureEditor())) return;
        try { await Cloud.remove(v.videoId); } catch (e) { return alert('삭제 실패: ' + e.message); }
      }
      store.del('v:' + v.videoId);
      if (record && record.videoId === v.videoId) { job++; record.items = []; status(''); render(); }
      renderLib();
    };
    row.append(go, del);
    box.append(row);
  });
}

$('bLib').onclick = () => { renderLib(); $('dLib').showModal(); sync().then(fillMeta); };
/* ---------- 저장목록 내보내기 / 가져오기 ---------- */
function exportFile() {
  const videos = store.videos();
  if (!videos.length) { alert('내보낼 저장목록이 없습니다.'); return null; }
  const d = new Date();
  const name = `script-viewer-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
  const json = JSON.stringify({ app: 'ytsv', version: 1, exported: Date.now(), videos });
  return { name, json, videos };
}

/* 📤 공유: 휴대폰 공유창(카카오톡·Gmail·메시지 등)으로 파일 전달. 지원 안 되면 파일 저장으로 대체 */
$('bShare').onclick = async () => {
  const ex = exportFile();
  if (!ex) return;
  const file = new File([ex.json], ex.name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: '영·한 스크립트 저장목록', text: `저장목록 ${ex.videos.length}개 (가져오기 버튼으로 불러오세요)` });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;   // 사용자가 공유창을 닫음
    }
  }
  alert('이 기기·브라우저에서는 바로 공유가 안 돼 파일로 저장합니다. 저장된 파일을 메신저로 보내 주세요.');
  $('bExp').click();
};

$('bExp').onclick = () => {
  const ex = exportFile();
  if (!ex) return;
  const blob = new Blob([ex.json], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = ex.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};

$('bImp').onclick = async () => { if (await ensureEditor()) $('fImp').click(); };
$('fImp').onchange = async () => {
  const file = $('fImp').files[0];
  $('fImp').value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const list = (Array.isArray(data) ? data : data.videos || []).filter(validRecord);
    if (!list.length) return alert('가져올 수 있는 저장목록이 없는 파일입니다.');
    let added = 0, updated = 0, kept = 0;
    for (const v of list) {
      const rec = { ...v, title: String(v.title || ''), updated: Number(v.updated) || Date.now() };
      rec.items = rec.items.map((i) => ({ ...i, en: String(i.en), ko: String(i.ko || '') }));
      const old = store.get('v:' + rec.videoId);
      if (!old) added++;
      else if ((JSON.parse(old).updated || 0) < rec.updated) updated++;
      else { kept++; continue; }
      delete rec.cloudAt; rec.pending = true;
      store.set('v:' + rec.videoId, JSON.stringify(rec));
    }
    for (const v of store.videos().filter((x) => x.pending)) await push(v);
    if (record && list.some((v) => v.videoId === record.videoId)) open(record.videoId);
    renderLib();
    alert(`가져오기 완료\n새로 추가 ${added}개 · 최신본으로 교체 ${updated}개 · 이미 최신이라 유지 ${kept}개`);
  } catch (e) {
    alert('파일을 읽지 못했습니다. 내보내기로 만든 .json 파일인지 확인해 주세요.');
  }
};

// 공유·저장·가져오기 메뉴: 버튼으로 열고, 항목을 고르거나 바깥을 누르면 닫힌다
const showMore = (on) => { $('more').hidden = !on; $('bMore').setAttribute('aria-expanded', on); };
$('bMore').onclick = () => showMore($('more').hidden);
$('dLib').addEventListener('click', (e) => { if (!e.target.closest('#bMore')) showMore(false); });
$('dLib').addEventListener('close', () => showMore(false));

$('bCopy').onclick = async () => {
  if (!record || !record.items.length) return status('복사할 스크립트가 없습니다.');
  const text = record.items.map((it) => {
    const c = it.chapter ? `챕터 ${it.chapter.no}: ${it.chapter.en}${it.chapter.ko ? ` (${it.chapter.ko})` : ''}\n` : '';
    return `${c}${fmt(it.start)} ${it.en}\n${it.ko}`;
  }).join('\n');
  try { await navigator.clipboard.writeText(text); status('전체 스크립트를 복사했습니다.'); setTimeout(() => status(''), 2000); }
  catch { status('복사에 실패했습니다.'); }
};

$('bSet').onclick = () => { $('key').value = store.get('key') || ''; $('ykey').value = store.get('ykey') || ''; $('skey').value = store.get('skey') || ''; $('dSet').showModal(); };
$('saveKey').onclick = () => { store.set('key', $('key').value.trim()); store.set('ykey', $('ykey').value.trim()); store.set('skey', $('skey').value.trim()); $('dSet').close(); if (record) offerAuto(record.videoId); };
async function startRedo(records, what) {
  if (!records.length) return alert('다시 처리할 스크립트가 없습니다.');
  if (!confirm(`${what}의 문장을 다시 나누고 번역할까요?\n기존 번역(직접 넣은 번역 포함)은 새 번역으로 바뀝니다.`)) return;
  if (!(await ensureEditor())) return;
  store.set('key', $('key').value.trim());
  $('dSet').close();
  redoAll(records);
}
$('redo').onclick = () => startRedo(record && record.items.length ? [record] : [], '현재 영상');
$('redoAll').onclick = () => { const v = store.videos().filter((x) => x.items && x.items.length); startRedo(v, `저장된 영상 ${v.length}개 전체`); };

$('upload').onclick = async () => {
  if (!(await ensureEditor())) return;
  const mine = store.videos().filter((v) => v.items.length && (!v.cloudAt || v.pending));
  if (!mine.length) return alert('새로 올릴 스크립트가 없습니다.');
  let n = 0;
  for (const v of mine) if (await push(v)) n++;
  alert(`${mine.length}개 중 ${n}개를 공유했습니다.`);
};
$('logout').onclick = () => { Cloud.logout(); alert('이 휴대폰의 편집 권한을 해제했습니다.'); };

/* ---------- 시작 ---------- */
applyMode();
applySize(0);
fold(store.get('fold') === '1');
render();
const api = document.createElement('script');
api.src = 'https://www.youtube.com/iframe_api';
document.head.append(api);
const first = videoIdOf(new URLSearchParams(location.search).get('v') || '') || store.get('last');
if (first) open(first);
sync();
