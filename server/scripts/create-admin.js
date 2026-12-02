import 'dotenv/config';
import bcrypt from 'bcryptjs';
import db from '../src/db.js';
const username=(process.env.ADMIN_USERNAME||'').trim();
const password=process.env.ADMIN_PASSWORD||'';
if (!username || username.length>100 || password.length<12) {
  console.error('ADMIN_USERNAME and ADMIN_PASSWORD (12+ characters) are required in server/.env.');
  process.exitCode=1;
} else {
  try {
    const hash=await bcrypt.hash(password,12);
    await db.query(`INSERT INTO admin_accounts(username,password_hash) VALUES (?,?)
      ON DUPLICATE KEY UPDATE password_hash=VALUES(password_hash),is_active=1`,[username,hash]);
    console.log(`Admin account configured: ${username}. Remove ADMIN_PASSWORD from .env after use.`);
  }catch(e){console.error('Admin account setup failed:',e.code||e.message);process.exitCode=1}
}
await db.end();
