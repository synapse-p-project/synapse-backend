-- NON-DESTRUCTIVE: 01~03을 실행한 ai_schedule DB에 추가로 실행하세요. 여러 번 실행해도 안전합니다.
-- 앱 회원가입의 이메일 인증번호(6자리)와 비밀번호 재설정을 위한 테이블·칼럼입니다.
USE ai_schedule;

-- 인증번호 1회 발송 = 1행. 번호 자체는 저장하지 않고 HMAC 해시만 저장합니다.
-- 시각은 모두 UTC(UTC_TIMESTAMP())로 저장·비교합니다.
CREATE TABLE IF NOT EXISTS email_verifications (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(255) NOT NULL,
  purpose ENUM('signup','reset') NOT NULL,
  code_hash CHAR(64) NOT NULL,
  attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL,
  expires_at DATETIME NOT NULL,
  verified_at DATETIME NULL,      -- 가입용: 번호 확인 완료 시각
  consumed_at DATETIME NULL,      -- 가입 완료·재설정 완료·시도 초과로 더 이상 쓸 수 없게 된 시각
  INDEX idx_verifications_email (email, purpose, created_at)
);

-- users.email_verified_at : 이메일 인증을 마치고 가입한 시각 (기존 계정은 NULL)
SET @missing := (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = 'ai_schedule' AND TABLE_NAME = 'users' AND COLUMN_NAME = 'email_verified_at');
SET @ddl := IF(@missing, 'ALTER TABLE users ADD COLUMN email_verified_at DATETIME NULL', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- users.token_version : 비밀번호 변경·재설정 시 1 증가 → 이전에 발급된 로그인 토큰이 모두 무효가 됩니다.
SET @missing := (SELECT COUNT(*) = 0 FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = 'ai_schedule' AND TABLE_NAME = 'users' AND COLUMN_NAME = 'token_version');
SET @ddl := IF(@missing, 'ALTER TABLE users ADD COLUMN token_version INT NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE stmt FROM @ddl; EXECUTE stmt; DEALLOCATE PREPARE stmt;
