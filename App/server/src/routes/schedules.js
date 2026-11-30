import express from 'express';
import db from '../db.js';
import {auth} from '../auth.js';
import {toDbDateTime,dbDateToIso} from '../lib/dates.js';
const router=express.Router();
router.use(auth);
function serialize(row){
  const startAt=dbDateToIso(row.start_at),endAt=dbDateToIso(row.end_at);
  return {id:row.id,title:row.title,startAt,endAt,location:row.location,
    description:row.notes, date:startAt?.slice(0,10)??null,
    startTime:startAt?.slice(11,16)??null,endTime:endAt?.slice(11,16)??null};
}
const failure=(res,message)=>res.status(400).json({success:false,error:{code:'VALIDATION_ERROR',message}});
router.get('/',async(req,res,next)=>{
  try {
    const [rows]=await db.query('SELECT id,title,start_at,end_at,location,notes FROM events WHERE user_id=? ORDER BY start_at ASC',[req.user.id]);
    const events=rows.map(serialize);
    return res.json({success:true,data:events,schedules:events});
  }catch(e){next(e)}
});
router.post('/',async(req,res,next)=>{
  try {
    const b=req.body||{};
    const title=typeof b.title==='string'?b.title.trim():'';
    const startAt=toDbDateTime(b.startAt,b.date,b.startTime);
    const endAt=toDbDateTime(b.endAt,b.date,b.endTime);
    if(!title||title.length>255||!startAt||!endAt||startAt>=endAt)
      return failure(res,'제목, 시작·종료 시간 및 날짜를 확인해주세요.');
    const location=typeof b.location==='string'?(b.location.trim().slice(0,255)||null):null;
    const description=typeof b.description==='string'?b.description.slice(0,5000):null;
    const [created]=await db.query(`INSERT INTO events
      (user_id,title,start_at,end_at,location,notes) VALUES (?,?,?,?,?,?)`,
      [req.user.id,title,startAt,endAt,location,description]);
    const [[row]]=await db.query('SELECT id,title,start_at,end_at,location,notes FROM events WHERE id=? AND user_id=?',[created.insertId,req.user.id]);
    return res.status(201).json({success:true,data:serialize(row),id:row.id,message:'일정이 등록되었습니다.'});
  }catch(e){next(e)}
});
router.get('/:id',async(req,res,next)=>{
  try {const [[row]]=await db.query('SELECT id,title,start_at,end_at,location,notes FROM events WHERE id=? AND user_id=?',[req.params.id,req.user.id]);
    if(!row)return res.status(404).json({success:false,error:{code:'NOT_FOUND',message:'일정을 찾을 수 없습니다.'}});
    return res.json({success:true,data:serialize(row)});
  }catch(e){next(e)}
});
router.patch('/:id',async(req,res,next)=>{
  try {
    const [[before]]=await db.query('SELECT id,title,start_at,end_at,location,notes FROM events WHERE id=? AND user_id=?',[req.params.id,req.user.id]);
    if(!before)return res.status(404).json({success:false,error:{code:'NOT_FOUND',message:'일정을 찾을 수 없습니다.'}});
    const b=req.body||{};
    const title=b.title!==undefined ? (typeof b.title==='string'?b.title.trim():'') : before.title;
    const startAt=b.startAt!==undefined||b.date!==undefined||b.startTime!==undefined
      ? toDbDateTime(b.startAt,b.date??String(before.start_at).slice(0,10),b.startTime??String(before.start_at).slice(11,19)) : String(before.start_at);
    const endAt=b.endAt!==undefined||b.date!==undefined||b.endTime!==undefined
      ? toDbDateTime(b.endAt,b.date??String(before.end_at).slice(0,10),b.endTime??String(before.end_at).slice(11,19)) : String(before.end_at);
    if(!title||title.length>255||!startAt||!endAt||startAt>=endAt)return failure(res,'일정 제목 또는 시간이 올바르지 않습니다.');
    const location=b.location!==undefined?(b.location===null?null:String(b.location).slice(0,255)):before.location;
    const notes=b.description!==undefined?(b.description===null?null:String(b.description).slice(0,5000)):before.notes;
    await db.query('UPDATE events SET title=?,start_at=?,end_at=?,location=?,notes=? WHERE id=? AND user_id=?',[title,startAt,endAt,location,notes,req.params.id,req.user.id]);
    const [[row]]=await db.query('SELECT id,title,start_at,end_at,location,notes FROM events WHERE id=? AND user_id=?',[req.params.id,req.user.id]);
    return res.json({success:true,data:serialize(row)});
  }catch(e){next(e)}
});
router.delete('/:id',async(req,res,next)=>{
  try {const [r]=await db.query('DELETE FROM events WHERE id=? AND user_id=?',[req.params.id,req.user.id]);
    if(!r.affectedRows)return res.status(404).json({success:false,error:{code:'NOT_FOUND',message:'일정을 찾을 수 없습니다.'}});
    return res.json({success:true,message:'일정이 삭제되었습니다.'});
  }catch(e){next(e)}
});
export default router;
