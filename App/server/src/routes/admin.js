import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import {randomUUID} from 'node:crypto';
import db from '../db.js';
import {adminOnly} from '../auth.js';
import {dbDateToIso} from '../lib/dates.js';
const router=express.Router();
// A small local-development throttle. Deploy behind a centralized rate limiter in production.
const attempts=new Map();
const WINDOW=10*60*1000;
const invalid=(res,message)=>res.status(400).json({success:false,error:{code:'VALIDATION_ERROR',message}});
const badLogin=(res)=>res.status(401).json({success:false,error:{code:'INVALID_CREDENTIALS',message:'관리자 계정 또는 비밀번호가 올바르지 않습니다.'}});
function iso(row){return dbDateToIso(row)}
function logId(id){return `LOG-${String(id).padStart(6,'0')}`}
function safeExtracted(raw){
  if(!raw)return null;
  let obj;
  try{obj=typeof raw==='string'?JSON.parse(raw):raw}catch{return null}
  if(typeof obj!=='object'||Array.isArray(obj))return null;
  const allowed=['title','date','time','place','dueDate','dueTime'];
  return Object.fromEntries(allowed.filter(k=>obj[k]!==undefined).map(k=>[k,obj[k]]));
}
function toLog(row){
  return {
    logId:logId(row.id),createdAt:iso(row.created_at),eventType:row.event_type,
    targetType:row.target_type,result:row.result,status:row.status,
    processingTimeMs:row.processing_time_ms,analysisVersion:row.analysis_version,
    candidateId:row.candidate_id,requestId:row.request_id,
    userRef:row.user_id==null?null:`USER-${row.user_id}`,
    extracted:safeExtracted(row.extracted),approvalStatus:row.approval_status,
    errorCode:row.error_code,errorMessage:row.error_message
  };
}

router.post('/auth/login',async(req,res,next)=>{
  try{
    const {username,password}=req.body||{};
    if(typeof username!=='string'||typeof password!=='string'||!username.trim()||!password)return invalid(res,'아이디와 비밀번호를 입력해주세요.');
    const key=`${req.ip}:${username.trim().toLowerCase()}`;
    const prior=attempts.get(key);
    if(prior && prior.count>=5 && Date.now()-prior.start<WINDOW)
      return res.status(429).json({success:false,error:{code:'TOO_MANY_ATTEMPTS',message:'로그인 시도가 너무 많습니다. 잠시 후 다시 시도해주세요.'}});
    const [rows]=await db.query('SELECT id,username,password_hash,is_active FROM admin_accounts WHERE username=? LIMIT 1',[username.trim()]);
    const valid=rows.length&&rows[0].is_active&&await bcrypt.compare(password,rows[0].password_hash);
    if(!valid){
      const active=prior && Date.now()-prior.start<WINDOW ? prior:{count:0,start:Date.now()};
      attempts.set(key,{count:active.count+1,start:active.start});return badLogin(res);
    }
    attempts.delete(key);
    const sessionId=randomUUID();
    const token=jwt.sign({role:'admin'},process.env.JWT_SECRET,{
      algorithm:'HS256',issuer:'ssweek',audience:'ssweek-admin',subject:String(rows[0].id),
      jwtid:sessionId,expiresIn:'8h'
    });
    await db.query(`INSERT INTO admin_sessions(id,admin_id,expires_at)
      VALUES (?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 8 HOUR))`,[sessionId,rows[0].id]);
    const admin={id:rows[0].id,username:rows[0].username,role:'admin'};
    return res.json({success:true,data:{token,admin},token,admin});
  }catch(e){next(e)}
});
router.use(adminOnly);
router.post('/auth/logout',async(req,res,next)=>{
  try{await db.query('UPDATE admin_sessions SET revoked_at=UTC_TIMESTAMP() WHERE id=? AND admin_id=?',[req.admin.sessionId,req.admin.id]);
    return res.json({success:true});
  }catch(e){next(e)}
});
router.get('/auth/me',(req,res)=>res.json({success:true,data:{id:req.admin.id,username:req.admin.username,role:'admin'},
  id:req.admin.id,username:req.admin.username,role:'admin'}));
