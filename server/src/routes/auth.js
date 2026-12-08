// 사용자 계정 API (앱·사용자 웹 공용)
// 가입 흐름: /email/check → /email/code(purpose=signup) → /email/verify → /register(verificationToken)
// 비밀번호 재설정: /email/code(purpose=reset) → /password/reset
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import {createHmac, randomInt, timingSafeEqual} from 'node:crypto';
import db from '../db.js';
import {auth} from '../auth.js';
import {sendCodeMail} from '../lib/mailer.js';

const router = express.Router();
const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_TTL_MINUTES = 10;
const MAX_CODE_ATTEMPTS = 5;
const RESEND_SECONDS = 60;
const MAX_CODES_PER_HOUR = 5;

const fail = (res, status, code, message) => res.status(status).json({success: false, error: {code, message}});
const invalid = (res, message) => fail(res, 400, 'VALIDATION_ERROR', message);
const normalizeEmail = (value) => String(value ?? '').trim().toLowerCase();
const validEmail = (email) => email.length <= 254 && emailRe.test(email);
// 앱 규칙과 같음: 8~128자, 영문·숫자 포함, 공백 없음
const validPassword = (value) => typeof value === 'string' && value.length >= 8 && value.length <= 128 &&
  !/\s/.test(value) && /[A-Za-z]/.test(value) && /\d/.test(value);
const PASSWORD_MESSAGE = '비밀번호는 8자 이상이며 영문과 숫자를 포함하고 공백이 없어야 합니다.';
const cleanName = (value) => String(value ?? '').trim();
const userView = (u) => ({id: u.id, email: u.email, name: u.name, nickname: u.name, role: 'USER'});

function codeHash(email, purpose, code) {
  return createHmac('sha256', process.env.JWT_SECRET).update(`${purpose}:${email}:${code}`).digest('hex');
}

function sameHash(a, b) {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}

function loginToken(u) {
  return jwt.sign({email: u.email, ver: u.token_version ?? 0}, process.env.JWT_SECRET, {
    algorithm: 'HS256', issuer: 'ssweek', audience: 'ssweek-user', subject: String(u.id), expiresIn: '7d',
  });
}

// IP별 간단한 시도 제한 (서버 메모리, 재시작 시 초기화)
function limiter(max, windowMs) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const entry = hits.get(key);
    const active = entry && now - entry.start < windowMs ? entry : {count: 0, start: now};
    active.count += 1;
    hits.set(key, active);
    if (hits.size > 10_000) for (const [k, v] of hits) if (now - v.start >= windowMs) hits.delete(k);
    return active.count <= max;
  };
}
const codeRequestsByIp = limiter(20, 60 * 60 * 1000);
const codeChecksByIp = limiter(30, 10 * 60 * 1000);
const loginFailures = new Map();
const tooMany = (res) => fail(res, 429, 'TOO_MANY_REQUESTS', '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.');

async function emailTaken(email) {
  const [rows] = await db.query('SELECT id FROM users WHERE email=? LIMIT 1', [email]);
  return rows.length > 0;
}

async function accountName(email) {
  const [rows] = await db.query('SELECT name FROM users WHERE email=? LIMIT 1', [email]);
  return rows[0]?.name ?? null;
}

/**
 * 가장 최근의 유효한 인증번호와 비교합니다. 틀리면 시도 횟수를 올리고, 5회째에 폐기합니다.
 * @returns 일치한 email_verifications 행 id, 아니면 null
 */
async function checkCode(email, purpose, code) {
  const [[row]] = await db.query(
    `SELECT id, code_hash, attempts FROM email_verifications
     WHERE email=? AND purpose=? AND consumed_at IS NULL AND verified_at IS NULL AND expires_at>UTC_TIMESTAMP()
     ORDER BY id DESC LIMIT 1`, [email, purpose]);
  if (!row) return null;
  if (sameHash(row.code_hash, codeHash(email, purpose, code))) return row.id;
  await db.query(
    `UPDATE email_verifications SET attempts=attempts+1,
       consumed_at=IF(attempts+1>=?, UTC_TIMESTAMP(), consumed_at) WHERE id=?`, [MAX_CODE_ATTEMPTS, row.id]);
  return null;
}

