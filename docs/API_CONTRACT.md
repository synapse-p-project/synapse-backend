# SSWEEK 통합 REST API 계약 v1

## 공통

- API Base: `http://localhost:4000/api/v1`
- 사용자 React 개발 서버: `http://localhost:5173`
- 관리자 웹: 별도 저장소 `synapse-admin-web` (로컬: `python tools/dev_server.py` → `http://localhost:5500/admin/`)
- 사용자·관리자 Bearer JWT는 **서로 대체할 수 없음**. 관리자 토큰은 `/api/v1/admin/auth/login`에서 발급.
- 읽기/쓰기 API는 실제 DB를 사용하며, 서버와 MySQL이 모두 실행 중이어야 함.
- 성공 응답: 사용자 API는 `{ "success": true, "data": ... }`를 기본으로 사용. 기존 앱 호환을 위해 로그인은 `token`, `user`, 일정 조회는 `schedules`도 함께 반환.
- 실패 응답: `{ "success": false, "error": { "code": "...", "message": "..." } }`
- 타임스탬프: 현재 한국시간(Asia/Seoul) 기준 `+09:00` ISO 8601을 사용. 다른 시간대 지원 시 DB/변환기를 확장해야 함.
- `analysis`는 **규칙 기반 텍스트 파서**이며, OCR/LLM 미연결.

## 사용자 API

| Method | Endpoint | 인증 | 기능 |
|---|---|---|---|
| GET | `/health` | X | 서버 상태 |
| POST | `/auth/register` | X | 회원가입; body `{email,password,nickname}` 또는 `{email,password,name}` |
| POST | `/auth/login` | X | 사용자 로그인; body `{email,password}` |
| GET | `/auth/me` | USER | 본인 계정 조회 |
| GET | `/events` | USER | 본인 일정 조회 |
| POST | `/events` | USER | 일정 등록 |
| GET | `/events/{id}` | USER | 일정 상세 |
| PATCH | `/events/{id}` | USER | 일정 수정 |
| DELETE | `/events/{id}` | USER | 일정 삭제 |
| POST | `/analysis` | USER | 텍스트 분석 및 로그 기록; `{text}` 혹은 multipart `text` |

이전 경로(`/api/auth/*`, `/api/schedules/*`, `/api/analysis`)는 호환용으로 남겨 두었음.

### 일정 등록 요청
```json
{
  "title":"팀 회의",
  "startAt":"2026-11-25T14:00:00+09:00",
  "endAt":"2026-11-25T15:00:00+09:00",
  "location":"학교",
  "description":"프로젝트 회의"
}
```
이전 클라이언트의 `{date:"2026-11-25",startTime:"14:00",endTime:"15:00"}` 형식도 처리함. 종료시간은 시작시간보다 늦어야 함.

### 일정 등록 응답
```json
{
 "success":true,
 "data":{"id":1,"title":"팀 회의","startAt":"2026-11-25T14:00:00+09:00","endAt":"2026-11-25T15:00:00+09:00","location":"학교","description":"프로젝트 회의","date":"2026-11-25","startTime":"14:00","endTime":"15:00"},
 "id":1,"message":"일정이 등록되었습니다."
}
```

## 관리자 API (기존 Synapse 명세 9개)

| Method | Endpoint | 기능 | 구현 |
|---|---|---|---|
| POST | `/admin/auth/login` | 관리자 인증 | DB 계정, bcrypt/JWT |
| POST | `/admin/auth/logout` | 관리자 로그아웃 | DB 세션 철회 |
| GET | `/admin/auth/me` | 관리자 인증 상태 | DB 세션 확인 |
| GET | `/admin/logs` | 로그 목록/필터/페이지네이션 | `analysis_logs` |
| GET | `/admin/logs/{id}` | 로그 상세 | `analysis_logs` |
| GET | `/admin/analysis/active` | 현재 분석 방식/버전 | `analysis_configs` |
| GET | `/admin/rules` | 규칙 메타데이터 목록 | 조건부, 빈 배열 가능 |
| GET | `/admin/rules/{id}` | 규칙 메타데이터 상세 | 조건부, 미존재 시 404 |
| GET | `/admin/analysis/evaluation` | 평가 요약 | 아직 측정하지 않아 모든 수치 `null` |

`/admin/logs` 쿼리: `targetType=schedule|todo`, `status=success|failure|needs_review`, `eventType=processing|error`, `result`, `logId`, `startDate`, `endDate`, `page`(기본 1), `size`(기본 20, 최대 100).

### 로그 목록 응답
```json
{
  "total":1,"page":1,"size":20,
  "logs":[{"logId":"LOG-000001","createdAt":"2026-11-25T14:00:00+09:00","eventType":"processing","targetType":"schedule","result":"schedule_candidate","status":"success","analysisVersion":"rule-v1","processingTimeMs":1,"extracted":{"title":"일정 후보","date":"2026-11-25","time":"14:00","place":null},"approvalStatus":null,"errorCode":null,"errorMessage":null}]
}
```

로그에는 카카오톡 원문이나 첨부 이미지를 저장하지 않음. `approvalStatus`는 후보 등록/승인 API와 연결하기 전까지 `null`임.

## 구현에서 제외한 항목

- 실제 OCR 이미지 인식 및 LLM 호출
- 일정·할 일 후보의 DB 승인 워크플로우, 자동 재계획 에이전트
- 실제 측정된 AI 분류 정확도 또는 F1
- 규칙 관리 CRUD(현재 규칙 메타데이터는 조회 전용)

`Synapse` 문서에 있는 메트릭 및 규칙 데이터는 **설계 예시**였으며 실제 측정치로 노출하지 않음.
