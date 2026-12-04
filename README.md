# AI 다중 회의실 & 단톡방 — 플레이스토어 배포 패키지

`ai-meeting-room-v4.html` 하나로 만들어진 웹앱을 **구글 플레이스토어에 올릴 수 있는 안드로이드 앱**으로 만드는 패키지입니다.
같은 앱을 두 가지 방법으로 스토어에 올릴 수 있어요. 편한 쪽을 고르세요.

> **라이브 주소 (배포 완료):** https://vipbong3379-gif.github.io/vip777/  
> 저장소: https://github.com/vipbong3379-gif/vip777

### 최근 수정 (2026-12-04 · 📎 사진·파일 첨부)

- **입력창 왼쪽에 📎 버튼이 생겼습니다.** 사진(`image/*`)과 텍스트 파일(`.txt`·`.md`·`.csv`·`.json`·`.html`·`.js`·`.css`·`.log` 등)을 붙일 수 있고, 고르면 입력창 위에 **미리보기 칩**(사진 썸네일 또는 📄 파일 아이콘 + 파일명 + 크기 + ✕ 빼기)이 뜹니다. 글 없이 **첨부만 보내도** 회의·후속 대화·단톡방이 시작됩니다.
- **사진은 보내기 전에 폰에서 한 번 줄입니다.** 긴 변 1024px · JPEG 품질 0.82로 캔버스에서 다시 그려 모바일 업로드가 빠르고 API 용량 제한 안에 들어갑니다. (투명 PNG는 흰 배경으로 채워 검게 나오지 않게 했습니다)
- **사진은 다섯 AI 모두에게 실제 이미지로 들어갑니다.** Gemini는 `inlineData`, ChatGPT는 `image_url`(Responses API는 `input_image`), Claude는 `image`(base64), Groq·OpenRouter도 `image_url`로 보냅니다. **이미지를 못 읽는 텍스트 전용 모델이 400/404로 거절하면** 그 모델에 텍스트-only로 한 번 더 보내면서 `[첨부 이미지: 파일명 — 이 모델은 이미지 직접 인식을 지원하지 않아 텍스트 문맥으로 참여합니다]` 한 줄을 붙입니다. 그래서 한 모델이 사진을 못 봐도 회의가 멈추지 않습니다.
- **텍스트 파일은 본문이 프롬프트 문맥에 들어가서 모든 AI가 함께 읽습니다.** 아주 큰 파일은 앞 **12,000자**까지만 넣고 `[안내: 파일이 길어 앞부분 12000자만 넣었습니다…]`를 붙입니다. (파일은 최대 12MB까지)
- **보낸 첨부는 사용자 말풍선(짙은 남색) 안에 남습니다** — 사진은 썸네일, 파일은 이름·크기 배지. 첨부를 보낸 직후 대화가 끝나면 슬롯이 비워지고, **요약 복사 · `.md` 저장에는 `[첨부: 파일명]`** 이 함께 남습니다.
- **API 키 없는 데모도 첨부 이름을 자연스럽게 언급합니다.** 예: “올려주신 사진 'photo.jpg' 봤어요. …” · 마무리 정리에는 “첨부한 'notes.md' 자료를 근거로 삼음”이 근거에 들어갑니다.
- 설치형 앱(PWA)에도 바로 반영되도록 Service Worker 캐시를 `ai-meeting-room-shell-v10`으로 올렸습니다.
- 검사: `npm test` (108개 — 첨부 상태·미리보기·텍스트 문맥·제공사별 멀티모달 본문·텍스트-only 우회·데모 언급·요약 표시·sw v10 포함) · `npm run check:js`. `downloads/ai-meeting-room-v4.html`도 `www/index.html`에서 다시 만들었습니다.

### 최근 수정 (2026-12-04 · 회의실 티키타카 · 얼굴 이모지 10종)

