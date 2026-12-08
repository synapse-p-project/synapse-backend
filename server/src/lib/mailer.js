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

const PURPOSE_TEXT = {signup: '회원가입 이메일 인증', reset: '비밀번호 재설정'};

/** 인증번호 메일을 보냅니다. 실패하면 예외를 던집니다. */
export async function sendCodeMail(to, code, purpose) {
  const what = PURPOSE_TEXT[purpose];
  if (mode === 'log') {
    console.log(`[MAIL:log] ${what} → ${to} 인증번호 ${code}`);
    return;
  }
  if (!mailConfigured()) throw new Error('MAIL_NOT_CONFIGURED');
  const from = process.env.MAIL_FROM || process.env.SMTP_USER;
  await smtp().sendMail({
    from,
    to,
    subject: `[쓰윽] ${what} 인증번호`,
    text: [
      `쓰윽 ${what} 인증번호입니다.`,
      '',
      `인증번호: ${code}`,
      '',
      '앱 화면에 위 6자리 번호를 입력해 주세요. 번호는 10분 동안만 사용할 수 있습니다.',
      '본인이 요청하지 않았다면 이 메일을 무시해 주세요.',
    ].join('\n'),
  });
}
