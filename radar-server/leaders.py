"""👑 대장주 — 거래대금 상위에서 테마 대장·2·3등주를 가리고 월별 자금흐름을 남긴다.

김규봉님 요청(2026-12-14): "우리 앱에 대장주라는 메뉴를 만들고 … 그날 섹터와 테마가
있다면 구성하여 거기에 대장주 2등주 3등주까지". `vip` 피클(김규봉2 님의 개인 비서)과
함께 정한 5단계 루틴을 그대로 옮겼다.

김규봉님 기준(2026-12-15) — 마이너스 종목·마이너스 섹터가 1·2순위로 뜬 것을 보고:
  "4프로이상 그리고 대장주는 거래대금도많지만더잘가야되고 마이너스로뒤덮인 섹터는
   그날의섹터도아닌걸로봐야되지않을까요? … 소멸뉴스가아닌 기대뉴스가붙어야되지않을까요?"
  ① 종목 컷 — 당일 등락률 `+4.0%` 이상만 대장주 후보(+4% 미만·마이너스는 제외)
  ② 섹터 컷 — 테마 평균 등락률이 0% 이하거나 +4% 후보가 1개 이하면 **그날의 섹터에서 제외**
  ③ 재료 — 오늘 헤드라인으로 ✨기대감 / ⚠️소멸·악재를 갈라 점수 가감·배지(`news.py`)
  ④ 정렬 — 거래대금보다 **상승 탄력**(등락률·고점·방어)에 더 무게를 준다

  1) 거래대금 상위 30(ETF·ETN·스팩·우선주·관리·환기·정지·투자경고 제외)에서 출발
  2) 같은 섹터·테마가 3개 이상 모인 것만 테마 그룹, 혼자 오른 종목은 '단독 급등'
  3) 5가지 기준 점수(0~100)
       거래대금 20 + 당일 등락률 20 + 장중 고점 등락률 25 + 고점 대비 눌림 방어 20 + 선도 시각 15
     + 재료 가감(-12~+8, 뉴스 헤드라인) + 1등주 하한(고점 대비 -5%p 이탈 또는 +4% 미만이면 강등)
  4) 전일 15:35 스냅샷과 비교해 이틀 연속·증가(1순위) / 신규(관심) / 감소(이탈) 판별
  5) 코스피·코스닥 전체 강세 섹터(+3% 이상 풀 포함) 합산 거래대금 집계

서버(512MB RAM) 원칙
  · 분봉 원본은 파일에도 메모리에도 쌓지 않는다 — 종목별 '오늘 요약'(고가·눌림·선도시각)만
    쓰고 버린다. 요약 캐시는 종목당 3분, 전체 스냅샷은 1분.
  · 일별 기록은 월별 JSON 하나(`data/leaders/YYYY-MM.json`, 하루 3~8KB)에만 남기고,
    달력 API 가 그때그때 읽는다.
  · 뉴스는 종목당 20분 캐시 · 한 번에 12종목 · 8초까지만(`news.py`) — 실패하면 배지 없이 뜬다.

매수 규칙(자동매매 `trader.py`·짝선 판정 `engine.py`)은 **건드리지 않는다** — 이 모듈은
관찰·기록·배지용이다.
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import threading
import time

import dart_risk
import kiwoom
import news

try:                                   # 서버에는 requests 가 있고, 테스트는 없어도 돈다
    import requests
except Exception:                      # noqa: BLE001
    requests = None

KST = dt.timezone(dt.timedelta(hours=9))

# ---------------------------------------------------------------- 조정 값
TOP_N = 30                       # 거래대금 상위 몇 종목에서 출발할까
TV_FETCH = 60                    # 위험 종목을 걸러 내고도 30개가 남도록 넉넉히 받는다
UP3_MIN_RATE = 3.0               # 강세 섹터 집계에 함께 쓰는 등락률 기준
UP3_MAX_PAGES = 3                # +3% 풀이 커도 여기까지만(512MB·유량 보호)
MIN_THEME_COUNT = 3              # 같은 테마가 이만큼 모여야 '테마'로 인정

# 👑 2026-12-15 김규봉님 기준 — "마이너스면 대장주로 보지 않아야" · "4프로이상"
CAND_MIN_CHG = 4.0               # 대장주 후보는 당일 등락률 +4.0% 이상만
THEME_MIN_CAND = 2               # 그날의 섹터로 남으려면 +4% 후보가 이만큼은 있어야
THEME_MIN_AVG = 0.0              # 테마 평균 등락률이 이보다 낮으면(마이너스) 그날 섹터 아님

# 점수 무게 — 거래대금 30% → 20%, 상승 탄력(등락·고점·방어) 55% → 65%
#   "대장주는 거래대금도 많지만 더 잘 가야 된다" → 잘 가는 힘에 더 무게를 준다
W_TV, W_CHG, W_HIGH, W_DEF, W_LEAD = 20, 20, 25, 20, 15

NEWS_BUDGET_S = 8.0              # 한 번 계산에서 뉴스에 쓰는 최대 시간(초)
FILTER_WHY = {"minus": "테마 평균 마이너스", "thin": "+4% 후보 1개 이하"}
FLOOR_PRESS = -5.0               # 1등주 하한 — 고점 대비 이만큼 빠지면 대장 자격 없음
FLOOR_CHG = CAND_MIN_CHG         # 1등주 하한 — 당일 등락률이 +4% 보다 낮으면 대장 자격 없음
DEF_SPAN = 5.0                   # 방어력 0점이 되는 눌림 폭(%p)
NEAR_HIGH = -1.0                 # 고점 근접(눌림 -1%p 안) — '신고/고가 근접' 표시
LEADERS_KEPT = 4                 # 스냅샷·08:40 온도에 남길 1~4등주

# 후속 등락률(D+1·D+2·D+3) — 선정일 종가 대비 3거래일까지
FOLLOWUP_KEYS = ("d1", "d2", "d3")
FU_MAX_TRIES = 5                 # 하루에 '진전 없는' 재시도는 이만큼까지만
FU_RECENT = 3                    # 15:35 저장 때 채울 최근 영업일 수
FU_RECENT_VIEW = 8               # 캘린더를 볼 때 훑어볼 최근 영업일 수
FU_BUDGET_S = 18.0               # 한 번에 쓰는 최대 시간(512MB·유량 보호)
FU_STALE_MIN = 20                # 같은 날짜를 다시 채우기까지 쉬는 시간(분)
FU_GIVEUP_DAYS = 8               # 이만큼 지나도 안 채워지면 포기(거래정지·상폐)
FU_KICK_MIN = 10                 # 캘린더 조회로 뒤에서 채우는 주기(분)
FU_RNG = "3mo"                   # 일봉 조회 범위(종가 몇 개만 쓴다)

CACHE_TTL_S = 60                 # 오늘 화면 (장중 1분마다 새로)
CACHE_TTL_AFTER_S = 300          # 장 마감 뒤엔 값이 안 변한다
INTRADAY_TTL_S = 240             # 종목별 요약(분봉) 재사용 — 자동매매 유량과 겹치지 않게
INFO_TTL_S = 12 * 3600           # 종목정보(업종·시장·감리구분)
MORNING_TTL_S = 300

PALETTE = ["#f59e0b", "#38bdf8", "#a78bfa", "#34d399", "#f472b6", "#facc15",
           "#fb7185", "#22d3ee", "#c084fc", "#4ade80", "#fbbf24", "#60a5fa"]

# ============================================================ 테마 사전
# 키움에는 테마 API 가 없어서 주요 코스피·코스닥 종목을 이름으로 매핑한다.
# (같은 이름이 두 테마에 들어가면 앞의 것이 이긴다 — tests/test_leaders.py 가 검사한다)
THEME_STOCKS = {
    "반도체/HBM": [
        "삼성전자", "SK하이닉스", "한미반도체", "이오테크닉스", "원익IPS", "주성엔지니어링",
        "피에스케이", "티씨케이", "리노공업", "HPSP", "솔브레인", "동진쎄미켐", "SK스퀘어",
        "DB하이텍", "네패스", "하나마이크론", "심텍", "대덕전자", "코미코", "월덱스",
        "케이씨텍", "에프에스티", "유진테크", "비아트론", "제주반도체", "엑시콘", "테크윙",
        "유니테스트", "해성디에스", "이수페타시스", "삼성전기", "티에스이", "고영",
        "인텍플러스", "에이팩트", "오킨스전자", "피에스케이홀딩스", "케이씨", "원익QnC",
        "후성", "에스에프에이", "로체시스템즈", "넥스틴", "브이엠", "와이씨", "파크시스템스",
        "큐알티", "어보브반도체", "엘오티베큠", "유니셈", "에스티아이", "제우스",
        "테라세미콘", "케이맥", "탑엔지니어링", "디엔에프", "SKC솔믹스", "레이크머티리얼즈",
        "동운아나텍", "엘디티", "한양디지텍", "에이디테크놀로지", "에이직랜드",
        # 2026-12-17 감사팀장 지적 — 반도체·디스플레이 장비/소켓이 업종명 때문에
        # 건설/기계·유통으로 새던 것 바로잡음 (이름 사전이 업종명보다 먼저다)
        "테스", "GST", "코세스", "기가비스", "필옵틱스", "펨트론", "태성", "ISC",
    ],
    "AI/로봇": [
        "두산로보틱스", "레인보우로보틱스", "유진로봇", "로보스타", "로보티즈", "휴림로봇",
        "클로봇", "에스피지", "삼익THK", "하이젠알앤엠", "솔트룩스", "셀바스AI",
        "코난테크놀로지", "이스트소프트", "폴라리스오피스", "네이버", "카카오",
        "현대오토에버", "오픈엣지테크놀로지", "딥노이드",
        "뷰노", "제이엘케이", "코어라인소프트", "알체라", "비트맥스", "에이아이비트",
        "엔에스엔", "한국피아이엠", "마음에이아이",
    ],
    "전력/원전/변압기": [
        "한국전력", "한국전력기술", "한전KPS", "한전산업", "산일전기", "LS ELECTRIC", "LS",
        "LS에코에너지", "HD현대일렉트릭", "일진전기", "제룡전기", "제룡산업", "서전기전",
        "광명전기", "대원전선", "가온전선", "대한전선", "세명전기", "두산에너빌리티",
        "우리기술", "우진", "효성중공업", "일진파워", "보성파워텍", "피앤씨테크", "비에이치아이",
        "에너토크", "파워넷", "윌링스", "신성이엔지", "SDN", "산돌",
        "PN풍년", "오르비텍", "한국전자금화",
    ],
    "2차전지": [
        "삼성SDI", "LG에너지솔루션", "SK이노베이션", "POSCO홀딩스", "포스코퓨처엠", "에코프로",
        "에코프로비엠", "에코프로머티", "엘앤에프", "코스모신소재", "나노신소재", "천보",
        "대주전자재료", "윤성에프앤씨", "피엔티", "하나기술", "원준", "씨아이에스", "에이프로",
        "탑머티리얼", "디이엔티", "엠플러스", "필에너지", "금양", "강원에너지", "리튬포어스",
        "새빗켐", "성일하이텍", "에코앤드림", "더블유씨피", "롯데에너지머티리얼즈",
        "솔루스첨단소재", "SK아이이테크놀로지", "비츠로셀", "상신이디피", "신흥에스이씨",
        "삼진엘앤디", "대명에너지", "한농화성", "아모센스",
    ],
    "바이오/제약": [
        "삼성바이오로직스", "셀트리온", "셀트리온제약", "유한양행", "한미약품", "종근당",
        "대웅제약", "녹십자", "HK이노엔", "JW중외제약", "보령", "동아에스티", "SK바이오팜",
        "SK바이오사이언스", "알테오젠", "HLB", "HLB생명과학", "에이비엘바이오",
        "리가켐바이오", "지아이이노베이션", "파마리서치", "휴젤", "메디톡스", "바이오니아",
        "씨젠", "오스템임플란트", "덴티움", "클래시스", "원텍", "제이시스메디칼", "루트로닉",
        "루닛", "지씨셀", "메디포스트", "강스템바이오텍", "테라젠이텍스", "마크로젠",
        "유바이오로직스", "광동제약", "부광약품", "삼천당제약", "경동제약", "환인제약",
        "한국유나이티드제약", "대화제약", "휴온스", "휴온스글로벌", "인바디", "이오플로우",
        "한미사이언스", "동국제약", "일동제약", "일양약품", "신풍제약", "이연제약",
        "젬백스",                      # 2026-12-17 오분류 정정 — 건설/기계 → 바이오(백신)
    ],
    "방산/우주": [
        "한화에어로스페이스", "한국항공우주", "LIG넥스원", "현대로템", "한화시스템", "휴니드",
        "빅텍", "제노코", "쎄트렉아이", "컨텍", "인텔리안테크", "아이쓰리시스템", "스페코",
        "한화", "퍼스텍", "에이피위성", "이오시스템", "한빛레이저",
    ],
    "조선/해운": [
        "HD한국조선해양", "HD현대중공업", "HD현대미포", "삼성중공업", "한화오션", "HJ중공업",
        "세진중공업", "오리엔탈정공", "태광", "성광벤드", "하이록코리아", "HSD엔진", "HMM",
        "팬오션", "대한해운", "흥아해운", "KSS해운", "대한조선", "케이조선", "삼강엠앤티",
        "동방선기", "한국카본", "유수홀딩스", "STX그린로지스", "인터지스",
    ],
    "자동차/부품": [
        "현대차", "기아", "현대모비스", "한국타이어앤테크놀로지", "금호타이어", "넥센타이어",
        "한온시스템", "HL만도", "현대위아", "에스엘", "서연이화", "화신", "평화정공",
        "삼보모터스", "유니크", "인지컨트롤스", "우리산업", "대원강업", "현대공업",
        "KG모빌리티", "성우하이텍", "상신브레이크", "네오오토", "한국단자", "티에이치엔",
        "명신산업",                    # 2026-12-17 오분류 정정 — 조선/해운 → 자동차 부품
    ],
    "금융/증권": [
        "KB금융", "신한지주", "하나금융지주", "우리금융지주", "기업은행", "카카오뱅크",
        "카카오페이", "삼성증권", "미래에셋증권", "NH투자증권", "한국금융지주", "키움증권",
        "대신증권", "메리츠금융지주", "삼성생명", "삼성화재", "DB손해보험", "현대해상",
        "한화생명", "동양생명", "코리안리", "JB금융지주", "BNK금융지주", "DGB금융지주",
        "아이엠금융지주", "한화손해보험", "롯데손해보험", "흥국화재", "유안타증권",
        "교보증권", "한양증권", "부국증권", "SK증권", "상상인증권", "다올투자증권",
    ],
    "엔터/게임": [
        "하이브", "SM", "에스엠", "JYP Ent.", "와이지엔터테인먼트", "크래프톤", "엔씨소프트",
        "넷마블", "펄어비스", "카카오게임즈", "위메이드", "컴투스", "데브시스터즈", "시프트업",
        "네오위즈", "웹젠", "조이시티", "NHN", "SOOP", "CJ ENM", "스튜디오드래곤",
        "콘텐트리중앙", "쇼박스", "키이스트", "초록뱀미디어", "팬엔터테인먼트", "에이스토리",
        "삼화네트웍스", "와이랩", "대원미디어", "넥슨게임즈", "엔씨", "KG스튜디오",
        "스튜디오미르", "에이에스이", "골프존", "아이톡시",
    ],
    "화장품/미용": [
        "아모레퍼시픽", "아모레G", "LG생활건강", "한국콜마", "코스맥스", "실리콘투", "브이티",
        "클리오", "에이블씨엔씨", "토니모리", "잇츠한불", "코스메카코리아", "펌텍코리아",
        "연우", "네오팜", "더마팩토리", "에스에프씨", "에이치와이씨", "코스온", "제닉",
        "라파스", "한국화장품", "한국화장품제조", "미용기기", "비올", "레이저쎌", "하이로닉",
        # 2026-12-17 감사팀장 지적 — 화학/에너지 → 화장품/미용
        "에이피알", "마녀공장", "달바글로벌",
    ],
    "IT/소프트웨어/보안": [
        "삼성에스디에스", "LG씨엔에스", "더존비즈온", "안랩", "이글루코퍼레이션", "지니언스",
        "드림시큐리티", "라온시큐어", "파수", "마크애니", "한글과컴퓨터", "가비아",
        "NHN KCP", "KG모빌리언스", "다날", "갤럭시아머니트리", "웹케시", "헥토파이낸셜",
        "한국정보인증", "아이티센", "신세계아이앤씨", "롯데이노베이트", "포스코DX",
        "현대엠엔소프트", "비트컴퓨터", "유라클", "엑셈", "모아데이타", "데이터스트림즈",
    ],
    "건설/기계": [
        "현대건설", "삼성물산", "대우건설", "GS건설", "DL이앤씨", "계룡건설", "금호건설",
        "태영건설", "아이에스동서", "두산밥캣", "HD현대건설기계", "HD현대사이트솔루션",
        "현대엘리베이터", "SFA", "대동", "한국종합기술", "동성애드", "서희건설", "코오롱글로벌",
        "HLB이엔지", "한샘", "동부건설", "신세계건설", "이화공영",
    ],
    "화학/에너지": [
        "LG화학", "롯데케미칼", "한화솔루션", "SK", "S-Oil", "GS", "금호석유화학", "효성",
        "코오롱인더", "태광산업", "대한유화", "이수화학", "국도화학", "SKC", "롯데정밀화학",
        "한솔케미칼", "미원상사", "노루홀딩스", "SK가스", "E1", "한국가스공사", "한국석유",
        "극동유화", "중앙에너비스", "흥구석유",
    ],
    "철강/원자재": [
        "현대제철", "동국제강", "고려아연", "풍산", "영풍", "KG스틸", "세아베스틸",
        "휴스틸", "포스코스틸리온", "동국산업", "한국주강", "태웅", "평산", "서원",
        "삼현철강", "대창", "풍강", "NI스틸", "문배철강",
    ],
    "유통/식품/생활": [
        "이마트", "롯데쇼핑", "신세계", "현대백화점", "GS리테일", "BGF리테일", "CJ제일제당",
        "대상", "오리온", "농심", "삼양식품", "하이트진로", "롯데웰픽", "빙그레", "매일유업",
        "SPC삼립", "애경산업", "크라운제과", "롯데칠성", "동서", "남양유업", "보락",
        "조흥", "사조대림", "사조산업", "한성기업", "동원F&B", "동원수산", "CJ씨푸드",
    ],
}

# 업종명(ka10099 `upName`) → 테마. 사전에 없는 종목의 마지막 그물.
INDUSTRY_THEME = [
    ("반도체", "반도체/HBM"),
    ("디스플레이", "반도체/HBM"),
    ("전자장비와부품", "반도체/HBM"),
    ("전기제품", "전력/원전/변압기"),
    ("전기장비", "전력/원전/변압기"),
    ("에너지장비및서비스", "화학/에너지"),
    ("제약", "바이오/제약"),
    ("생물공학", "바이오/제약"),
    ("의료기기", "바이오/제약"),
    ("건강관리", "바이오/제약"),
    ("화장품", "화장품/미용"),
    ("개인용품", "화장품/미용"),
    ("소프트웨어", "IT/소프트웨어/보안"),
    ("IT서비스", "IT/소프트웨어/보안"),
    ("통신장비", "IT/소프트웨어/보안"),
    ("핸드셋", "IT/소프트웨어/보안"),
    ("컴퓨터와주변기기", "IT/소프트웨어/보안"),
    ("게임", "엔터/게임"),
    ("방송과엔터테인먼트", "엔터/게임"),
    ("광고", "엔터/게임"),
    ("은행", "금융/증권"),
    ("증권", "금융/증권"),
    ("보험", "금융/증권"),
    ("카드", "금융/증권"),
    ("기타금융", "금융/증권"),
    ("자동차", "자동차/부품"),
    ("자동차부품", "자동차/부품"),
    ("타이어", "자동차/부품"),
    ("조선", "조선/해운"),
    ("해운", "조선/해운"),
    ("운송", "조선/해운"),
    ("항공화물", "조선/해운"),
    ("건설", "건설/기계"),
    ("건축자재", "건설/기계"),
    ("기계", "건설/기계"),
    ("화학", "화학/에너지"),
    ("석유와가스", "화학/에너지"),
    ("포장재", "화학/에너지"),
    ("철강", "철강/원자재"),
    ("비철금속", "철강/원자재"),
    ("식품", "유통/식품/생활"),
    ("음료", "유통/식품/생활"),
    ("유통", "유통/식품/생활"),
    ("생활용품", "유통/식품/생활"),
    ("우주항공", "방산/우주"),
]

OTHER = "기타"
_EXTRA_THEMES = ("가전/전자", "통신/인터넷")
ALL_THEMES = list(THEME_STOCKS) + list(_EXTRA_THEMES) + [OTHER]

# 이름 → 테마 (앞의 테마가 이긴다)
NAME_THEME = {}
for _theme, _names in THEME_STOCKS.items():
    for _nm in _names:
        NAME_THEME.setdefault(_nm, _theme)

# 테마 ≒ 종목명에 이 단어가 들어가면 그 테마 (사전에 없는 새 종목 구제)
NAME_HINTS = (
    ("반도체", "반도체/HBM"), ("로보", "AI/로봇"), ("전선", "전력/원전/변압기"),
    ("전기", "전력/원전/변압기"), ("원자력", "전력/원전/변압기"), ("바이오", "바이오/제약"),
    ("제약", "바이오/제약"), ("화장품", "화장품/미용"), ("게임", "엔터/게임"),
    ("엔터", "엔터/게임"), ("증권", "금융/증권"), ("은행", "금융/증권"),
    ("보험", "금융/증권"), ("건설", "건설/기계"), ("중공업", "건설/기계"),
    ("조선", "조선/해운"), ("해운", "조선/해운"), ("화학", "화학/에너지"),
    ("에너지", "화학/에너지"), ("철강", "철강/원자재"), ("식품", "유통/식품/생활"),
    ("소프트", "IT/소프트웨어/보안"), ("시스템", "IT/소프트웨어/보안"),
)

# 우선주 — 이름이 `우`·`2우B`·`3우C` 로 끝난다(ETF·스팩은 kiwoom.is_non_stock_name 이 잡는다)
_PREF_RE = re.compile(r"(?:\d)?우(?:B|C)?$")


# ================================================================== 기본 도구
_DATA_DIR = ""


def set_data_dir(path):
    """서버가 자기 DATA_DIR 을 넘긴다(환경변수·기본 경로보다 우선)."""
    global _DATA_DIR
    _DATA_DIR = str(path or "")


def _data_dir():
    if _DATA_DIR:
        return _DATA_DIR
    return os.environ.get("DATA_DIR") or os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "data")


def leaders_dir():
    p = os.path.join(_data_dir(), "leaders")
    os.makedirs(p, exist_ok=True)
    return p


def _month_path(month):
    return os.path.join(leaders_dir(), f"{month}.json")


def _now():
    return dt.datetime.now(KST)


def _today_str(now=None):
    return (now or _now()).strftime("%Y-%m-%d")


def _month_str(day=None):
    return (day or _now().strftime("%Y-%m-%d"))[:7]


def _px(v):
    """키움 가격 문자열 → 양수 float. `+12,300` · `-188800` 모두 절댓값."""
    n = kiwoom.num(v)
    return abs(n) if n is not None else None


def _r(v, nd=2):
    return None if v is None else round(float(v), nd)


def theme_of(name, industry=""):
    """종목명(없으면 업종명) → 테마. 사전 → 이름 힌트 → 업종 순서로 본다."""
    nm = str(name or "").strip()
    if nm in NAME_THEME:
        return NAME_THEME[nm]
    for key, theme in NAME_HINTS:
        if key in nm:
            return theme
    ind = str(industry or "").strip()
    if ind:
        for key, theme in INDUSTRY_THEME:
            if key in ind:
                return theme
    return OTHER


def is_preferred(name):
    """우선주인가 — `삼성전자우`·`현대차2우B`·`LG화학우C`."""
    s = str(name or "").strip()
    return bool(s) and bool(_PREF_RE.search(s))


def _blocked2(info):
    """관리·환기·정지·정리매매 + **투자경고·투자위험**까지 빼야 하는 종목인지.

    `kiwoom.stock_status` 는 투자경고를 '주의'(거래는 가능)로만 표시하는데, 대장주
    풀에서는 지정 종목이 대장으로 남는 착시를 막으려고 함께 뺀다.
    """
    if not isinstance(info, dict):
        return ""
    st = kiwoom.stock_status(info)
    if st.get("blocked"):
        return st.get("label") or "관리종목"
    for w in ("투자경고", "투자위험"):
        if w in (st.get("caution") or []):
            return w
    return ""


# ================================================================== 시세 읽기
_client_factory = None
_client_lock = threading.Lock()


def set_client_factory(fn):
    """서버가 `kiwoom_client` 를 넘겨 준다(테스트는 가짜를 넣는다)."""
    global _client_factory
    _client_factory = fn


def _client():
    if _client_factory is not None:
        return _client_factory()
    with _client_lock:                      # 서버가 안 넘겼으면 서버 것을 빌린다
        import server                        # noqa: PLC0415 — 순환 import 를 피한다
        return server.kiwoom_client()


_info_cache = {"ts": 0.0, "data": {}}


def stock_infos(client, fresh=False):
    """{code: {name, market, up(업종), state, audit, order_warning, nxt}} — 12시간 캐시."""
    global _info_cache
    now = time.time()
    if not fresh and _info_cache["data"] and now - _info_cache["ts"] < INFO_TTL_S:
        return _info_cache["data"]
    data = client.stock_list()
    if data:
        _info_cache = {"ts": now, "data": data}
    return data or _info_cache["data"]


def parse_rank_rows(rows):
    """ka10032 `trde_prica_upper` → [{code,name,price,chg,tv,prev_close,rank}].

    `trde_prica` 단위는 백만원, `cur_prc`·`pred_pre` 는 부호가 붙어 온다.
    """
    out, seen = [], set()
    for x in rows or []:
        if not isinstance(x, dict):
            continue
        code = kiwoom.clean_code(x.get("stk_cd"))
        if not code or code in seen:
            continue
        price = _px(x.get("cur_prc"))
        pred = kiwoom.num(x.get("pred_pre"))
        seen.add(code)
        out.append({
            "code": code,
            "name": (str(x.get("stk_nm") or "").strip() or code),
            "price": price or 0.0,
            "chg": _r(kiwoom.num(x.get("flu_rt"))),
            "tv": int(round((kiwoom.num(x.get("trde_prica"), 0.0) or 0.0) * 1_000_000)),
            "prev_close": (abs(price - pred) if price is not None and pred is not None else None),
            "rank": kiwoom.num(x.get("now_rank")),
        })
    out.sort(key=lambda s: -s["tv"])
    return out


def filter_pool(rows, infos):
    """위험·비주식·우선주를 걷어 낸다. 돌려주는 종목에는 market·theme·info 가 붙는다."""
    out = []
    for s in rows or []:
        info = (infos or {}).get(s["code"]) or {}
        name = s.get("name") or info.get("name") or s["code"]
        if kiwoom.is_non_stock_name(name):
            continue
        if is_preferred(name):
            continue
        if info and _blocked2(info):
            continue
        market = str(info.get("market") or "").upper()
        out.append(dict(s, name=name, market=market,
                        theme=theme_of(name, info.get("up") or info.get("industry") or ""),
                        nxt=bool(info.get("nxt"))))
    return out


def group_themes(stocks, min_count=MIN_THEME_COUNT):
    """테마별로 묶어 (테마 그룹, 단독 급등) 으로 나눈다.

    같은 테마가 `min_count` 개 이상 모여야 그룹. `기타`는 테마가 아니므로 단독으로 보낸다.
    """
    buckets = {}
    for s in stocks or []:
        buckets.setdefault(s.get("theme") or OTHER, []).append(s)
    groups, solo = {}, []
    for theme, members in buckets.items():
        if theme != OTHER and len(members) >= int(min_count):
            members = sorted(members, key=lambda x: -x["tv"])
            groups[theme] = members
        else:
            solo.extend(members)
    solo.sort(key=lambda x: -(x.get("chg") or 0))
    return groups, solo


def _bars(client, code, day):
    """오늘 5분봉(오름차순). 512MB 서버 — 요약만 만들고 원본은 버린다."""
    rows = client.chart_pages({"stk_cd": f"{code}_AL", "tic_scope": "5",
                               "upd_stkpc_tp": "1"}, 1)
    bars = []
    for x in rows or []:
        tm = str(x.get("cntr_tm") or "")
        if len(tm) < 12 or not tm.isdigit() or tm[:8] != day.replace("-", ""):
            continue
        o, h, lo, c = (_px(x.get("open_pric")), _px(x.get("high_pric")),
                       _px(x.get("low_pric")), _px(x.get("cur_prc")))
        if not o or not h or not lo or not c:
            continue
        bars.append({"ts": int(tm[8:12]), "o": o, "h": h, "l": lo, "c": c,
                     "v": kiwoom.num(x.get("trde_qty"), 0.0) or 0.0})
    bars.sort(key=lambda b: b["ts"])
    return bars


_intraday = {}


def intraday_summary(client, code, day, prev_close, fresh=False):
    """종목 하나의 '오늘 요약' — 고가·고점 등락·눌림·+3% 첫 돌파 시각.

    반환: {ok, high, high_chg, press, lead(‘HH:MM’), lead_min, cur, bars}
    실패해도 예외를 올리지 않는다(점수는 중립값으로 계산된다).
    """
    key = (code, day)
    now = time.time()
    hit = _intraday.get(key)
    if hit and not fresh and now - hit[0] < INTRADAY_TTL_S:
        return hit[1]
    out = {"ok": False, "high": None, "high_chg": None, "press": None,
           "lead": "", "lead_min": None, "cur": None, "bars": 0}
    try:
        bars = _bars(client, code, day)
    except Exception:                      # noqa: BLE001 — 요약은 실패해도 화면은 뜬다
        bars = []
    if bars:
        high = max(b["h"] for b in bars)
        cur = bars[-1]["c"]
        out.update(ok=True, high=round(high, 2), cur=round(cur, 2), bars=len(bars),
                   press=_r((cur - high) / high * 100.0) if high else None)
        if prev_close:
            out["high_chg"] = _r((high - prev_close) / prev_close * 100.0)
            want = prev_close * 1.03
            hit_bar = next((b for b in bars if b["c"] >= want), None)
            if hit_bar is None:
                hit_bar = next((b for b in bars if b["h"] >= high * 0.999), None)
            if hit_bar is not None:
                out["lead"] = "%02d:%02d" % (hit_bar["ts"] // 100, hit_bar["ts"] % 100)
                out["lead_min"] = (hit_bar["ts"] // 100) * 60 + hit_bar["ts"] % 100
    if len(_intraday) > 400:               # 오래된 것부터 정리(메모리 보호)
        for k in sorted(_intraday, key=lambda x: _intraday[x][0])[:120]:
            _intraday.pop(k, None)
    _intraday[key] = (now, out)
    return out


def enrich(client, members, day, fresh=False):
    """테마 구성 종목에 오늘 요약을 붙인다(없으면 None 들)."""
    for m in members:
        s = intraday_summary(client, m["code"], day, m.get("prev_close"), fresh=fresh)
        m["high"] = s["high"]
        m["high_chg"] = s["high_chg"] if s["high_chg"] is not None else m.get("chg")
        m["press"] = s["press"]
        m["lead"] = s["lead"]
        m["lead_min"] = s["lead_min"]
        m["intraday"] = s["ok"]
        if s["cur"]:
            m["price"] = s["cur"]
    return members


# ================================================================== 점수
def _clamp(v, lo=0.0, hi=1.0):
    return max(lo, min(hi, float(v)))


def leader_candidates(members):
    """대장주 후보 — 당일 등락률 `+4.0%` 이상만 (김규봉님 2026-12-15 기준).

    마이너스·약보합(+4% 미만)은 거래대금이 아무리 커도 대장주가 아니다.
    """
    out = []
    for m in members or []:
        try:
            chg = float(m.get("chg"))
        except (TypeError, ValueError):
            continue
        if chg >= CAND_MIN_CHG:
            out.append(m)
    return out


def theme_avg_chg(members):
    chgs = [float(m["chg"]) for m in members or [] if isinstance(m.get("chg"), (int, float))]
    return round(sum(chgs) / len(chgs), 2) if chgs else None


def theme_gate(members, cands=None):
    """그날의 섹터로 남을 수 있나 → `(통과?, 사유)`.

    · `minus` — 테마 평균 등락률이 0% 이하(마이너스로 덮인 섹터)
    · `thin`  — +4% 후보가 1개 이하(대장을 세울 수 없는 테마)
    """
    cands = leader_candidates(members) if cands is None else list(cands)
    avg = theme_avg_chg(members)
    if avg is not None and avg <= THEME_MIN_AVG:
        return False, "minus"
    if len(cands) < THEME_MIN_CAND:
        return False, "thin"
    return True, ""


def score_members(members):
    """5기준 가중 점수(0~100) → 점수 내림차순 정렬본.

    · 거래대금 20% — 테마 안 최대 거래대금 대비
    · 당일 등락률 20% — 테마 안 최대 등락률 대비
    · 장중 고점 등락률 25% — 장중 얼마까지 가봤나(신고/고가 근접의 힘)
    · 고점 대비 눌림 방어력 20% — 눌림 0%p=만점, -5%p=0점
    · 선도 시각 15% — 테마에서 가장 먼저 +3%를 뚫은 종목이 만점(모르면 0.5 중립)

    거래대금 30→20, 탄력(등락·고점·방어) 55→65 — "거래대금도 많지만 더 잘 가야 된다".
    """
    ms = list(members or [])
    if not ms:
        return []
    tv_max = max((m.get("tv") or 0) for m in ms) or 1
    chg_max = max(max(0.0, m.get("chg") or 0.0) for m in ms) or 1
    high_max = max(max(0.0, m.get("high_chg") or 0.0) for m in ms) or 1
    leads = [m.get("lead_min") for m in ms if m.get("lead_min") is not None]
    lead_lo = min(leads) if leads else None
    lead_hi = max(leads) if leads else None
    for m in ms:
        s_tv = _clamp((m.get("tv") or 0) / tv_max)
        s_chg = _clamp(max(0.0, m.get("chg") or 0.0) / chg_max)
        s_high = _clamp(max(0.0, m.get("high_chg") or 0.0) / high_max)
        press = m.get("press")
        s_def = 0.5 if press is None else _clamp(1.0 + float(press) / DEF_SPAN)
        if m.get("lead_min") is None or lead_lo is None or lead_hi == lead_lo:
            s_lead = 0.5
        else:
            s_lead = _clamp(1.0 - (m["lead_min"] - lead_lo) / float(lead_hi - lead_lo))
        m["s_tv"] = round(s_tv * 100, 1)
        m["s_chg"] = round(s_chg * 100, 1)
        m["s_high"] = round(s_high * 100, 1)
        m["s_rate"] = round(0.5 * (s_chg + s_high) * 100, 1)
        m["s_def"] = round(s_def * 100, 1)
        m["s_lead"] = round(s_lead * 100, 1)
        m["score"] = round(W_TV * s_tv + W_CHG * s_chg + W_HIGH * s_high
                            + W_DEF * s_def + W_LEAD * s_lead, 1)
        m["mat_adj"] = int(m.get("mat_adj") or 0)
        m["total"] = round((m["score"] or 0) + m["mat_adj"], 1)
        m["weak"] = not leader_ok(m)
    # 1등주 하한 통과 → 재료 가감까지 넣은 총점 순 — "기대감으로 돈이 붙는 쪽"이 앞
    return sorted(ms, key=lambda x: (bool(x.get("weak")), -(x.get("total") or 0),
                                     -(x.get("score") or 0)))


def leader_ok(m):
    """1등주 하한 — 고점 대비 큰 이탈(-5%p)이나 +4% 미만이면 대장 자격 없음."""
    press, chg = m.get("press"), m.get("chg")
    if press is not None and float(press) <= FLOOR_PRESS:
        return False
    if chg is not None and float(chg) < FLOOR_CHG:
        return False
    return True


def _news_row(n):
    """행에 남길 뉴스 요약 — 제목·링크·시각·성격만(본문·이미지는 버린다)."""
    n = n or {}
    return {"state": n.get("state") or "", "adj": int(n.get("adj") or 0),
            "e": n.get("e") or 0, "f": n.get("f") or 0,
            "hits": (n.get("hits") or [])[:6],
            "label": news.STATE_LABEL.get(n.get("state") or "", ""),
            "top": n.get("top") or None,
            "items": (n.get("items") or [])[:2],
            "asof": n.get("asof") or ""}


def _leader_row(m, rank):
    return {
        "rank": rank, "code": m["code"], "name": m.get("name") or m["code"],
        "market": m.get("market") or "", "theme": m.get("theme") or "",
        "chg": m.get("chg"), "price": m.get("price"), "tv": m.get("tv"),
        "high": m.get("high"), "high_chg": m.get("high_chg"),
        "press": m.get("press"), "lead": m.get("lead") or "",
        "score": m.get("score"), "mat_adj": int(m.get("mat_adj") or 0),
        "total": m.get("total") if m.get("total") is not None else m.get("score"),
        "weak": bool(m.get("weak")),
        "near_high": bool(isinstance(m.get("press"), (int, float))
                          and float(m["press"]) >= NEAR_HIGH),
        "news": _news_row(m.get("news")),
        "parts": {"tv": m.get("s_tv"), "chg": m.get("s_chg"), "high": m.get("s_high"),
                  "rate": m.get("s_rate"), "def": m.get("s_def"),
                  "lead": m.get("s_lead")},
    }


# ============================================================== 스냅샷·비교
def _read_month(month):
    p = _month_path(month)
    try:
        with open(p, encoding="utf-8") as f:
            doc = json.load(f) or {}
        if isinstance(doc, dict):
            doc.setdefault("days", {})
            doc.setdefault("materials", {})
            doc.setdefault("month", month)
            return doc
    except Exception:                      # noqa: BLE001
        pass
    return {"month": month, "days": {}, "materials": {}, "version": 1}


def _write_month(month, doc):
    p = _month_path(month)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, p)
    return p


def prev_day(day):
    """저장된 스냅샷 중 `day` 바로 앞 거래일(최근 3개월 안에서 찾는다)."""
    d = dt.date.fromisoformat(day)
    y, m = d.year, d.month
    for _back in range(0, 4):
        doc = _read_month("%04d-%02d" % (y, m))
        for k in sorted(doc.get("days") or {}, reverse=True):
            if k < day:
                return k, doc["days"][k]
        m -= 1
        if m == 0:
            y, m = y - 1, 12
    return "", {}


def theme_status(theme, value, count, prev):
    """전일 스냅샷과 비교 — up2(이틀 연속·증가) / new(신규) / down(감소) / flat."""
    p = (prev or {}).get("themes") or []
    hit = next((t for t in p if t.get("name") == theme), None)
    if hit is None:
        return "new"
    try:
        old_v = float(hit.get("value") or 0)
    except (TypeError, ValueError):
        old_v = 0.0
    if old_v <= 0:
        return "flat"
    ratio = float(value or 0) / old_v
    if ratio >= 1.03:
        return "up2"
    if ratio <= 0.97:
        return "down"
    return "flat"


STATUS_LABEL = {"up2": "이틀 연속·증가", "new": "신규", "down": "감소", "flat": "유지"}


def build_themes(groups, prev, materials=None, day=None, deadline=None):
    """테마 그룹 → 화면·저장용 카드 목록(1순위 먼저).

    김규봉님 기준(2026-12-15)을 그대로 적용한다.
      · +4% 미만 종목은 대장주 후보에서 뺀다(`leader_candidates`)
      · 마이너스 테마·+4% 후보 1개 이하 테마는 **그날의 섹터에서 제외** → `filtered`
      · 붙은 뉴스로 ✨기대감/⚠️소멸 배지와 점수 가감 — `deadline` 을 넘기면 배지 없이
    돌려주는 것은 `(카드 목록, 뺀 테마 목록)`.
    """
    mats = materials or {}
    out, filtered = [], []
    for theme, members in groups.items():
        cands = leader_candidates(members)
        ok, why = theme_gate(members, cands)
        if not ok:
            filtered.append({"name": theme, "avg_chg": theme_avg_chg(members),
                             "cand": len(cands), "count": len(members),
                             "why": why, "why_label": FILTER_WHY.get(why, "")})
            continue
        ranked = score_members(cands)
        rows = [_leader_row(m, i + 1) for i, m in enumerate(ranked[:LEADERS_KEPT])]
        news.attach(rows, today=day, deadline=deadline)      # ✨기대감 / ⚠️소멸
        for r in rows:                                       # 가감까지 넣은 총점
            r["total"] = round((r.get("score") or 0) + int(r.get("mat_adj") or 0), 1)
        # 재료 가감까지 넣은 총점으로 다시 세운다 — 비슷하면 기대감 붙은 쪽이 앞
        rows.sort(key=lambda r: (-(r.get("total") or 0), -(r.get("score") or 0)))
        for i, r in enumerate(rows):
            r["rank"] = i + 1
        value = sum(int(m.get("tv") or 0) for m in members)
        chgs = [m.get("chg") for m in members if m.get("chg") is not None]
        kospi = sum(1 for m in members if m.get("market") == "KOSPI")
        kosdaq = sum(1 for m in members if m.get("market") == "KOSDAQ")
        status = theme_status(theme, value, len(members), prev)
        out.append({
            "name": theme,
            "status": status,
            "status_label": STATUS_LABEL.get(status, ""),
            "value": value,
            "count": len(members),
            "cand": len(cands),
            "kospi": kospi, "kosdaq": kosdaq,
            "avg_chg": _r(sum(chgs) / len(chgs)) if chgs else None,
            "material": mats.get(theme) or "",
            "material_state": news.theme_state(rows),
            "mat_adj": news.theme_adj(rows),
            "leaders": rows,
            "score_avg": _r(sum((r.get("score") or 0) for r in rows) / len(rows)) if rows else None,
        })
    tier = {"up2": 0, "new": 1, "flat": 2, "down": 3}
    mat_rank = {"expect": 0, "mixed": 1, "none": 1, "unknown": 1, "fade": 2}
    # 같은 등급 안에서 ✨기대감 테마를 앞에, 그다음 거래대금
    out.sort(key=lambda t: (tier.get(t["status"], 9),
                            mat_rank.get(t.get("material_state") or "none", 1),
                            -(t["value"] or 0)))
    for i, t in enumerate(out):
        t["rank"] = i + 1
        t["tier"] = "1순위" if t["status"] == "up2" else \
            ("관심" if t["status"] == "new" else ("이탈" if t["status"] == "down" else "유지"))
    return out, filtered


def sector_totals(pool):
    """오늘 강세 종목 전체를 테마별로 합산 — 거래대금·종목 수·코스피/코스닥."""
    agg = {}
    for s in pool or []:
        theme = s.get("theme") or OTHER
        a = agg.setdefault(theme, {"name": theme, "value": 0, "count": 0,
                                   "kospi": 0, "kosdaq": 0, "_chg": []})
        a["value"] += int(s.get("tv") or 0)
        a["count"] += 1
        if s.get("market") == "KOSPI":
            a["kospi"] += 1
        elif s.get("market") == "KOSDAQ":
            a["kosdaq"] += 1
        if s.get("chg") is not None:
            a["_chg"].append(s["chg"])
    out = []
    for a in agg.values():
        chgs = a.pop("_chg")
        a["avg_chg"] = _r(sum(chgs) / len(chgs)) if chgs else None
        a["has_theme"] = a["name"] != OTHER and a["name"] in THEME_STOCKS
        out.append(a)
    out.sort(key=lambda x: -x["value"])
    return out


# ================================================================ 계산 본체
def _fetch_tv(client):
    rows = client.list_pages(kiwoom.RANK_PATH, kiwoom.TRADING_VALUE_API_ID,
                             {"mrkt_tp": "000", "mang_stk_incls": "0", "stex_tp": "3"},
                             kiwoom.TRADING_VALUE_LIST_KEY, 1,
                             stop=lambda rs: len(rs) >= TV_FETCH)
    return parse_rank_rows(rows)


def _fetch_up3(client):
    try:
        return client.top_change_rate(min_rate=UP3_MIN_RATE, max_pages=UP3_MAX_PAGES)
    except Exception:                      # noqa: BLE001 — 풀은 없어도 대장주는 뜬다
        return []


def compute(market="all", fresh=False, now=None):
    """오늘의 대장주·테마·섹터 전체 계산(순수하지 않음 — API 를 읽는다)."""
    now = now or _now()
    day = now.strftime("%Y-%m-%d")
    client = _client()
    infos = stock_infos(client)
    tv_rows = _fetch_tv(client)
    up3 = _fetch_up3(client)

    picked = filter_pool(tv_rows, infos)
    top = picked[:TOP_N]
    groups, solo = group_themes(top)
    for members in groups.values():
        enrich(client, members, day, fresh=fresh)

    prev_key, prev = prev_day(day)
    doc = _read_month(day[:7])
    deadline = time.time() + NEWS_BUDGET_S          # 뉴스 통신은 여기까지만
    themes, filtered = build_themes(groups, prev, doc.get("materials") or {},
                                    day=day, deadline=deadline)
    for t in themes:                       # 🎨 테마 고정 색(달력 배지와 같은 색)
        t["color"] = theme_color(t["name"])
    # 🧾 재무·공시(DART) 위험 요약 — 연속적자·유상증자·CB/BW·감사위험·사업목적.
    #    캐시만 본다(없으면 백그라운드에서 채운 뒤 다음 갱신에 배지) — 실패해도 화면은 그대로 뜬다.
    try:
        dart_risk.attach([r for t in themes for r in (t.get("leaders") or [])])
    except Exception:                      # noqa: BLE001
        pass

    # 강세 섹터 집계 풀 = 거래대금 상위 30 + 등락률 +3% 이상(중복은 실거래대금 우선)
    seen = {s["code"] for s in top}
    pool = list(top)
    for r in up3:
        code = r.get("code")
        if not code or code in seen:
            continue
        info = infos.get(code) or {}
        name = r.get("name") or info.get("name") or code
        if kiwoom.is_non_stock_name(name) or is_preferred(name) or code not in infos:
            continue
        if _blocked2(info):
            continue
        seen.add(code)
        pool.append({"code": code, "name": name,
                     "market": str(info.get("market") or "").upper(),
                     "theme": theme_of(name, info.get("up") or ""),
                     "chg": r.get("chg"), "tv": int(r.get("tv_est") or 0),
                     "price": r.get("price"), "est": True})
    sectors = sector_totals(pool)

    themes_out = _market_view(themes, market)
    dropped = [{"name": t.get("name"), "value": t.get("value"), "status": t.get("status")}
               for t in (prev.get("themes") or [])
               if t.get("name") not in {x["name"] for x in themes}]
    # +4% 이상 오른 후보만 '단독 급등'에도 남긴다 — 약보합·마이너스는 급등이 아니다
    solo_up = [dict(s, theme=s.get("theme") or OTHER) for s in solo
               if isinstance(s.get("chg"), (int, float)) and float(s["chg"]) >= CAND_MIN_CHG]
    try:
        dart_risk.attach(solo_up)
    except Exception:                      # noqa: BLE001
        pass
    n_minus = sum(1 for f in filtered if f.get("why") == "minus")
    n_thin = sum(1 for f in filtered if f.get("why") == "thin")
    empty_note = ""
    if not themes_out:
        bits = []
        if n_minus:
            bits.append(f"마이너스 테마 {n_minus}개")
        if n_thin:
            bits.append(f"+4% 후보 1개 이하 테마 {n_thin}개")
        empty_note = "오늘 +4% 이상 주도 섹터가 없어요" + (
            " — " + " · ".join(bits) + "는 뺐어요" if bits else "")
    filter_note = (f"기준: 당일 +4% 이상 · 테마 평균 플러스 · +4% 후보 {THEME_MIN_CAND}개 이상"
                   + (f" — 오늘 {len(themes_out)}테마 통과" if themes_out else "")
                   + (f" / {len(filtered)}테마 제외" if filtered else ""))
    summary = {
        "valid_themes": len(themes),
        "up2": sum(1 for t in themes if t["status"] == "up2"),
        "new": sum(1 for t in themes if t["status"] == "new"),
        "theme_value": sum(t["value"] for t in themes),
        "strong_count": len(pool),
        "strong_value": sum(s["value"] for s in sectors),
        "top_theme": themes[0]["name"] if themes else "",
        "prev_day": prev_key,
        "market": market,
        "min_chg": CAND_MIN_CHG,
        "cand_count": sum(1 for s in top
                          if isinstance(s.get("chg"), (int, float))
                          and float(s["chg"]) >= CAND_MIN_CHG),
        "filtered": len(filtered), "filter_minus": n_minus, "filter_thin": n_thin,
        "expect_themes": sum(1 for t in themes if t.get("material_state") == "expect"),
        "fade_themes": sum(1 for t in themes if t.get("material_state") == "fade"),
        "empty_note": empty_note, "filter_note": filter_note,
    }
    saved = (doc.get("days") or {}).get(day) or {}
    return {
        "ok": True, "date": day, "asof": now.strftime("%H:%M"),
        "market": market,
        "summary": summary,
        "themes": themes_out,
        "filtered": filtered,
        "empty_note": empty_note,
        "sectors": _sector_view(sectors, market, pool),
        "solo": solo_up,
        "dropout": dropped,
        "saved_at": saved.get("saved_at") or "",
        "saved_by": saved.get("saved_by") or "",
        "counts": {"top30": len(top), "felt": len(picked), "up3": len(up3), "pool": len(pool)},
        "_pool": pool,
    }


def _market_view(themes, market):
    market = (market or "all").upper()
    if market not in ("KOSPI", "KOSDAQ"):
        return themes
    out = []
    for t in themes:
        keep = [r for r in t["leaders"] if (r.get("market") or "").upper() == market]
        if not keep:
            continue
        n = t.get("kospi" if market == "KOSPI" else "kosdaq") or len(keep)
        out.append(dict(t, leaders=keep, count=n))
    return out


def _sector_view(sectors, market, pool):
    market = (market or "all").upper()
    if market not in ("KOSPI", "KOSDAQ"):
        return sectors
    agg = {}
    for s in pool:
        if (s.get("market") or "").upper() != market:
            continue
        a = agg.setdefault(s["theme"], {"name": s["theme"], "value": 0, "count": 0,
                                        "kospi": 0, "kosdaq": 0, "_chg": [],
                                        "has_theme": s["theme"] in THEME_STOCKS})
        a["value"] += int(s.get("tv") or 0)
        a["count"] += 1
        a["kospi" if market == "KOSPI" else "kosdaq"] += 1
        if s.get("chg") is not None:
            a["_chg"].append(s["chg"])
    out = []
    for a in agg.values():
        chgs = a.pop("_chg")
        a["avg_chg"] = _r(sum(chgs) / len(chgs)) if chgs else None
        out.append(a)
    out.sort(key=lambda x: -x["value"])
    return out


# ============================================================== 캐시·작업자
_cache = {"ts": 0.0, "data": None}
_worker = {"thread": None, "started": 0.0, "error": ""}
_lock = threading.Lock()


def _ttl(now=None):
    now = now or _now()
    return CACHE_TTL_S if 8 <= now.hour < 20 and now.weekday() < 5 else CACHE_TTL_AFTER_S


def _worker_alive():
    th = _worker.get("thread")
    return bool(th and th.is_alive())


def _start_worker(market="all", fresh=False):
    with _lock:
        if _worker_alive():
            return
        _worker.update(thread=None, error="")
        th = threading.Thread(target=_worker_run, kwargs={"market": "all", "fresh": fresh},
                              daemon=True, name="leaders-compute")
        _worker["thread"] = th
        _worker["started"] = time.time()
        th.start()


def _worker_run(market="all", fresh=False):
    global _cache
    try:
        data = compute(market="all", fresh=fresh)
        _cache = {"ts": time.time(), "data": data}
        _worker["error"] = ""
    except Exception as e:                  # noqa: BLE001
        _worker["error"] = f"{type(e).__name__}: {str(e)[:160]}"


def today(market="all", fresh=False, wait=False):
    """오늘 대장주 화면 데이터 — 계산은 뒤에서, 응답은 바로.

    `wait=True` 면 끝날 때까지 기다린다(테스트·15:35 저장용). 화면은 기다리지 않는다.
    """
    market = (market or "all").upper()
    if market not in ("KOSPI", "KOSDAQ"):
        market = "all"
    start_scheduler()
    cached = _cache["data"]
    fresh_enough = cached and (time.time() - _cache["ts"] < _ttl())
    if (not cached) or (not fresh_enough) or fresh:
        _start_worker(fresh=fresh)
    if wait:
        deadline = time.time() + 90
        while _worker_alive() and time.time() < deadline:
            time.sleep(0.2)
        cached = _cache["data"]
    if cached:
        out = dict(cached)
        out["market"] = market
        out["themes"] = _market_view(cached["themes"], market)
        out["sectors"] = _sector_view(cached["sectors"], market, cached.get("_pool") or [])
        if not out["themes"]:          # 시장 필터로도 떨어졌을 때마다 같은 안내
            out["empty_note"] = cached.get("empty_note") or (
                "오늘 +4% 이상 주도 섹터가 없어요" if market == "all" else
                f"오늘 {('코스피' if market == 'KOSPI' else '코스닥')}에 +4% 이상 주도 섹터가 없어요")
        else:
            out["empty_note"] = ""
        out["updating"] = _worker_alive()
        out["cached_age_s"] = int(time.time() - _cache["ts"])
        out.pop("_pool", None)
        _sync_saved_today(cached)
        return out
    return {"ok": True, "pending": True, "market": market,
            "error": _worker.get("error") or "",
            "note": "처음 계산 중이에요 — 거래대금·분봉을 받아오는 데 몇 초 걸립니다"}


# ================================================================ 월별 기록
def _sync_saved_today(data):
    """오늘 날짜가 이미 월별 JSON 에 저장돼 있으면 최신 실시간 순위·거래대금으로 동기화한다."""
    day = (data or {}).get("date")
    if not day or day != _today_str():
        return
    with _month_lock:
        doc = _read_month(day[:7])
        prev_rec = (doc.get("days") or {}).get(day)
        if not prev_rec:
            return
        # 이미 같은 순위·거래대금이면 디스크 쓰기 생략
        cur_sig = [(t.get("name"), t.get("rank"), t.get("value")) for t in (data.get("themes") or [])[:5]]
        old_sig = [(t.get("name"), t.get("rank"), t.get("value")) for t in sorted(
            prev_rec.get("themes") or [], key=lambda x: int(x.get("rank") or 999))[:5]]
        if cur_sig == old_sig:
            return
        doc["days"][day] = _day_record(
            data, by=prev_rec.get("saved_by") or "auto",
            morning=prev_rec.get("morning"))
        _write_month(day[:7], doc)


def _day_record(data, by="manual", morning=None):
    themes = []
    ordered = sorted(data.get("themes") or [], key=lambda x: int(x.get("rank") or 999))
    for i, t in enumerate(ordered, 1):
        row = dict(t)
        row["rank"] = int(row.get("rank") or i)
        row["leaders"] = [dict(l, followup=dict(l.get("followup") or _fu_blank()))
                          for l in (t.get("leaders") or [])]
        themes.append(row)
    return {
        "saved_at": _now().strftime("%H:%M:%S"),
        "saved_by": by,
        "summary": data.get("summary") or {},
        "themes": themes,
        "filtered": data.get("filtered") or [],
        "sectors": (data.get("sectors") or [])[:15],
        "solo": (data.get("solo") or [])[:10],
        "dropout": data.get("dropout") or [],
        "materials": {t["name"]: t["material"] for t in (data.get("themes") or [])
                      if t.get("material")},
        "morning": morning,
    }


def save_snapshot(by="manual"):
    """오늘 계산 결과를 월별 JSON 에 남긴다(15:35 자동·수동 버튼).

    화면 계산이 도는 중이면 그것을 기다려 결과를 재사용한다 — 같은 순간에 분봉·순위를
    두 번 받지 않도록(키움 유량·512MB 메모리 보호).
    """
    data = None
    if _worker_alive():
        deadline = time.time() + 60
        while _worker_alive() and time.time() < deadline:
            time.sleep(0.2)
    if _cache["data"] and time.time() - _cache["ts"] < 30:
        data = _cache["data"]
    if data is None:
        data = compute(market="all", fresh=True)
    day = data["date"]
    with _month_lock:
        doc = _read_month(day[:7])
        morning = doc.get("morning_checks", {}).get(day) or None
        doc["days"][day] = _day_record(data, by=by, morning=morning)
        _write_month(day[:7], doc)
    # 직전 최근 3영업일치 D+1~D+3 을 여기서 한 번에 채운다(자동이면 매일 15:35 — 예외는 삼킴)
    fu = {"days": [], "rows": 0}
    try:
        fu = fill_followups(recent=FU_RECENT, force=(by == "auto")) or fu
    except Exception as e:                 # noqa: BLE001 — 저장은 이미 끝냈다
        print(f"[leaders] 후속 등락률 실패: {e}", flush=True)
    _remember_colors([t["name"] for t in data.get("themes") or []])
    return {"ok": True, "date": day, "saved_at": doc["days"][day]["saved_at"],
            "themes": len(data.get("themes") or []), "by": by,
            "fu_days": len(fu.get("days") or []), "fu_rows": fu.get("rows") or 0}


# ================================================== 후속 등락률 (D+1·D+2·D+3)
#  선정일 종가 대비 다음 1·2·3거래일 종가 등락률을 종목별로 `followup` 에 숫자 세 개만
#  남긴다. 세 칸이 다 차면 `followup_done: true` — 그 뒤로는 절대 다시 조회하지 않는다
#  (512MB 서버·야후 유량 보호). 채우는 때는 두 곳뿐:
#    ① 매일 15:35 스냅샷 저장 직후 최근 3영업일치
#    ② 캘린더를 열 때 — 뒤에서 조용히 한 번(10분에 한 번, 락으로 중복 방지, 실패는 삼킴)

_month_lock = threading.Lock()           # 월 파일 읽기·수정·쓰기
_fu_lock = threading.Lock()              # 후속 등락률 채우는 작업(동시 중복 방지)
_fu_kick = {"ts": 0.0}
_daily_fetcher = None                    # 테스트가 가짜 일봉을 넣는다


def set_daily_fetcher(fn):
    """일봉 종가 조회를 바꿔 끼운다(테스트용) — `fn(code, market) -> {YYYY-MM-DD: close}`."""
    global _daily_fetcher
    _daily_fetcher = fn


def _fu_blank():
    return dict.fromkeys(FOLLOWUP_KEYS)


def _fu_of(row):
    """행의 followup 을 항상 {d1,d2,d3} 모양으로 돌려준다(없으면 만들어 붙인다)."""
    fu = (row or {}).get("followup")
    if not isinstance(fu, dict):
        fu = _fu_blank()
        if isinstance(row, dict):
            row["followup"] = fu
    for k in FOLLOWUP_KEYS:
        fu.setdefault(k, None)
    return fu


def _fu_done(fu):
    return all(isinstance(fu.get(k), (int, float)) for k in FOLLOWUP_KEYS)


def _fu_val(row, key):
    fu = (row or {}).get("followup")
    if not isinstance(fu, dict):
        return None
    v = fu.get(key)
    return float(v) if isinstance(v, (int, float)) else None


def _daily_closes(code, market, rng=None):
    """종목 하나의 `{YYYY-MM-DD: 종가}` — 일봉만, 숫자 몇 개.

    실패해도 예외를 올리지 않는다(그날은 비워 두고 다음에). 시장 구분이 비어 있으면
    코스피 → 코스닥 순서로 접미사를 바꿔 한 번 더 본다.
    """
    fn = _daily_fetcher
    if fn is not None:
        return fn(code, market) or {}
    import engine                          # noqa: PLC0415 — 순환 import·기동 시간 회피
    mkt = str(market or "").upper()
    order = (["KOSDAQ"] if mkt == "KOSDAQ" else
             (["KOSPI"] if mkt == "KOSPI" else ["KOSPI", "KOSDAQ"]))
    for mk in order:
        try:
            bars = engine.fetch_bars(engine.yahoo_symbol(code, mk), "1d", rng or FU_RNG,
                                     timeout=3.2, max_attempts=1)
        except Exception:                  # noqa: BLE001
            continue
        out = {}
        for b in bars or []:
            try:
                d = dt.datetime.fromtimestamp(int(b["t"]), KST).strftime("%Y-%m-%d")
            except Exception:              # noqa: BLE001
                continue
            if b.get("c"):
                out[d] = float(b["c"])
        if out:
            return out
    return {}


def fu_target_days(recent=FU_RECENT, today=None):
    """채울 만한 과거 날짜 — 저장된 날짜 중 오늘 이전 최근 `recent`개(오래된 것부터)."""
    today = today or _today_str()
    d = dt.date.fromisoformat(today)
    prev = d.replace(day=1) - dt.timedelta(days=1)
    keys = []
    for m in ("%04d-%02d" % (d.year, d.month), "%04d-%02d" % (prev.year, prev.month)):
        keys.extend((_read_month(m).get("days") or {}).keys())
    days = sorted(k for k in keys if k < today)
    return days[-int(recent):] if recent else days


def _fu_stale(rec, force=False):
    """같은 날짜를 너무 자주 다시 채우지 않는다(20분)."""
    if force:
        return True
    at = str((rec or {}).get("fu_at") or "")
    if not at:
        return True
    try:
        t = dt.datetime.strptime(at, "%Y-%m-%d %H:%M").replace(tzinfo=KST)
    except ValueError:
        return True
    return (time.time() - t.timestamp()) >= FU_STALE_MIN * 60


def _fu_needs(row, day, today):
    """이 종목은 아직 채울 게 있나 — 완료(followup_done)면 영원히 건너뛴다."""
    if not isinstance(row, dict) or not row.get("code") or row.get("followup_done"):
        return False
    if day >= today:
        return False
    if (row.get("fu_try") or "") == today and int(row.get("fu_n") or 0) >= FU_MAX_TRIES:
        return False
    return True


def _fu_apply(day, rec, closes, today):
    """메모리의 기록에 종가들을 반영한다(네트워크 없음). 새로 채운 칸 수를 돌려준다."""
    age = (dt.date.fromisoformat(today) - dt.date.fromisoformat(day)).days
    gained_total = 0
    for t in rec.get("themes") or []:
        for r in t.get("leaders") or []:
            if not _fu_needs(r, day, today):
                continue
            fu = _fu_of(r)
            if r.get("fu_try") != today:   # 재시도 횟수는 날마다 새로 센다
                r["fu_try"] = today
                r["fu_n"] = 0
            series = closes.get((r.get("code"), r.get("market") or "")) or {}
            base = series.get(day)
            if not base:                   # 일봉에 그날이 없으면 스냅샷 당시 가격으로
                p = r.get("price")
                base = float(p) if isinstance(p, (int, float)) and p else None
            gained = 0
            if base and series:
                later = sorted(k for k in series if k > day and series[k])
                for i, key in enumerate(FOLLOWUP_KEYS):
                    if fu.get(key) is None and i < len(later):
                        v = series[later[i]]
                        if v:
                            fu[key] = _r((float(v) - float(base)) / float(base) * 100.0)
                            gained += 1
            gained_total += gained
            r["fu_n"] = 0 if gained else int(r.get("fu_n") or 0) + 1
            if _fu_done(fu) or age >= FU_GIVEUP_DAYS:
                r["followup_done"] = True   # 이 날짜는 끝 — 다시 조회하지 않는다
    return gained_total


def fill_followups(recent=FU_RECENT, budget_s=FU_BUDGET_S, force=False, today=None):
    """미완성 과거 날짜(최근 `recent`개)의 D+1~D+3 등락률을 채워 월 파일에 저장한다.

    네트워크는 락 밖에서(먼저 종가를 모으고) 하고, 파일 쓰기만 락 안에서 짧게 한다.
    실패해도 예외를 올리지 않고 그때까지 채운 것만 저장한다(화면은 기존 데이터 그대로).
    """
    today = today or _today_str()
    if not _fu_lock.acquire(timeout=1.0):
        return {"ok": False, "busy": True, "days": [], "rows": 0}
    try:
        recs = {}
        for day in fu_target_days(recent, today=today):
            rec = (_read_month(day[:7]).get("days") or {}).get(day) or {}
            if not _fu_stale(rec, force):
                continue
            rows = [r for t in rec.get("themes") or [] for r in (t.get("leaders") or [])]
            if any(_fu_needs(r, day, today) for r in rows):
                recs[day] = rec
        if not recs:
            return {"ok": True, "days": [], "rows": 0}
        deadline = time.time() + max(3.0, float(budget_s))
        closes = {}
        for day in sorted(recs):               # 오래된 날짜부터 — 채울 칸이 많다
            for t in recs[day].get("themes") or []:
                for r in t.get("leaders") or []:
                    key = (r.get("code"), r.get("market") or "")
                    if not key[0] or key in closes or not _fu_needs(r, day, today):
                        continue
                    if time.time() > deadline:
                        break
                    try:
                        closes[key] = _daily_closes(key[0], key[1])
                    except Exception:      # noqa: BLE001
                        closes[key] = {}
        filled = 0
        for day, rec in recs.items():
            filled += _fu_apply(day, rec, closes, today)
            rec["fu_at"] = _now().strftime("%Y-%m-%d %H:%M")
        with _month_lock:                      # 다른 저장과 겹치지 않게 짧게
            by_month = {}
            for day, rec in recs.items():
                by_month.setdefault(day[:7], {})[day] = rec
            for month, days_rec in by_month.items():
                doc = _read_month(month)
                for day, rec in days_rec.items():
                    doc.setdefault("days", {})[day] = rec
                _write_month(month, doc)
        return {"ok": True, "days": sorted(recs), "rows": filled}
    except Exception as e:                     # noqa: BLE001 — 화면은 기존 데이터로 뜬다
        print(f"[leaders] 후속 등락률 실패: {e}", flush=True)
        return {"ok": False, "error": f"{type(e).__name__}: {str(e)[:120]}", "days": [], "rows": 0}
    finally:
        _fu_lock.release()


def kick_followup(recent=FU_RECENT_VIEW):
    """캘린더를 열 때 — 미완성 과거 날짜를 뒤에서 조용히 한 번 채운다.

    10분에 한 번만, 실패는 로그만(사용자 화면은 받은 데이터 그대로). 응답을 기다리게
    하지 않으려고 스레드로 띄운다.
    """
    now = time.time()
    if _fu_kick["ts"] and now - _fu_kick["ts"] < FU_KICK_MIN * 60:
        return False
    _fu_kick["ts"] = now

    def run():
        try:
            fill_followups(recent=recent)
            _fu_kick["ts"] = time.time()
        except Exception as e:             # noqa: BLE001
            print(f"[leaders] 후속 등락률(조회) 실패: {e}", flush=True)

    threading.Thread(target=run, daemon=True, name="leaders-followup").start()
    return True


def _fu_avg(rows, ranks, key):
    vals = [_fu_val(r, key) for r in rows or [] if int(r.get("rank") or 9) in ranks]
    vals = [v for v in vals if v is not None]
    return (_r(sum(vals) / len(vals)) if vals else None), len(vals)


def day_followup(rec):
    """그날 대장주들의 후속 등락률 요약 — 1~3등주 평균과 1등주 평균."""
    rows = [r for t in (rec or {}).get("themes") or [] for r in (t.get("leaders") or [])]
    out = {}
    for key in FOLLOWUP_KEYS:
        out[key], out[key + "_n"] = _fu_avg(rows, (1, 2, 3), key)
    out["d1_top"], out["d1_top_n"] = _fu_avg(rows, (1,), "d1")
    return out


def theme_followup(theme):
    """테마 하나의 1~3등주 후속 등락률 평균 — 하루 상세 카드용."""
    rows = (theme or {}).get("leaders") or []
    return {k: _fu_avg(rows, (1, 2, 3), k)[0] for k in FOLLOWUP_KEYS}


def _fu_pending(days):
    """아직 채울 게 남은 과거 날짜 수(화면 안내용)."""
    today = _today_str()
    n = 0
    for day, rec in (days or {}).items():
        if day >= today:
            continue
        rows = [r for t in rec.get("themes") or [] for r in (t.get("leaders") or [])]
        if any(_fu_needs(r, day, today) for r in rows):
            n += 1
    return n


def set_material(theme, action, day=None):
    """테마 재료 유지(keep)/제외(skip)/해제(clear) — 월 파일에 남는다."""
    theme = str(theme or "").strip()
    action = str(action or "").strip().lower()
    if not theme or action not in ("keep", "skip", "clear"):
        return {"ok": False, "error": "theme·action(keep|skip|clear) 이 필요해요"}
    day = day or _today_str()
    with _month_lock:
        doc = _read_month(day[:7])
        mats = doc.setdefault("materials", {})
        if action == "clear":
            mats.pop(theme, None)
        else:
            mats[theme] = action
        _write_month(day[:7], doc)
    if _cache["data"]:
        for t in _cache["data"].get("themes") or []:
            if t["name"] == theme:
                t["material"] = mats.get(theme) or ""
    return {"ok": True, "theme": theme, "material": mats.get(theme) or ""}


def _colors_path():
    return os.path.join(leaders_dir(), "colors.json")


def _colors():
    try:
        with open(_colors_path(), encoding="utf-8") as f:
            c = json.load(f) or {}
        return c if isinstance(c, dict) else {}
    except Exception:                      # noqa: BLE001
        return {}


def _remember_colors(themes):
    reg = _colors()
    changed = False
    for name in themes:
        if name and name not in reg:
            reg[name] = len(reg) % len(PALETTE)
            changed = True
    if changed:
        try:
            with open(_colors_path(), "w", encoding="utf-8") as f:
                json.dump(reg, f, ensure_ascii=False)
        except Exception:                  # noqa: BLE001
            pass


def theme_color(theme, reg=None):
    """테마별 고정 색 — 저장된 번호가 없으면 이름 해시로 고정."""
    reg = reg if isinstance(reg, dict) else _colors()
    idx = reg.get(theme)
    if idx is None:
        idx = sum(ord(c) for c in str(theme or "")) % len(PALETTE)
    return PALETTE[int(idx) % len(PALETTE)]


def calendar(month=None, day=None):
    """월간 자금흐름 — 달력 칸마다 그날 1·2위 테마와 합산 거래대금.

    `day` 를 주면 그날 상세(섹터별 유입·대장~3등주)까지 같이 돌려준다.
    """
    month = str(month or _month_str())[:7]
    if not re.fullmatch(r"\d{4}-\d{2}", month):
        return {"ok": False, "error": "month 는 YYYY-MM 형식이에요"}
    kick_followup()                        # 미완성 과거 날짜를 뒤에서 한 번 채운다(기다리지 않음)
    doc = _read_month(month)
    reg = _colors()
    days, theme_set = {}, set()
    for key, rec in (doc.get("days") or {}).items():
        themes = sorted(rec.get("themes") or [], key=lambda t: int(t.get("rank") or 999))
        top2 = [{"rank": t.get("rank") or (i + 1),
                 "name": t.get("name"),
                 "value": t.get("value") or 0,
                 "count": t.get("count") or 0,
                 "color": theme_color(t.get("name"), reg)}
                for i, t in enumerate(themes[:2])]
        for t in themes:
            if t.get("name"):
                theme_set.add(t["name"])
        fu = day_followup(rec)
        cell = {
            "saved_at": rec.get("saved_at") or "",
            "saved_by": rec.get("saved_by") or "",
            "themes": top2,
            "theme_count": len(themes),
            "value": sum(int(t.get("value") or 0) for t in themes),
            "strong_count": (rec.get("summary") or {}).get("strong_count"),
            "top": [{"name": t.get("name"), "value": t.get("value") or 0,
                     "status": t.get("status") or ""} for t in themes[:4]],
            "has_morning": bool(rec.get("morning")),
        }
        if fu.get("d1") is not None:       # 익일 평균이 있을 때만(미도래·빈칸은 키 자체 없음)
            cell.update(d1_avg=fu["d1"], d1_n=fu["d1_n"],
                        d1_top=fu["d1_top"], d1_top_n=fu["d1_top_n"],
                        d2_avg=fu["d2"], d3_avg=fu["d3"])
        days[key] = cell
    y, m = int(month[:4]), int(month[5:7])
    prev_m = "%04d-%02d" % ((y, m - 1) if m > 1 else (y - 1, 12))
    next_m = "%04d-%02d" % ((y, m + 1) if m < 12 else (y + 1, 1))
    legend = sorted(theme_set, key=lambda n: (reg.get(n, 99), n))[:12]
    out = {"ok": True, "month": month, "days": days,
           "prev": prev_m, "next": next_m, "today": _today_str(),
           "fu_pending": _fu_pending(doc.get("days") or {}),
           "legend": [{"name": n, "color": theme_color(n, reg)} for n in legend]}
    if day:
        out["day_detail"] = day_detail(day)
    return out


def day_detail(day):
    """달력에서 하루를 눌렀을 때 — 그날 섹터별 자금 유입과 대장~3등주."""
    day = str(day or "")[:10]
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
        return {"ok": False, "error": "day 는 YYYY-MM-DD 형식이에요"}
    doc = _read_month(day[:7])
    rec = (doc.get("days") or {}).get(day)
    if not rec:
        return {"ok": False, "day": day, "error": "저장된 기록이 없어요"}
    reg = _colors()
    themes = sorted(rec.get("themes") or [], key=lambda t: int(t.get("rank") or 999))
    for t in themes:
        t["color"] = theme_color(t.get("name"), reg)
        t["fu"] = theme_followup(t)        # 1~3등주 평균 D+1·D+2·D+3
    pending = sum(1 for t in themes for r in (t.get("leaders") or [])
                  if _fu_needs(r, day, _today_str()))
    return {"ok": True, "day": day, "saved_at": rec.get("saved_at") or "",
            "saved_by": rec.get("saved_by") or "", "themes": themes,
            "filtered": rec.get("filtered") or [],
            "sectors": rec.get("sectors") or [], "solo": rec.get("solo") or [],
            "dropout": rec.get("dropout") or [], "morning": rec.get("morning"),
            "fu_pending": pending,
            "summary": rec.get("summary") or {}}


# ==================================================== 📊 장전 레짐 체크
#  오늘 15:20 종가 베팅(코스닥 MA5) 레짐을 **장 시작 전에** 한눈에.
#   ① 전일(직전 거래일) 코스닥 종가 vs 전일까지 5거래일 평균(MA5) → ON/OFF
#      · 오늘 날짜 봉은 날짜로 잘라낸다 — **확정 종가만** 쓴다(미래참조 0)
#      · 종가 >= MA5 이면 ON, < MA5 이면 OFF
#   ② 간밤 미 증시 — S&P500 · 나스닥 · 필라델피아 반도체(SOX) 전일 등락률
#   ③ 오늘 체크 포인트 한두 줄 — ON/OFF·갭상승·여유 얇음
#  소스: 네이버 모바일 지수 일별(코스닥) · 네이버 세계지수(미국 3대 지수).
#        실패하면 야후 일봉으로 한 번 더 보고, 그래도 없으면 null(화면은 안 죽는다).
#  응답은 30분 메모리 캐시(실패는 5분) — /api/leaders/today 는 건드리지 않는다.
REGIME_TTL_S = 30 * 60
REGIME_FAIL_TTL_S = 5 * 60
REGIME_TIMEOUT_S = 2.0
REGIME_DAYS = 5
REGIME_KOSDAQ_URL = "https://m.stock.naver.com/api/index/KOSDAQ/price"
REGIME_WORLD_URL = "https://polling.finance.naver.com/api/realtime/worldstock/index/%s"
REGIME_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36",
    "Referer": "https://m.stock.naver.com/",
    "Accept": "application/json",
}
# (키, 네이버 코드, 화면 이름, 야후 심볼)
US_INDEXES = (("sp500", ".INX", "S&P500", "^GSPC"),
              ("nasdaq", ".IXIC", "나스닥", "^IXIC"),
              ("sox", ".SOX", "필라델피아 반도체", "^SOX"))
REGIME_GAP_SOX = 2.0             # 반도체 +2% 이상이면 갭상승 주의
REGIME_GAP_NASDAQ = 1.0
REGIME_GAP_SP500 = 1.0
REGIME_THIN_PCT = 0.5            # MA5와 이만큼 가까우면 '여유가 얇다'

_regime = {"ts": 0.0, "data": None}
_regime_lock = threading.Lock()
_regime_fetcher = None           # 테스트가 갈아 끼운다 -> {"kosdaq": [...], "us": {...}}


def set_regime_fetcher(fn):
    """장전 레짐 원천 조회를 바꿔 끼운다(테스트용). fn() -> {kosdaq, us}."""
    global _regime_fetcher
    _regime_fetcher = fn


def parse_kosdaq_daily(payload):
    """네이버 모바일 지수 일별 JSON -> [{'date': 'YYYY-MM-DD', 'close': float}]."""
    out = []
    for it in (payload if isinstance(payload, list) else []):
        if not isinstance(it, dict):
            continue
        day = str(it.get("localTradedAt") or "")[:10]
        close = kiwoom.num(it.get("closePrice"))
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", day) and close is not None and close > 0:
            out.append({"date": day, "close": round(float(close), 2)})
    return out


def parse_us_index(payload):
    """네이버 세계지수 JSON -> {'chg': %, 'close': float, 'asof': 'YYYY-MM-DD'} | None."""
    if not isinstance(payload, dict):
        return None
    datas = payload.get("datas")
    d = datas[0] if isinstance(datas, list) and datas and isinstance(datas[0], dict) else {}
    close = kiwoom.num(d.get("closePriceRaw") if d.get("closePriceRaw") is not None
                       else d.get("closePrice"))
    chg = kiwoom.num(d.get("fluctuationsRatioRaw") if d.get("fluctuationsRatioRaw") is not None
                     else d.get("fluctuationsRatio"))
    if close is None or chg is None:
        return None
    return {"chg": round(float(chg), 2), "close": round(float(close), 2),
            "asof": str(d.get("localTradedAt") or "")[:10]}


def kosdaq_ma5_regime(rows, today=None):
    """일별 코스닥 종가 -> 전일 종가 vs 5거래일 MA5 레짐(순수 계산).

    rows: [{'date': 'YYYY-MM-DD', 'close': float}, ...] — 순서는 상관없다.
    `today` 날짜의 봉은 **쓰지 않는다**(확정 종가만 · 미래참조 0).
    종가 >= MA5 이면 ON, < MA5 이면 OFF(경계값은 ON).
    """
    base = {"ok": False, "regime_on": None, "kosdaq_close": None, "kosdaq_ma5": None,
            "diff_pt": None, "diff_pct": None, "closes": [], "asof": "", "error": ""}
    t = today if today is not None else _now().date()
    if isinstance(t, dt.datetime):
        t = t.date()
    if isinstance(t, str):
        try:
            t = dt.date.fromisoformat(t[:10])
        except ValueError:
            t = _now().date()
    tstr = t.isoformat()
    by_day = {}
    for r in rows or []:
        if not isinstance(r, dict):
            continue
        d = str(r.get("date") or r.get("localTradedAt") or "")[:10]
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", d) or d >= tstr:   # 오늘·미래 봉은 쓰지 않는다
            continue
        c = r.get("close") if r.get("close") is not None else r.get("closePrice")
        c = kiwoom.num(c)
        if c is None or c <= 0:
            continue
        by_day[d] = float(c)
    days = sorted(by_day)[-REGIME_DAYS:]
    if len(days) < REGIME_DAYS:
        base["error"] = f"코스닥 일봉이 {REGIME_DAYS}거래일치 모자라요"
        return base
    closes = [by_day[d] for d in days]
    close = closes[-1]
    ma5 = sum(closes) / REGIME_DAYS
    out = dict(base)
    out.update({
        "ok": True,
        "regime_on": bool(close >= ma5 - 1e-9),     # 같으면 ON
        "kosdaq_close": round(close, 2),
        "kosdaq_ma5": round(ma5, 2),
        "diff_pt": round(close - ma5, 2),
        "diff_pct": round((close - ma5) / ma5 * 100.0, 2) if ma5 else None,
        "closes": [{"date": d, "close": round(by_day[d], 2)} for d in days],
        "asof": days[-1],
    })
    return out


def _regime_json(url, params=None):
    if requests is None:
        raise RuntimeError("requests 없음")
    r = requests.get(url, timeout=REGIME_TIMEOUT_S, headers=REGIME_HEADERS, params=params)
    if r.status_code != 200:
        raise RuntimeError(f"HTTP {r.status_code}")
    return r.json()


def _fetch_kosdaq_daily():
    j = _regime_json(REGIME_KOSDAQ_URL, params={"pageSize": 20, "page": 1})
    return parse_kosdaq_daily(j)


def _fetch_us_naver(code):
    return parse_us_index(_regime_json(REGIME_WORLD_URL % code))


def _fetch_us_yahoo(sym):
    import engine                          # noqa: PLC0415 — 순환 import 회피
    bars = engine.fetch_bars(sym, "1d", "5d", timeout=REGIME_TIMEOUT_S, max_attempts=1)
    if len(bars or []) < 2:
        return None
    a, b = bars[-2], bars[-1]
    pa, pb = float(a.get("c") or 0), float(b.get("c") or 0)
    if pa <= 0 or pb <= 0:
        return None
    nyt = dt.timezone(dt.timedelta(hours=-5))
    return {"chg": round((pb / pa - 1.0) * 100.0, 2), "close": round(pb, 2),
            "asof": dt.datetime.fromtimestamp(int(b["t"]), nyt).strftime("%Y-%m-%d")}


def _fetch_us_one(code, sym):
    """네이버 우선, 실패하면 야후 일봉 — 둘 다 실패하면 None."""
    try:
        x = _fetch_us_naver(code)
        if x:
            return x
    except Exception:                      # noqa: BLE001
        pass
    try:
        return _fetch_us_yahoo(sym)
    except Exception:                      # noqa: BLE001
        return None


def _fetch_regime_source():
    """코스닥 일봉 + 미국 3대 지수 — 대역이 있으면 그것만 쓴다. 실패는 빈 값으로."""
    if _regime_fetcher is not None:
        try:
            d = _regime_fetcher() or {}
        except Exception:                  # noqa: BLE001 — 실패해도 화면은 뜬다
            d = {}
        return {"kosdaq": d.get("kosdaq") or [], "us": d.get("us") or {}}
    out = {"kosdaq": [], "us": {}}

    def kos_safe():
        try:
            return _fetch_kosdaq_daily() or []
        except Exception:                  # noqa: BLE001
            return []

    try:
        from concurrent.futures import ThreadPoolExecutor
    except Exception:                      # noqa: BLE001
        ThreadPoolExecutor = None
    if ThreadPoolExecutor is None:
        out["kosdaq"] = kos_safe()
        for k, code, _name, sym in US_INDEXES:
            out["us"][k] = _fetch_us_one(code, sym)
        return out
    with ThreadPoolExecutor(max_workers=4) as ex:
        fk = ex.submit(kos_safe)
        fus = {k: ex.submit(_fetch_us_one, code, sym) for k, code, _name, sym in US_INDEXES}
        try:
            out["kosdaq"] = fk.result(timeout=REGIME_TIMEOUT_S + 1.5) or []
        except Exception:                  # noqa: BLE001
            out["kosdaq"] = []
        for k, f in fus.items():
            try:
                out["us"][k] = f.result(timeout=REGIME_TIMEOUT_S + 1.5)
            except Exception:              # noqa: BLE001
                out["us"][k] = None
    return out


def _clean_us(us):
    raw = us if isinstance(us, dict) else {}
    out = {}
    for k, _code, _name, _sym in US_INDEXES:
        x = raw.get(k)
        chg = kiwoom.num(x.get("chg")) if isinstance(x, dict) else None
        if chg is None:
            out[k] = None
            continue
        close = kiwoom.num(x.get("close"))
        out[k] = {"chg": round(float(chg), 2),
                  "close": round(float(close), 2) if close is not None else None,
                  "asof": str(x.get("asof") or "")[:10]}
    return out


def _us_chg(us, key):
    x = (us or {}).get(key)
    return x.get("chg") if isinstance(x, dict) else None


def _regime_gap_up(us):
    """간밤 미 증시/반도체 강세 → 갭상승 조심."""
    sox, nas, sp = _us_chg(us, "sox"), _us_chg(us, "nasdaq"), _us_chg(us, "sp500")
    return bool((sox is not None and sox >= REGIME_GAP_SOX) or
                (nas is not None and nas >= REGIME_GAP_NASDAQ) or
                (sp is not None and sp >= REGIME_GAP_SP500))


def _regime_comments(reg, us, gap_up):
    out = []
    if reg.get("ok"):
        if reg.get("regime_on"):
            out.append("종가 베팅 MA5 조건 통과")
        else:
            out.append("종가 베팅 MA5 대기 · 3번 전략 집중")
    else:
        out.append("코스닥 일봉 확인 실패 — 잠시 뒤 다시 확인해 주세요")
    if gap_up:
        out.append("간밤 미 증시·반도체 강세 — 장초 09:00 과열·갭 체크")
    dp = reg.get("diff_pct")
    if reg.get("ok") and reg.get("regime_on") and dp is not None and \
            abs(float(dp)) <= REGIME_THIN_PCT:
        out.append(f"MA5와 {float(dp):+.2f}% — 여유가 얇아 오늘 약세면 내일 OFF 가능")
    return out


def regime_check(fresh=False, now=None):
    """📊 오늘 장전 레짐 체크 — 코스닥 MA5 · 간밤 미 증시 · 체크 포인트.

    네트워크 실패는 null 로만 남기고 예외를 올리지 않는다(화면은 안 죽는다).
    30분 메모리 캐시 — 성공·미 증시 모두 있으면 30분, 일부 실패면 5분 뒤 다시 본다.
    """
    now_dt = now or _now()
    if isinstance(now_dt, (int, float)):
        now_dt = dt.datetime.fromtimestamp(now_dt, KST)
    with _regime_lock:
        now_ts = time.time()
        cached = _regime.get("data")
        if cached and not fresh:
            us = cached.get("us") or {}
            full = bool(cached.get("regime_ok")) and all(us.get(k) for k, *_ in US_INDEXES)
            ttl = REGIME_TTL_S if full else REGIME_FAIL_TTL_S
            if now_ts - _regime["ts"] < ttl:
                out = dict(cached)
                out["cached"] = True
                return out
        src = _fetch_regime_source()
        reg = kosdaq_ma5_regime(src.get("kosdaq") or [], today=now_dt.date())
        us = _clean_us(src.get("us") or {})
        gap = _regime_gap_up(us)
        out = {
            "ok": True,
            "regime_ok": bool(reg.get("ok")),
            "regime_on": reg.get("regime_on"),
            "kosdaq_close": reg.get("kosdaq_close"),
            "kosdaq_ma5": reg.get("kosdaq_ma5"),
            "diff_pt": reg.get("diff_pt"),
            "diff_pct": reg.get("diff_pct"),
            "closes": reg.get("closes") or [],
            "asof": reg.get("asof") or "",
            "us": us,
            "gap_up": gap,
            "comments": _regime_comments(reg, us, gap),
            "error": reg.get("error") or "",
            "checked_at": now_dt.strftime("%m/%d %H:%M"),
            "cached": False,
        }
        _regime.update(ts=now_ts, data=out)
        return dict(out)


# ============================================================ 08:40 온도 체크
_morning = {"ts": 0.0, "data": None}


def morning_check(fresh=False):
    """전일 저장한 상위 테마 1~4등주의 장전 예상체결 온도.

    `ka10001` 은 `exp_cntr_pric`(예상체결가)를 준다 — 8시 40분에는 이 값이 곧 그날의
    첫 온도다. 종목 수는 상위 테마 3개 × 4등주 = 최대 12개로 묶어 유량을 아낀다.
    """
    now = _now()
    if not fresh and _morning["data"] and time.time() - _morning["ts"] < MORNING_TTL_S:
        return _morning["data"]
    day = now.strftime("%Y-%m-%d")
    prev_key, prev = prev_day(day)
    if not prev_key:
        return {"ok": False, "error": "전일 스냅샷이 없어요 — 먼저 15:35 저장이 필요합니다"}
    themes = (prev.get("themes") or [])[:3]
    client = _client()
    out = []
    for t in themes:
        rows = []
        for lead in (t.get("leaders") or [])[:LEADERS_KEPT]:
            code = lead.get("code")
            if not code:
                continue
            rows.append(_premarket(client, code, lead))
        chgs = [r["chg"] for r in rows if r.get("chg") is not None]
        pos = sum(1 for c in chgs if c > 0)
        avg = round(sum(chgs) / len(chgs), 2) if chgs else None
        if avg is None:
            label = "확인 실패"
        elif pos >= 3 and (avg or 0) >= 2:
            label = "뜨거움"
        elif pos >= 2 and (avg or 0) > 0:
            label = "보통"
        else:
            label = "차가움"
        out.append({"name": t.get("name"), "avg_chg": avg, "positive": pos,
                    "total": len(chgs), "label": label, "leaders": rows})
    data = {"ok": True, "base_day": prev_key, "checked_at": now.strftime("%m/%d %H:%M"),
            "themes": out,
            "note": "08:40 온도는 장전 예상체결가 기준이에요(ka10001 exp_cntr_pric)"}
    _morning.update(ts=time.time(), data=data)
    doc = _read_month(day[:7])
    doc.setdefault("morning_checks", {})[day] = data
    try:
        _write_month(day[:7], doc)
    except Exception:                      # noqa: BLE001
        pass
    return data


def _premarket(client, code, lead):
    """종목 하나의 장전 온도 — 예상체결가(exp_cntr_pric) 우선, 없으면 현재가."""
    out = {"code": code, "name": lead.get("name") or code,
           "prev_chg": lead.get("chg"), "chg": None, "price": None, "src": ""}
    for cd in (f"{code}_AL", code):
        try:
            j, _hdr = client.call(kiwoom.STOCK_INFO_PATH, "ka10001", {"stk_cd": cd})
        except Exception:                  # noqa: BLE001
            continue
        if not isinstance(j, dict):
            continue
        base = _px(j.get("base_pric"))
        exp = _px(j.get("exp_cntr_pric"))
        cur = _px(j.get("cur_prc"))
        px = exp or cur
        if not px:
            continue
        chg = ((px - base) / base * 100.0) if base else kiwoom.num(j.get("flu_rt"))
        out.update(price=round(px, 2), chg=_r(chg), src="예상체결" if exp else "현재가")
        return out
    return out


# ================================================================== 스케줄러
_sched = {"thread": None, "auto_day": ""}


def start_scheduler():
    """평일 15:35 자동 저장 — 한 번만 뜨는 가벼운 감시 스레드."""
    with _lock:
        th = _sched.get("thread")
        if th and th.is_alive():
            return False
        th = threading.Thread(target=_sched_loop, daemon=True, name="leaders-1535")
        _sched["thread"] = th
        th.start()
        return True


def _sched_loop():
    while True:
        try:
            now = _now()
            if now.weekday() < 5 and _sched.get("auto_day") != now.strftime("%Y-%m-%d"):
                hm = now.hour * 60 + now.minute
                if 15 * 60 + 35 <= hm <= 15 * 60 + 45:
                    res = save_snapshot(by="auto")
                    _sched["auto_day"] = now.strftime("%Y-%m-%d")
                    print(f"[leaders] 15:35 자동 저장 {res.get('date')} "
                          f"테마 {res.get('themes')}개", flush=True)
        except Exception as e:             # noqa: BLE001
            print(f"[leaders] 자동 저장 실패: {e}", flush=True)
        time.sleep(20)
