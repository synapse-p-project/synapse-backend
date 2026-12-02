// 앱(Synapse Android) → AI 분석 기록과 후보 처리 결과(등록·보관·만료…)를 받는 API.
// index.js: app.use('/api/v1/ai', aiRoutes);   .env: APP_API_KEY=16자 이상 임의 문자열
// 거절·만료·수정·등록 후 삭제는 analysis_logs(event_type='error')에도 남겨 기존 관리자 웹 로그 화면에서 보입니다.
import express from 'express';
import {timingSafeEqual} from 'node:crypto';
import db from '../db.js';

const router = express.Router();
const SOURCES = ['KAKAOTALK', 'SMS'];
const TRIGGERS = ['ROOM_EXIT', 'ROOM_SWITCH', 'APP_EXIT', 'SCREEN_OFF', 'IDLE_TIMEOUT', 'TXT_IMPORT', 'SMS_NOTIFICATION'];
const OUTCOMES = ['registered', 'registered_edited', 'rejected', 'expired', 'deleted_after_register'];
const REASONS = ['not_schedule', 'not_mine', 'wrong_info', 'duplicate', 'past', 'other'];
const AI_STATUSES = ['AGREED', 'PROPOSED', 'UNCLEAR'];
const RELATIONS = ['YES', 'NO', 'UNKNOWN'];
const FIELDS = ['title', 'date', 'time', 'location'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{64}$/;

// 관리자 웹에 '에러 로그'로 보일 결과. registered(그대로 등록)는 정답이라 로그를 만들지 않음
const ERROR_LOG = {
  rejected: {result: 'false_positive', status: 'failure', code: 'CANDIDATE_REJECTED'},
  expired: {result: 'unreviewed_expired', status: 'needs_review', code: 'CANDIDATE_EXPIRED'},
  registered_edited: {result: 'field_corrected', status: 'needs_review', code: 'CANDIDATE_CORRECTED'},
  deleted_after_register: {result: 'deleted_after_register', status: 'needs_review', code: 'REGISTERED_THEN_DELETED'},
};

const bad = (res, message) => res.status(400).json({success: false, error: {code: 'VALIDATION_ERROR', message}});
const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);
const pick = (value, allowed) => (allowed.includes(value) ? value : null);
const day = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);
const clock = (value) => (typeof value === 'string' && /^\d{2}:\d{2}(:\d{2})?$/.test(value) ? value.slice(0, 5) : null);
const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);
const uuid = (value) => (typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null);

/** Kotlin LocalDateTime.toString() ("2026-11-29T00:03:42.123") → MySQL DATETIME */
function stamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) return null;
  const local = value.replace('T', ' ').slice(0, 19);
  return local.length === 16 ? `${local}:00` : local;
}

function appOnly(req, res, next) {
  const expected = Buffer.from(process.env.APP_API_KEY || '');
  const given = Buffer.from(String(req.headers['x-app-key'] || ''));
  const clientId = uuid(String(req.headers['x-client-id'] || ''));
  if (expected.length < 16 || given.length !== expected.length || !timingSafeEqual(given, expected) || !clientId) {
    return res.status(401).json({success: false, error: {code: 'UNAUTHORIZED', message: '앱 키 또는 기기 ID가 올바르지 않습니다.'}});
  }
  req.clientId = clientId;
  next();
}
router.use(appOnly);

/** 앱이 보낸 후보 스냅샷(AI가 처음 낸 값) 검사 */
function readCandidate(item) {
  const c = item && typeof item === 'object' ? item : {};
  const snapshot = {
    candidateId: uuid(c.candidateId), requestId: uuid(c.requestId),
    source: pick(c.source, SOURCES), roomHash: HASH.test(c.roomHash ?? '') ? c.roomHash : null,
    analyzer: pick(c.analyzer, ['ai', 'rule']), title: text(c.title, 255),
    date: day(c.date), time: clock(c.time), location: text(c.location, 255),
    aiStatus: pick(c.aiStatus, AI_STATUSES), userRelated: pick(c.userRelated, RELATIONS),
    discoveredAt: stamp(c.discoveredAt),
  };
  const ok = snapshot.candidateId && snapshot.source && snapshot.analyzer && snapshot.title && snapshot.discoveredAt;
  return ok ? snapshot : null;
}

const CANDIDATE_COLUMNS = `candidate_id,request_id,client_id,source,room_hash,analyzer,ai_title,ai_date,ai_time,
  ai_location,ai_status,user_related,discovered_at`;
const candidateValues = (clientId, c) => [c.candidateId, c.requestId, clientId, c.source, c.roomHash, c.analyzer,
  c.title, c.date, c.time, c.location, c.aiStatus, c.userRelated, c.discoveredAt];

async function inTransaction(work) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

