import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/services/evaluation.js';
import { buildRecommendations } from '../src/services/recommendations.js';

const qs = [
  { _id: 'a', questionText: 'A', options: ['1', '2', '3', '4'], correctAnswer: 0, marks: 2, topic: 'Arrays' },
  { _id: 'b', questionText: 'B', options: ['1', '2', '3', '4'], correctAnswer: 1, marks: 1, topic: 'Arrays' },
  { _id: 'c', questionText: 'C', options: ['1', '2', '3', '4'], correctAnswer: 2, marks: 1, topic: 'Trees' },
  { _id: 'd', questionText: 'D', options: ['1', '2', '3', '4'], correctAnswer: 3, marks: 1, topic: 'Trees' },
];
const times = { startedAt: '2026-01-01T10:00:00Z', submittedAt: '2026-01-01T10:04:30Z', durationMinutes: 10 };

test('scores only actual submitted answers', () => {
  const r = evaluate(qs, { a: { selected: 0 }, b: { selected: 3 }, c: { selected: 2 } }, times);
  assert.equal(r.correctCount, 2);
  assert.equal(r.incorrectCount, 1);
  assert.equal(r.unansweredCount, 1);
  assert.equal(r.score, 3);
  assert.equal(r.totalMarks, 5);
  assert.equal(r.percentage, 60);
  assert.equal(r.accuracy, 66.67);
  assert.equal(r.timeTaken, 270);
  assert.equal(r.timeRemaining, 330);
});

test('topic breakdown flags topics below 70% as weak', () => {
  const r = evaluate(qs, { a: { selected: 0 }, b: { selected: 1 }, c: { selected: 0 } }, times);
  const arrays = r.topicPerformance.find((t) => t.topic === 'Arrays');
  const trees = r.topicPerformance.find((t) => t.topic === 'Trees');
  assert.equal(arrays.scorePercent, 100);
  assert.equal(arrays.isWeak, false);
  assert.equal(trees.scorePercent, 0);
  assert.equal(trees.isWeak, true);
});

test('empty submission gives zero without dividing by zero', () => {
  const r = evaluate(qs, {}, times);
  assert.equal(r.score, 0);
  assert.equal(r.accuracy, 0);
  assert.equal(r.unansweredCount, 4);
});

test('invalid option indexes are treated as unanswered and time is capped at duration', () => {
  const r = evaluate(qs, { a: { selected: 7 }, b: { selected: '1' } }, { ...times, submittedAt: '2026-01-01T11:00:00Z' });
  assert.equal(r.unansweredCount, 4);
  assert.equal(r.timeTaken, 600);
  assert.equal(r.timeRemaining, 0);
});

test('recommendations come from actual weak topics', () => {
  const r = evaluate(qs, { a: { selected: 0 }, b: { selected: 1 } }, times);
  const recs = buildRecommendations({ topicStats: r.topicPerformance, attempts: [r], totalViolations: 2 });
  assert.ok(recs.some((x) => x.topic === 'Trees'));
  assert.ok(!recs.some((x) => x.topic === 'Arrays'));
  assert.ok(recs.some((x) => x.type === 'integrity'));
  assert.ok(recs.some((x) => x.title.includes('time management')));
});
