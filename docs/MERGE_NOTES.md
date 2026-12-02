# ai-schedule × Synapse 관리자 웹: 통합 작업 메모

## 소스 비교

| 항목 | ai-schedule.zip | synapse-admin-web-main.zip | 통합 결과 |
|---|---|---|---|
| 서버 | Express + MySQL | 없음 | 기존 Express 한 개 사용 |
| 사용자 웹 | React | 없음 | React 유지 / `/api/v1` 사용 |
| 관리자 웹 | React 관리자 예시 화면 | HTML/CSS/SVG 데모 | 실제 `fetch`를 호출하는 읽기 전용 관리자 웹 |
| 인증 | 일반 JWT, 관리자 role 컬럼 가정 | 데모 비밀번호 로그인 | 일반 JWT + **별도 DB 관리자 계정·세션** |
| 일정 테이블 | 업로드 속 예제 schema는 `schedules` | API 설계만 포함 | 이미 사용자 PC에서 테스트한 `events` 기준 |
| 분석 | 텍스트 정규식 + 존재하지 않는 `analyses` 테이블 참조 | 조회 API 제안 | 규칙 기반 분석 → `analysis_logs` 저장 → 관리자 조회 |
| 평가 데이터 | 없음 | JSON 예시 값 | `not_measured`, 모든 메트릭 null |

## 충돌 해결 사항

- `auth.js`가 기존에 `users.nickname`/`users.role`을 사용하지만 실사용 DB는 `users.name`임 → `name` 기준으로 DB 연결, 응답에서 `nickname` 별칭 제공.
- `schedules.js`는 `events`를 사용하지만 이전 React `Calendar`는 배열 자체를 기대 → `data` 배열 + `schedules` 별칭으로 호환.
- `analysis.js`가 존재하지 않는 `analyses` 테이블에 저장하고 임의로 2026-10-02를 반환 → `analysis_logs` 저장으로 교체, 알 수 없는 날짜는 null.
- 관리자 API는 기존 `adminOnly`가 무조건 403 → 별도 `admin_accounts`, `admin_sessions`과 `ssweek-admin` audience JWT로 인증.
- 기존 관리자 UI의 `admin/demo1234`는 데모 로직임 → 제거, 실제 관리자 DB 로그인으로 교체.
- 로그 목록/상세·적용 분석·평가 요약 등 설계 초안을 실제 엔드포인트로 구현.

## 원본과 차이가 있는 부분 (명시적 범위 제한)

- Synapse 설계의 로그 필드 `targetType`/`result`는 API에서 지원하지만, 현재 분석은 단순 키워드 기반 일정/할 일 분류임.
- `analysis_rules`는 외부 AI 담당자가 규칙 메타데이터를 제공할 때만 나타남. 조회 목록은 비어 있을 수 있음.
- 실제 F1 평가를 실행하지 않아 평가 API는 `not_measured` 반환.
- 카카오톡 사진 OCR, 일정 후보 DB 승인 플로우, 일정 자동 재배치는 **이번 작업의 구현 범위 밖**임.

## 우선 실행할 작업

1. 실사용 `ai_schedule` 데이터베이스 백업.
2. Workbench에서 `server/sql/02_admin_extension.sql` 실행 (**기존 5개 테이블에는 손대지 않음**).
3. `.env` 설정, `npm.cmd run check-db` 실행.
4. `npm.cmd run create-admin`으로 관리자 계정 생성.
5. 서버 `npm.cmd run dev`, 사용자 React `npm.cmd run dev` 별도 실행.
6. 텍스트 분석 요청 후 관리자 웹의 로그 화면에서 항목 확인.

## 테스트 완료 / 미완료

- 완료: JS 구문 검사, 날짜·텍스트 분석 단위 테스트, 사용자/관리자 인증 분리 및 관리자 로그 API의 모의 DB 통합 테스트, 실제 서버를 띄운 상태에서 health/401/admin HTML 응답 검사.
- 미완료: 사용자의 실제 MySQL 인스턴스 연결, 관리자 계정 생성/로그 조회 실 DB 테스트, React 프로덕션 빌드 (이 환경에서 의존성 다운로드가 완료되지 않음).
