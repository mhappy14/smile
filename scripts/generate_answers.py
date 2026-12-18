import glob
import json
import os
import random
import re
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

# ======================== 환경변수 / 기본값 ========================
SUBJECT_CODE = os.environ.get("SUBJECT_CODE", "landscape").strip() or "landscape"
SUBJECT_NAME = os.environ.get("SUBJECT_NAME", "조경기술사").strip() or "조경기술사"

JSON_PATH = os.environ.get("JSON_PATH", "전공/조경기술사_updated(261218134559).json").strip()

TARGET_YEAR = int(os.environ.get("TARGET_YEAR", "2025").strip() or "2025")
TARGET_ROUNDS_RAW = os.environ.get("TARGET_ROUNDS", "").strip()
TARGET_PERIODS_RAW = os.environ.get("TARGET_PERIODS", "").strip()

GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-2.5-pro").strip() or "gemini-2.5-pro"
THINKING_BUDGET_RAW = os.environ.get("THINKING_BUDGET", "4096").strip()

SKIP_EXISTING = os.environ.get("SKIP_EXISTING", "true").strip().lower() in ("true", "1", "yes", "y")
MAX_WORKERS = max(1, min(10, int(os.environ.get("MAX_WORKERS", "3").strip() or "3")))

FB_PROJECT = os.environ.get("FB_PROJECT", "happyenglish-d5bcc").strip()
FB_API_KEY = os.environ.get("FB_API_KEY", "AIzaSyDOTGHThZC58HO0TAa3NFCTgRbPVdmc9r4").strip()
FB_COL = os.environ.get("FB_COL", "exam_answers").strip() or "exam_answers"
# ===================================================================

FB_ROOT = f"https://firestore.googleapis.com/v1/projects/{urllib.parse.quote(FB_PROJECT, safe='')}/databases/(default)/documents"
FB_BASE = f"{FB_ROOT}/{urllib.parse.quote(FB_COL, safe='')}"
KEY_QS = f"?key={urllib.parse.quote(FB_API_KEY, safe='')}" if FB_API_KEY else ""

print_lock = threading.Lock()


def log(msg):
    with print_lock:
        print(msg, flush=True)


def parse_int_set(raw):
    nums = re.findall(r"\d+", raw or "")
    return {int(n) for n in nums} if nums else None


def parse_thinking_budget():
    if "2.5" not in GEMINI_MODEL:
        return None
    try:
        val = int(THINKING_BUDGET_RAW)
    except ValueError:
        val = 4096
    # gemini-2.5-pro는 추론 토큰 최소 128 필요
    if "pro" in GEMINI_MODEL and val < 128:
        val = 128
    elif val < 0:
        val = 0
    return val


SYSTEM_INSTRUCTION = f"""당신은 대한민국 국가기술자격 '{SUBJECT_NAME}' 출제·채점위원 및 현업 25년 차 수석 조경기술사입니다.
수험생이 실제 시험장 답안지에 옮겨 적어 65점 이상의 고득점을 받을 수 있는 완성도 높은 모범답안을 한국어 마크다운으로 작성합니다.

[핵심 작성 원칙]
1. 채점자 관점의 구조화: 대제목(##) - 중제목(###) - 핵심 키워드(**굵게**) - 비교표(Markdown Table) - 모식도/흐름도(텍스트 화살표 도식)를 적절히 배치해 가독성과 답안지 밀도를 극대화합니다.
2. 실무·기준 중심의 깊이: 단순 개념 나열을 피하고, 관련 법령(도시공원 및 녹지 등에 관한 법률, 국토계획법, 건축법 조경기준, 자연환경보전법 등)과 국토교통부 조경설계기준(KDS 34 00 00)·조경공사 표준시방서(KCS 34 00 00)의 공학적 원리, 정량적 설계·시공 기준, 현장 하자 원인 및 대책을 구체적으로 녹여냅니다.
3. 정확성 준수(환각 방지): 확실하지 않은 세부 법조항 번호나 수치를 억지로 지어내지 말고, 검증된 법령 체계·설계기준·조경학 및 시공 실무 원칙을 정확하게 서술합니다.
4. 서론 잡설 금지: 인사말이나 메타 설명 없이 즉시 "1. 개요"로 시작합니다."""


def pick(item, keys):
    for k in keys:
        if k in item and item[k] not in (None, ""):
            return item[k]
    return None


def to_int(val, default=0):
    if val is None or val == "":
        return default
    m = re.search(r"\d+", str(val))
    return int(m.group(0)) if m else default


