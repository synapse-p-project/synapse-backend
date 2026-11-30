-- SSWEEK local development database

-- Use only for a NEW database. For an existing 5-table ai_schedule_dev DB, run 02_admin_extension.sql only.
CREATE DATABASE IF NOT EXISTS ai_schedule_dev CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE ai_schedule_dev;
CREATE TABLE IF NOT EXISTS users (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 email VARCHAR(255) NOT NULL UNIQUE,
 password_hash VARCHAR(255) NOT NULL,
 name VARCHAR(100) NOT NULL,
 timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Seoul',
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS user_preferences (
 user_id BIGINT PRIMARY KEY,
 workday_start TIME DEFAULT '09:00:00',
 workday_end TIME DEFAULT '22:00:00',
 min_break_minutes INT DEFAULT 10,
 FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS auth_sessions (
 id CHAR(36) PRIMARY KEY,
 user_id BIGINT NOT NULL,
 refresh_token_hash CHAR(64) NOT NULL,
 expires_at DATETIME NOT NULL,
 revoked_at DATETIME NULL,
 FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS schedule_candidates (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 user_id BIGINT NOT NULL,
 title VARCHAR(255) NOT NULL,
 start_at DATETIME NULL,
 end_at DATETIME NULL,
 status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
 confidence DECIMAL(4,3) NULL,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS events (
 id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
 user_id BIGINT NOT NULL,
 source_candidate_id BIGINT NULL UNIQUE,
 title VARCHAR(255) NOT NULL,
 start_at DATETIME NOT NULL,
 end_at DATETIME NOT NULL,
 location VARCHAR(255) NULL,
 notes TEXT NULL,
 is_fixed BOOLEAN NOT NULL DEFAULT TRUE,
 created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
 FOREIGN KEY (source_candidate_id) REFERENCES schedule_candidates(id) ON DELETE SET NULL,
 INDEX idx_event_by_user_start (user_id,start_at)
);


-- NON-DESTRUCTIVE migration: run on the EXISTING ai_schedule_dev database.
-- The original five tables are not renamed, truncated, or altered.
USE ai_schedule_dev;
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

SELECT DATABASE() AS active_database;
SHOW TABLES;
