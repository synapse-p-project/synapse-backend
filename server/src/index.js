import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import authRoutes from './routes/auth.js';
import scheduleRoutes from './routes/schedules.js';
import analysisRoutes from './routes/analysis.js';
import adminRoutes from './routes/admin.js';
import aiRoutes from './routes/ai.js';
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.startsWith('REPLACE_') || process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be a unique random secret of at least 32 characters.');
}
if (!process.env.APP_API_KEY || process.env.APP_API_KEY.length < 16) {
  console.warn('APP_API_KEY가 없거나 16자 미만이라 앱의 /api/v1/ai 요청은 모두 401로 거절됩니다.');
}
const app=express();
// Nginx(같은 서버)가 넘겨준 X-Forwarded-For로 실제 접속 IP를 사용 (로그인·인증번호 시도 제한용)
app.set('trust proxy','loopback');
const allowed=(process.env.FRONTEND_ORIGINS||'http://localhost:5173').split(',').map(x=>x.trim());
// Android 앱은 Origin 헤더를 보내지 않으므로 !origin 조건으로 통과합니다.
app.use(cors({origin(origin,cb){if(!origin||allowed.includes(origin))return cb(null,true);cb(new Error('CORS_ORIGIN_DENIED'))}}));
app.use(express.json({limit:'1mb'}));
// 관리자 웹(synapse-admin-web)은 같은 EC2의 Nginx가 /admin/ 경로로 제공합니다.
const health=(req,res)=>res.json({success:true,message:'SSWEEK API 정상 작동'});
app.get('/api/health',health);
app.get('/api/v1/health',health);
// Unified versioned routes
app.use('/api/v1/auth',authRoutes);
app.use('/api/v1/events',scheduleRoutes);
app.use('/api/v1/analysis',analysisRoutes);
app.use('/api/v1/admin',adminRoutes);
app.use('/api/v1/ai',aiRoutes); // Synapse 앱: 분석 기록·후보 처리 결과(에러 로그)
// Backward-compatible paths for the original ai-schedule React client
app.use('/api/auth',authRoutes);
app.use('/api/schedules',scheduleRoutes);
app.use('/api/analysis',analysisRoutes);
app.use('/api/admin',adminRoutes);
app.use((err,req,res,next)=>{
  console.error('[API error]',err.code || err.name,err.message);
  if(err.type==='entity.parse.failed')return res.status(400).json({success:false,error:{code:'INVALID_JSON',message:'JSON 형식이 올바르지 않습니다.'}});
  if(err.code==='LIMIT_FILE_SIZE')return res.status(413).json({success:false,error:{code:'PAYLOAD_TOO_LARGE',message:'업로드 파일이 너무 큽니다.'}});
  if(err.message==='CORS_ORIGIN_DENIED')return res.status(403).json({success:false,error:{code:'CORS_DENIED',message:'허용되지 않은 출처입니다.'}});
  return res.status(500).json({success:false,error:{code:'INTERNAL_ERROR',message:'서버 요청 처리에 실패했습니다.'}});
});
const port=Number(process.env.PORT||4000);
// 에뮬레이터의 10.0.2.2:4000 = 이 PC의 localhost:4000
if(process.env.NODE_ENV!=='test')app.listen(port,()=>console.log(`Server running: http://localhost:${port}`));
export default app;
