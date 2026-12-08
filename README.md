# SSWEEK — API 서버 (synapse-backend)

사용자 API, 관리자 API, Android 앱 API를 **한 개의 Express 서버(port 4000)**에서 제공합니다.

| 저장소 | 역할 |
|---|---|
| `synapse-backend` (이 저장소) | Express + MySQL API 서버, SQL, API 문서 |
| `synapse-admin-web` | 관리자 웹 (정적 HTML/JS) |
| `synapse-user-web` | 사용자 React(Vite) 웹 |

## 1. DB 준비

이미 `ai_schedule` DB(기존 5개 테이블)를 쓰고 있다면 **기존 테이블을 지우거나 다시 만들지 마세요.**
MySQL Workbench에서 아래 파일만 순서대로 실행합니다.

1. `server/sql/02_admin_extension.sql` — `admin_accounts`, `admin_sessions`, `analysis_logs`, `analysis_configs`, `analysis_rules`
2. `server/sql/03_ai_feedback.sql` — Android 앱 분석 기록·후보 처리 결과 테이블
3. `server/sql/04_email_verification.sql` — 회원가입 이메일 인증번호 테이블, `users.email_verified_at`·`users.token_version` 칼럼 (여러 번 실행해도 안전)

**새로 설치한 MySQL**이면 `01_core_for_new_install.sql` → `02_admin_extension.sql` → `03_ai_feedback.sql` → `04_email_verification.sql` 순서로 실행합니다.
`server/sql/archive/legacy_uploaded_schema_REFERENCE_ONLY.sql`은 다른 테이블 구조의 참고 자료라서 실행하지 않습니다.

기존 `users`는 `name` 컬럼, `events`는 `start_at`/`end_at`/`notes` 컬럼이 있다고 가정합니다. 실제 DB가 다르면 `DESCRIBE users; DESCRIBE events;`로 확인하세요.

## 2. 서버 실행 (Windows PowerShell)

```powershell
cd server
Copy-Item .env.example .env
npm.cmd install
```

`server/.env`에 DB 접속 정보, `JWT_SECRET`, `APP_API_KEY`를 입력합니다. 무작위 값은 아래 명령으로 만듭니다(실행할 때마다 새 값).

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
```

`.env`는 Git에 올리지 않습니다(`.gitignore`로 제외). 배포 환경에서는 로컬과 다른 값을 AWS 환경변수/Secrets Manager로 주입하세요.

```powershell
npm.cmd run dev
```

헬스체크: `http://localhost:4000/api/v1/health`

`FRONTEND_ORIGINS`에는 사용자 웹·관리자 웹의 주소(쉼표 구분)를 넣어야 브라우저 요청이 허용됩니다.

### 인증 메일 (회원가입·비밀번호 재설정)

`.env`의 `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`으로 6자리 인증번호 메일을 보냅니다.
Gmail은 2단계 인증을 켠 팀 계정에서 발급한 16자리 "앱 비밀번호"를 `SMTP_PASS`에 넣습니다(`smtp.gmail.com`, 587).
로컬 개발에서는 `MAIL_MODE=log`로 두면 메일 대신 서버 로그에 `[MAIL:log] ... 인증번호 123456`이 출력됩니다.

## 3. 관리자 계정 만들기 (최초 1회)

`server/.env`에 임시로 추가합니다. 비밀번호는 12자 이상이고 DB 비밀번호와 달라야 합니다.

```ini
ADMIN_USERNAME=admin
ADMIN_PASSWORD=여기에_본인만_아는_12자_이상_비밀번호
```

```powershell
npm.cmd run create-admin
```

완료 후 `.env`에서 `ADMIN_PASSWORD` 줄을 삭제하세요. 비밀번호는 DB에 해시로만 저장됩니다.

## 4. API 요약

- 계정: `POST /api/v1/auth/email/check` → `POST /api/v1/auth/email/code`(`purpose`: `signup`/`reset`) → `POST /api/v1/auth/email/verify` → `POST /api/v1/auth/register`(`verificationToken` 필요), `POST /api/v1/auth/login`, `POST /api/v1/auth/password/reset`, `GET/PATCH/DELETE /api/v1/auth/me`, `POST /api/v1/auth/me/password`
  - 인증번호: 10분 유효, 5회 틀리면 폐기, 같은 메일 재발송 60초 간격·1시간 5회. 비밀번호 변경·재설정 시 기존 로그인 토큰은 모두 무효
- 사용자 데이터: `GET/POST /api/v1/events`, `GET/PATCH/DELETE /api/v1/events/:id`, `POST /api/v1/analysis`
- 관리자: `POST /api/v1/admin/auth/login`, `POST /api/v1/admin/auth/logout`, `GET /api/v1/admin/auth/me`, `GET /api/v1/admin/logs`, `GET /api/v1/admin/logs/:id`, `GET /api/v1/admin/analysis/active`, `GET /api/v1/admin/analysis/evaluation`, `GET /api/v1/admin/rules`, `GET /api/v1/admin/rules/:id`
- Android 앱 (`X-App-Key`, `X-Client-Id` 헤더 필요): `POST /api/v1/ai/runs`, `POST /api/v1/ai/feedback` — 요청 예시는 `server/test-data/`
- 기존 경로 `/api/auth`, `/api/schedules`, `/api/analysis`, `/api/admin`도 하위 호환용으로 동작

자세한 규칙과 JSON 예시: [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md), OpenAPI 명세: [`docs/openapi.yaml`](docs/openapi.yaml), 통합 이력: [`docs/MERGE_NOTES.md`](docs/MERGE_NOTES.md)

## 5. 검사

`server` 폴더에서:

- `npm.cmd run check-db` — 실제 DB 테이블·컬럼 확인
- `npm.cmd test` — 날짜·분석 로직 단위 테스트, 사용자/관리자 인증 분리 테스트(모의 DB)

실제 MySQL 환경에서의 회원가입/로그인, 관리자 로그 조회는 별도 통합 검증이 필요합니다.

## 6. 제한 사항

- 텍스트 분석은 규칙 기반 예시입니다. 이미지만 보내면 오류를 반환하며 OCR은 연결되어 있지 않습니다.
- 관리자 평가 API는 실제 평가를 실행하지 않아 `not_measured`를 반환합니다.
- 관리자 로그인 시도 제한은 서버 메모리 기반입니다. 운영에서는 HTTPS와 중앙 집중식 rate limit을 추가하세요.
- 실데이터 운영 전에 DB 백업을 권장합니다.
