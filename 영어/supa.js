/* Supadata: 등록된 자막만 가져오기(mode=native). 호출은 Cloudflare 프록시(/sd/)를 거침 */
const SD = '/sd/';
const sdKey = () => (store.get('skey') || '').trim();
const sdBusy = new Set();   // 같은 영상 중복 호출 방지
let sdLeft = '';            // 상태칸에 붙이는 '남은 크레딧' 문구

async function sdCall(path) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 30000);
  try {
    const r = await fetch(SD + path, { headers: { 'x-api-key': sdKey() }, signal: c.signal });
    const data = await r.json().catch(() => null);
    if (!r.ok) {
      const msg = (data && (data.message || data.error || data.detail)) || ('HTTP ' + r.status);
      throw Object.assign(new Error(typeof msg === 'string' ? msg : JSON.stringify(msg)), { status: r.status, data });
    }
    return { status: r.status, data };
  } finally { clearTimeout(t); }
}

async function sdCredits() {
  try {
    const { data } = await sdCall('me');
    const left = Math.max(0, data.maxCredits - data.usedCredits);
    if (!Number.isFinite(left)) throw new Error('format');
    sdLeft = `남은 크레딧 ${left}/${data.maxCredits}`;
    return { left, text: sdLeft };
  } catch (e) {
    sdLeft = '';
    return {
      left: null,
      text: e.status === 401
        ? 'API 키가 맞지 않습니다. ⚙️에서 확인해 주세요.'
        : e.status === 404
          ? '프록시(/sd/) 경로를 찾지 못했습니다. 배포 설정을 확인해 주세요.'
          : '남은 크레딧을 확인하지 못했습니다.',
    };
  }
}

/* 상태칸: 안내 문구 + 버튼 */
function sdPanel(msg, buttons) {
  status(msg);
  const row = el('div', 'sdbtns');
  buttons.forEach(([label, fn, primary]) => {
    const b = el('button', primary ? 'primary' : '', label);
    b.onclick = fn;
    row.append(b);
  });
  $('status').append(row);
}

const manual = ['✍️ 직접 붙여넣기', () => $('bPaste').click()];
const isEmpty = (id) => record && record.videoId === id && !record.items.length;

/* 저장된 자막이 없는 영상: 자동/수동 선택 */
async function offerAuto(id) {
  if (!isEmpty(id)) return;
  const my = job, still = () => my === job && isEmpty(id);
  if (sdBusy.has(id)) return status('자막을 가져오는 중…');
  if (!sdKey()) return sdPanel('⚙️ 설정에 Supadata API 키를 넣으면 자막을 자동으로 가져올 수 있습니다.',
    [['⚙️ 키 입력', () => $('bSet').click(), true], manual]);
  status('남은 크레딧 확인 중…');
  const c = await sdCredits();
  if (!still()) return;
  const none = store.get('nocap:' + id);
  if (none) return sdPanel(`${none}\n${c.text}`, [manual, ['다시 확인 (1크레딧)', () => fetchAuto(id)]]);
  if (c.left === 0) return sdPanel(`${c.text} · 이번 결제 기간의 크레딧을 모두 썼습니다.`, [manual]);
  sdPanel(`저장된 자막이 없습니다. ${c.text}`, [['⚡ 자동으로 가져와 번역 (1크레딧)', () => fetchAuto(id), true], manual]);
}

/* 202(긴 영상)는 작업 번호를 저장해 두고 결과를 기다림. 다시 눌러도 새로 청구되지 않게 함 */
async function sdTranscript(id) {
  let task = JSON.parse(store.get('task:' + id) || 'null');
  if (!task || Date.now() - task.at > 3500000) {
    const url = encodeURIComponent('https://www.youtube.com/watch?v=' + id);
    const res = await sdCall(`transcript?url=${url}&lang=en&text=false&mode=native`);
    if (res.status === 206) return null;
    if (res.status !== 202) return res.data;
    task = { id: res.data.jobId, at: Date.now() };
    store.set('task:' + id, JSON.stringify(task));
  }
  for (let n = 0; n < 90; n++) {
    const { data } = await sdCall('transcript/' + encodeURIComponent(task.id));
    if (data.status === 'completed') { store.del('task:' + id); return data.result || data; }
    if (data.status === 'failed') { store.del('task:' + id); throw new Error('자막 작업 실패'); }
    await wait(1500);
  }
  throw new Error('시간이 오래 걸립니다. 잠시 후 다시 눌러주세요');
}

async function fetchAuto(id) {
  if (sdBusy.has(id)) return;
  sdBusy.add(id);
  try {
    if (!(await ensureEditor())) return;
    status('저장된 자막 확인 중…');
    // 크레딧을 쓰기 전에 공유 저장분을 한 번 더 확인
    const remote = await Cloud.get(id).catch(() => null);
    if (remote && validRecord(remote) && remote.items.length && fromCloud(remote)) { sdBusy.delete(id); return open(id); }
    status('자막을 가져오는 중…');
    const data = await sdTranscript(id);
    const list = data && Array.isArray(data.content) ? data.content : [];
    const english = list.length && /^en/i.test(data.lang || list[0].lang || '');
    const raw = english ? list.map((x) => `${fmt(x.offset / 1000)} ${String(x.text).replace(/\s+/g, ' ').trim()}`).join('\n') : '';
    const items = raw ? parseTranscript(raw, true) : [];
    if (!items.length) {
      const why = list.length && !english ? '이 영상에는 영어 자막이 없습니다.' : '이 영상에는 가져올 자막이 없습니다.';
      store.set('nocap:' + id, why);
      sdBusy.delete(id);
      return offerAuto(id);
    }
    store.del('nocap:' + id);
    await sdIngest(id, raw, items);
  } catch (e) {
    const why = e.status === 401 ? 'API 키가 맞지 않습니다'
      : e.status === 429 ? '크레딧 또는 호출 한도를 넘었습니다'
      : e.status === 404 ? `자막/경로를 찾지 못했습니다 (${e.message})`
      : e.status === 403 ? `접근이 거부되었습니다 (${e.message})`
      : e.message;
    if (isEmpty(id)) sdPanel(`가져오기 실패: ${why}`, [['다시 시도', () => fetchAuto(id), true], manual]);
  } finally { sdBusy.delete(id); }
}

/* 받은 자막은 번역 전에 먼저 저장(크레딧을 다시 쓰지 않도록) → 문장 분리 → 번역 → 공유 */
async function sdIngest(id, raw, items) {
  const saved = JSON.parse(store.get('v:' + id) || 'null');
  if (saved && saved.items.length) return;                 // 그사이 직접 붙여넣은 경우 보존
  const current = record && record.videoId === id;
  const rec = current ? record : saved || { videoId: id, title: '' };
  Object.assign(rec, { raw, filler: true, items, updated: Date.now() });
  if (!rec.saved) rec.saved = rec.updated;
  if (!store.set('v:' + id, JSON.stringify(rec))) return status('저장 공간이 부족합니다.');
  if (!current) return;                                    // 다른 영상으로 옮겨갔으면 다음에 열 때 번역
  const my = ++job;
  render();
  if ((store.get('key') || '').trim()) {
    status('AI가 문장을 나누는 중…');
    const better = await analyze(raw, true);
    if (my !== job || rec !== record) return;
    rec.items = better;
    save();
    render();
  }
  status('번역 중…');
  await translate();
  if (rec !== record) return;
  await push(rec);
  const c = await sdCredits();
  if (rec === record && rec.items.every((i) => i.ko)) status(`번역·저장 완료 · ${c.text}`);
}