- **회의실 모드가 매 턴 불릿 요약을 쌓지 않고, 짧게 주고받는 티키타카로 말합니다.** 그동안에는 발언마다 `**소제목**` 불릿 2~4개짜리 요약문이 나와서 “서로 요약만 늘어놓는다”는 느낌이었습니다. 이제 일반 발언은 **2~4문장, 100~200자 줄글**로 짧게 말하고, 앞 발언자의 **이름을 부르며 맞장구·허점 찌르기·성격대로 한마디 농담**으로 바로 받아칩니다. 불릿·소제목·번호 목록은 쓰지 않습니다. (`sysPrompt`·`userPrompt`·후속 프롬프트)
- **마무리 정리(결론·결정 근거·바로 할 일 체크리스트)는 마지막 턴에서만 나옵니다.** 회의가 끝날 때 한 번, 지금까지의 티키타카를 하나로 묶어 실행 계획으로 정리합니다.
- **성격 프리셋 10종의 이모지를 전부 얼굴 이모지로 바꿨습니다.** 🤬 은근한 팩트폭력기 · 😤 무조건 반대 싸움닭 · 😵‍💫 뜬구름 사이비 예언자 · 🥺 매사에 상처받는 소심이 · 😏 능글맞은 바람둥이 · 🤓 지적 허영심 폭발 똑똑이 · 😈 이중인격자 · 😡 분노조절장애 다혈질 · 🥰 감성 로맨티스트 · 😎 느긋한 동네 형/누나 — 드롭다운·말풍선·참여자 스트립·슬롯 카드 아바타가 모두 같은 얼굴로 바뀝니다. (예전 `🥊`·`🔮`·`💔`·`🧠`·`🎭`·`🔥`·`💕` 제거)
- **API 키 없이 보는 데모도 같은 티키타카로 말합니다.** 성격마다 짧게 받아치는 대사를 두고 주제에 맞는 근거 한 문장을 얹어, 데모에서도 요약문이 아니라 대화가 이어집니다. 데모 후속 답변도 짧은 대화체입니다.
- 설치형 앱(PWA)에도 바로 반영되도록 Service Worker 캐시를 `ai-meeting-room-shell-v9`으로 올렸습니다.
- 검사: `npm test` (88개 — 티키타카 프롬프트·데모 대사 길이/불릿 금지/이름 부르기·마무리 턴 형식·얼굴 이모지 10종 포함) · `npm run check:js`. `downloads/ai-meeting-room-v4.html`도 `www/index.html`에서 다시 만들었습니다.

### 이전 수정 (2026-12-04 · 대화창 아바타에 성격 이모지)

- **대화창 아바타가 숫자 대신 그 슬롯 성격의 이모지를 보여 줍니다.** 말풍선(`1`~`5` → `🤬`·`😤`·`😵‍💫`·`🥺`·`😏`·`🤓`·`😈`·`😡`·`🥰`·`😎`), 응답을 기다리는 입력중 표시, 위쪽 참여자 스트립, ☰ 메뉴의 슬롯 카드 머리까지 같은 이모지를 씁니다. 직접 입력 슬롯은 서로 구분되도록 예전처럼 슬롯 번호(`1`~`5`)를 그대로 씁니다.
- **이모지가 동그란 아바타 안에서 잘리지 않게 크기를 칸마다 맞췄습니다.** 기본 아바타 34px → 이모지 17px, 단톡방 말풍선 30px → 15px, 참여자 스트립 19px → 12px, 슬롯 카드 27px → 14px. 숫자용 굵은 글꼴 대신 이모지에 맞는 줄높이로 그려 위아래로 삐져나오지 않습니다.
- **메뉴에서 성격을 바꾸면 슬롯 카드 아바타도 그 자리에서 바뀝니다.**(`paintPreset` 이 `slotAvatar` 를 다시 칠합니다) 참여자 스트립은 바로, 아직 대화가 없는 환영 화면의 AI 목록도 그 자리에서 다시 그려 같은 이모지로 맞춥니다.
- 설치형 앱(PWA)에도 바로 반영되도록 Service Worker 캐시를 `ai-meeting-room-shell-v8`으로 올렸습니다. (`install` 의 `skipWaiting()` · `activate` 의 `clients.claim()` 그대로 — 업데이트가 대기하지 않고 바로 적용됩니다)
- 검사: `npm test` (80개 — 성격별 이모지·직접 입력 번호·말풍선/입력중/참여자 스트립/슬롯 카드 렌더링·성격 변경 시 갱신·CSS·서비스 워커) · `npm run check:js`. `downloads/ai-meeting-room-v4.html`도 `www/index.html`에서 다시 만들었습니다.

### 이전 수정 (2026-12-04 · OpenRouter 한글 헤더 오류 수정)