def find_json_file():
    candidates = [
        JSON_PATH,
        "전공/조경기술사_updated(261218134559).json",
        "조경기술사_updated(261218134559).json",
        "전공/조경기술사.json",
        "조경기술사.json",
        "data/조경기술사.json",
        "landscape.json",
    ]
    for path in candidates:
        if path and os.path.isfile(path):
            return path

    # NFC/NFD 한글 정규화 차이 또는 파일명 변경 자동 탐색
    target_nfc = unicodedata.normalize("NFC", SUBJECT_NAME)
    for fp in glob.glob("**/*.json", recursive=True):
        base_nfc = unicodedata.normalize("NFC", os.path.basename(fp))
        if target_nfc in base_nfc:
            return fp

    raise FileNotFoundError(
        f"기출 JSON 파일을 찾지 못했습니다. 지정 경로: {JSON_PATH} "
        "(저장소 안에 조경기술사 JSON 파일이 포함되어 있는지 확인해 주세요.)"
    )


def extract_questions(raw):
    arr = []
    if isinstance(raw, list):
        arr = raw
    elif isinstance(raw, dict):
        for k in ["questions", SUBJECT_NAME, "조경", SUBJECT_CODE, "data", "items", "records"]:
            if isinstance(raw.get(k), list):
                arr = raw[k]
                break
        if not arr:
            for v in raw.values():
                if isinstance(v, list):
                    arr = v
                    break

    # major.html과 동일한 순서로 중복 ID(_2, _3 등) 부여
    seen = {}
    items = []
    for idx, item in enumerate(arr):
        if not isinstance(item, dict):
            continue
        year = to_int(pick(item, ["출제연도", "시행연도", "연도", "year"]), 0)
        rnd = to_int(pick(item, ["시행회차", "회차", "round", "session"]), 0)
        period = to_int(pick(item, ["과목번호", "교시", "subject", "period", "subject_no"]), 1)
        q_no = to_int(pick(item, ["문제번호", "번호", "question_no", "no"]), idx + 1)
        raw_score = pick(item, ["배점", "score", "points"])
        score = None if raw_score is None else to_int(raw_score, None)
        text = str(pick(item, ["문제", "문제내용", "question", "text"]) or "").strip()
        if not text:
            continue

        base_id = f"{SUBJECT_CODE}_{year}_{rnd}_{period}_{q_no}"
        seq = seen.get(base_id, 0) + 1
        seen[base_id] = seq
        doc_id = base_id if seq == 1 else f"{base_id}_{seq}"

        items.append({
            "id": doc_id,
            "year": year,
            "round": rnd,
            "period": period,
            "qNo": q_no,
            "score": score,
            "text": text,
            "order": idx,
        })
    return items


def fetch_existing_docs(doc_ids):
    """대상 연도 문항만 Firestore :batchGet으로 조회 (전체 컬렉션 읽기 방지)"""
    existing = {}
    url = f"{FB_ROOT}:batchGet{KEY_QS}"
    for i in range(0, len(doc_ids), 100):
        chunk = doc_ids[i : i + 100]
        doc_names = [
            f"projects/{FB_PROJECT}/databases/(default)/documents/{FB_COL}/{doc_id}"
            for doc_id in chunk
        ]
        body = json.dumps({"documents": doc_names}).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            rows = json.loads(resp.read().decode("utf-8"))
        for row in rows:
            found = row.get("found")
            if not found:
                continue
            doc_id = found["name"].split("/")[-1]
            try:
                existing[doc_id] = json.loads(found["fields"]["json"]["stringValue"])
            except Exception:
                existing[doc_id] = {}
    return existing


