// 인증번호 메일 발송. MAIL_MODE=smtp(기본): SMTP_* 설정으로 발송 / MAIL_MODE=log: 보내지 않고 서버 로그에 출력(개발·테스트용)
import nodemailer from 'nodemailer';

const mode = (process.env.MAIL_MODE || 'smtp').toLowerCase();
let transport = null;

export function mailConfigured() {
  return mode === 'log' || Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

if (mode === 'log') {
  console.warn('MAIL_MODE=log: 인증 메일을 보내지 않고 인증번호를 서버 로그에 출력합니다. 실제 사용자 대상 운영에서는 쓰지 마세요.');
} else if (!mailConfigured()) {
  console.warn('SMTP_HOST/SMTP_USER/SMTP_PASS가 없어 인증 메일을 보낼 수 없습니다. 앱 회원가입·비밀번호 재설정이 실패합니다.');
}

function smtp() {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT || 587);
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,          // 465: SSL, 587: STARTTLS
      requireTLS: port !== 465,
      auth: {user: process.env.SMTP_USER, pass: process.env.SMTP_PASS},
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }
  return transport;
}

// 메일 종류별 제목과 안내 문장
const MAILS = {
  signup: {
    log: '회원가입 이메일 인증',
    subject: '[쓰윽] 회원가입 이메일 인증번호',
    body: '쓰윽 회원가입 이메일 인증 메일입니다. 위 인증번호를 앱에 입력하여 이메일 인증을 완료해 주세요.',
  },
  reset: {
    log: '비밀번호 재설정',
    subject: '[쓰윽] 비밀번호 재설정 인증번호',
    body: '쓰윽 비밀번호 재설정 메일입니다. 위 인증번호를 앱에 입력하여 비밀번호를 재설정해 주세요.',
  },
};

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) =>
  ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]);

/**
 * 인증번호 메일을 보냅니다. 실패하면 예외를 던집니다.
 * @param name 가입된 계정 이름(비밀번호 재설정). 가입 전에는 이름을 넣지 않습니다.
 */
export async function sendCodeMail(to, code, purpose, {name = null, ttlMinutes = 10} = {}) {
  const mail = MAILS[purpose];
  if (mode === 'log') {
    console.log(`[MAIL:log] ${mail.log} → ${to} 인증번호 ${code}`);
    return;
  }
  if (!mailConfigured()) throw new Error('MAIL_NOT_CONFIGURED');
  const greeting = name ? `${name} 님, 안녕하세요!` : '안녕하세요!';
  const expiry = `인증번호는 ${ttlMinutes}분 후에 만료됩니다. ${ttlMinutes}분 내로 입력해 주세요.`;
  const line = 'margin:0 0 6px;font-size:15px;line-height:1.6';
  await smtp().sendMail({
    from: process.env.MAIL_FROM || process.env.SMTP_USER,
    to,
    subject: mail.subject,
    // html을 열 수 없는 메일 앱에서 보이는 내용
    text: [`인증번호: ${code}`, '', greeting, mail.body, `중요: ${expiry}`].join('\n'),
    html: [
      `<div style="font-family:'Apple SD Gothic Neo','Malgun Gothic',sans-serif">`,
      `<p style="margin:0 0 14px;font-size:24px;line-height:1.4">인증번호: <b>${code}</b></p>`,
      `<p style="${line}">${escapeHtml(greeting)}</p>`,
      `<p style="${line}">${mail.body}</p>`,
      `<p style="${line}"><b>중요:</b> ${expiry}</p>`,
      '</div>',
    ].join('\n'),
  });
}
