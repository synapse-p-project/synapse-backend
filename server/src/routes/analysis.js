import express from 'express';
import multer from 'multer';
import db from '../db.js';
import {auth} from '../auth.js';
import {analyzeText} from '../lib/analyzer.js';
const router=express.Router();
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:3*1024*1024}});
router.post('/',auth,upload.single('image'),async(req,res,next)=>{
  const text=typeof req.body?.text==='string'?req.body.text.trim():'';
  if(!text)return res.status(422).json({success:false,error:{code:'TEXT_REQUIRED',message:'현재 버전은 텍스트 분석만 지원합니다. 이미지 OCR은 아직 연결되지 않았습니다.'}});
  if(text.length>5000)return res.status(400).json({success:false,error:{code:'VALIDATION_ERROR',message:'텍스트는 5000자 이하여야 합니다.'}});
  const start=Date.now();
  try {
    const parsed=analyzeText(text);
    // Do NOT store raw conversation text or uploaded image in the admin log.
    const [saved]=await db.query(
      `INSERT INTO analysis_logs (user_id,event_type,target_type,result,status,processing_time_ms,
        analysis_version,extracted,approval_status)
       VALUES (?,'processing',?,?,?,?,?,?,NULL)`,
      [req.user.id,parsed.targetType,parsed.result,parsed.status,Date.now()-start,
        parsed.analysisVersion,JSON.stringify(parsed.extracted)]
    );
    return res.json({success:true,data:{analysisId:saved.insertId, ...parsed.clientResult},
      analysisId:saved.insertId,result:parsed.clientResult});
  }catch(e){next(e)}
});
export default router;
