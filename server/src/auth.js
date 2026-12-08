import jwt from 'jsonwebtoken';
import db from './db.js';

export async function auth(req,res,next) {
  const match = /^Bearer (\S+)$/.exec(req.headers.authorization || '');
  if (!match) return res.status(401).json({success:false,error:{code:'UNAUTHORIZED',message:'로그인이 필요합니다.'}});
  let payload;
  try {
    // A normal user's token cannot be used for admin endpoints, and vice versa.
    payload = jwt.verify(match[1], process.env.JWT_SECRET, {
      issuer:'ssweek', audience:'ssweek-user', algorithms:['HS256']
    });
  } catch {
    return res.status(401).json({success:false,error:{code:'UNAUTHORIZED',message:'유효하지 않거나 만료된 토큰입니다.'}});
  }
  const id = Number(payload.sub);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(401).json({success:false,error:{code:'UNAUTHORIZED',message:'유효하지 않거나 만료된 토큰입니다.'}});
  }
  try {
    // 탈퇴했거나 비밀번호를 바꾼(token_version 증가) 계정의 예전 토큰은 거절
    const [rows] = await db.query('SELECT token_version FROM users WHERE id=? LIMIT 1', [id]);
    if (!rows.length || Number(rows[0].token_version ?? 0) !== Number(payload.ver ?? 0)) {
      return res.status(401).json({success:false,error:{code:'UNAUTHORIZED',message:'로그인이 만료되었습니다. 다시 로그인해주세요.'}});
    }
    req.user = {id, email:payload.email};
    next();
  } catch (error) {
    next(error);
  }
}

export async function adminOnly(req,res,next) {
  const match = /^Bearer (\S+)$/.exec(req.headers.authorization || '');
  if (!match) return res.status(401).json({success:false,error:{code:'UNAUTHORIZED',message:'관리자 로그인이 필요합니다.'}});
  try {
    const payload=jwt.verify(match[1],process.env.JWT_SECRET,{
      issuer:'ssweek',audience:'ssweek-admin',algorithms:['HS256']
    });
    if (payload.role!=='admin' || !payload.jti) return res.status(403).json({success:false,error:{code:'FORBIDDEN',message:'관리자 권한이 없습니다.'}});
    const [rows] = await db.query(
      `SELECT a.id, a.username FROM admin_accounts a
       JOIN admin_sessions s ON s.admin_id=a.id
       WHERE a.id=? AND a.is_active=1 AND s.id=? AND s.revoked_at IS NULL
         AND s.expires_at>UTC_TIMESTAMP() LIMIT 1`,
      [Number(payload.sub),payload.jti]
    );
    if (!rows.length) return res.status(401).json({success:false,error:{code:'UNAUTHORIZED',message:'관리자 세션이 만료되었습니다.'}});
    req.admin={id:rows[0].id,username:rows[0].username,sessionId:payload.jti};
    next();
  } catch (error) {
    if (error.name==='JsonWebTokenError'||error.name==='TokenExpiredError'||error.name==='NotBeforeError') {
      return res.status(401).json({success:false,error:{code:'UNAUTHORIZED',message:'인증 토큰이 유효하지 않습니다.'}});
    }
    next(error);
  }
}