def build_prompt(q):
    has_score = q["score"] is not None
    is_short = (q["period"] == 1 or q["score"] <= 15) if has_score else (len(q["text"]) < 45)
    score_text = f"{q['score']}점" if has_score else "배점 미표기"

    if is_short:
        structure = """[답안 형식: 1교시 단답형(10점, 답안지 1~1.2페이지 고밀도 구성)]
## 1. 개요
- 핵심 정의, 도입 배경, 법적·제도적 의의 및 조경 실무상 중요성 (2~3개 핵심 불릿)

## 2. 핵심 내용 및 특징(분류·구조·기준)
- 개념의 구성요소, 유형별 분류, 작동 메커니즘 또는 관련 기준 비교를 **마크다운 표**와 항목으로 명확히 정리
- 필요 시 텍스트 흐름도/단면 구조(`A → B → C` 형태)로 시각화

## 3. 설계·시공·유지관리 실무 적용 및 유의사항
- 관련 법규 또는 KDS/KCS 기준 연계 포인트
- 현장 적용 시 주요 하자 요인, 검토 항목, 개선 대책

## 4. 결론 (기술사적 제언)
- 현안(기후변화·탄소중립·도시열섬·스마트 유지관리 등)과 연계한 향후 발전 방향 2~3줄"""
    else:
        structure = """[답안 형식: 2~4교시 서술형(25점, 답안지 2.5~3페이지 심층 논술 구성)]
## 1. 개요
- 출제 의도에 부합하는 핵심 정의, 사회적·환경적 배경, 관련 법령 및 기준 체계

## 2. 현황 및 문제점 (또는 이론적·공학적 배경)
- 기존 계획·설계·시공·관리 현장에서 발생하는 구조적 한계와 원인 분석 (다각적 분류)

## 3. 핵심 대책 및 공법·유형 비교
- 문제의 세부 요구사항을 빠짐없이 분해하여 대항목별로 심층 서술
- 공법·유형·재료·시스템별 특성, 장단점, 적용 조건, 정량 기준을 **마크다운 표**로 체계화
- 프로세스 또는 구조 개념을 텍스트 모식도/흐름도(`[단계1] → [단계2] → [단계3]`)로 표현

## 4. 단계별 실무 적용 방안 (계획 · 설계 · 시공 · 유지관리)
- 관련 법규 및 KDS 34 / KCS 34 등 설계·시공 기준과 연계한 구체적 검토 사항
- 현장 품질관리, 안전·하자 예방 포인트 및 실무 차별화 전략(국내외 적용 트렌드·신기술 포함)

## 5. 결론 및 기술사적 제언
- 핵심 요약과 함께 실무 전문가로서의 정책적·기술적 발전 제언"""

    return "\n".join([
        f"[출제 정보] {SUBJECT_NAME} / {q['year']}년 제{q['round']}회 / {q['period']}과목({q['period']}교시) {q['qNo']}번 ({score_text})",
        f"[문제]\n{q['text']}",
        "",
        structure,
    ])


