# 서비스 운영 상태

점검 시각: 2026-12-02T21:34:45.998Z (UTC)

| 서비스 | 상태 | 페이지 | API | 리포 (최근 커밋 · 열린 신고) |
|---|---|---|---|---|
| [부모님 돌봄지도](https://dolbom-map-beta.vercel.app) | 🟢 정상 | / 200 (466ms) | - | leehayoni/dolbom-map · 2026-11-20 · 1건 |
| [메뉴사진 수선](https://menu-photo-shop.arkly-onoff.workers.dev) | ⚫ 접음 | - | - | - |
| [지게차런](https://forklift-run.vercel.app) | 🟡 주의 | / 200 (224ms) | 커피 버튼 200<br>기록판 200 | leehayoni/forklift-run · 2026-11-28 · 1건 |
| [김장 셈법](https://kimjang-zeta.vercel.app) | 🟡 주의 | / 200 (400ms) | - | - |
| [Goleu (스택 추천 + LLM 비용 계산기)](https://goleu.vercel.app) | 🟡 주의 | / 200 (224ms)<br>/build 200 (196ms)<br>/llm-cost 200 (113ms) | 스택 추천 API 200 | arklyonoff-code/Goleu-AI · 2026-12-02 · 0건 |
| [물길 원정대](https://mulgil-nu.vercel.app) | 🟡 주의 | / 200 (460ms) | - | leehayoni/mulgil-quest · 2026-11-26 · 0건 |
| [Design System AI (피그마 플러그인)](https://www.figma.com/community/plugin/1518864076543910996) | 🟢 정상 | - | - | - |
| [Design System AI Auditor (유료 플러그인)](https://arkly.gumroad.com/l/hbkyvk) | ⚫ 접음 | - | - | - |

## 수익화 판정

### 🟢 유지 (0)

- 없음

### 🟡 업데이트 (3)

- **지게차런** — 매출 0 · 주 방문 16명 (유예 2026-12-04까지) → 2026-12-04까지 주 방문 30명 넘기기, 못 넘기면 제거예정으로 자동 전환
- **Goleu (스택 추천 + LLM 비용 계산기)** — 매출 0 · 주 방문 4명 (유예 2026-12-07까지) → 2026-12-07까지 주 방문 30명 넘기기, 못 넘기면 제거예정으로 자동 전환
- **Design System AI (피그마 플러그인)** — Pro 가짜 문 테스트 준비 완료, 아직 시작 전 → 게시한 날을 services.json test.start에 기록 (목표: 버튼 클릭 20 · 이메일 5 · 팀용 체크 비율 확인 (월구독 vs 일회성 클릭 비교))

### 🔴 제거예정 (3)

- **부모님 돌봄지도** — 돈 낼 사람이 정해지지 않음 → 돈 낼 사람을 한 줄로 쓸 수 있으면 payer에 적고 재평가, 아니면 접기
- **김장 셈법** — 시즌 서비스 · 2026-12-31 종료 → 종료일이 지나면 status: retired
- **물길 원정대** — 돈 낼 사람이 정해지지 않음 → 돈 낼 사람을 한 줄로 쓸 수 있으면 payer에 적고 재평가, 아니면 접기


## 발견 사항

- 🟡 **지게차런** — CrazyGames 반려 — 품질 기준 미달로 반려
- 🟡 **김장 셈법** — Vercel Web Analytics가 꺼져 있음 (스크립트 404) → 방문자 수가 0으로 쌓이는 중
- 🟡 **김장 셈법** — 링크 미리보기 이미지(og:image)가 없음 → 카톡·Threads에 공유하면 글자만 보임
- 🟡 **김장 셈법** — 배포 10일째, 첫 주 숫자 확인이 안 됨 → 계속할지 접을지 판정할 때
- ⚪ **김장 셈법** — GitHub 리포 없음 → 코드 백업·피드백 이슈 수집이 안 됨
- ⚪ **Goleu (스택 추천 + LLM 비용 계산기)** — Google Search Console 등록 여부가 services.json에 기록돼 있지 않음
- 🟡 **Goleu (스택 추천 + LLM 비용 계산기)** — Vercel Hobby(비상업 전용)에서 수익 모델 'affiliate' 운영 중 → 프로젝트 정지 위험
- 🟡 **Goleu (스택 추천 + LLM 비용 계산기)** — 배포 9일째, 첫 주 숫자 확인이 안 됨 → 계속할지 접을지 판정할 때
- 🟡 **물길 원정대** — Vercel Web Analytics가 꺼져 있음 (스크립트 404) → 방문자 수가 0으로 쌓이는 중
