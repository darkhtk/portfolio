# 포트폴리오 방문 추적 서버

GitHub Pages 포트폴리오 방문을 NAS에서 직접 집계하는 경량 추적 서버입니다.

## 기능

- `GET /track`: 브라우저 직접 확인용 상태 안내
- `POST /track`: 페이지 조회(`page_view`)와 프로젝트 앨범 선택(`album_select`) 저장
- `GET /health`: 서버 버전, 저장소 상태, 최근 방문, 무방문 알림 상태 확인
- `GET /dashboard`: Basic Auth로 보호되는 한국어 집계 화면
- `GET /api/stats`: 대시보드용 JSON 집계 API
- `POST /api/exclusions/current-ip`: 현재 접속 IP 제외
- `POST/DELETE /api/exclusions/ip`: IP 제외 목록 관리
- `POST/DELETE /api/exclusions/visitor`: visitor id 제외 목록 관리
- `DELETE /api/excluded-requests`: 제외 요청 로그만 삭제
- `POST /api/records/reset`: 방문 기록과 제외 요청 로그 초기화
- 저장 항목: 공개 IP, visitor id, 페이지 경로, referrer, user agent, 화면 크기, 언어, 타임존, 테스트 ID, 클라이언트 버전
- 대시보드 표시: reverse DNS, ASN/ISP, 국가/도시, 제외 요청 이력

## 저장 방식

- 기본 저장소는 `data/tracker.sqlite3`입니다.
- 기존 `data/visits.jsonl`, `data/excluded-requests.jsonl` 데이터는 최초 실행 시 SQLite로 마이그레이션합니다.
- 신규 방문과 제외 요청은 SQLite에 기록하고, 백업/감사용으로 JSONL 파일에도 계속 append합니다.
- 대시보드의 제외 요청 로그는 기본으로 접어두며, 별도 삭제 버튼으로 제외 요청 로그만 비울 수 있습니다.
- 대시보드의 기록 초기화는 확인 후 조회·앨범 선택·이전 기록과 제외 요청 로그를 비우며, 제외 IP/방문자 설정은 유지합니다.

## 집계 기준

- 문서를 새로 불러올 때마다 조회 1회입니다. 새로고침은 새 조회이고, 주소의 쿼리·해시와 `index.html`은 페이지 구분에 쓰지 않습니다. 이동 전용 페이지는 제외합니다.
- 페이지 언어는 실제 경로를 기준으로 구분합니다. 새 페이지 추가 시 `server.js`의 `PAGES`와 해당 페이지의 `site.js` 연결을 확인합니다.
- 홈에서 프로젝트 탭, 문제 사례, 화면 보기 링크로 **다른 프로젝트**의 앨범을 선택하면 1회입니다. 처음 보이는 앨범, 해시로 자동으로 열린 사례, 같은 탭 재선택, 앱·웹 전환은 제외합니다.
- 페이지 조회와 앨범 선택은 합산하지 않습니다. 고유 방문자 ID와 IP는 페이지 조회 기준입니다. 최근 14일은 오늘을 포함한 한국 시간 기준이며 활동이 없는 날도 표시합니다.
- `server-v3`는 기존 DB의 두 테이블에 `eventType`, `albumId` 열을 추가합니다. 이전 기록과 `site-v2`가 보내는 요청은 페이지를 알아낼 수 없어 이전 방문 기록으로 따로 보존합니다. 무방문 알림과 `/health`의 visits에는 이전 기록과 페이지 조회만 포함합니다.

## 로컬 검증

저장소 루트에서 Node.js 20 이상, `sqlite3` CLI, Chrome 및 개발 의존성을 준비하고 `npm run test:tracker:local`을 실행합니다. 임시 DB와 로컬 HTTP 서버에서만 검사합니다. `npm run test:tracker`는 실제 공개 사이트에 요청을 보내는 별도 검사입니다.

## 알림

- `NO_VISIT_ALERT_HOURS` 시간 이상 새 방문이 없으면 `/health`에서 `stale: true`로 표시합니다.
- `ALERT_WEBHOOK_URL`을 설정하면 stale 상태가 되었을 때 하루 한 번 웹훅으로 알림을 보냅니다.
- 웹훅을 비워두면 알림은 보내지 않고 상태만 확인합니다.

## 배포

**NAS 서버를 먼저 업데이트한 다음 GitHub Pages를 배포합니다.** 기존 서버는 새 클라이언트의 앨범 선택도 방문으로 기록합니다.

1. 업그레이드 시 기존 `.env`와 `data/`를 유지하고 DB를 백업합니다. 신규 설치 시에만 `.env.example`를 `.env`로 복사합니다.
2. `TRACKER_BASE_URL`, `DASHBOARD_PASSWORD`, 필요 시 `ALERT_WEBHOOK_URL`을 확인합니다.
3. Synology NAS의 `/volume1/docker/portfolio-tracker`에 `server.js`, `dashboard.css`, `Dockerfile`, `docker-compose.yml`을 함께 배치합니다.
4. `docker compose up -d --build`로 재빌드합니다.
5. Synology nginx에 `synology-nginx/www.portfolio-tracker.conf`를 `/usr/local/etc/nginx/conf.d/www.portfolio-tracker.conf`로 배치해 `/track`, `/health`, `/dashboard`, `/api/`를 `127.0.0.1:3080`으로 프록시합니다.
6. `curl -s https://semirain.synology.me/health`로 `version: server-v3`, `storage: sqlite`를 확인한 뒤 GitHub Pages에 새 클라이언트를 게시합니다.

## 주의

- 공개 IP는 NAT, VPN, iCloud Private Relay 영향으로 사람 단위와 다를 수 있습니다.
- 브라우저별 `visitor_id`는 `localStorage` 기반입니다.
- 특정 브라우저를 제외하려면 포트폴리오 URL 뒤에 `?tracker_exclude=1`을 붙여 한 번 열면 됩니다.
- 제외를 해제하려면 `?tracker_exclude=0`을 붙여 한 번 엽니다.
- reverse DNS / ASN / Geo 정보는 외부 조회 결과를 캐시해 사용하며, 사람 식별이 아니라 접속 출처 추정용입니다.
