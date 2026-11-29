# 우리달력 (웹)

가족이 함께 쓰는 공유 달력의 **브라우저 판**입니다. 안드로이드 앱(v1.5)과 같은 서버(Google Apps Script)를
그대로 쓰므로, 폰 앱에서 넣은 일정이 웹에도 바로 보이고 그 반대도 됩니다.

- 주소: https://rctak17-hub.github.io/chaekping/ourcalendar/
- 아이폰: 사파리에서 열고 **공유 → 홈 화면에 추가** (주소창 없는 앱처럼 실행)
- 안드로이드: 크롬에서 열고 **홈 화면에 추가**

## 들어 있는 것

| 파일 | 설명 |
| --- | --- |
| `index.html` | 앱 전체(HTML·CSS·JS 한 파일) |
| `manifest.json` | PWA 매니페스트(이름·아이콘·standalone·바로가기) |
| `sw.js` | 서비스 워커 — 앱 껍데기만 캐시(서버·날씨 응답은 캐시하지 않음) |
| `icons/` | 192/512/maskable 아이콘과 iOS `apple-touch-icon`(180), favicon |

## 서버 API (우리달력-AppsScript.gs v1.4.0과 동일)

- `GET ?action=ping` — 서버 상태·기능 목록(`features`)
- `GET ?action=list&room&since` — 일정 전체/증분
- `POST {action:"sync"|"upsert"|"delete", room, events, since, id, updatedAt}`
- `POST {action:"toggleReaction", eventId, emoji, author, active, updatedAt}`
- `POST {action:"addComment"|"deleteComment", eventId, id, author, text, createdAt, updatedAt}`
- `GET ?action=social` — 반응·댓글 요약, `chatSeq`
- `GET ?action=getChat&room&since` / `POST {action:"sendChat", id, author, text, createdAt}`

브라우저에서는 `Content-Type: text/plain;charset=utf-8` 로 POST합니다(사전 요청 없는 단순 요청 →
Apps Script가 302로 넘겨 주는 응답을 그대로 읽을 수 있음). POST가 막히면 서버가 열어 둔
`GET ?action=...&payload={...}` 대체 경로로 한 번 더 시도합니다.

## 배포

이 폴더는 `rctak17-hub/chaekping` 저장소의 `gh-pages` 브랜치에서 `/ourcalendar/` 경로로 서빙됩니다.
책핑 독서장(`/index.html`)과 같은 브랜치를 쓰므로, 고칠 때는 `gh-pages` 를 최신으로 받은 뒤
이 폴더만 바꿔 커밋하고 `main` 에도 같은 내용을 올려 두면 됩니다.

## 점검 스크립트 (작업 환경)

```bash
cd projects/ourcalendar-web
python3 tools/verify.py             # 실제 서버로 읽기 점검 + 아이폰/데스크톱 스크린샷
python3 tools/verify_crud.py        # 모의 서버로 일정·이모지·댓글·채팅 쓰기 점검
python3 tools/verify_old_server.py  # 예전 서버(v1.0)에서도 달력이 깨지지 않는지
python3 tools/make_icons.py         # 아이콘 다시 만들기
```