const readCode = (value) => (typeof value === 'string' && /^\d{6}$/.test(value.trim()) ? value.trim() : null);

// 1. 이메일 중복 확인
router.post('/email/check', async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body?.email);
    if (!validEmail(email)) return invalid(res, '이메일 형식을 확인해주세요.');
    if (await emailTaken(email)) return fail(res, 409, 'ALREADY_EXISTS', '이미 가입된 이메일입니다.');
    return res.json({success: true, data: {available: true}});
  } catch (e) { next(e); }
});

// 2. 인증번호 발송 (purpose: signup | reset)
router.post('/email/code', async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const purpose = req.body?.purpose === 'reset' ? 'reset' : req.body?.purpose === 'signup' ? 'signup' : null;
    if (!validEmail(email) || !purpose) return invalid(res, '이메일과 요청 종류를 확인해주세요.');
    if (!codeRequestsByIp(req.ip)) return tooMany(res);
    const name = await accountName(email);
    const taken = name !== null;
    if (purpose === 'signup' && taken) return fail(res, 409, 'ALREADY_EXISTS', '이미 가입된 이메일입니다.');
    // 재설정: 가입되지 않은 이메일이어도 같은 응답을 주어 가입 여부를 알려주지 않음
    if (purpose === 'reset' && !taken) return res.json({success: true, data: {expiresInSeconds: CODE_TTL_MINUTES * 60}});

    const [[recent]] = await db.query(
      `SELECT COUNT(*) AS hour,
         SUM(created_at > UTC_TIMESTAMP() - INTERVAL ? SECOND) AS recent
       FROM email_verifications WHERE email=? AND purpose=? AND created_at > UTC_TIMESTAMP() - INTERVAL 1 HOUR`,
      [RESEND_SECONDS, email, purpose]);
    if (Number(recent.recent) > 0) return fail(res, 429, 'RESEND_TOO_SOON', `인증번호는 ${RESEND_SECONDS}초 후에 다시 받을 수 있습니다.`);
    if (Number(recent.hour) >= MAX_CODES_PER_HOUR) return tooMany(res);

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    // 새 번호를 보내면 이전 번호는 사용할 수 없음
    await db.query(
      `UPDATE email_verifications SET consumed_at=UTC_TIMESTAMP()
       WHERE email=? AND purpose=? AND consumed_at IS NULL AND verified_at IS NULL`, [email, purpose]);
    const [saved] = await db.query(
      `INSERT INTO email_verifications (email,purpose,code_hash,created_at,expires_at)
       VALUES (?,?,?,UTC_TIMESTAMP(),UTC_TIMESTAMP() + INTERVAL ? MINUTE)`,
      [email, purpose, codeHash(email, purpose, code), CODE_TTL_MINUTES]);
    try {
      // 가입 전에는 이름이 확인되지 않았으므로 재설정 메일에만 계정 이름을 넣음
      await sendCodeMail(email, code, purpose, {name: purpose === 'reset' ? name : null, ttlMinutes: CODE_TTL_MINUTES});
    } catch (error) {
      await db.query('DELETE FROM email_verifications WHERE id=?', [saved.insertId]);
      console.error('[MAIL error]', error.code || error.message);
      return fail(res, 502, 'MAIL_FAILED', '인증 메일을 보내지 못했습니다. 잠시 후 다시 시도해주세요.');
    }
    return res.json({success: true, data: {expiresInSeconds: CODE_TTL_MINUTES * 60}});
  } catch (e) { next(e); }
});

// 3. 가입용 인증번호 확인 → 30분짜리 가입 확인증(verificationToken) 발급
router.post('/email/verify', async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const code = readCode(req.body?.code);
    if (!validEmail(email) || !code) return invalid(res, '이메일과 6자리 인증번호를 확인해주세요.');
    if (!codeChecksByIp(req.ip)) return tooMany(res);
    const id = await checkCode(email, 'signup', code);
    if (!id) return fail(res, 400, 'INVALID_CODE', '인증번호가 올바르지 않거나 만료되었습니다.');
    await db.query('UPDATE email_verifications SET verified_at=UTC_TIMESTAMP() WHERE id=?', [id]);
    const verificationToken = jwt.sign({purpose: 'signup'}, process.env.JWT_SECRET, {
      algorithm: 'HS256', issuer: 'ssweek', audience: 'ssweek-email-verified', subject: email,
      jwtid: String(id), expiresIn: '30m',
    });
    return res.json({success: true, data: {verificationToken}});
  } catch (e) { next(e); }
});

