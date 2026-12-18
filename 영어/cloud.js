/* 공유 저장소(Firebase). 읽기는 누구나, 쓰기는 편집 암호로 로그인한 경우만 (서버 규칙이 검사) */
(function (root) {
  const KEY = 'AIzaSyDOTGHThZC58HO0TAa3NFCTgRbPVdmc9r4';   // 웹 앱 식별용(공개되어도 되는 값)
  const EMAIL = 'editor@happyenglish.app';
  const BASE = 'https://firestore.googleapis.com/v1/projects/happyenglish-d5bcc/databases/(default)/documents/scripts';
  const TOKEN = 'ytsv:editor';
  let idToken = '', expires = 0;

  const read = () => { try { return localStorage.getItem(TOKEN) || ''; } catch { return ''; } };
  const write = (v) => { try { v ? localStorage.setItem(TOKEN, v) : localStorage.removeItem(TOKEN); } catch {} };

  async function call(url, opt = {}) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 20000);
    try {
      const r = await fetch(url, { ...opt, signal: c.signal });
      if (r.status === 404) return null;
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error((d.error && d.error.message) || 'HTTP ' + r.status), { status: r.status });
      return d;
    } finally { clearTimeout(t); }
  }

  const keep = (token, refresh, sec) => { idToken = token; expires = Date.now() + (Number(sec) - 60) * 1000; write(refresh); };

  async function login(password) {
    const d = await call('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + KEY, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: EMAIL, password, returnSecureToken: true }),
    });
    keep(d.idToken, d.refreshToken, d.expiresIn);
  }

  async function auth() {
    if (idToken && Date.now() < expires) return { Authorization: 'Bearer ' + idToken };
    const refresh = read();
    if (!refresh) throw new Error('편집 암호가 필요합니다');
    try {
      const d = await call('https://securetoken.googleapis.com/v1/token?key=' + KEY, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(refresh),
      });
      keep(d.id_token, d.refresh_token, d.expires_in);
    } catch (e) {
      if (e.status === 400) write('');   // 암호가 바뀌었거나 계정이 중지됨
      throw e;
    }
    return { Authorization: 'Bearer ' + idToken };
  }

  const decode = (doc) => {
    try { return { ...JSON.parse(doc.fields.json.stringValue), updated: Number(doc.fields.updated.integerValue) }; }
    catch { return null; }
  };

  async function list() {
    const out = [];
    let page = '';
    do {
      const d = await call(`${BASE}?pageSize=100${page ? '&pageToken=' + encodeURIComponent(page) : ''}`);
      if (!d) throw new Error('저장소를 찾을 수 없습니다');
      (d.documents || []).forEach((x) => { const v = decode(x); if (v) out.push(v); });
      page = d.nextPageToken || '';
    } while (page);
    return out;
  }

  const get = async (id) => { const d = await call(`${BASE}/${id}`); return d && decode(d); };

  async function put(rec) {
    const { cloudAt, pending, ...data } = rec;
    await call(`${BASE}/${rec.videoId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', ...(await auth()) },
      body: JSON.stringify({ fields: { json: { stringValue: JSON.stringify(data) }, updated: { integerValue: String(rec.updated) } } }),
    });
  }

  const remove = async (id) => { await call(`${BASE}/${id}`, { method: 'DELETE', headers: await auth() }); };

  root.Cloud = { list, get, put, remove, login, isEditor: () => !!read(), logout: () => { idToken = ''; write(''); } };
})(this);
