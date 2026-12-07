/* AI 다중 회의실 & 단톡방 — Service Worker
 * 전략
 *  - 앱 셸(index.html, manifest, 아이콘): 캐시 우선 + 백그라운드 갱신
 *  - 외부 AI API (api.openai.com, generativelanguage.googleapis.com 등): 손대지 않고 네트워크로 그대로 통과
 *  - 오프라인에서 앱을 열면 캐시된 index.html을 돌려줍니다.
 *
 * v25: '🍀 AI 로또 발급기'가 주파수 메뉴의 '🌟 공통 번호'를 마지막 한 바퀴(결과표의 7줄)가
 *     아니라 이 메뉴의 전체 누적 기록(lotto_mode_history_v1.freq)으로 합산합니다. 10회를
 *     돌렸으면 10회 전부 — 번호마다 몇 게임에서 나왔는지(N회)를 세어 많이 겹친 순서로
 *     보여 주고, 머리말에 '전체 누적 기준 · 많이 겹친 순서'와 몇 회·몇 게임을 합산했는지
 *     적습니다. 발급 결과와 주파수 결과표 바로 아래(번호판 위)에는 「📊 이 메뉴 누적 중복
 *     순위」 카드가 올라와 번호를 뽑마자 스크롤 없이 누적 순위와 회차 목록이 보입니다.
 *     주파수 표의 「초기화」는 표와 주파수 누적 기록을 함께 비웁니다. (cache v25)
 *
 * v24: '🍀 AI 로또 발급기'가 Gemini 무료 한도(quota) 초과를 만나도 멈추지 않습니다.
 *     Gemini 가 429(You exceeded your current quota)·RESOURCE_EXHAUSTED·혼잡(503)·
 *     모델 없음(404)을 돌려주면 곧바로 다음 무료 모델(gemini-3.5-flash-lite →
 *     gemini-2.5-flash-lite → gemini-2.5-flash → gemini-2.0-flash →
 *     gemini-2.0-flash-lite)로 자동 우회해서 AI 해설·AI 위원회를 끝까지 마칩니다.
 *     실기기에서 잘 통과한 gemini-3.5-flash-lite 는 설정 드롭다운에서도 바로 고를 수
 *     있습니다. 반면 키 자체가 틀린 오류(400/401/403 · API key not valid)는 모델을
 *     바꿔도 소용없으니 재시도하지 않고 기존처럼 키를 다시 넣으라고 안내합니다. (cache v24)
 *
 * v23: '🍀 AI 로또 발급기'가 메뉴마다 지금까지 뽑은 번호를 버리지 않고 쌓습니다. 다중통계·
 *     주파수·이변번호·황금두꺼비·AI 위원회에서 1회·2회·3회… 발급할 때마다 이전 번호가 지워지지
 *     않고 '누적 기록'에 남고(lotto_mode_history_v1, 날짜·시각 포함), 발급 결과 아래에
 *     「📊 이 메뉴 누적 중복 순위」가 몇 회 나왔는지 많은 순서로 실시간 정렬됩니다. 여섯 번째
 *     탭 「🏆 오늘 총통계」는 오늘(기기 로컬 날짜) 다섯 메뉴 전체에서 나온 모든 번호를 합산해
 *     1위부터 순위·막대·메뉴 출처로 보여 주고, TOP 6 복사·TOP 5 고정수·오늘 기록 초기화를
 *     제공합니다. 메뉴별 AI 해설도 따로 보관해(lotto_mode_ai_v1) 탭을 오가도 다른 메뉴의
 *     해설이 섞이지 않고, 🏆 오늘 총통계에는 오늘 전체를 총평하는 AI 총평이 붙습니다.
 *     Groq·OpenRouter 추론 모델이 빈 답변을 주면 reasoning 필드를 읽고 비추론 빠른 모델로
 *     자동 재시도합니다. API 키 입력은 비밀번호 관리자가 덮어쓰지 않는 전용 칸(type=text +
 *     text-security)으로 바꿨고, 위원회 슬롯 키도 저장·소집 때 공백을 다듬어 전달합니다. (cache v23)
 *
 * v22: '🍀 AI 로또 발급기'가 메뉴마다 마지막 발급 번호를 따로 기억합니다. 다중통계에서 봒고
 *     이변번호로 갔다가 다시 돌아와도 그 메뉴에서 봒었던 번호가 결과 카드에 그대로 남고,
 *     한 번도 안 봒은 메뉴는 "아직 이 메뉴에서 발급한 번호가 없어요" 안내만 보입니다.
 *     AI 위원회는 결과표·공통 번호 체크사항까지, 황금두꺼비는 마스킹 없이 완료된 번호를
 *     복원합니다. 그 결과는 localStorage(lotto_mode_results_v1)에 저장되어 앱을 새로
 *     열어도 남습니다. (cache v22)
 *
 * v21: '🍀 AI 로또 발급기'가 스마트폰 홈 화면에 자기 아이콘(🍀🐸 황금 로또)으로 설치되도록
 *     lotto/manifest.json 과 lotto/icon-*.png 를 앱 셸에 넣어 미리 캐시합니다. 로또 화면도
 *     /vip777/sw.js 를 등록해 오프라인에서 마지막 화면을 열 수 있습니다. 다중통계·이변번호
 *     무대는 45개 공이 부유·소용돌이하며 살아 움직이고, 추첨 중에는 탈락 공이 빛가루로
 *     흩어지고 최종 6개가 중앙 별자리로 모입니다. (cache v21)
 *
 * v20: 안드로이드 폰(피클 앱 내장 브라우저·WebView)에서 '🎪 AI 놀이터'가 3D 가 아니라
 *     2D SVG 화면으로 보이던 문제를 고쳤습니다. 3D(WebGL) 렌더러를 '좋은 설정 → 안전한
 *     설정 → 직접 만든 컨텍스트' 세 단계로 나눠 하나씩 시도하고, 실패하면 잠시 뒤 더
 *     안전한 설정으로 자동 재시도(최대 3회)합니다. GPU 컨텍스트를 잃거나 프레임에 오류가
 *     나도 2D 로 굳지 않고 다시 세웁니다. 무대 높이가 0 으로 측정되는 순간(탭을 늦게
 *     열었을 때)에는 1px 짜리 3D 를 만들지 않고 크기를 다시 잽니다. 이제 '🎪 AI 놀이터 ·
 *     LIVE' 옆에 지금 화면이 🧊 3D 인지 🖼 2D 인지 보이는 배지가 붙고, 배지를 누르면
 *     진단 로그와 '🔄 3D 다시 시도' 버튼이 열립니다. (cache v20)
 *
 * v19: '🎪 AI 놀이터'가 진짜 3D(Three.js WebGL) 무대로 바뀌었습니다. 젤리 5종이 유리처럼
 *     반짝이는 입체가 되어 걷고 춤추고 말하고, 바닥은 거울처럼 젤리와 별빛을 실시간으로
 *     비춥니다. 손가락으로 무대를 돌리고(좌우·위아래), 두 손가락·휠로 줌하며, 가만히 두면
 *     카메라가 미세하게 숨 쉬듯 움직입니다. 젤리를 톡 치면 레이캐스팅으로 그 젤리를 찾아
 *     납작하게 찌그러졌다 푸딩처럼 돌아오고 3D 하트가 터집니다. 팔은 눈·볼 아래 몸통 옆에
 *     짧고 통통하게 달라붙어 귀엽게 바뀌었습니다. 배경 6종(은하수·산·바다·파티룸·길거리·
 *     캠핑)도 3D 공간으로 다시 지었습니다. WebGL 이 없는 기기에서는 이전 SVG 젤리가 그대로
 *     나옵니다(자동 폴백). Three.js 는 www/vendor/three.min.js 로 함께 배포됩니다.
 *
 * v18: '🎪 AI 놀이터'와 단톡방 무대의 AI 캐릭터가 사진 속 다섯 마리 반짝이는 젤리
 *     슬라임(핑크 하트·보라 별·초록 물방울·노랑 푸딩·파랑 스플래시)으로 바뀌었습니다.
 *     사진에 없던 젤리 팔을 좌우에 달아 가만히 있을 땐 살랑살랑, 걸을 땐 흔들흔들,
 *     말할 땐 들썩들썩, 톡 치면 푸딩처럼 납작해졌다 잔진동하며 돌아옵니다. 몸통은
 *     바닥을 축으로 찌그러졌다 부풀고, 걷기는 통통 튀며 쭉 늘어났다 철퍽 착지합니다.
 *
 * v17: '🎪 AI 놀이터'와 단톡방 무대의 AI 캐릭터가 사진 속 다섯 마리(하양 고양이·보라 니트
 *     펭귄·크림 강아지·하양 아기 토끼·복슬 판다)의 3D 플러시 피규어로 바뀌었습니다. 대화창·
 *     참여자·슬롯 카드·환영 화면 아바타도 같은 얼굴 그림이라 1~5번 슬롯이 어디서나 같은
 *     동물로 보입니다. 피규어는 숨쉬기·뒤뚱 걷기·젤리 말하기·톡 반응·파티 댄스·원근감을
 *     그대로 살리고, 말할 때 머리 옆으로 음성 파동이 퍼집니다. 사진 속 우주 배경을 닮은
 *     🌌 '우주 은하수'가 6번째 랜덤 배경으로 들어갔습니다(성운·나선 은하·별·은하수 안개).
 *
 * v16: '🎪 AI 놀이터'의 AI 캐릭터에 진짜 눈·입이 생겼습니다. 흰자·눈동자·하이라이트가 있는
 *     SVG 얼굴이 말하는 AI 쪽으로 스르륵 쳐다보고, 손가락이 닿은 곳을 따라가며, 혼자일 땐
 *     두리번거리다 깜빡입니다. 말하는 동안 입이 오물오물(립싱크), 감정에 따라 웃는 눈(^ ^)·
 *     하트 눈(♥ ♥)·놀란 입(O)·화난 눈썹(><)·졸린 눈(- -)·생각 굴리기가 됩니다. 캐릭터를 톡
 *     치면 젤리처럼 찌그러졌다 튕겨 오르며 반짝이·하트가 튀고 짧은 리액션을 말합니다.
 *     배경 5종에는 구름·파도 반짝임·조명 회전·가로등·불티·별똥별 같은 환경 애니메이션이
 *     붙었습니다. 회의실·단톡방은 그대로입니다.
 *
 * v15: '🎪 AI 놀이터' 캐릭터의 팔다리를 확실히 보이게 다시 만들었습니다. v14의 팔·다리
 *     마디는 6~8px짜리 짧은 토막이라 44도씩 흔들어도 폰 화면에서는 3px 남짓 꿈틀거리는
 *     정도였고, 가만히 있을 때는 다리에 움직임이 거의 없었습니다. v15는 마디를 1.5배
 *     길고 두껍게 하고, 어깨·골반을 몸통 밖으로 내고, 앵글을 60~90도로 키웠습니다.
 *     걷기는 팔·다리 교차 스윙 + 팔꿈치·무릎 굽힘, idle에도 골반·무릎·발·팔꿈치가
 *     서로 다른 박자로 움직입니다. 🎉 파티·점프·발구르기·손짓·하트 제스처도 커졌고,
 *     폰의 '애니메이션 제거' 설정이 켜져 있어도 팔다리는 아주 느리게 계속 움직입니다.
 *
 * v14: '🎪 AI 놀이터'의 AI 캐릭터에 팔꿈치·무릎 2단 관절을 달았습니다(어깨→팔꿈치→손,
 *     골반→무릎→발). 걸을 때 팔꿈치·무릎이 한 박자 늦게 접히고, 춤·발구르기·점프·
 *     손짓이 관절로 크게 흔들립니다. 무대에는 산·바다·파티룸(🪩)·길거리·밤하늘 캠핑
 *     5종 배경이 들어가 놀이터에 들어올 때마다 랜덤으로 깔리고, 상단 '🎲 배경' 버튼으로
 *     바로 바꿀 수 있습니다. 회의실·단톡방은 그대로입니다.
 *
 * v13: 3번째 모드 '🎪 AI 놀이터'를 추가했습니다. 다리·팔이 달린 AI들이 무대를 걸어
 *     다니고(자율 이동), 방금 한 말의 내용에 맞춰 춤·화남·하트·놀람 제스처와
 *     🎵✨💢💕❗ 아이콘을 띄웁니다. 🎉 파티 모드(조명·색종이·전원 댄스)와
 *     🔍 크게 보기(무대만 화면 가득) 버튼도 들어갔습니다. 회의실·단톡방은 그대로입니다.
 *
 * v12: '🍿 AI 단톡방 훔쳐보기'에 🎭 라이브 무대(#chatStage)를 추가했습니다. 켜진 AI들이
 *     파스텔 무대에 반원으로 모여 살랑살랑 흔들리고, 생각 중이면 '...' 말풍선과 빠른
 *     몸짓, 한마디 하면 콩콩 뛰며 그 말이 만화 말풍선으로 위에 뜨는 연출입니다.
 *     최근 두 명의 말풍선만 남기고, 무대 접기/펼치기 버튼을 달았습니다(회의실 모드에서는
 *     보이지 않습니다).
 *
 * v11: '💼 회의실'과 '🍿 AI 단톡방'의 AI 성격을 분리했습니다. 회의실은 슬롯 자리(1~5번)마다
 *     진중한 실무 전문가 역할(🧭 전략·기획 / 📊 리스크 분석 / 🛠️ 실행 총괄 /
 *     👥 사용자 관점 / ⚖️ 의사결정 중재)로 참여하고, 코믹 성격 프리셋 10종은
 *     'AI 단톡방' 전용이 됩니다. 직접 입력한 성격은 회의실에서도 그대로 씁니다.
 *
 * v10: 입력창 옆 📎 버튼으로 사진과 텍스트 파일을 첨부할 수 있습니다. 사진은 긴 변
 *     1024px · JPEG 0.82로 줄여 Gemini·ChatGPT·Claude·Groq·OpenRouter에 멀티모달로
 *     보내고, 이미지를 못 읽는 모델은 '[첨부 이미지: …]' 텍스트로 문맥에 참여합니다.
 *     .txt·.md·.csv·.json 같은 파일은 본문을 프롬프트에 넣어 모든 AI가 함께 읽습니다.
 *
 * v9: 회의실 모드가 매 턴 불릿 요약을 쌓지 않고, 앞 발언자를 이름으로 부르며 짧게
 *     받아치는 티키타카(2~4문장, 100~200자)로 말합니다. **결론**·결정 근거·바로 할 일
 *     정리는 마지막 마무리 턴에서만 나옵니다. 성격 프리셋 10종의 이모지도 전부
 *     얼굴 이모지(🤬😤😵‍💫🥺😏🤓😈😡🥰😎)로 바꿔, 아바타만 봐도 표정이 읽힙니다.
 *
 * v8: 대화창·입력중 표시·참여자 스트립·슬롯 카드의 아바타에 숫자 대신 그 슬롯의
 *     성격 프리셋 이모지를 보여 줍니다. 직접 입력 슬롯은 구분이 되도록 슬롯 번호를
 *     그대로 씁니다.
 *
 * v7: OpenRouter X-Title 헤더를 ASCII('AI Meeting Room')로 보내 한글 헤더 오류를 막았습니다.
 *
 * v6: 성격 프리셋을 1~10번으로 번호 매겨 드롭다운에서 바로 보이게 하고, 단톡방 발언
 *     순서를 무작위(방금 말한 AI 제외)로 바꿨으며, 한 AI가 네트워크/CORS로 막혀도
 *     자동 수다가 멈추지 않고 나머지 AI로 이어지게 했습니다.
 *
 * v5: Groq가 llama-3.3-70b-versatile을 유료(Enterprise) 전용으로 돌려서 무료 키로는
 *     "모델이 없거나 접근 권한이 없다"가 났습니다. 이제 Groq는 openai/gpt-oss-20b를
 *     기본으로 쓰고, 막히면 openai/gpt-oss-120b → qwen/qwen3.8-27b → llama-3.1-8b-instant
 *     순서로 자동 우회합니다. OpenRouter도 openrouter/auto로 우회합니다.
 *
 * v4: 모델을 드롭다운에서 고르게 하고("✍️ 직접 입력" 포함), 폴백 시도마다 제한 시간을
 *     따로 두어 느린 모델이 전체를 잡아먹지 않게 했습니다. 답한 모델은 자동으로 기억합니다.
 *
 * v3: Gemini가 혼잡(503)할 때 다른 모델로 자동 우회하는 수정이 설치된 앱(PWA)에도
 *     즉시 반영되도록 캐시 이름을 올렸습니다. (activate에서 이전 캐시는 지웁니다)
 *
 * v2: "응답 기다리는 중" 표시 + 25초 타임아웃
 */
