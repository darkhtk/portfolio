# 홍대기 Portfolio

- Live: [https://darkhtk.github.io/portfolio/](https://darkhtk.github.io/portfolio/)
- Cover Letter: [COVER_LETTER.md](./COVER_LETTER.md)
- English Cover Letter: [COVER_LETTER_EN.md](./COVER_LETTER_EN.md)

## 함께 문제를 풀어 온 Unity 개발자

홈에서는 WatchBIM, 고덕강일 3단지, 모터 제조 ERP, Oracluna를 소개한다. 각 사례를 열면 프로젝트 앨범도 함께 전환된다. 고덕강일은 웹과 Google Play 비공개 테스트 앱의 화면을 나눴다. 기술 노트에서는 다섯 가지 구현 사례의 요약과 상세 과정을 볼 수 있다.

## AI Systems — 4 cases

- **[Oracluna](ai-systems/oracluna-tarot/)** — 질문과 카드의 위치·방향을 바탕으로 해석하는 한영 모바일 웹. 개인 보관함과 메모, 공개 범위를 고르는 커뮤니티를 구현했다. Cloudflare Workers · Vectorize · D1 · R2. 서비스: [oracluna.com](https://www.oracluna.com/)
- **GenWorld + Ollama** — 로컬 LLM 기반 NPC 다이얼로그·스킬·월드 생성 파이프라인. Unity 게임 런타임 안에서 offline-first 동작을 검증했다.
- **DeskRelay** — 로컬 Claude Code 세션을 브라우저·모바일에서 안전하게 원격 조작하는 self-host 개발자 도구. Solid + Vite SPA, Hono + Bun backend, Capacitor Android 앱.
- **[Ops-Cure](ai-systems/ops-cure/)** — 디스코드 채널별 작업 진행 상황과 실행 승인, 대화 기록을 관리하는 도구.

## Industrial Software — 7 cases

- **VR Robot Teleoperation** — Meta Quest 3로 Doosan A0912 산업용 로봇을 실시간 원격 조작. Unity VR, Flask 브리지, RoboDK, 사내 자코비안 IK 확장.
- **WatchBIM** — 대용량 BIM 상호작용, 단면 생성, 2D 분석 뷰어, 커스텀 카메라 시스템을 직접 구현한 Unity BIM 런타임.
- **Neostalgia** — 관람객 인터뷰 기반 콘텐츠 생성과 실 전시 운영을 함께 책임진 XR 경험 파이프라인. BIFAN 선정, 과기정통부 장관 표창.
- **VR Safety Simulators** — Samsung·LG·POSCO 안전체험관에 납품된 멀티유닛 안전 교육 시뮬레이터. 듀얼 액시스 비계 장치까지 직접 설계.
- **DX Center** — 비개발자가 직접 제작·운영할 수 있도록 만든 9개의 Unity EditorWindow 도구. 데이터 매핑·디지털 트윈·전시 운영 파이프라인 통합.
- **SEMS ERP** — 모터 수주·BOM의 부족량을 생산·구매·외주·불출·실적·입고·출고로 연결한 제조 MRP. Vanilla JS·Node.js·PostgreSQL·Cloud Run/Cloud SQL. 가상 주문으로 촬영한 PC 29장·모바일 7장과 기능별 설명을 제공한다.
- **고덕강일 3단지 3D 커뮤니티** — [고덕강일3단지.com](https://고덕강일3단지.com/)에서 17개 동·1,305세대를 둘러보고, 25개 평면에서 가구·가전·중문 등 115종을 배치할 수 있다. 세대별 일조 리포트, 기류·온도 계산, 공유한 집 방문과 Android 앱을 [프로젝트 상세](projects/godeok-gangil-3d/)에 정리했다.

## 사이트 구조 (KO / EN)

GitHub Pages 배포: [https://darkhtk.github.io/portfolio/](https://darkhtk.github.io/portfolio/)

- [`index.html`](./index.html) — KO 홈 · [`en/`](./en/) — EN 홈
- [`ai-systems/`](./ai-systems/) (KO) · [`en/ai-systems/`](./en/ai-systems/) (EN) — AI Systems 케이스 4종
- [`projects/`](./projects/) (KO) · [`en/projects/`](./en/projects/) (EN) — Unity·XR 5건, 웹·업무 2건, AI 4건
- [`engineering/`](./engineering/) (KO) · [`en/engineering/`](./en/engineering/) (EN) — 기술 노트
- [`about/`](./about/) — KO 프로필 · [`en/about/`](./en/about/) — EN 프로필
- [`resume/`](./resume/) · [`ko/resume/`](./ko/resume/) · [`cover-letter/`](./cover-letter/) — 이력서·커버레터 redirect
- [`print/portfolio/`](./print/portfolio/) · [`print/ko-portfolio/`](./print/ko-portfolio/) — A4 포트폴리오 · [`print/resume/`](./print/resume/) — 한국어 이력서 · [`print/resume-en/`](./print/resume-en/) — English resume

## Contact

- Email: darkhtk@gmail.com
- GitHub: [https://github.com/darkhtk](https://github.com/darkhtk)
- LinkedIn: [https://www.linkedin.com/in/daeki-hong-041947182](https://www.linkedin.com/in/daeki-hong-041947182)
