// Rule-based MVP: no OCR or external LLM is performed in this release.
export const ANALYSIS_VERSION = 'rule-v1';
export function analyzeText(text) {
  const raw = String(text || '').trim();
  if (!raw) throw new Error('EMPTY_TEXT');
  const isTodo = /(과제|제출|마감|해야|할 일|숙제|보고서)/.test(raw);
  const dateMatch = raw.match(/(20\d\d)[년./-]\s*(\d{1,2})[월./-]\s*(\d{1,2})일?/);
  let date = null;
  if (dateMatch) {
    const candidate = `${dateMatch[1]}-${dateMatch[2].padStart(2,'0')}-${dateMatch[3].padStart(2,'0')}`;
    const [y,m,d] = candidate.split('-').map(Number);
    const actual = new Date(Date.UTC(y,m-1,d));
    if (actual.getUTCFullYear()===y && actual.getUTCMonth()+1===m && actual.getUTCDate()===d) date = candidate;
  }
  const koreanTime = raw.match(/(오전|오후|저녁)?\s*(\d{1,2})시(?:\s*(\d{1,2})분)?/);
  const clockTime = raw.match(/(?:^|\s)([01]?\d|2[0-3]):([0-5]\d)(?:\s|$)/);
  let time = null;
  if (koreanTime) {
    let h = Number(koreanTime[2]);
    if (h >= 1 && h <= 12) {
      if (koreanTime[1] === '오후' || koreanTime[1] === '저녁') h = h % 12 + 12;
      else if (koreanTime[1] === '오전') h = h % 12;
      time = `${String(h).padStart(2,'0')}:${String(Number(koreanTime[3]||0)).padStart(2,'0')}`;
    }
  } else if(clockTime) time = `${String(Number(clockTime[1])).padStart(2,'0')}:${clockTime[2]}`;
  const locMatch = raw.match(/(?:장소\s*[:：]\s*|@)([가-힣A-Za-z0-9 ]{2,30})/);
  const place = locMatch ? locMatch[1].trim() : null;
  const extracted = isTodo
    ? {title:'할 일 후보',dueDate:date,dueTime:time}
    : {title:'일정 후보',date,time,place};
  const needsReview = !date || !time;
  return {
    targetType: isTodo ? 'todo' : 'schedule',
    result: isTodo ? 'todo_candidate' : 'schedule_candidate',
    status: needsReview ? 'needs_review' : 'success',
    extracted,
    analysisVersion: ANALYSIS_VERSION,
    // These fields support the existing React Upload UI; missing information stays null.
    clientResult: {title:extracted.title,date,startTime:time,endTime:null,location:place,
      description:raw,confidence:null,needsReview}
  };
}