- **OpenRouter가 `Failed to execute 'fetch' … String contains non ISO-8859-1 code point`로 막히던 문제를 고쳤습니다.** OpenRouter 요청에 붙이던 `X-Title: AI 다중 회의실`의 한글이 원인이었습니다. 브라우저 `fetch`는 헤더에 ISO-8859-1(0x00~0xFF) 밖의 글자가 있으면 요청을 보내지도 않고 TypeError를 던집니다. 이제 `X-Title`은 순수 ASCII `AI Meeting Room`입니다. (그동안 OpenRouter를 고른 회의만 실패하고 나머지 AI는 답했기 때문에 “OpenRouter만 계속 실패”로 보였습니다)
- **다섯 제공사(Gemini·ChatGPT·Claude·Groq·OpenRouter)의 모든 요청 헤더를 같은 기준으로 점검합니다.** 새 테스트 `test/header-iso-8859-1.test.mjs`가 실제 요청에 실리는 헤더 이름·값을 모아 ISO-8859-1 밖의 글자가 하나라도 있으면 실패합니다. 앞으로 누가 헤더에 한글을 넣어도 배포 전에 잡힙니다.
- **API 키에 한글·공백·줄바꿈이 섞여 있어도 알아보기 힘든 fetch 오류 대신 이유를 알려 줍니다.** 붙여넣은 키 앞뒤의 공백·줄바꿈, 앞에 딸려 온 `Bearer `, 보이지 않는 글자, 전각 영문(`ｓｋ－…`)은 조용히 정리하고, 그래도 남는 쓸 수 없는 글자가 있으면 `OpenRouter API 키에 쓸 수 없는 글자(한글·공백·줄바꿈 등)가 들어 있습니다. 키를 다시 복사해 붙여넣어 주세요.`라고 안내합니다. 키가 잘못된 경우에는 요청을 보내지 않습니다.
- 설치형 앱(PWA)에도 바로 반영되도록 Service Worker 캐시를 `ai-meeting-room-shell-v7`으로 올렸습니다.
- 검사: `npm test` (70개) · `npm run check:js`. `downloads/ai-meeting-room-v4.html`도 `www/index.html`에서 다시 만들었습니다.

### 이전 수정 (2026-12-04 · 성격 10종 목록 · 단톡방 무작위 순서 · 한 AI 실패해도 계속)

- **성격 프리셋 10종이 드롭다운에서 1~10번으로 바로 보입니다.** 예전에는 성격 칸이 `✍️ 직접 입력하기`로 열려 있어서 “직접 입력밖에 없는 줄 알았다”는 일이 있었습니다. 이제 목록이 `1. 🤬 은근한 팩트폭력기` … `10. 😎 느긋한 동네 형/누나`로 번호가 붙어 나오고, 직접 입력 항목에도 `(1~10번 성격은 목록 ▾)` 안내가 붙습니다.
- **1~10번을 고르면 자유 입력 칸은 숨습니다.** 모델 드롭다운과 같은 방식이고, 그 자리에는 그 성격의 설명 한 줄이 나옵니다. `✍️ 직접 입력하기`를 골랐을 때만 입력 칸이 열립니다. (고른 성격 값은 저장·프롬프트에 그대로 남습니다)
- **단톡방 발언 순서가 무작위입니다.** `🍿 AI 단톡방 훔쳐보기`는 1→2→3 고정 순서 대신, 방금 말한 AI를 빼고 무작위로 다음 발언자를 고릅니다(2명 이상일 때). 실제 단톡방처럼 누가 언제 끼어들지 예측되지 않고, 켜진 AI가 한 명이면 그 AI가 계속 말합니다. 회의실 모드는 기존 1→2→3 순서 그대로입니다.
- **한 AI가 막혀도 자동 수다가 멈추지 않습니다.** 예전에는 AI 3번이 네트워크/CORS로 실패하면 단톡방 전체가 `자동 수다를 멈췄어요`로 끝났습니다. 이제는 `⚠️ 나의 AI 3번 (Claude) 응답 실패로 건너뜁니다: …` 한 줄만 남기고 나머지 AI로 계속 이어 갑니다. **모든 AI가 연속으로 실패했을 때만** 멈춥니다.
- **오류 문구가 어느 AI·어떤 원인인지 알려 줍니다.** 네트워크/CORS 안내에 제공사 이름과 원래 오류 메시지(`Failed to fetch` 등)가 함께 나옵니다.
- 설치형 앱(PWA)에도 바로 반영되도록 Service Worker 캐시를 `ai-meeting-room-shell-v6`으로 올렸습니다.
- `downloads/ai-meeting-room-v4.html`(더블클릭용 단일 파일)은 `node tools/build-single-file.mjs`로 `www/index.html`에서 자동 생성합니다. `--check`로 두 파일이 같은지 확인할 수 있습니다.
- 검사: `npm test` (66개) · `npm run check:js`