const CACHE_NAME = 'ai-meeting-room-shell-v25';
const SHELL_FILES = [
  './',
  './index.html',
  './vendor/three.min.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-192-maskable.png',
  './icon-512-maskable.png',
  /* 🍀 AI 로또 발급기 — 홈 화면 설치용 매니페스트와 아이콘 */
  './lotto/',
  './lotto/index.html',
  './lotto/manifest.json',
  './lotto/icon-192.png',
  './lotto/icon-512.png',
  './lotto/icon-192-maskable.png',
  './lotto/icon-512-maskable.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_FILES))
      .catch(() => { /* 일부 파일이 없어도 설치는 계속 진행 */ })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;

  // GET 이외(채팅 전송 등)는 서비스 워커가 가로채지 않습니다.
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return;
  }

  // 외부 도메인(AI API, 키 발급 링크 등)은 네트워크 전용.
  if (url.origin !== self.location.origin) return;

  // 페이지 이동 요청은 항상 네트워크를 먼저 확인해서 새 화면을 받아옵니다.
  // (온라인이면 갱신, 오프라인이면 캐시된 화면)
  // 저장소 루트 화면만 './index.html' 자리에 저장합니다. /city/ · /island/ · /lotto/ 같은
  // 하위 앱으로 이동할 때 그 화면이 루트 캐시를 덮어써서 오프라인에 엉뚱한 앱이 뜨는 일을 막습니다.
  if (request.mode === 'navigate') {
    let scopePath = '/';
    try { scopePath = new URL(self.registration.scope).pathname; } catch (e) {}
    const isShell = url.pathname === scopePath || url.pathname === scopePath + 'index.html';
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(request, copy.clone()).catch(() => {});
            if (isShell) cache.put('./index.html', copy).catch(() => {});
          }).catch(() => {});
          return response;
        })
        .catch(() => caches.match(isShell ? './index.html' : request)
          .then((cached) => cached || (isShell ? caches.match('./') : undefined)))
    );
    return;
  }

  // 앱 셸 정적 파일: 캐시 우선 + 백그라운드 갱신(stale-while-revalidate).
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request, { cache: 'no-store' })
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