def call_gemini(prompt, thinking_budget, max_retries=5):
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{urllib.parse.quote(GEMINI_MODEL, safe='')}:generateContent"
    gen_cfg = {
        "temperature": 0.35,
        # Gemini 2.5는 추론 토큰이 maxOutputTokens에 포함되므로 넉넉히 배정
        "maxOutputTokens": 16384 if thinking_budget is not None else 8192,
    }
    if thinking_budget is not None:
        gen_cfg["thinkingConfig"] = {"thinkingBudget": thinking_budget}

    body = json.dumps({
        "systemInstruction": {"parts": [{"text": SYSTEM_INSTRUCTION}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": gen_cfg,
    }).encode("utf-8")

    for attempt in range(max_retries):
        req = urllib.request.Request(
            url,
            data=body,
            headers={
                "Content-Type": "application/json",
                "x-goog-api-key": GEMINI_API_KEY,
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=240) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            candidates = data.get("candidates") or []
            if not candidates:
                raise RuntimeError(f"후보 응답 없음: {str(data)[:200]}")
            cand = candidates[0]
            parts = cand.get("content", {}).get("parts", [])
            text = "".join(p.get("text", "") for p in parts if not p.get("thought")).strip()
            if not text:
                raise RuntimeError(f"빈 응답 (finishReason={cand.get('finishReason')})")
            truncated = cand.get("finishReason") == "MAX_TOKENS"
            return text, truncated
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="ignore")
            if e.code in (429, 500, 503, 504) and attempt < max_retries - 1:
                wait = (15 * (2 ** attempt)) + random.uniform(1, 5)
                log(f"  ⏳ API 재시도 대기(HTTP {e.code}), {wait:.1f}초 후 ({attempt + 1}/{max_retries})")
                time.sleep(wait)
                continue
            raise RuntimeError(f"HTTP {e.code}: {err_body[:240]}")
        except Exception as e:
            if attempt < max_retries - 1:
                wait = 10 * (attempt + 1)
                log(f"  ⏳ 네트워크/응답 재시도 ({e}), {wait}초 대기")
                time.sleep(wait)
                continue
            raise


def save_to_firestore(doc_id, answer_text, prev_record=None):
    now_ms = int(time.time() * 1000)
    history = []
    if prev_record and isinstance(prev_record, dict) and prev_record.get("content"):
        prev_hist = prev_record.get("history") if isinstance(prev_record.get("history"), list) else []
        history = (
            prev_hist
            + [{
                "content": prev_record.get("content", ""),
                "authorType": prev_record.get("authorType", "gemini"),
                "authorLabel": prev_record.get("authorLabel", "제미나이"),
                "model": prev_record.get("model", ""),
                "updatedAt": prev_record.get("updatedAt", now_ms),
            }]
        )[-4:]

    record = {
        "content": answer_text,
        "authorType": "gemini",
        "authorLabel": "제미나이",
        "model": GEMINI_MODEL,
        "updatedAt": now_ms,
        "history": history,
    }
    payload = json.dumps({
        "fields": {
            "json": {"stringValue": json.dumps(record, ensure_ascii=False)},
            "updatedAt": {"integerValue": str(now_ms)},
        }
    }).encode("utf-8")

    url = f"{FB_BASE}/{urllib.parse.quote(doc_id, safe='')}{KEY_QS}"
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="PATCH",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        resp.read()


def process_one(q, prev_record, thinking_budget):
    t0 = time.time()
    ans, truncated = call_gemini(build_prompt(q), thinking_budget)
    save_to_firestore(q["id"], ans, prev_record=prev_record)
    return q["id"], len(ans), time.time() - t0, truncated


def main():
    if not GEMINI_API_KEY:
        log("❌ GEMINI_API_KEY Secret이 설정되지 않았습니다. GitHub Settings → Secrets and variables → Actions에 등록해 주세요.")
        sys.exit(1)

    target_rounds = parse_int_set(TARGET_ROUNDS_RAW)
    target_periods = parse_int_set(TARGET_PERIODS_RAW)
    thinking_budget = parse_thinking_budget()

    json_file = find_json_file()
    log(f"📂 기출 JSON 로드: {json_file}")
    with open(json_file, "r", encoding="utf-8") as f:
        raw = json.load(f)

    all_q = extract_questions(raw)
    targets = [
        q for q in all_q
        if q["year"] == TARGET_YEAR
        and (target_rounds is None or q["round"] in target_rounds)
        and (target_periods is None or q["period"] in target_periods)
    ]
    targets.sort(key=lambda x: (-x["round"], x["period"], x["qNo"], x["order"]))

    if not targets:
        years = sorted({q["year"] for q in all_q}, reverse=True)
        log(f"⚠️ {TARGET_YEAR}년 대상 문항이 없습니다. 파일 내 연도 목록: {years}")
        sys.exit(1)

    rounds_found = sorted({q["round"] for q in targets}, reverse=True)
    log(
        f"📘 대상: {TARGET_YEAR}년 (회차: {rounds_found}) / 총 {len(targets)}문항 | "
        f"모델: {GEMINI_MODEL} | 추론토큰: {thinking_budget} | 병렬: {MAX_WORKERS}"
    )

    existing_map = fetch_existing_docs([q["id"] for q in targets])
    todo = [q for q in targets if q["id"] not in existing_map] if SKIP_EXISTING else targets
    log(f"☁️ 기존 답안: {len(existing_map)}건 | ✍️ 작성 대상: {len(todo)}건 (skip_existing={SKIP_EXISTING})")

    if not todo:
        log("✅ 해당 조건의 모든 답안이 이미 Firestore에 저장되어 있습니다.")
        return

    t_start = time.time()
    ok, fail = 0, 0
    failed_ids = []
    truncated_ids = []

    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as ex:
        futures = {
            ex.submit(process_one, q, existing_map.get(q["id"]), thinking_budget): q
            for q in todo
        }
        for i, fut in enumerate(as_completed(futures), 1):
            q = futures[fut]
            try:
                doc_id, length, sec, truncated = fut.result()
                ok += 1
                warn = " [⚠️MAX_TOKENS 절단 확인]" if truncated else ""
                if truncated:
                    truncated_ids.append(doc_id)
                log(f"[{i}/{len(todo)}] ✅ {doc_id} ({length:,}자, {sec:.1f}초){warn}")
            except Exception as e:
                fail += 1
                failed_ids.append(q["id"])
                log(f"[{i}/{len(todo)}] ❌ {q['id']} 실패 -> {e}")

    elapsed_min = (time.time() - t_start) / 60
    log(f"\n🏁 완료 ({elapsed_min:.1f}분 소요) | 성공 {ok}건 / 실패 {fail}건")
    if truncated_ids:
        log(f"⚠️ 길이 상한으로 잘린 문항: {truncated_ids}")
    if failed_ids:
        log(f"❌ 실패 문항 (같은 설정으로 재실행 시 실패분만 보충): {failed_ids}")
        sys.exit(1)


if __name__ == "__main__":
    main()