### 이전 수정 (2026-12-04 · Groq 모델 우회)

- **Groq가 모델을 유료 전용으로 돌려도 회의가 멈추지 않습니다.** Groq가 `llama-3.3-70b-versatile`·`llama-3.1-8b-instant`를 Enterprise(Contact Sales) 전용으로 바꾸면서 무료 키로는 `The model 'llama-3.3-70b-versatile' does not exist or you do not have access to it` 오류가 났습니다. 이제 Groq 기본 모델은 `openai/gpt-oss-20b`이고, 막히면 `openai/gpt-oss-120b` → `qwen/qwen3.8-27b` → `llama-3.1-8b-instant` 순서로 자동 우회합니다.
- **OpenRouter도 자동 우회합니다.** 고른 모델이 없거나 등급에서 막히면(`404`/`403`), 한도·혼잡(`429`/`503`), 제한 시간 초과일 때 `openrouter/auto` → `meta-llama/llama-3.3-70b-instruct:free` 순서로 다시 시도합니다.
- Groq의 `gpt-oss`는 답을 쓰기 전에 생각(reasoning)에 토큰을 먼저 쓰므로 응답 한도를 넉넉히(1600토큰, `max_completion_tokens`) 주고, 그래도 본문이 비어 오면 다음 모델로 넘어갑니다.
- 두 제공사 모두 Gemini·ChatGPT와 똑같이 **시도 한 번마다 제한 시간**을 따로 쓰고(남은 시도가 있으면 8초, 마지막 18초), **■ 중지**는 즉시 끊으며, 우회로 답한 모델은 슬롯에 기억합니다.
- 예전에 저장된 Groq의 옛 기본값 `llama-3.3-70b-versatile`은 `openai/gpt-oss-20b`로 한 번만 옮겨 줍니다(저장 형식 `v: 4`).
- 설치형 앱(PWA)에도 바로 반영되도록 Service Worker 캐시를 `ai-meeting-room-shell-v5`로 올렸습니다.
- 검사: `npm test` (모델 드롭다운·시도별 타임아웃·자동 우회 테스트 49개) · `npm run check:js` (index.html 안의 스크립트 문법 검사)

### 이전 수정 (모델 드롭다운)
- **모델을 직접 치지 않고 목록에서 고릅니다.** ☰ 메뉴의 각 슬롯에 `모델` 드롭다운이 생겼고, 제공사마다 아는 모델이 `gemini-3.6-flash (추천 · 빠름)`처럼 설명과 함께 나옵니다. 목록에 없는 모델은 `✍️ 직접 입력`을 골라 이름을 넣으면 됩니다. 제공사를 바꾸면 그 회사 모델 목록으로 알아서 바뀝니다.
- **느린 모델 하나가 회의 전체를 막지 않습니다.** 예전에는 모든 우회 시도에 25초 하나만 걸려 있어서, 저장된 `gemini-3.8-flash`가 LTE에서 응답하지 않으면 `gemini-3.6-flash`를 시도해 볼 기회도 없이 멈췄습니다. 이제는 **시도 한 번마다 제한 시간**을 따로 둡니다 — 뒤에 시도할 모델이 남아 있으면 8초, 마지막 시도는 18초. 8초 안에 답이 없으면 `503`과 똑같이 보고 다음 모델로 넘어갑니다.
- **답한 모델을 기억합니다.** `gemini-3.6-flash`나 `gpt-4o-mini`가 대신 답하면 그 모델을 슬롯 설정에 저장해서, 다음 턴부터는 느린 모델을 다시 기다리지 않습니다. (자동 전환되면 화면 아래에 알려 줍니다. 되돌리려면 ☰ 메뉴에서 다시 고르세요)
- 예전에 저장된 `gemini-3.8-flash`(혼잡이 잦던 옛 기본값)는 `gemini-3.6-flash`로 한 번만 옮겨 줍니다. 이번 버전에서 직접 고른 값은 건드리지 않습니다.
- **■ 중지**는 제한 시간과 상관없이 언제나 즉시 끊고, 그 뒤로 다른 모델을 시도하지 않습니다.
- **Gemini가 혼잡(`503 high demand`)해도 앱이 알아서 다른 모델로 우회합니다.** 구글이 거절하면 `gemini-3.6-flash` → `gemini-3.5-flash-lite` → `gemini-2.5-flash-lite` → `gemini-3.8-flash` 순서로 자동 재시도하고, 그중 하나가 답하면 그대로 회의를 이어 갑니다. (☰ 메뉴에서 모델을 골라 두었다면 그 모델을 가장 먼저 씁니다)
- 무료 한도 초과(`429`)·모델 없음(`404`)도 같은 방식으로 우회하고, 키 오류(`401`)는 모델을 바꿔도 소용없으니 우회하지 않고 바로 안내합니다. **■ 중지**를 누르면 우회 시도 없이 즉시 멈춥니다.
- ChatGPT는 모델이 없거나 이 등급에서 접근할 수 없을 때(`404`/`403`) `gpt-4o-mini`로 자동 우회합니다.
- Gemini 기본 모델을 `gemini-3.6-flash`로 바꿨습니다.