// 4. 회원가입 (이메일 인증 확인증 필요)
router.post('/register', async (req, res, next) => {
  try {
    const {email, password, nickname, name, verificationToken} = req.body || {};
    const displayName = cleanName(nickname ?? name);
    const normalized = normalizeEmail(email);
    if (!validEmail(normalized) || !displayName || displayName.length > 100) {
      return invalid(res, '이메일과 이름을 확인해주세요.');
    }
    if (!validPassword(password)) return invalid(res, PASSWORD_MESSAGE);
    let proof;
    try {
      proof = jwt.verify(String(verificationToken ?? ''), process.env.JWT_SECRET, {
        issuer: 'ssweek', audience: 'ssweek-email-verified', algorithms: ['HS256'], subject: normalized,
      });
    } catch {
      return fail(res, 403, 'EMAIL_NOT_VERIFIED', '이메일 인증을 먼저 완료해주세요.');
    }
    const hash = await bcrypt.hash(password, 12);
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      // 확인증은 한 번만 사용
      const [used] = await conn.query(
        `UPDATE email_verifications SET consumed_at=UTC_TIMESTAMP()
         WHERE id=? AND email=? AND purpose='signup' AND verified_at IS NOT NULL AND consumed_at IS NULL`,
        [Number(proof.jti), normalized]);
      if (!used.affectedRows) {
        await conn.rollback();
        return fail(res, 403, 'EMAIL_NOT_VERIFIED', '이메일 인증을 다시 진행해주세요.');
      }
      const [result] = await conn.query(
        'INSERT INTO users (email,password_hash,name,email_verified_at) VALUES (?,?,?,UTC_TIMESTAMP())',
        [normalized, hash, displayName]);
      await conn.commit();
      return res.status(201).json({success: true, data: {id: result.insertId, email: normalized, name: displayName},
        message: '회원가입이 완료되었습니다.'});
    } catch (err) {
      await conn.rollback();
      if (err.code === 'ER_DUP_ENTRY') return fail(res, 409, 'ALREADY_EXISTS', '이미 가입된 이메일입니다.');
      throw err;
    } finally {
      conn.release();
    }
  } catch (e) { next(e); }
});

// 5. 로그인 (IP+이메일별 10분에 5회 실패 시 잠시 차단)
router.post('/login', async (req, res, next) => {
  try {
    const {email, password} = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      return invalid(res, '이메일과 비밀번호를 입력해주세요.');
    }
    const normalized = normalizeEmail(email);
    const key = `${req.ip}|${normalized}`;
    const now = Date.now();
    const prior = loginFailures.get(key);
    const active = prior && now - prior.start < 10 * 60 * 1000 ? prior : null;
    if (active && active.count >= 5) {
      return fail(res, 429, 'TOO_MANY_ATTEMPTS', '로그인 시도가 너무 많습니다. 잠시 후 다시 시도해주세요.');
    }
    const [rows] = await db.query(
      'SELECT id,email,name,password_hash,token_version FROM users WHERE email=? LIMIT 1', [normalized]);
    if (!rows.length || !(await bcrypt.compare(password, rows[0].password_hash))) {
      loginFailures.set(key, {count: (active?.count ?? 0) + 1, start: active?.start ?? now});
      return fail(res, 401, 'INVALID_CREDENTIALS', '이메일 또는 비밀번호가 틀렸습니다.');
    }
    loginFailures.delete(key);
    const u = rows[0];
    const token = loginToken(u);
    const user = userView(u);
    return res.json({success: true, data: {token, user}, token, user});
  } catch (e) { next(e); }
});

