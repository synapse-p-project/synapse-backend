import test from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
process.env.NODE_ENV='test';
process.env.JWT_SECRET='test-only-secret-not-for-deployment-minimum-32-bytes';
const {default:app}=await import('../src/index.js');
const {default:db}=await import('../src/db.js');

test('user and admin APIs coexist with separate access control (mock database)',async()=>{
 const oldQuery=db.query;
 const hash=await bcrypt.hash('GoodTestPassword123!',4);
 let session=null,revoked=false;
 db.query=async(query,params=[])=>{
   if(query.includes('FROM admin_accounts WHERE username='))return [[{id:7,username:'staff',password_hash:hash,is_active:1}]];
   if(query.includes('INSERT INTO admin_sessions')){session=params[0];return [{affectedRows:1}]}
   if(query.includes('FROM admin_accounts a')&&query.includes('JOIN admin_sessions'))
     return [session===params[1]&&!revoked?[{id:7,username:'staff'}]:[]];
   if(query.includes('UPDATE admin_sessions SET revoked_at')){revoked=true;return [{affectedRows:1}]}
   if(query.includes('FROM analysis_configs'))return [[{name:'기본 일정·할 일 텍스트 분석',analysis_type:'rule_based',version:'rule-v1',status:'active',description:'규칙 기반',applied_at:'2026-11-24 11:00:00',updated_at:'2026-11-24 11:00:00'}]];
   if(query.includes('FROM analysis_rules'))return [[]];
   if(query.includes('COUNT(*) AS total FROM analysis_logs'))return [[{total:1}]];
   if(query.includes('FROM analysis_logs'))return [[{id:1,user_id:3,event_type:'processing',target_type:'schedule',result:'schedule_candidate',status:'success',processing_time_ms:2,analysis_version:'rule-v1',extracted:JSON.stringify({title:'회의',date:'2026-11-25',time:'14:00'}),created_at:'2026-11-24 11:00:00'}]];
   if(query.includes('SELECT token_version FROM users WHERE id='))return [[{token_version:0}]];
   if(query.includes('FROM users WHERE email='))return [[{id:3,email:'user@test.invalid',name:'사용자',password_hash:hash}]];
   if(query.includes('FROM events WHERE user_id='))return [[]];
   throw new Error('Unexpected SQL in API test: '+query);
 };
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 const root=`http://127.0.0.1:${server.address().port}`;
 const post=(path,body,token)=>fetch(root+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify(body)});
 const get=(path,token)=>fetch(root+path,{headers:token?{Authorization:`Bearer ${token}`}:{}});
 try{
   assert.equal((await get('/api/v1/health')).status,200);
   assert.equal((await get('/api/v1/admin/logs')).status,401);
   const login=await post('/api/v1/admin/auth/login',{username:'staff',password:'GoodTestPassword123!'});
   assert.equal(login.status,200);
   const adminToken=(await login.json()).token;
   assert.equal((await get('/api/v1/auth/me',adminToken)).status,401,'admin token must not access normal user APIs');
   const logsRes=await get('/api/v1/admin/logs?targetType=schedule&page=1&size=20',adminToken);
   assert.equal(logsRes.status,200);
   const logs=await logsRes.json();
   assert.equal(logs.logs[0].logId,'LOG-000001');
   assert.equal(logs.logs[0].extracted.time,'14:00');
   assert.equal((await get('/api/v1/admin/analysis/active',adminToken)).status,200);
   const evalRes=await get('/api/v1/admin/analysis/evaluation',adminToken);
   assert.equal((await evalRes.json()).metrics.scheduleF1,null);
   const ordinaryLogin=await post('/api/v1/auth/login',{email:'user@test.invalid',password:'GoodTestPassword123!'});
   assert.equal(ordinaryLogin.status,200);
   const userToken=(await ordinaryLogin.json()).token;
   assert.equal((await get('/api/v1/admin/logs',userToken)).status,401);
   assert.equal((await get('/api/v1/events',userToken)).status,200);
   assert.equal((await post('/api/v1/admin/auth/logout',{},adminToken)).status,200);
   assert.equal((await get('/api/v1/admin/logs',adminToken)).status,401);
 }finally{await new Promise(resolve=>server.close(resolve));db.query=oldQuery}
});

test('sign-up requires a server-issued email verification token (mock database)',async()=>{
 const oldQuery=db.query;
 db.query=async(query)=>{throw new Error('Unexpected SQL in sign-up test: '+query)};
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 const root=`http://127.0.0.1:${server.address().port}/api/v1/auth`;
 const post=(path,body)=>fetch(root+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 try{
   const body={email:'new@test.invalid',password:'GoodPass123',name:'새 사용자'};
   assert.equal((await post('/register',body)).status,403,'register without verification token');
   assert.equal((await post('/register',{...body,verificationToken:'forged'})).status,403);
   assert.equal((await post('/register',{...body,password:'short1'})).status,400,'weak password');
   assert.equal((await post('/register',{...body,password:'onlyletters'})).status,400,'password needs a digit');
   assert.equal((await post('/email/verify',{email:'new@test.invalid',code:'12ab56'})).status,400,'code must be 6 digits');
   assert.equal((await post('/email/code',{email:'new@test.invalid',purpose:'other'})).status,400);
   assert.equal((await post('/password/reset',{email:'new@test.invalid',code:'123456',newPassword:'nope'})).status,400);
 }finally{await new Promise(resolve=>server.close(resolve));db.query=oldQuery}
});

test('a login token stops working after the password version changes (mock database)',async()=>{
 const oldQuery=db.query;
 const hash=await bcrypt.hash('GoodTestPassword123',4);
 let version=0;
 db.query=async(query)=>{
   if(query.includes('FROM users WHERE email='))return [[{id:5,email:'u@test.invalid',name:'U',password_hash:hash,token_version:version}]];
   if(query.includes('SELECT token_version FROM users WHERE id='))return [[{token_version:version}]];
   if(query.includes('SELECT id,email,name FROM users WHERE id='))return [[{id:5,email:'u@test.invalid',name:'U'}]];
   throw new Error('Unexpected SQL in token test: '+query);
 };
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 const root=`http://127.0.0.1:${server.address().port}/api/v1/auth`;
 try{
   const login=await fetch(root+'/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'u@test.invalid',password:'GoodTestPassword123'})});
   const token=(await login.json()).token;
   const me=()=>fetch(root+'/me',{headers:{Authorization:`Bearer ${token}`}});
   assert.equal((await me()).status,200);
   version=1;
   assert.equal((await me()).status,401,'old token rejected after password change');
 }finally{await new Promise(resolve=>server.close(resolve));db.query=oldQuery}
});