- 실제 AI 응답을 기다리는 동안 채팅이 멈춘 것처럼 보이던 문제를 고쳤습니다. 이제 `나의 AI 2번 응답 기다리는 중 · 7초`처럼 대기 시간이 1초마다 올라가서, 앱이 살아 있다는 것이 보입니다.
- AI 서버가 25초 안에 응답하지 않으면 요청을 자동으로 끊고 `다시 시도 / 데모로 계속` 카드를 띄웁니다. (예전에는 아무 표시 없이 계속 기다렸습니다)
- 설치형 앱(PWA)에도 바로 반영되도록 Service Worker 캐시를 `ai-meeting-room-shell-v2`로 올렸습니다.


| 방법 | 난이도 | 필요한 것 | 결과물 |
|---|---|---|---|
| **A. PWABuilder** (추천 · 가장 쉬움) | ★☆☆ | 웹 주소(HTTPS) 하나 | `.aab` 파일 바로 다운로드 |
| **B. Capacitor 로컬 빌드** | ★★☆ | PC + Node.js + Android Studio | 내 PC에서 직접 빌드한 `.aab` |

두 방법 모두 **같은 앱 파일(www 폴더)** 을 씁니다. A로 먼저 시도해 보고, 세밀한 제어(스플래시 화면, 플러그인 등)가 필요하면 B로 가면 됩니다.

---

## 0. 폴더 구조

```
ai-meeting-room-app/
├─ www/                     ← 앱 본체 (이 폴더가 앱의 전부입니다)
│  ├─ index.html            ← 앱 화면 + PWA 설정 + Service Worker 등록
│  ├─ manifest.json         ← 앱 이름·아이콘·색상 등 앱 정보
│  ├─ sw.js                 ← 오프라인 동작용 Service Worker
│  ├─ icon-192.png          ← 앱 아이콘 (192×192)
│  ├─ icon-512.png          ← 앱 아이콘 (512×512, 스토어 등록용)
│  ├─ icon-192-maskable.png ← 안드로이드 적응형 아이콘 (192×192)
│  └─ icon-512-maskable.png ← 안드로이드 적응형 아이콘 (512×512)
├─ package.json             ← Capacitor 의존성/명령어
├─ capacitor.config.json    ← Capacitor 앱 설정 (appId, appName, webDir)
├─ .gitignore
└─ README.md                ← 지금 이 문서
```

**핵심 규칙:** 앱 화면을 고치고 싶으면 `www/index.html`만 고치면 됩니다. 모든 파일 경로는 상대경로라서 `file://`로 더블클릭해도, 웹 서버에 올려도, 안드로이드 앱 안에서도 똑같이 동작합니다.

---

## A. PWABuilder로 만드는 방법 (GitHub Pages → .aab)

전제: 이 앱이 **HTTPS 주소**로 열려 있어야 합니다. GitHub Pages, Netlify, Vercel 모두 무료이고 HTTPS를 자동으로 줍니다.
아래는 이미 GitHub에 올려 둔 `gh-pages` 브랜치를 기준으로 설명합니다. (저장소에 `www/` 내용이 `gh-pages` 브랜치 루트에 들어 있는 상태)

**주소 예시:** `https://vipbong3379-gif.github.io/vip777/` — 이미 gh-pages 브랜치로 배포되어 열려 있습니다.

