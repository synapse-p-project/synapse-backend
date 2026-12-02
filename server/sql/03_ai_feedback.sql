-- NON-DESTRUCTIVE: 01/02를 실행한 ai_schedule DB에 추가로 실행하세요.
-- 앱(에뮬레이터) → Node API(:4000) → MySQL. 대화 원문은 기본적으로 저장하지 않습니다.
USE ai_schedule;

-- 방 세션 1회 분석 = 1행 (방을 나갈 때 / 앱을 닫을 때 / SMS 1건 / TXT 테스트)
CREATE TABLE IF NOT EXISTS ai_analysis_runs (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  request_id CHAR(36) NOT NULL UNIQUE,          -- 앱이 만든 UUID. AI 서버 요청과 같은 값
  client_id CHAR(36) NOT NULL,                  -- 설치별 익명 ID (로그인 붙이면 user_id 사용)
  user_id BIGINT NULL,
  source ENUM('KAKAOTALK','SMS') NOT NULL,
  room_hash CHAR(64) NULL,                      -- HMAC(기기 비밀값, 방). 방 이름은 저장 안 함
  session_trigger ENUM('ROOM_EXIT','ROOM_SWITCH','APP_EXIT','SCREEN_OFF','IDLE_TIMEOUT','TXT_IMPORT','SMS_NOTIFICATION') NOT NULL,
  analyzer ENUM('ai','rule') NOT NULL,
  message_count INT NOT NULL DEFAULT 0,
  new_message_count INT NOT NULL DEFAULT 0,
  candidate_count INT NOT NULL DEFAULT 0,       -- 분석기가 찾은 수
  added_count INT NOT NULL DEFAULT 0,           -- 앱 필터·중복 제거 후 AI 발견에 저장된 수
  elapsed_ms INT NULL,
  status ENUM('success','failure') NOT NULL,
  error_message VARCHAR(255) NULL,
  session_started_at DATETIME NULL,
  session_ended_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_runs_client (client_id, created_at),
  INDEX idx_runs_source (source, created_at)
);

-- AI 발견 후보 1개 = 1행. 사용자 결정(outcome)이 오면 갱신
CREATE TABLE IF NOT EXISTS ai_candidates (
  candidate_id CHAR(36) NOT NULL PRIMARY KEY,
  request_id CHAR(36) NULL,
  client_id CHAR(36) NOT NULL,
  source ENUM('KAKAOTALK','SMS') NOT NULL,
  room_hash CHAR(64) NULL,
  analyzer ENUM('ai','rule') NOT NULL,
  ai_title VARCHAR(255) NOT NULL,
  ai_date DATE NULL,
  ai_time TIME NULL,
  ai_location VARCHAR(255) NULL,
  ai_status ENUM('AGREED','PROPOSED','UNCLEAR') NULL,
  user_related ENUM('YES','NO','UNKNOWN') NULL,
  outcome ENUM('pending','registered','registered_edited','rejected','expired','deleted_after_register')
    NOT NULL DEFAULT 'pending',
  reject_reason ENUM('not_schedule','not_mine','wrong_info','duplicate','past','other') NULL,
  final_value JSON NULL,        -- 사용자가 등록한 값 {title,date,time,place}
  corrected_fields JSON NULL,   -- ["time","location"] : AI 값과 달랐던 필드
  evidence JSON NULL,           -- 사용자가 동의했을 때만 [{sender:"상대1",text:"..."}]
  discovered_at DATETIME NOT NULL,
  decided_at DATETIME NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_candidates_outcome (outcome, discovered_at),
  INDEX idx_candidates_request (request_id),
  INDEX idx_candidates_client (client_id)
);

-- 정밀도 확인용 (등록 / (등록 + 보관)):
-- SELECT source,
--   SUM(outcome IN ('registered','registered_edited')) AS hit,
--   SUM(outcome = 'rejected') AS false_positive,
--   SUM(outcome = 'expired') AS unreviewed
-- FROM ai_candidates WHERE analyzer = 'ai' GROUP BY source;