router.get('/logs',async(req,res,next)=>{
  try{
    const q=req.query;
    const page=Number(q.page??1),size=Number(q.size??20);
    if(!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(size)||size<1||size>100)return invalid(res,'page는 1 이상, size는 1~100이어야 합니다.');
    const where=[],args=[];
    const filters={status:['success','failure','needs_review'],eventType:['processing','error'],targetType:['schedule','todo']};
    for(const [key,permitted] of Object.entries(filters)){
      if(q[key]!==undefined){
        if(!permitted.includes(q[key]))return invalid(res,`${key} 값이 올바르지 않습니다.`);
        const col=key==='eventType'?'event_type':key==='targetType'?'target_type':'status';
        where.push(`${col}=?`);args.push(q[key]);
      }
    }
    if(q.result!==undefined){if(typeof q.result!=='string'||!/^[a-z_]{1,60}$/.test(q.result))return invalid(res,'result 값이 올바르지 않습니다.');
      where.push('result=?');args.push(q.result)}
    if(q.logId!==undefined){
      const m=String(q.logId).match(/^(?:LOG-)?0*(\d+)$/i);
      if(!m)return invalid(res,'logId 형식이 올바르지 않습니다.');
      where.push('id=?');args.push(Number(m[1]));
    }
    for(const [key,op] of [['startDate','>='],['endDate','<=']]){
      if(q[key]!==undefined){
        if(!/^\d{4}-\d{2}-\d{2}$/.test(String(q[key])))return invalid(res,`${key}는 YYYY-MM-DD여야 합니다.`);
        where.push(`created_at ${op} ?`);args.push(`${q[key]} ${key==='startDate'?'00:00:00':'23:59:59'}`);
      }
    }
    const condition=where.length?' WHERE '+where.join(' AND '):'';
    const [[count]]=await db.query('SELECT COUNT(*) AS total FROM analysis_logs'+condition,args);
    const offset=(page-1)*size;
    const [rows]=await db.query(`SELECT id,user_id,request_id,candidate_id,event_type,target_type,result,status,
      processing_time_ms,analysis_version,extracted,approval_status,error_code,error_message,created_at
      FROM analysis_logs${condition} ORDER BY id DESC LIMIT ? OFFSET ?`,[...args,size,offset]);
    return res.json({total:count.total,page,size,logs:rows.map(toLog)});
  }catch(e){next(e)}
});
router.get('/logs/:id',async(req,res,next)=>{
  try {
    const match=String(req.params.id).match(/^(?:LOG-)?0*(\d+)$/i);
    if(!match)return invalid(res,'로그 ID 형식이 올바르지 않습니다.');
    const [rows]=await db.query(`SELECT id,user_id,request_id,candidate_id,event_type,target_type,result,status,
      processing_time_ms,analysis_version,extracted,approval_status,error_code,error_message,created_at
      FROM analysis_logs WHERE id=? LIMIT 1`,[Number(match[1])]);
    if(!rows.length)return res.status(404).json({success:false,error:{code:'NOT_FOUND',message:'로그를 찾을 수 없습니다.'}});
    return res.json(toLog(rows[0]));
  }catch(e){next(e)}
});
router.get('/analysis/active',async(req,res,next)=>{
  try {
    const [rows]=await db.query("SELECT name,analysis_type,version,status,description,applied_at,updated_at FROM analysis_configs WHERE status='active' ORDER BY id DESC LIMIT 1");
    if(!rows.length)return res.status(404).json({success:false,error:{code:'NOT_FOUND',message:'현재 적용된 분석 설정이 없습니다.'}});
    const item=rows[0];
    return res.json({name:item.name,analysisType:item.analysis_type,version:item.version,
      status:item.status,description:item.description,appliedAt:iso(item.applied_at),updatedAt:iso(item.updated_at)});
  }catch(e){next(e)}
});
router.get('/rules',async(req,res,next)=>{
  try {
    const [rows]=await db.query('SELECT rule_id,name,category,target_type,enabled,version FROM analysis_rules ORDER BY rule_id');
    return res.json({rules:rows.map(r=>({ruleId:r.rule_id,name:r.name,category:r.category,targetType:r.target_type,enabled:!!r.enabled,version:r.version}))});
  }catch(e){next(e)}
});
router.get('/rules/:id',async(req,res,next)=>{
  try {
    const [rows]=await db.query('SELECT rule_id,name,category,target_type,keywords,enabled,version FROM analysis_rules WHERE rule_id=?',[req.params.id]);
    if(!rows.length)return res.status(404).json({success:false,error:{code:'NOT_FOUND',message:'등록된 규칙 정보가 없습니다.'}});
    const r=rows[0];return res.json({ruleId:r.rule_id,name:r.name,category:r.category,targetType:r.target_type,
      keywords:r.keywords? (typeof r.keywords==='string'?JSON.parse(r.keywords):r.keywords):[],enabled:!!r.enabled,version:r.version});
  }catch(e){next(e)}
});
router.get('/analysis/evaluation',(req,res)=>res.json({
  evaluationStatus:'not_measured',modelVersion:null,evaluatedAt:null,datasetName:null,sampleCount:null,
  metrics:{macroF1:null,scheduleF1:null,todoF1:null,extractionAccuracy:null,todoExtractionAccuracy:null}
}));
// Legacy React admin summary, now grounded in existing tables. Always admin-token protected.
router.get('/dashboard',async(req,res,next)=>{
  try {
    const [[u]]=await db.query('SELECT COUNT(*) AS count FROM users');
    const [[e]]=await db.query('SELECT COUNT(*) AS count FROM events');
    const [[a]]=await db.query('SELECT COUNT(*) AS count FROM analysis_logs');
    const [[errors]]=await db.query("SELECT COUNT(*) AS count FROM analysis_logs WHERE status='failure'");
    return res.json({users:u.count,schedules:e.count,analyses:a.count,errors:errors.count});
  }catch(e){next(e)}
});
export default router;