### 1) 웹 주소가 제대로 열리는지 확인

브라우저에서 위 주소를 엽니다.

- 앱 화면이 보이고
- 주소창에 자물쇠(HTTPS)가 있고
- `https://<내주소>/manifest.json` 을 열었을 때 `"name": "AI 다중 회의실 & 단톡방"` 이 보이면 성공입니다.

### 2) PWABuilder 접속

1. <https://www.pwabuilder.com> 접속
2. 가운데 입력창에 위 주소를 붙여넣고 **Start**
3. 잠시 기다리면 점수가 나옵니다. 아이콘·매니페스트·Service Worker 항목이 **초록색**이면 준비 완료입니다.

### 3) 안드로이드 패키지 만들기

1. 오른쪽 위 **Package For Stores** → **Android** 선택
2. 옵션에서 **Signed** (서명된 패키지) → *Create new signing key* 선택
3. PWABuilder가 서명 키를 대신 만들어 줍니다. **이때 나오는 정보를 반드시 따로 저장하세요.**
   - 키 파일(`.keystore`) — 다운로드됨
   - 키 비밀번호 / 별칭(alias) / 별칭 비밀번호
   - **이 4가지를 잃어버리면 앱 업데이트를 영원히 못 합니다.** (플레이스토어는 같은 서명키만 업데이트로 인정)
4. **Download Package** → `*.aab` 파일과 `assetlinks.json`, `signing-key-info.txt` 등이 들어 있는 zip을 받습니다.

### 4) ⚠️ assetlinks.json 올리기 (안 하면 앱 위에 인터넷 주소창이 보입니다)

PWABuilder가 준 `assetlinks.json`을 **웹사이트의 `/.well-known/assetlinks.json`** 위치에 올려야 합니다.
GitHub Pages라면 저장소의 `gh-pages` 브랜치에 `.well-known` 폴더를 만들고 그 안에 `assetlinks.json`을 넣은 뒤 커밋하면 됩니다.
(폴더 이름 앞의 점 `.`을 빼먹지 마세요. 업로드 후 `https://<내주소>/.well-known/assetlinks.json` 이 열리는지 꼭 확인)

### 5) 플레이 콘솔에 올리기

1. <https://play.google.com/console> 접속 (개발자 계정 등록비 25달러, 1회)
2. **앱 만들기** → 앱 이름 `AI 다중 회의실`, 기본 언어 한국어, 앱/게임 → **앱**, 무료
3. 왼쪽 메뉴의 **앱 설정 → 앱 무결성 → 앱 서명** 에서 *Google Play 앱 서명 사용* 선택
4. **출시 → 테스트 → 내부 테스트** → 새 버전 만들기 → PWABuilder가 준 `.aab` 업로드
5. 아래 "스토어 등록 정보" 항목들을 채웁니다 (아래 5장 체크리스트 참고)
6. 심사 제출 → 보통 1~3일 안에 결과가 옵니다.

> 처음 앱을 만들면 **비공개 테스트에 테스터 12명을 14일간 유지**해야 하는 조건이 있습니다(2023년 이후 신규 개인 개발자 계정 정책). 내부 테스트로 기능 확인 → 비공개 테스트 14일 → 프로덕션 순서로 진행하세요.

---

## B. Capacitor로 내 PC에서 빌드하는 방법

### 1) 준비물 설치

| 프로그램 | 버전 | 비고 |
|---|---|---|
| Node.js | **20 이상** (LTS 권장) | <https://nodejs.org> 에서 설치 |
| Android Studio | 최신 (Ladybug 이상) | SDK, 에뮬레이터 포함 설치 |
| JDK | 21 (Android Studio에 포함) | 따로 설치하지 않아도 됨 |

> 이 패키지는 **Capacitor 7** 기준입니다 (Node 20+).
> 더 최신인 Capacitor 8은 Node 22+, Capacitor 9는 Node 24+가 필요합니다.

### 2) 설치 및 안드로이드 프로젝트 생성

터미널(Windows는 PowerShell)에서 이 폴더로 이동한 뒤:

```bash
cd ai-meeting-room-app
npm install

# 안드로이드 네이티브 프로젝트 생성 (처음 한 번만)
npx cap add android

# www 폴더 내용을 안드로이드 프로젝트로 복사
npx cap sync android

# Android Studio 열기
npx cap open android
```

