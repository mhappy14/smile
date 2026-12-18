/* 스크립트 파싱: 유튜브 스크립트 원문 → 문장별 타임라인 */
(function (root) {
  const TIME_RE = /^\s*((?:\d{1,2}:)?\d{1,2}:\d{2})(.*)$/;
  const CHAPTER_RE = /^\s*(?:챕터|Chapter)\s*(\d+)\s*[:.]\s*(.+?)\s*$/i;
  const HANGUL_RE = /[가-힣]/;
  const NOISE_RE = /\[(?:music|snorts?|clears? (?:his |her )?throat|applause|laughter|laughs|coughs?|sighs?|음악|박수|웃음)[^\]]*\]|\[\s*__\s*\]|♪/gi;
  const ABBR = /(?:\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|No|Fig|approx|Inc|Ltd|Co)|\b(?:e\.g|i\.e|U\.S|U\.K|E\.U|a\.m|p\.m)|\b[A-Z])\.$/;

  const COUNTRY = /\b(?:U\.S|U\.K|E\.U)\.$/;
  const STARTERS = /^\s*["'“‘(]?(?:To|The|In|It|This|That|And|But|We|He|She|They|I|A|As|At|For|On|If|So|Now|Then|When|While|These|Those|There|His|Her|Its|Our|Their|With|Today)\b/;

  /* 온점 없이 이어진 문장 찾기: "...good salary But today..." 처럼 대문자로 새 문장이 시작하는 곳 */
  const OPENERS = new Set(('a an the this that these those there here it its he she they we you i his her their our your my ' +
    'in on at for from to with without by of across among during after before since until as if when while whereas because although though unless ' +
    'but and so yet or nor however instead also still even just now then today currently ultimately perhaps maybe meanwhile moreover therefore thus ' +
    'many most some all any each every both few several another other others one two no not nearly almost only such more less ' +
    'what how why where who which whether is are was were can could will would shall should may might must do does did have has had ' +
    'let please first second finally next overall indeed like unlike despite according excluding including regardless whatever ' +
    'research studies experts people students workers companies employers governments things arts').split(' '));
  const NOT_OPENING = new Set('the a an of in at to for with from by and or than their his her its our your my whether very'.split(' '));
  const PROPER = /^(?:Italy|July|Sicily|Emily|Beijing|Nanjing|Sterling|King|Reading|Wyoming)$/;

  function opensSentence(word, prev) {
    const w = word.replace(/^["'“‘(]+/, '').replace(/[^A-Za-z'’-].*$/, '').replace(/’/g, "'");
    if (!/^[A-Z]/.test(w) || /^[A-Z]{2}/.test(w)) return false;        // 소문자·약어(IT, OECD) 제외
    if (/[,;:\-–—]$/.test(prev)) return false;                          // 쉼표 뒤는 같은 문장
    const p = prev.toLowerCase();
    if (NOT_OPENING.has(p)) return false;                               // "of The ..." 는 이름의 일부
    if (w === 'I' && /^(what|that|when|if|as|which|because|but|so|think|do|am|can|should)$/.test(p)) return false;
    const base = w.toLowerCase().replace(/'(s|re|ve|ll|d|m|t)$/, '');
    if (OPENERS.has(base) || /^(don|doesn|isn|aren|can|won|didn)'t$/i.test(w)) return true;
    return !PROPER.test(w) && w.length > 5 && /(ing|ly|ics|ism|tion|ment|ness)$/.test(w);
  }

  function capBoundaries(text) {
    const out = [];
    const re = /(\S+) +(?=(\S+))/g;
    let m;
    while ((m = re.exec(text))) if (opensSentence(m[2], m[1])) out.push(m.index + m[0].length);
    return out;
  }

  /* AI가 돌려준 문장 목록을 원문 글자 위치로 바꿈. 단어가 원문과 다르면 null */
  function alignSentences(text, sentences) {
    const norm = (w) => w.toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
    const words = [...text.matchAll(/\S+/g)].map((m) => ({ at: m.index, w: norm(m[0]) })).filter((x) => x.w);
    const cuts = [];
    let n = 0;
    for (const s of sentences) {
      const ws = String(s).split(/\s+/).map(norm).filter(Boolean);
      if (!ws.length) continue;
      if (ws.some((w, k) => !words[n + k] || words[n + k].w !== w)) return null;
      if (n) cuts.push(words[n].at);
      n += ws.length;
    }
    return n === words.length ? cuts : null;
  }

  const toSec = (t) => t.split(':').reduce((a, v) => a * 60 + Number(v), 0);
  const fmt = (s) => {
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
  };

  /* "1:081분 8초Hello" 처럼 시간 뒤에 붙는 음성안내용 시간 글자를 제거 */
  function stripLabel(rest, sec) {
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    const ko = [h && `${h}시간`, m && `${m}분`, s && `${s}초`].filter(Boolean).join(' ') || '0초';
    const en = [[h, 'hour'], [m, 'minute'], [s, 'second']]
      .filter(([v]) => v).map(([v, u]) => `${v} ${u}${v > 1 ? 's' : ''}`);
    const labels = [ko, en.join(', '), en.join(' ')].filter(Boolean);
    const t = rest.replace(/^\s+/, '');
    for (const l of labels) if (t.startsWith(l)) return t.slice(l.length).trim();
    return t.trim();
  }

  function clean(text, removeFiller) {
    let t = text.replace(NOISE_RE, ' ').replace(/>>/g, ' ');
    if (removeFiller) {
      t = t.replace(/\b(?:um+|uh+|erm)\b[,.]?/gi, ' ')
           .replace(/\b(the|a|an|it|we|to|of|in|and|that|is)(\s+\1\b)+/gi, '$1');
    }
    return t.replace(/\s+([,.?!])/g, '$1').replace(/,\s*,/g, ',').replace(/\s+/g, ' ').trim();
  }

  /* 영/한이 번갈아 있는 정리본(0:05 English / 한국어)인지 판별 후 그대로 사용 */
  function parseBilingual(lines) {
    const items = [];
    let chapter = null, cur = null;
    for (const line of lines) {
      const c = line.match(CHAPTER_RE);
      if (c) {
        const p = c[2].match(/^(.*?)\s*\(([^()]*[가-힣][^()]*)\)$/);
        chapter = { no: +c[1], en: p ? p[1] : c[2], ko: p ? p[2] : '' };
        cur = null;
        continue;
      }
      const m = line.match(TIME_RE);
      if (m) {
        const start = toSec(m[1]);
        cur = { start, en: stripLabel(m[2], start), ko: '' };
        if (chapter) { cur.chapter = chapter; chapter = null; }
        items.push(cur);
      } else if (cur && line.trim()) {
        cur.ko = (cur.ko + ' ' + line.trim()).trim();
      }
    }
    return items.filter((i) => i.en);
  }

  function parseSegments(lines) {
    const segs = [];
    let chapter = null, cur = null, started = false;
    for (const line of lines) {
      const c = line.match(CHAPTER_RE);
      if (c) { chapter = { no: +c[1], en: c[2], ko: '' }; cur = null; continue; }
      const m = line.match(TIME_RE);
      if (m) {
        started = true;
        const start = toSec(m[1]);
        cur = { start, text: stripLabel(m[2], start), chapter };
        chapter = null;
        segs.push(cur);
      } else if (started && line.trim() && line.trim() !== '동영상 시간 동기화') {
        if (!cur) { // 챕터 제목 바로 뒤에 시간 없는 줄
          cur = { start: segs.length ? segs[segs.length - 1].start : 0, text: '', chapter };
          chapter = null; segs.push(cur);
        }
        const rest = cur.text ? line.trim() : stripLabel(line, cur.start);
        cur.text = (cur.text + ' ' + rest).trim();
      }
    }
    return segs;
  }

  function isBoundary(text, i) {
    if (!/[.?!]/.test(text[i])) return false;
    let j = i + 1;
    while (j < text.length && /["'”’)\]]/.test(text[j])) j++;
    if (j >= text.length) return true;
    if (text[j] !== ' ') return false;
    if (text[i] === '.' && ABBR.test(text.slice(Math.max(0, i - 6), i + 1))) {
      // "...in the U.S. To maintain" 처럼 국가 약어로 끝난 문장 뒤에 문장 시작어가 오면 경계로 본다
      if (!(COUNTRY.test(text.slice(Math.max(0, i - 6), i + 1)) && STARTERS.test(text.slice(j)))) return false;
    }
    // 같은 줄 중간의 " - 대문자" 도 화자 교대로 보고 경계 처리
    return /^\s*(?:[-–—]\s+)?["'“‘(]?[A-Za-z0-9$가-힣]/.test(text.slice(j));
  }

  /* 문장 부호가 없는 자동자막을 위한 길이 제한 분할 */
  function splitLong(s, max) {
    const out = [];
    let from = s.from;
    const text = s.text;
    let pos = 0;
    while (text.length - pos > max) {
      const win = text.slice(pos, pos + max);
      let cut = win.lastIndexOf(', ');
      if (cut < max * 0.4) cut = win.lastIndexOf(' ');
      if (cut <= 0) cut = max - 1;
      out.push({ from: from + pos, text: text.slice(pos, pos + cut + 1).trim() });
      pos += cut + 1;
    }
    out.push({ from: from + pos, text: text.slice(pos).trim() });
    return out;
  }

  /* 한 챕터 구간 안에서 문장 분리 + 글자 위치 비례로 시작 시각 계산 */
  function joinBlock(block, nextStart, removeFiller) {
    let full = '';
    const marks = [];
    const hard = [0];   // 줄 맨 앞의 "- " = 화자 교대 → 반드시 문장을 끊는 위치
    block.forEach((seg, i) => {
      const dash = /^\s*[-–—]\s+/.test(seg.text);
      const t = clean(seg.text.replace(/^\s*[-–—]\s+/, ''), removeFiller);
      if (!t) return;
      const next = i + 1 < block.length ? block[i + 1].start : nextStart;
      const end = next != null && next > seg.start ? next : seg.start + Math.max(2, t.length / 15);
      if (full) full += ' ';
      if (dash && full) hard.push(full.length);
      marks.push({ at: full.length, len: t.length, start: seg.start, end });
      full += t;
    });
    return { full, marks, hard };
  }

  function sentencesOfBlock(block, nextStart, removeFiller, aiSentences) {
    const { full, marks, hard } = joinBlock(block, nextStart, removeFiller);
    const aiCuts = aiSentences && alignSentences(full, aiSentences);
    const ruleCuts = capBoundaries(full);
    // AI가 거의 나누지 않고 돌려주면 규칙 결과를 사용
    for (const c of aiCuts && aiCuts.length >= ruleCuts.length / 2 ? aiCuts : ruleCuts) hard.push(c);
    hard.sort((a, b) => a - b);
    const raw = [];
    hard.push(full.length);
    for (let h = 0; h + 1 < hard.length; h++) {
      const end = hard[h + 1];
      let from = hard[h];
      for (let i = from; i < end; i++) {
        if (isBoundary(full, i) || i === end - 1) {
          let j = i + 1;
          while (j < end && /["'”’)\]]/.test(full[j])) j++;
          while (j < end && full[j] === ' ') j++;
          const piece = full.slice(from, j).trim();
          if (piece) raw.push({ from, text: piece });
          from = j; i = j - 1;
        }
      }
    }
    const timeAt = (pos) => {
      let m = marks[0];
      for (const x of marks) { if (x.at <= pos) m = x; else break; }
      const r = Math.min(1, (pos - m.at) / m.len);
      return Math.floor(m.start + (m.end - m.start) * r);
    };
    return raw.flatMap((s) => splitLong(s, 320))
      .filter((s) => /[A-Za-z0-9가-힣]/.test(s.text))
          .map((s) => ({ ...s, text: s.text.replace(/^[-–—]\s+/, '') }))
      .filter((s) => /[A-Za-z0-9가-힣]/.test(s.text))
      .map((s) => ({ start: timeAt(s.from), en: s.text[0].toUpperCase() + s.text.slice(1), ko: '', low: /^[a-z]/.test(s.text) }));
  }

  function blocksOf(lines) {
    const blocks = [];
    for (const s of parseSegments(lines)) {
      if (!blocks.length || s.chapter) blocks.push({ chapter: s.chapter, segs: [] });
      blocks[blocks.length - 1].segs.push(s);
    }
    return blocks;
  }
  const toLines = (raw) => String(raw || '').replace(/\r/g, '').replace(/<\/?pasted_content[^>]*>/g, '').split('\n');
  const nextOf = (blocks, i) => (blocks[i + 1] ? blocks[i + 1].segs[0].start : null);

  /* AI 문장 분리에 보낼 챕터별 본문 */
  function blockTexts(raw, removeFiller = true) {
    const blocks = blocksOf(toLines(raw));
    return blocks.map((b, i) => joinBlock(b.segs, nextOf(blocks, i), removeFiller).full);
  }

  function parseTranscript(raw, removeFiller = true, ai = []) {
    const lines = toLines(raw);
    // 정리본 판별: 시간 줄 다음 줄이 한글 번역인 경우가 절반 이상
    let times = 0, pairs = 0;
    lines.forEach((l, i) => {
      const m = l.match(TIME_RE);
      if (!m) return;
      times++;
      const n = lines[i + 1] || '';
      if (/[A-Za-z]/.test(m[2]) && HANGUL_RE.test(n) && !TIME_RE.test(n) && !CHAPTER_RE.test(n)) pairs++;
    });
    if (times && pairs / times > 0.6) return parseBilingual(lines);

    const blocks = blocksOf(lines);
    const all = blocks.flatMap((b, i) => {
      const out = sentencesOfBlock(b.segs, nextOf(blocks, i), removeFiller, ai[i]);
      if (out.length && b.chapter) out[0].chapter = b.chapter;
      return out;
    });
    // 챕터 경계에서 잘린 짧은 꼬리말("...speaking from / Basel.")은 앞 문장에 붙임
    for (let i = 1; i < all.length - 1; i++) {
      const it = all[i];
      if (it.chapter && it.en.length < 25 && (it.low || /[.?!]["'”’]?$/.test(it.en)) && !/[.?!]["'”’]?$/.test(all[i - 1].en)) {
        all[i - 1].en += ' ' + (it.low ? it.en[0].toLowerCase() + it.en.slice(1) : it.en);
        if (!all[i + 1].chapter) all[i + 1].chapter = it.chapter;
        all.splice(i, 1);
      }
    }
    all.forEach((i) => delete i.low);
    return all;
  }

  const api = { parseTranscript, blockTexts, alignSentences, fmt };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Transcript = api;
})(this);
