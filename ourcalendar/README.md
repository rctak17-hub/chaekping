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
| `sw.js` | 서비스 워커 — 앱 껍데기만 캐시(서버·날씨 응답은 캐시하지 않음), 알림 누르면 채팅 탭으로 |
| `icons/` | 192/512/maskable 아이콘과 iOS `apple-touch-icon`(180), favicon |

## 새 채팅 알림 (웹 v1.1)

안드로이드 앱 v1.6 과 같은 규칙을 서버 수정 없이 `getChat` 응답만으로 판단한다.

- 기준선(`ourcal_web_chat_alert_v1` 의 `baseline` seq) 이후에 올라온, **내 이름이 아닌** 메시지만 알린다.
- 처음 연 때는 과거 채팅이 몰려 울리지 않도록 최신 seq 만 기준선으로 저장한다.
- 확인 주기: 채팅 탭을 보는 중 6초, 다른 탭이면 **15초**(앱이 화면에 떠 있을 때만). 탭 포커스·가시성 복귀 시 바로 한 번.
- 알리는 방법: 상단 배너 + 짧은 알림음 + 채팅 탭 배지, 그리고 알림 권한이 `granted` 면 시스템 알림(제목 `우리달력 새 채팅`, 본문 `보낸사람: 내용`, 80자 요약).
- 채팅 탭을 보고 있으면 알림 없이 기준선만 넘긴다. 설정에 ON/OFF 스위치(기본 ON)·알림 권한 허용·테스트 알림이 있다.

**한계**: 웹앱(특히 아이폰 홈 화면 앱)은 앱을 완전히 닫거나 백그라운드에 두면 별도 Web Push 서버 없이는 알림이 오지 않는다.
앱을 열어 두거나 다시 화면에 올릴 때 확인된다. 아이폰 시스템 알림은 iOS 16.4+ 홈 화면 앱에서만 된다.

점검용으로 `window.OURCAL_CONFIG = { chatAlertMs: 600 }` 처럼 확인 주기를 줄일 수 있고,
`window.__ourcalChatAlert` 로 판정 로직(`plan` 등)을 직접 부를 수 있다(테스트 전용).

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
export PLAYWRIGHT_BROWSERS_PATH=/workspace/.pw-browsers
export LD_LIBRARY_PATH=/workspace/libs/usr/lib/x86_64-linux-gnu
python3 tools/verify.py             # 실제 서버로 읽기 점검 + 아이폰/데스크톱 스크린샷
python3 tools/verify_crud.py        # 모의 서버로 일정·이모지·댓글·채팅 쓰기 점검
python3 tools/verify_extras.py      # 채널·달 이동·초대 코드·편집창 삭제
python3 tools/verify_old_server.py  # 예전 서버(v1.0)에서도 달력이 깨지지 않는지
python3 tools/verify_chat_alert.py  # 새 채팅 알림(판정 로직·배너·배지·시스템 알림·설정) 53개 점검
python3 tools/make_icons.py         # 아이콘 다시 만들기
```

`verify_chat_alert.py` 는 알림 권한(`granted`)을 다루려고 `/workspace/.pw-browsers/chromium-*/chrome-linux64/chrome`
(Chrome for Testing)을 먼저 쓰고, 없으면 기본 브라우저로 돌린다.