`android/` 폴더가 새로 생깁니다. 이 폴더는 자동 생성물이라 지워도 `npx cap add android` 로 다시 만들 수 있습니다.

### 3) Android Studio에서 실행/빌드

- 위쪽 기기 선택 목록에서 에뮬레이터를 고르고 **▶ Run** → 앱이 실행됩니다.
- 앱을 고친 뒤에는 항상 **`npx cap sync android`** 를 다시 실행해야 변경이 반영됩니다.

### 4) 서명 키(keystore) 만들기 — 스토어 업로드에 필수

Android Studio 메뉴: **Build → Generate Signed App Bundle / APK → Android App Bundle → Next → Create new...**

- Key store path: 예) `C:\keys\ai-meeting-room.jks` (⚠️ 이 파일과 비밀번호를 절대 잃어버리지 마세요)
- Key store password / Key alias / Key password: 직접 정해서 안전한 곳에 기록
- 유효기간 25년 이상 권장

### 5) `.aab` 만들기

**Build → Generate Signed App Bundle / APK** 에서 방금 만든 키를 선택하고
빌드 변형 **release** → 완료되면 아래 위치에 파일이 생깁니다:

```
android/app/release/app-release.aab
```

이 `.aab` 파일을 플레이 콘솔에 업로드하면 됩니다.

> 터미널로 만들고 싶다면: `cd android && ./gradlew bundleRelease` (Windows는 `gradlew.bat bundleRelease`)
> 이 경우 `android/keystore.properties` 와 `android/app/build.gradle` 에 서명 정보를 직접 넣어야 합니다.

### 6) 앱 이름·아이콘·패키지명 바꾸기

- 앱 이름/패키지명: `capacitor.config.json` 의 `appName`, `appId` 수정 → `npx cap sync android`
- 아이콘: `npx cap sync` 후 Android Studio에서 `android/app/src/main/res` 의 `mipmap-*` 폴더를,
  또는 **Image Asset Studio**(res 폴더 우클릭 → New → Image Asset)로 `www/icon-512.png` 를 넣어 교체

---

## C. PC에서 미리보기 (배포 전 확인)

```bash
cd ai-meeting-room-app
npx --yes http-server www -p 8080 -c-1
```

브라우저에서 <http://localhost:8080> 접속.
(`file://`로 `index.html`을 더블클릭해도 앱은 정상 동작합니다. 다만 Service Worker는 보안 정책상 `http`/`https`에서만 등록되므로, 오프라인 동작은 위처럼 서버로 열어서 확인하세요.)

---

## D. AI API 키 넣는 방법

앱은 **사용자 본인의 API 키**로 AI와 대화합니다. 키는 앱을 만든 사람 서버로 가지 않고, 브라우저에서 각 AI 회사 서버로 **직접** 전송됩니다.

1. 앱 오른쪽 위 **메뉴(☰)**
2. 각 AI 슬롯에서 **제공자 선택** → 발급 링크로 이동해 키 발급
   - Gemini <https://aistudio.google.com/apikey>
   - Groq <https://console.groq.com/keys>
   - OpenRouter <https://openrouter.ai/keys>
   - OpenAI <https://platform.openai.com/api-keys>
   - Anthropic(Claude) <https://console.anthropic.com/settings/keys>
3. 발급한 키를 붙여넣고 저장
4. **모델**은 아래 드롭다운에서 고릅니다. 목록에 없는 모델만 `✍️ 직접 입력`을 골라 이름을 넣으면 됩니다. (그냥 두어도 혼잡하면 앱이 더 빠른 모델로 알아서 우회하고, 답한 모델을 기억합니다)

키는 그 브라우저(앱)의 로컬 저장소에만 보관됩니다. 앱을 지우면 키도 함께 사라집니다.

---

## E. 막히기 쉬운 곳 (FAQ)

**Q. 파일을 더블클릭했더니 콘솔에 Service Worker 에러가 보여요.**
→ 이 패키지는 `file://`에서는 Service Worker 등록을 아예 건너뛰도록 처리해 두었습니다. 에러가 보인다면 예전 파일을 열고 있는지 확인하세요. 오프라인 기능은 `http://localhost` 나 HTTPS 주소에서 테스트하세요.