// 방 세션 1회 분석 결과. 같은 requestId 재전송(outbox 재시도)은 무시
router.post('/runs', async (req, res, next) => {
  const b = req.body || {};
  const run = {
    requestId: uuid(b.requestId), source: pick(b.source, SOURCES), trigger: pick(b.trigger, TRIGGERS),
    analyzer: pick(b.analyzer, ['ai', 'rule']), status: pick(b.status, ['success', 'failure']),
    roomHash: HASH.test(b.roomHash ?? '') ? b.roomHash : null,
  };
  const candidates = Array.isArray(b.candidates) ? b.candidates.map(readCandidate) : [];
  if (!run.requestId || !run.source || !run.trigger || !run.analyzer || !run.status) {
    return bad(res, 'requestId(UUID), source, trigger, analyzer, status를 확인해주세요.');
  }
  if (candidates.length > 50 || candidates.includes(null)) return bad(res, '후보 형식을 확인해주세요.');
  try {
    const inserted = await inTransaction(async (conn) => {
      const [saved] = await conn.query(
        `INSERT IGNORE INTO ai_analysis_runs (request_id,client_id,source,room_hash,session_trigger,analyzer,
          message_count,new_message_count,candidate_count,added_count,elapsed_ms,status,error_message,
          session_started_at,session_ended_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [run.requestId, req.clientId, run.source, run.roomHash, run.trigger, run.analyzer,
          count(b.messageCount), count(b.newMessageCount), count(b.candidateCount), candidates.length,
          Number.isSafeInteger(b.elapsedMs) ? b.elapsedMs : null, run.status, text(b.errorMessage, 255),
          stamp(b.sessionStartedAt), stamp(b.sessionEndedAt)],
      );
      if (!saved.affectedRows) return false;
      for (const c of candidates) {
        // 피드백이 먼저 도착해 이미 있으면 결과(outcome)를 덮지 않음
        await conn.query(`INSERT IGNORE INTO ai_candidates (${CANDIDATE_COLUMNS}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          candidateValues(req.clientId, c));
      }
      if (run.status === 'failure') {
        await conn.query(
          `INSERT IGNORE INTO analysis_logs (request_id,event_type,target_type,result,status,processing_time_ms,
            analysis_version,error_code,error_message) VALUES (?,'error','schedule','analysis_failed','failure',?,?,?,?)`,
          [`run-${run.requestId}`, Number.isSafeInteger(b.elapsedMs) ? b.elapsedMs : null,
            run.analyzer === 'ai' ? 'synapse-ai' : 'app-rule', 'ANALYSIS_FAILED', text(b.errorMessage, 255)],
        );
      }
      return true;
    });
    return res.status(inserted ? 201 : 200).json({success: true, duplicate: !inserted});
  } catch (error) {
    next(error);
  }
});

// 후보 처리 결과. 앱 outbox가 여러 건을 묶어 보내고, eventId로 중복 저장을 막음
router.post('/feedback', async (req, res, next) => {
  const events = Array.isArray(req.body?.events) ? req.body.events : null;
  if (!events || !events.length || events.length > 100) return bad(res, 'events는 1~100개 배열이어야 합니다.');
  const parsed = events.map((e) => {
    const candidate = readCandidate(e?.candidate);
    const outcome = pick(e?.outcome, OUTCOMES);
    const eventId = uuid(e?.eventId);
    if (!candidate || !outcome || !eventId) return null;
    const final = e.finalValue && typeof e.finalValue === 'object' ? {
      title: text(e.finalValue.title, 255), date: day(e.finalValue.date),
      time: clock(e.finalValue.time), place: text(e.finalValue.place, 255),
    } : null;
    const corrected = Array.isArray(e.correctedFields) ? e.correctedFields.filter((f) => FIELDS.includes(f)) : [];
    // 원문 근거는 사용자가 '개선에 사용'에 동의한 경우에만
    const evidence = e.evidenceConsent === true && Array.isArray(e.evidence)
      ? e.evidence.slice(0, 20).map((m) => ({sender: text(m?.sender, 20) ?? '상대', text: text(m?.text, 500) ?? ''}))
      : null;
    return {eventId, candidate, outcome, final, corrected, evidence,
      reason: pick(e.rejectReason, REASONS), decidedAt: stamp(e.decidedAt)};
  });
  if (parsed.includes(null)) return bad(res, 'eventId, outcome, candidate를 확인해주세요.');
  try {
    const applied = await inTransaction(async (conn) => {
      let changed = 0;
      for (const e of parsed) {
        const c = e.candidate;
        const [[owner]] = await conn.query('SELECT client_id FROM ai_candidates WHERE candidate_id=?', [c.candidateId]);
        if (owner && owner.client_id !== req.clientId) continue; // 다른 기기의 후보는 건드리지 않음
        await conn.query(
          `INSERT INTO ai_candidates (${CANDIDATE_COLUMNS},outcome,reject_reason,final_value,corrected_fields,evidence,decided_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
           ON DUPLICATE KEY UPDATE outcome=VALUES(outcome), reject_reason=VALUES(reject_reason),
             final_value=VALUES(final_value), corrected_fields=VALUES(corrected_fields),
             evidence=COALESCE(VALUES(evidence),evidence), decided_at=VALUES(decided_at)`,
          [...candidateValues(req.clientId, c), e.outcome, e.reason,
            e.final ? JSON.stringify(e.final) : null, JSON.stringify(e.corrected),
            e.evidence ? JSON.stringify(e.evidence) : null, e.decidedAt],
        );
        const log = ERROR_LOG[e.outcome];
        if (log) {
          const detail = e.outcome === 'rejected' ? `보관(이유: ${e.reason ?? '미선택'})`
            : e.outcome === 'registered_edited' ? `수정 필드: ${e.corrected.join(',') || '없음'}`
              : e.outcome === 'expired' ? '날짜가 지나거나 7일 동안 처리하지 않음' : '등록 후 삭제';
          await conn.query(
            `INSERT IGNORE INTO analysis_logs (request_id,event_type,target_type,result,status,analysis_version,
              extracted,approval_status,error_code,error_message) VALUES (?,'error','schedule',?,?,?,?,?,?,?)`,
            [`fb-${e.eventId}`, log.result, log.status, c.analyzer === 'ai' ? 'synapse-ai' : 'app-rule',
              JSON.stringify({title: c.title, date: c.date, time: c.time, place: c.location}),
              e.outcome, log.code, `${c.source} · ${detail}`.slice(0, 255)],
          );
        }
        changed += 1;
      }
      return changed;
    });
    return res.json({success: true, applied});
  } catch (error) {
    next(error);
  }
});

export default router;
