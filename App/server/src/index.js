import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import authRoutes from './routes/auth.js';
import scheduleRoutes from './routes/schedules.js';
import analysisRoutes from './routes/analysis.js';
import adminRoutes from './routes/admin.js';
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.startsWith('REPLACE_') || process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be a unique random secret of at least 32 characters.');
}
const app=express();
const allowed=(process.env.FRONTEND_ORIGINS||'http://localhost:5173').split(',').map(x=>x.trim());
app.use(cors({origin(origin,cb){if(!origin||allowed.includes(origin))return cb(null,true);cb(new Error('CORS_ORIGIN_DENIED'))}}));
app.use(express.json({limit:'1mb'}));
const dirname=path.dirname(fileURLToPath(import.meta.url));
app.use('/admin-web',express.static(path.resolve(dirname,'../../admin-web'),{index:'index.html'}));
const health=(req,res)=>res.json({success:true,message:'SSWEEK API 정상 작동'});
app.get('/api/health',health);
app.get('/api/v1/health',health);
// Unified versioned routes
app.use('/api/v1/auth',authRoutes);
app.use('/api/v1/events',scheduleRoutes);
app.use('/api/v1/analysis',analysisRoutes);
app.use('/api/v1/admin',adminRoutes);
// Backward-compatible paths for the original ai-schedule React client
app.use('/api/auth',authRoutes);
app.use('/api/schedules',scheduleRoutes);
app.use('/api/analysis',analysisRoutes);
app.use('/api/admin',adminRoutes);
app.use((err,req,res,next)=>{
  console.error('[API error]',err.code || err.name,err.message);
  if(err.code==='LIMIT_FILE_SIZE')return res.status(413).json({success:false,error:{code:'PAYLOAD_TOO_LARGE',message:'업로드 파일이 너무 큽니다.'}});
  if(err.message==='CORS_ORIGIN_DENIED')return res.status(403).json({success:false,error:{code:'CORS_DENIED',message:'허용되지 않은 출처입니다.'}});
  return res.status(500).json({success:false,error:{code:'INTERNAL_ERROR',message:'서버 요청 처리에 실패했습니다.'}});
});
const port=Number(process.env.PORT||4000);
if(process.env.NODE_ENV!=='test')app.listen(port,()=>console.log(`Server running: http://localhost:${port}`));
export default app;
