import test from 'node:test';
import assert from 'node:assert/strict';
import {validDate,legacyDateTime,isoToSeoulDb,dbDateToIso} from '../src/lib/dates.js';
import {analyzeText} from '../src/lib/analyzer.js';
test('calendar date validation and end points',()=>{
 assert.equal(validDate('2026-02-30'),false);
 assert.equal(validDate('2026-11-25'),true);
 assert.equal(legacyDateTime('2026-11-25','14:00'),'2026-11-25 14:00:00');
 assert.equal(legacyDateTime('2026-11-25','25:00'),null);
 assert.equal(isoToSeoulDb('2026-11-25T05:00:00Z'),'2026-11-25 14:00:00');
 assert.equal(dbDateToIso('2026-11-25 14:00:00'),'2026-11-25T14:00:00+09:00');
});
test('rule based parser never guesses a default date',()=>{
 const result=analyzeText('내일 친구랑 만나자');
 assert.equal(result.extracted.date,null);
 assert.equal(result.status,'needs_review');
});
test('detect explicit appointment and simple todo',()=>{
 const event=analyzeText('2026년 11월 25일 오후 2시에 회의');
 assert.equal(event.extracted.date,'2026-11-25');
 assert.equal(event.extracted.time,'14:00');
 assert.equal(event.targetType,'schedule');
 const todo=analyzeText('2026-11-30 18:00까지 과제 제출');
 assert.equal(todo.targetType,'todo');
 assert.equal(todo.extracted.dueDate,'2026-11-30');
});
