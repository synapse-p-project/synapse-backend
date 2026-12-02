import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import db from '../db.js';
import {auth} from '../auth.js';
const router=express.Router();
const emailRe=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
router.post('/register',async(req,res,next)=>{
  try {
    const {email,password,nickname,name}=req.body||{};
    const displayName=String(nickname??name??'').trim();
    const normalized=String(email??'').trim().toLowerCase();
    if (!emailRe.test(normalized)||typeof password!=='string'||password.length<8||password.length>128||!displayName||displayName.length>100)
      return res.status(400).json({success:false,error:{code:'VALIDATION_ERROR',message:'이메일, 이름 및 8자 이상의 비밀번호를 확인해주세요.'}});
    const hash=await bcrypt.hash(password,12);
    try {
      const [result]=await db.query('INSERT INTO users (email,password_hash,name) VALUES (?,?,?)',[normalized,hash,displayName]);
      return res.status(201).json({success:true,data:{id:result.insertId,email:normalized,name:displayName},message:'회원가입이 완료되었습니다.'});
    }catch(err){
      if(err.code==='ER_DUP_ENTRY')return res.status(409).json({success:false,error:{code:'ALREADY_EXISTS',message:'이미 가입된 이메일입니다.'}});
      throw err;
    }
  }catch(e){next(e)}
});
router.post('/login',async(req,res,next)=>{
  try {
    const {email,password}=req.body||{};
    if(typeof email!=='string'||typeof password!=='string')
      return res.status(400).json({success:false,error:{code:'VALIDATION_ERROR',message:'이메일과 비밀번호를 입력해주세요.'}});
    const [rows]=await db.query('SELECT id,email,name,password_hash FROM users WHERE email=? LIMIT 1',[email.trim().toLowerCase()]);
    if(!rows.length||!(await bcrypt.compare(password,rows[0].password_hash)))
      return res.status(401).json({success:false,error:{code:'INVALID_CREDENTIALS',message:'이메일 또는 비밀번호가 틀렸습니다.'}});
    const u=rows[0];
    const token=jwt.sign({email:u.email},process.env.JWT_SECRET,{
      algorithm:'HS256',issuer:'ssweek',audience:'ssweek-user',subject:String(u.id),expiresIn:'7d'
    });
    const user={id:u.id,email:u.email,name:u.name,nickname:u.name,role:'USER'};
    return res.json({success:true,data:{token,user},token,user});
  }catch(e){next(e)}
});
router.get('/me',auth,async(req,res,next)=>{
  try {const [[user]]=await db.query('SELECT id,email,name FROM users WHERE id=?',[req.user.id]);
    if(!user)return res.status(404).json({success:false,error:{code:'NOT_FOUND',message:'사용자가 존재하지 않습니다.'}});
    return res.json({success:true,data:user});
  }catch(e){next(e)}
});
export default router;
