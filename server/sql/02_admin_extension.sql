-- NON-DESTRUCTIVE migration: run on the EXISTING ai_schedule database.
-- The original five tables are not renamed, truncated, or altered.
USE ai_schedule;
CREATE TABLE IF NOT EXISTS admin_accounts (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 username VARCHAR(100) NOT NULL UNIQUE,
 password_hash VARCHAR(255) NOT NULL,
 is_active BOOLEAN NOT NULL DEFAULT TRUE,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS admin_sessions (
 id CHAR(36) NOT NULL PRIMARY KEY,
 admin_id BIGINT NOT NULL,
 expires_at DATETIME NOT NULL,
 revoked_at DATETIME NULL,
 FOREIGN KEY (admin_id) REFERENCES admin_accounts(id) ON DELETE CASCADE,
 INDEX idx_admin_session_exp (expires_at)
);
CREATE TABLE IF NOT EXISTS analysis_logs (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 user_id BIGINT NULL,
 request_id VARCHAR(80) NULL UNIQUE,
 candidate_id BIGINT NULL,
 event_type ENUM('processing','error') NOT NULL DEFAULT 'processing',
 target_type ENUM('schedule','todo') NULL,
 result VARCHAR(60) NOT NULL,
 status ENUM('success','failure','needs_review') NOT NULL,
 processing_time_ms INT NULL,
 analysis_version VARCHAR(60) NULL,
 extracted JSON NULL,
 approval_status VARCHAR(30) NULL,
 error_code VARCHAR(100) NULL,
 error_message VARCHAR(255) NULL,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 -- user_id intentionally has no FK: imported projects may use BIGINT UNSIGNED for users.id
 INDEX idx_analysis_logs_query (created_at,status,target_type),
 INDEX idx_analysis_logs_user (user_id)
);
CREATE TABLE IF NOT EXISTS analysis_configs (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 name VARCHAR(100) NOT NULL,
 analysis_type VARCHAR(40) NOT NULL,
 version VARCHAR(50) NOT NULL,
 status ENUM('active','inactive') NOT NULL DEFAULT 'inactive',
 description VARCHAR(500) NULL,
 applied_at DATETIME NULL,
 updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 UNIQUE KEY uq_analysis_version (version)
);
-- The uploaded app really uses a simple regular-expression parser, not an LLM.
INSERT INTO analysis_configs(name,analysis_type,version,status,description,applied_at)
VALUES ('기본 일정·할 일 텍스트 분석','rule_based','rule-v1','active','명시적인 날짜/시간·기본 키워드를 분석하는 규칙 기반 MVP',CURRENT_TIMESTAMP)
ON DUPLICATE KEY UPDATE version=VALUES(version);
-- Optional rule metadata, read-only from the admin web. Empty until real rule metadata is provided.
CREATE TABLE IF NOT EXISTS analysis_rules (
 rule_id VARCHAR(60) NOT NULL PRIMARY KEY,
 name VARCHAR(100) NOT NULL,
 category VARCHAR(40) NULL,
 target_type ENUM('schedule','todo') NULL,
 keywords JSON NULL,
 enabled BOOLEAN NOT NULL DEFAULT TRUE,
 version VARCHAR(50) NOT NULL
);
