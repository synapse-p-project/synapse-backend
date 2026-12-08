import 'dotenv/config';
import db from '../src/db.js';
const expected={
 users:['id','email','password_hash','name','email_verified_at','token_version'],
 email_verifications:['id','email','purpose','code_hash','attempts','expires_at','consumed_at'],
 events:['id','user_id','title','start_at','end_at','location','notes'],
 admin_accounts:['id','username','password_hash','is_active'],
 admin_sessions:['id','admin_id','expires_at','revoked_at'],
 analysis_logs:['id','event_type','target_type','result','status','extracted','created_at'],
 analysis_configs:['id','name','analysis_type','version','status'],
 analysis_rules:['rule_id','name','enabled','version']
};
let invalid=false;
try {
  for(const [table,cols] of Object.entries(expected)){
    try{
      const [rows]=await db.query(`SHOW COLUMNS FROM \`${table}\``);
      const available=new Set(rows.map(r=>r.Field));
      const missing=cols.filter(col=>!available.has(col));
      if(missing.length){invalid=true;console.error(`FAIL ${table}: missing columns ${missing.join(', ')}`)}
      else console.log(`OK ${table}`);
    }catch(e){invalid=true;console.error(`FAIL ${table}: ${e.code||e.message}`)}
  }
}catch(e){invalid=true;console.error('DB connection failed:',e.code||e.message)}
finally {await db.end()}
if(invalid)process.exitCode=1;