**Q. PWABuilder에서 점수가 낮게 나와요.**
→ 주소가 `https`인지, `manifest.json` 이 200으로 열리는지, `sw.js` 가 앱과 같은 폴더에 있는지 확인하세요. GitHub Pages는 첫 배포 후 반영까지 1~2분 걸릴 수 있습니다.

**Q. 앱 위에 인터넷 주소창이 보여요.**
→ `assetlinks.json` 이 `/.well-known/assetlinks.json` 에 없거나, 패키지명/서명 지문이 앱과 다릅니다. PWABuilder가 준 파일을 그대로 올리고, 주소창에 그 URL을 직접 쳐서 열리는지 확인하세요.

**Q. AI가 "CORS" 또는 "Failed to fetch" 로 실패해요.**
→ ① 키가 올바른지 ② 해당 제공자에서 브라우저 직접 호출을 허용하는지 확인하세요. 이 앱은 Anthropic에 `anthropic-dangerous-direct-browser-access: true` 헤더를, OpenRouter에 `HTTP-Referer` 헤더를 이미 붙여서 보냅니다. 회사·학교 와이파이에서 API 도메인이 막혀 있는 경우도 있습니다.

**Q. 앱을 업데이트하려면?**
→ `www` 내용을 고치고 `npx cap sync android` → 새 `.aab` 빌드 → 플레이 콘솔에 **같은 서명 키**로 업로드. 버전 코드(`versionCode`)는 반드시 이전보다 커야 합니다(`android/app/build.gradle`).

**Q. 서명 키를 잃어버렸어요.**
→ 플레이스토어에 이미 올린 앱은 업데이트가 불가능해집니다. 새 앱으로 다시 등록해야 합니다. 반드시 백업하세요. (플레이 콘솔의 *Play 앱 서명* 을 쓰면 업로드 키를 재설정할 수 있는 여지가 있지만, 첫 업로드 전 백업이 가장 확실합니다.)

---

## F. 플레이스토어 등록 체크리스트

- [ ] 아이콘 512×512 (`www/icon-512.png`) ✅ 포함됨
- [ ] **휴대전화 스크린샷 2장 이상** (1080×1920 권장, 16:9~9:16) — 앱을 실행해 직접 캡처
- [ ] **개인정보처리방침 URL** — 필수입니다. (예: GitHub Pages에 `privacy.html` 을 만들어 링크. 아래 예시 참고)
- [ ] **데이터 보안(Data safety)** 설문 — "API 키를 기기 로컬에만 저장, 서버로 전송하지 않음"으로 신고
- [ ] **앱 액세스 권한** — 로그인이 없는 앱이므로 "모든 기능이 제한 없이 제공됩니다" 선택
- [ ] **콘텐츠 등급** 설문 (IARC) — 만 12세 이상 정도로 신고하면 무난
- [ ] **타깃층** — 만 13세 미만 아동 대상 아님
- [ ] **광고 포함 여부** — 광고 없음
- [ ] 앱 이름/짧은 설명(80자)/전체 설명(4000자) 작성

**개인정보처리방침 최소 예시** (자유롭게 고쳐 쓰세요):

> 본 앱은 사용자가 입력한 AI API 키를 기기(브라우저 로컬 저장소)에만 저장하며, 개발자의 서버로 전송하거나 수집하지 않습니다. 채팅 내용은 사용자가 선택한 AI 제공자(Gemini·OpenAI·Anthropic·Groq·OpenRouter)의 API로 직접 전송되며, 해당 제공자의 개인정보처리방침이 적용됩니다. 본 앱은 광고·분석 도구를 사용하지 않습니다. 문의: (이메일)

---

## G. 기술 메모

- `www/index.html` 은 단일 파일 앱(HTML+CSS+JS 인라인)입니다. 외부 CDN을 쓰지 않아 오프라인에서도 UI가 그대로 뜹니다.
- Service Worker(`www/sw.js`)는 **앱 셸만 캐시**하고, `api.openai.com` / `generativelanguage.googleapis.com` 등 **외부 AI API 요청은 가로채지 않고 그대로 네트워크로 통과**시킵니다. (키가 섞인 요청이 캐시에 남지 않습니다)
- `manifest.json` 은 `start_url: "./index.html"`, `scope: "./"` 라서 하위 경로(GitHub Pages 프로젝트 페이지)에 올려도 그대로 동작합니다.
- 앱 데이터는 `localStorage` 에 저장됩니다. 앱을 삭제하거나 브라우저 데이터를 지우면 함께 사라집니다.
