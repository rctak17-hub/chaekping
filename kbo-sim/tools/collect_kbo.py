#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
KBO 공식 기록실(www.koreabaseball.com) 수집 → kbo-sim/data.json · data.js 생성

- 대상: 10개 구단의 타자 기본+세부기록, 투수 기본+세부기록 (정규시즌, 구단별 시즌 누적)
- 신규 선수(이전 data.json에 없던 pid)만 KBO 선수 상세페이지에서 포지션·투타·등번호를 추가 수집
- 정중한 수집: 페이지 사이 1.2초 대기, 실패 시 3회까지 재시도

사용:
  python3 tools/collect_kbo.py                       # ../data.json, ../data.js 갱신
  python3 tools/collect_kbo.py --out-dir .. --season 2026
  python3 tools/collect_kbo.py --no-details          # 신규 선수 상세 수집 생략(빠름)
  python3 tools/collect_kbo.py --dry-run             # 파일 쓰지 않고 결과만 출력

GitHub Actions 워크플로(.github/workflows/kbo-data.yml)에서 매일 KST 05:00 자동 실행.
"""
import argparse
import datetime as dt
import html as H
import http.cookiejar
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request

BASE = "https://www.koreabaseball.com"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/124.0 Safari/537.36")
TEAMS = [("SS", "삼성"), ("SK", "SSG"), ("LG", "LG"), ("HT", "KIA"), ("OB", "두산"),
         ("KT", "KT"), ("HH", "한화"), ("LT", "롯데"), ("NC", "NC"), ("WO", "키움")]
TEAM_FULL = {
    "SS": ("삼성", "삼성 라이온즈", "#074CA1", "#3B82F6"),
    "SK": ("SSG", "SSG 랜더스", "#CE0E2D", "#EF4444"),
    "LG": ("LG", "LG 트윈스", "#C30452", "#E0457B"),
    "HT": ("KIA", "KIA 타이거즈", "#EA0029", "#F0435C"),
    "OB": ("두산", "두산 베어스", "#131230", "#6E6BA8"),
    "KT": ("KT", "KT 위즈", "#1D1D1F", "#A7ADB5"),
    "HH": ("한화", "한화 이글스", "#FF6600", "#FF8A3D"),
    "LT": ("롯데", "롯데 자이언츠", "#041E42", "#D00F31"),
    "NC": ("NC", "NC 다이노스", "#315288", "#5B82BE"),
    "WO": ("키움", "키움 히어로즈", "#570514", "#A32A3E"),
}
PAGES = {
    "hb1": "/Record/Player/HitterBasic/Basic1.aspx",
    "hb2": "/Record/Player/HitterBasic/Basic2.aspx",
    "pb1": "/Record/Player/PitcherBasic/Basic1.aspx",
    "pb2": "/Record/Player/PitcherBasic/Basic2.aspx",
}
FORM_PREFIX = "ctl00$ctl00$ctl00$cphContents$cphContents$cphContents$"
POLITE_DELAY = 1.2


def kst_now():
    return dt.datetime.utcnow() + dt.timedelta(hours=9)


def log(*a):
    print(*a, flush=True)


def make_opener():
    cj = http.cookiejar.CookieJar()
    op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
    op.addheaders = [("User-Agent", UA),
                     ("Accept-Language", "ko-KR,ko;q=0.9"),
                     ("Referer", BASE + "/Record/Player/HitterBasic/Basic1.aspx")]
    return op


def fetch(op, path, data=None, tries=3):
    body = urllib.parse.urlencode(data).encode() if data is not None else None
    url = path if path.startswith("http") else BASE + path
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, data=body)
            with op.open(req, timeout=45) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:  # noqa: BLE001 - 네트워크 오류는 재시도
            last = e
            log("  retry %d/%d %s (%s)" % (i + 1, tries, url, e))
            time.sleep(2.5 * (i + 1))
    raise RuntimeError("fetch failed: %s (%s)" % (url, last))


def form_fields(page):
    f = {}
    for m in re.finditer(r'<input[^>]*type="hidden"[^>]*>', page):
        tag = m.group(0)
        n = re.search(r'name="([^"]+)"', tag)
        v = re.search(r'value="([^"]*)"', tag)
        if n:
            f[n.group(1)] = H.unescape(v.group(1)) if v else ""
    return f


def parse_rows(page):
    rows = []
    tb = re.search(r"<tbody.*?</tbody>", page, re.S)
    if not tb:
        return rows
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", tb.group(0), re.S):
        pid = re.search(r"playerId=(\d+)", tr)
        name = re.search(r">([^<>]+)</a>", tr)
        if not (pid and name):
            continue
        d = {}
        for cid, val in re.findall(r'<td[^>]*data-id="([^"]+)"[^>]*>([^<]*)</td>', tr):
            d[cid] = val.strip()
        team = ""
        for t in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S):
            s = re.sub(r"<[^>]+>", "", t).strip()
            if s in [n for _, n in TEAMS]:
                team = s
                break
        d["_pid"] = pid.group(1)
        d["_name"] = H.unescape(name.group(1).strip())
        d["_team"] = team
        rows.append(d)
    return rows


def _form_base(page, season, code):
    data = form_fields(page)
    data[FORM_PREFIX + "ddlSeason$ddlSeason"] = str(season)
    data[FORM_PREFIX + "ddlSeries$ddlSeries"] = "0"
    data[FORM_PREFIX + "ddlTeam$ddlTeam"] = code
    data[FORM_PREFIX + "ddlPos$ddlPos"] = ""
    data[FORM_PREFIX + "ddlSituation$ddlSituation"] = ""
    data[FORM_PREFIX + "ddlSituationDetail$ddlSituationDetail"] = ""
    data["__EVENTTARGET"] = ""
    data["__EVENTARGUMENT"] = ""
    return data


def team_form(op, path, season, code, max_pages=6):
    """구단 필터를 적용하고, 30행씩 넘어가는 페이지를 끝까지 따라가며 모은다."""
    page = fetch(op, path)
    data = _form_base(page, season, code)
    data["__EVENTTARGET"] = FORM_PREFIX + "ddlTeam$ddlTeam"
    time.sleep(POLITE_DELAY)
    page = fetch(op, path, data)
    rows = parse_rows(page)
    allrows, seen = list(rows), set(r["_pid"] for r in rows)
    n = 2
    while len(rows) >= 30 and n <= max_pages:
        data = _form_base(page, season, code)
        data["__EVENTTARGET"] = FORM_PREFIX + "ucPager$btnNo%d" % n
        time.sleep(POLITE_DELAY)
        page = fetch(op, path, data)
        rows = parse_rows(page)
        new = [r for r in rows if r["_pid"] not in seen]
        if not new:
            break
        for r in new:
            seen.add(r["_pid"])
        allrows += new
        n += 1
    return allrows


def probe_season(op, season):
    """해당 시즌에 기록이 있는지 삼성 타자 기본기록으로 확인."""
    try:
        return len(team_form(op, PAGES["hb1"], season, "SS"))
    except Exception as e:  # noqa: BLE001
        log("  season probe failed:", e)
        return 0


def pick_season(op, want):
    """요청 시즌에 데이터가 없으면(시즌 초·비시즌) 직전 시즌으로 넘어간다."""
    for s in [want, want - 1, want - 2]:
        n = probe_season(op, s)
        log("  season %s → 삼성 타자 %d명" % (s, n))
        if n >= 20:
            return s
        if s == want - 2:
            return s
    return want


def collect_raw(op, season):
    raw = {}
    for key, path in PAGES.items():
        raw[key] = {}
        for code, tname in TEAMS:
            rows = team_form(op, path, season, code)
            raw[key][code] = rows
            log("  %s %s(%s) %d행" % (key, tname, code, len(rows)))
    return raw


def parse_pos(pos, default_pos="내야수", default_throw="우", default_bat="우"):
    """'내야수(우투좌타)' → ('내야수','우','좌')"""
    pos = pos or ""
    m = re.match(r"^([^(]+?)\s*(?:\((?:([우좌])투)?(?:([우좌])타)?\))?$", pos.strip())
    if not m:
        return default_pos, default_throw, default_bat
    return ((m.group(1) or default_pos).strip(),
            m.group(2) or default_throw,
            m.group(3) or default_bat)


def details_from_prev(prev):
    """이전 data.json에서 pid별 포지션·투타·등번호를 재사용.

    등번호가 비어 있는 항목은 상세페이지를 못 받은 기본값일 수 있으므로 건너뛴다.
    """
    det = {}
    if not prev:
        return det
    for h in prev.get("hitters", []):
        if not h.get("no"):
            continue
        det[str(h.get("pid"))] = {"no": h.get("no") or "", "pos": "%s(%s투%s타)" % (
            h.get("pos") or "내야수", h.get("throw") or "우", h.get("bat") or "우")}
    for p in prev.get("pitchers", []):
        if p.get("no") and str(p.get("pid")) not in det:
            det[str(p.get("pid"))] = {"no": p.get("no") or "", "pos": "투수(%s투우타)" % (
                p.get("throw") or "우")}
    return det


def fetch_details(op, hpids, ppids, det, limit=700, cache_path=None):
    """상세페이지에서 포지션·투타·등번호 수집(이미 아는 선수는 건너뜀, 최대 limit명).

    결과는 cache_path(JSON)에 수시로 저장해 중간에 끊겨도 이어서 받을 수 있게 한다.
    """
    todo = [("HitterDetail", p, "내야수(우투우타)") for p in hpids if p not in det]
    todo += [("PitcherDetail", p, "투수(우투우타)") for p in ppids if p not in det]
    todo = todo[:limit]
    if not todo:
        return 0
    log("  상세페이지 수집 대상 %d명" % len(todo))
    got = 0
    for kind, pid, default_pos in todo:
        try:
            page = fetch(op, "/Record/Player/%s/Basic.aspx?playerId=%s" % (kind, pid), tries=2)
            t = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " | ", page))

            def grab(label):
                m = re.search(r"%s:\s*\|\s*\|\s*([^|]+?)\s*\|" % label, t)
                return m.group(1).strip() if m else ""

            det[pid] = {"no": grab("등번호").replace("No.", "").strip(),
                        "pos": grab("포지션") or default_pos}
            got += 1
            if got % 10 == 0 and cache_path:
                save_cache(cache_path, det)
                log("  상세 %d/%d …" % (got, len(todo)))
        except Exception as e:  # noqa: BLE001
            log("  상세 실패 %s (%s)" % (pid, e))
        time.sleep(0.9)
    if cache_path:
        save_cache(cache_path, det)
    return got


def save_cache(path, det):
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fp:
            json.dump(det, fp, ensure_ascii=False, indent=0, sort_keys=True)
        os.replace(tmp, path)
    except Exception as e:  # noqa: BLE001
        log("  상세 캐시 저장 실패:", e)


def num(x, d=0.0):
    try:
        return float(x)
    except Exception:  # noqa: BLE001
        return d


def ip2f(s):
    s = (s or "").strip()
    m = re.match(r"^(\d+)\s+(\d)/(\d)$", s)
    if m:
        return round(int(m.group(1)) + int(m.group(2)) / int(m.group(3)), 2)
    try:
        return float(s)
    except Exception:  # noqa: BLE001
        return 0.0


def build(raw, det, season):
    hitters, pitchers = [], []
    for code, tname in TEAMS:
        b1 = {r["_pid"]: r for r in raw["hb1"].get(code, [])}
        b2 = {r["_pid"]: r for r in raw["hb2"].get(code, [])}
        for pid, r in b1.items():
            pa = int(num(r.get("PA_CN")))
            if pa < 30:
                continue
            s = b2.get(pid, {})
            d = det.get(pid, {})
            ppos, throw, bat = parse_pos(d.get("pos") or "")
            ab, h, b2c = int(num(r.get("AB_CN"))), int(num(r.get("HIT_CN"))), int(num(r.get("H2_CN")))
            b3, hr = int(num(r.get("H3_CN"))), int(num(r.get("HR_CN")))
            bb, so, hbp = int(num(s.get("BB_CN"))), int(num(s.get("KK_CN"))), int(num(s.get("HP_CN")))
            sf = int(num(r.get("SF_CN")))
            obp, slg, ops = num(s.get("OBP_RT")), num(s.get("SLG_RT")), num(s.get("OPS_RT"))
            if not obp and (ab + bb + hbp + sf):
                obp = (h + bb + hbp) / (ab + bb + hbp + sf)
            if not slg and ab:
                slg = (h + b2c + 2 * b3 + 3 * hr) / ab
            hitters.append({
                "pid": pid, "team": code, "name": r["_name"], "pos": ppos,
                "bat": bat, "throw": throw, "no": (d.get("no") or "").replace("No.", ""),
                "g": int(num(r.get("GAME_CN"))), "pa": pa, "ab": ab, "r": int(num(r.get("RUN_CN"))),
                "h": h, "b2": b2c, "b3": b3, "hr": hr, "rbi": int(num(r.get("RBI_CN"))),
                "bb": bb, "ibb": int(num(s.get("IB_CN"))), "hbp": hbp, "so": so,
                "sf": sf, "sh": int(num(r.get("SH_CN"))),
                "avg": round(num(r.get("HRA_RT")), 3), "obp": round(obp, 3),
                "slg": round(slg, 3), "ops": round(ops if ops else obp + slg, 3),
            })

        p1 = {r["_pid"]: r for r in raw["pb1"].get(code, [])}
        p2 = {r["_pid"]: r for r in raw["pb2"].get(code, [])}
        for pid, r in p1.items():
            g = int(num(r.get("GAME_CN")))
            ip = ip2f(r.get("INN2_CN"))
            if g < 3 or ip < 3:
                continue
            t = p2.get(pid, {})
            d = det.get(pid, {})
            _, throw, _ = parse_pos(d.get("pos") or "투수(우투우타)", "투수", "우", "우")
            sv, hold = int(num(r.get("SV_CN"))), int(num(r.get("HOLD_CN")))
            role = "SP" if ip / max(g, 1) >= 3.0 and g >= 8 else ("CL" if sv >= 10 else "RP")
            pitchers.append({
                "pid": pid, "team": code, "name": r["_name"], "role": role, "throw": throw,
                "no": (d.get("no") or "").replace("No.", ""),
                "g": g, "ip": ip, "era": num(r.get("ERA_RT")), "whip": num(r.get("WHIP_RT")),
                "w": int(num(r.get("W_CN"))), "l": int(num(r.get("L_CN"))), "sv": sv, "hold": hold,
                "h": int(num(r.get("HIT_CN"))), "hr": int(num(r.get("HR_CN"))),
                "bb": int(num(r.get("BB_CN"))), "hbp": int(num(r.get("HP_CN"))), "so": int(num(r.get("KK_CN"))),
                "r": int(num(r.get("R_CN"))), "er": int(num(r.get("ER_CN"))),
                "tbf": int(num(t.get("PA_CN"))) or max(int(ip * 4.3), 1), "oavg": num(t.get("OAVG_RT")),
                "qs": int(num(t.get("QS_CN"))),
            })

    hitters.sort(key=lambda x: (x["team"], -x["pa"], x["name"]))
    pitchers.sort(key=lambda x: (x["team"], -x["ip"], x["name"]))

    PA = sum(x["pa"] for x in hitters) or 1
    tot = {k: sum(x[k] for x in hitters) for k in ["ab", "h", "b2", "b3", "hr", "bb", "hbp", "so", "sf"]}
    league = {
        "pa": PA,
        "bb": (tot["bb"] + tot["hbp"]) / PA,
        "so": tot["so"] / PA,
        "h1": (tot["h"] - tot["b2"] - tot["b3"] - tot["hr"]) / PA,
        "b2": tot["b2"] / PA, "b3": tot["b3"] / PA, "hr": tot["hr"] / PA,
        "h": tot["h"] / PA,
        "avg": tot["h"] / max(tot["ab"], 1),
    }
    league["obp"] = (tot["h"] + tot["bb"] + tot["hbp"]) / max(tot["ab"] + tot["bb"] + tot["hbp"] + tot["sf"], 1)
    league["slg"] = (tot["h"] + tot["b2"] + 2 * tot["b3"] + 3 * tot["hr"]) / max(tot["ab"], 1)

    TPA = sum(p["tbf"] for p in pitchers) or 1
    pleague = {
        "k": sum(p["so"] for p in pitchers) / TPA,
        "bb": sum(p["bb"] + p["hbp"] for p in pitchers) / TPA,
        "hr": sum(p["hr"] for p in pitchers) / TPA,
        "hit": sum(p["h"] for p in pitchers) / TPA,
    }

    now = kst_now()
    teams = [{"code": c, "name": TEAM_FULL[c][0], "full": TEAM_FULL[c][1],
              "color": TEAM_FULL[c][2], "bar": TEAM_FULL[c][3]} for c, _ in TEAMS]
    return {
        "meta": {
            "source": "KBO 공식 홈페이지 기록실 (www.koreabaseball.com)",
            "url": BASE + PAGES["hb1"],
            "season": "%d KBO 정규시즌" % season,
            "series": "KBO 정규시즌 (ddlSeries=0)",
            "basis": "구단별 시즌 전체 누적 기록(%d 정규시즌, 구단당 최대 144경기) — "
                     "타자 기본기록(Basic1)+세부기록(Basic2), 투수 기본기록(Basic1)+세부기록(Basic2)" % season,
            "collectedAt": now.strftime("%Y-%m-%d %H:%M") + " (KST)",
            "collectedISO": now.strftime("%Y-%m-%dT%H:%M:%S+09:00"),
            "teamCount": len(teams), "hitterCount": len(hitters), "pitcherCount": len(pitchers),
            "note": "선수별 포지션·투타·등번호는 KBO 선수 상세페이지에서 수집(기존 값 유지, 신규 선수만 추가 수집). "
                    "투수 보직은 이닝/경기(IP/G≥3, G≥8)=선발, 세이브 10+=마무리, 나머지 불펜으로 분류.",
            "generator": "kbo-sim/tools/collect_kbo.py",
        },
        "league": {k: round(v, 5) for k, v in league.items()},
        "pitcherLeague": {k: round(v, 5) for k, v in pleague.items()},
        "teams": teams,
        "hitters": hitters,
        "pitchers": pitchers,
    }


def write_outputs(out, out_dir):
    json_path = os.path.join(out_dir, "data.json")
    js_path = os.path.join(out_dir, "data.js")
    payload = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    tmp = json_path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fp:
        fp.write(payload)
    os.replace(tmp, json_path)

    season = out["meta"]["season"].split()[0]
    js = ("/* KBO %s 정규시즌 기록 (KBO 공식 기록실 수집, %s) */\n"
          "window.KBO_DATA=" % (season, out["meta"]["collectedAt"]))
    tmp = js_path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fp:
        fp.write(js)
        fp.write(payload)
        fp.write(";\n")
    os.replace(tmp, js_path)
    return json_path, js_path


def main():
    ap = argparse.ArgumentParser()
    here = os.path.dirname(os.path.abspath(__file__))
    ap.add_argument("--out-dir", default=os.path.dirname(here))
    ap.add_argument("--season", type=int, default=int(os.environ.get("KBO_SEASON") or kst_now().year))
    ap.add_argument("--no-details", action="store_true")
    ap.add_argument("--details-only", action="store_true",
                    help="기록 수집 없이, 현재 data.json의 선수 상세(포지션·투타·등번호)만 채운다")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    out_dir = os.path.abspath(args.out_dir)
    prev = None
    prev_path = os.path.join(out_dir, "data.json")
    if os.path.exists(prev_path):
        try:
            prev = json.load(open(prev_path, encoding="utf-8"))
        except Exception as e:  # noqa: BLE001
            log("이전 data.json 읽기 실패:", e)

    op = make_opener()
    det = {}
    cache_path = os.path.join(out_dir, "tools", "details.json")
    if os.path.exists(cache_path):
        try:
            det = json.load(open(cache_path, encoding="utf-8"))
            log("상세 캐시 %d명 불러옴" % len(det))
        except Exception as e:  # noqa: BLE001
            log("상세 캐시 읽기 실패:", e)

    if args.details_only:
        hpids = [str(h["pid"]) for h in (prev or {}).get("hitters", [])]
        ppids = [str(p["pid"]) for p in (prev or {}).get("pitchers", [])]
        n = fetch_details(op, hpids, ppids, det, cache_path=cache_path)
        log("상세 %d명 추가 · 캐시 %d명" % (n, len(det)))
        return 0

    log("KBO 기록실 수집 시작 · 요청 시즌 %d" % args.season)
    season = pick_season(op, args.season)
    raw = collect_raw(op, season)

    for pid, v in details_from_prev(prev).items():
        det.setdefault(pid, v)

    if not args.no_details:
        hpids, ppids = [], []
        for code, rows in raw["hb1"].items():
            hpids += [r["_pid"] for r in rows if int(num(r.get("PA_CN"))) >= 30]
        for code, rows in raw["pb1"].items():
            ppids += [r["_pid"] for r in rows if int(num(r.get("GAME_CN"))) >= 3 and ip2f(r.get("INN2_CN")) >= 3]
        fetch_details(op, hpids, ppids, det, cache_path=cache_path)
    else:
        det = details_from_prev(prev)

    out = build(raw, det, season)
    m = out["meta"]
    log("수집 완료 · 시즌 %s · 타자 %d명 / 투수 %d명 · %s"
        % (m["season"], m["hitterCount"], m["pitcherCount"], m["collectedAt"]))

    if args.dry_run:
        print(json.dumps(out["league"], ensure_ascii=False))
        return 0
    if m["hitterCount"] < 50 or m["pitcherCount"] < 50:
        log("!! 수집 결과가 비정상적으로 적습니다. 파일을 덮어쓰지 않습니다.")
        return 2
    json_path, js_path = write_outputs(out, out_dir)
    log("저장:", json_path, "/", js_path)
    return 0


if __name__ == "__main__":
    sys.exit(main())