// 6. 비밀번호 재설정 (메일로 받은 인증번호 + 새 비밀번호)
router.post('/password/reset', async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const code = readCode(req.body?.code);
    const {newPassword} = req.body || {};
    if (!validEmail(email) || !code) return invalid(res, '이메일과 6자리 인증번호를 확인해주세요.');
    if (!validPassword(newPassword)) return invalid(res, PASSWORD_MESSAGE);
    if (!codeChecksByIp(req.ip)) return tooMany(res);
    const id = await checkCode(email, 'reset', code);
    if (!id) return fail(res, 400, 'INVALID_CODE', '인증번호가 올바르지 않거나 만료되었습니다.');
    const hash = await bcrypt.hash(newPassword, 12);
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [used] = await conn.query(
        'UPDATE email_verifications SET consumed_at=UTC_TIMESTAMP() WHERE id=? AND consumed_at IS NULL', [id]);
      const [updated] = await conn.query(
        'UPDATE users SET password_hash=?, token_version=token_version+1 WHERE email=?', [hash, email]);
      if (!used.affectedRows || !updated.affectedRows) {
        await conn.rollback();
        return fail(res, 400, 'INVALID_CODE', '인증번호가 올바르지 않거나 만료되었습니다.');
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
    for (const key of loginFailures.keys()) if (key.endsWith(`|${email}`)) loginFailures.delete(key);
    return res.json({success: true, message: '비밀번호가 재설정되었습니다.'});
  } catch (e) { next(e); }
});

// 7. 내 정보
router.get('/me', auth, async (req, res, next) => {
  try {
    const [[user]] = await db.query('SELECT id,email,name FROM users WHERE id=?', [req.user.id]);
    if (!user) return fail(res, 404, 'NOT_FOUND', '사용자가 존재하지 않습니다.');
    return res.json({success: true, data: user});
  } catch (e) { next(e); }
});

// 8. 이름 변경
router.patch('/me', auth, async (req, res, next) => {
  try {
    const name = cleanName(req.body?.name);
    if (!name || name.length > 100) return invalid(res, '이름을 확인해주세요.');
    await db.query('UPDATE users SET name=? WHERE id=?', [name, req.user.id]);
    const [[user]] = await db.query('SELECT id,email,name FROM users WHERE id=?', [req.user.id]);
    if (!user) return fail(res, 404, 'NOT_FOUND', '사용자가 존재하지 않습니다.');
    return res.json({success: true, data: user});
  } catch (e) { next(e); }
});

// 9. 비밀번호 변경 → 다른 기기의 로그인은 끊기고, 이 기기에는 새 토큰을 돌려줌
router.post('/me/password', auth, async (req, res, next) => {
  try {
    const {currentPassword, newPassword} = req.body || {};
    if (typeof currentPassword !== 'string' || !validPassword(newPassword) || currentPassword === newPassword) {
      return invalid(res, PASSWORD_MESSAGE);
    }
    const [[u]] = await db.query('SELECT id,email,name,password_hash FROM users WHERE id=?', [req.user.id]);
    if (!u) return fail(res, 404, 'NOT_FOUND', '사용자가 존재하지 않습니다.');
    if (!(await bcrypt.compare(currentPassword, u.password_hash))) {
      return fail(res, 400, 'INVALID_CURRENT_PASSWORD', '현재 비밀번호가 올바르지 않습니다.');
    }
    const hash = await bcrypt.hash(newPassword, 12);
    await db.query('UPDATE users SET password_hash=?, token_version=token_version+1 WHERE id=?', [hash, u.id]);
    const [[fresh]] = await db.query('SELECT id,email,name,token_version FROM users WHERE id=?', [u.id]);
    return res.json({success: true, data: {token: loginToken(fresh), user: userView(fresh)}});
  } catch (e) { next(e); }
});

// 10. 회원 탈퇴 (일정 등 사용자 데이터는 외래키 CASCADE로 함께 삭제)
router.delete('/me', auth, async (req, res, next) => {
  try {
    const [[u]] = await db.query('SELECT email FROM users WHERE id=?', [req.user.id]);
    await db.query('DELETE FROM users WHERE id=?', [req.user.id]);
    if (u) await db.query('DELETE FROM email_verifications WHERE email=?', [u.email]);
    return res.json({success: true, message: '회원 탈퇴가 완료되었습니다.'});
  } catch (e) { next(e); }
});

export default router;
