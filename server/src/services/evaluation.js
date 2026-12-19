// Deterministic evaluation (SRS FR-08). Uses only submitted MCQ answers and stored
// code-execution results; AI is never involved in scoring.
//
// MCQ:    full marks for the correct option, 0 otherwise (no negative marking).
// Coding: marks × passed tests ÷ total tests of the student's BEST submission (see
//         services/execution/grader.js). Status: correct (all tests), partial (some),
//         incorrect (submitted, none passed), unanswered (never submitted — a saved
//         draft that was not submitted is not graded).
// Accuracy = fully correct questions ÷ attempted questions.
import { WEAK_TOPIC_THRESHOLD } from '../constants.js';
import { pct, round2 } from '../util.js';

const qType = (q) => q.type || 'mcq';

function mcqResult(q, a, i) {
  const selected = a && Number.isInteger(a.selected) && a.selected >= 0 && a.selected < q.options.length ? a.selected : null;
  const status = selected === null ? 'unanswered' : selected === q.correctAnswer ? 'correct' : 'incorrect';
  return {
    type: 'mcq', questionId: q._id, number: i + 1, questionText: q.questionText, options: q.options, correctAnswer: q.correctAnswer,
    selected, status, marks: q.marks, marksAwarded: status === 'correct' ? q.marks : 0, topic: q.topic,
    difficulty: q.difficulty || 'medium', explanation: q.explanation || '', markedForReview: Boolean(a?.markedForReview),
  };
}

function codingResult(q, a, i, submissions) {
  const mine = submissions.filter((s) => s.questionId === q._id && s.status !== 'service_error');
  const best = mine.reduce((b, s) => (!b || s.score > b.score || (s.score === b.score && s.submittedAt > b.submittedAt) ? s : b), null);
  const marksAwarded = best ? Math.min(q.marks, round2(best.score)) : 0;
  const status = !best ? 'unanswered' : marksAwarded >= q.marks ? 'correct' : marksAwarded > 0 ? 'partial' : 'incorrect';
  return {
    type: 'coding', questionId: q._id, number: i + 1, title: q.title, questionText: q.questionText, status,
    marks: q.marks, marksAwarded, topic: q.topic, difficulty: q.difficulty || 'medium',
    language: best?.language || a?.language || null,
    code: best?.code ?? a?.code ?? '',
    testsPassed: best?.passed ?? 0, testsTotal: best?.total ?? ((q.examples?.length || 0) + (q.hiddenTests?.length || 0)),
    executionStatus: best?.status || null, submissionId: best?._id || null, submissionCount: mine.length,
    draftNotSubmitted: !best && Boolean(a?.code && a.code.trim()),
    markedForReview: Boolean(a?.markedForReview),
  };
}

export function evaluate(questions, answers = {}, { startedAt, submittedAt, durationMinutes, codeSubmissions = [] }) {
  const questionResults = questions.map((q, i) =>
    qType(q) === 'coding' ? codingResult(q, answers[q._id], i, codeSubmissions) : mcqResult(q, answers[q._id], i)
  );

  const count = (s) => questionResults.filter((r) => r.status === s).length;
  const correctCount = count('correct');
  const incorrectCount = count('incorrect');
  const partialCount = count('partial');
  const unansweredCount = count('unanswered');
  const attempted = correctCount + incorrectCount + partialCount;
  const totalMarks = questionResults.reduce((s, r) => s + r.marks, 0);
  const score = questionResults.reduce((s, r) => s + r.marksAwarded, 0);

  const limit = durationMinutes * 60;
  const elapsed = Math.max(0, Math.round((new Date(submittedAt) - new Date(startedAt)) / 1000));
  const timeTaken = Math.min(elapsed, limit);

  return {
    totalQuestions: questions.length,
    correctCount,
    incorrectCount,
    partialCount,
    unansweredCount,
    attemptedCount: attempted,
    mcqScore: round2(questionResults.filter((r) => r.type === 'mcq').reduce((s, r) => s + r.marksAwarded, 0)),
    codingScore: round2(questionResults.filter((r) => r.type === 'coding').reduce((s, r) => s + r.marksAwarded, 0)),
    score: round2(score),
    totalMarks: round2(totalMarks),
    percentage: pct(score, totalMarks),
    accuracy: pct(correctCount, attempted),
    timeTaken,
    timeRemaining: Math.max(0, limit - timeTaken),
    questionResults,
    topicPerformance: topicBreakdown(questionResults),
  };
}

// Aggregates question results by topic. Works for one attempt or many.
export function topicBreakdown(questionResults) {
  const map = new Map();
  for (const r of questionResults) {
    const t = map.get(r.topic) || { topic: r.topic, total: 0, correct: 0, incorrect: 0, partial: 0, unanswered: 0, marks: 0, maxMarks: 0 };
    t.total += 1;
    t[r.status] = (t[r.status] || 0) + 1;
    t.marks += r.marksAwarded;
    t.maxMarks += r.marks;
    map.set(r.topic, t);
  }
  return [...map.values()]
    .map((t) => ({
      ...t,
      marks: round2(t.marks),
      maxMarks: round2(t.maxMarks),
      scorePercent: pct(t.marks, t.maxMarks),
      accuracy: pct(t.correct, t.correct + t.incorrect + t.partial),
      isWeak: pct(t.marks, t.maxMarks) < WEAK_TOPIC_THRESHOLD,
    }))
    .sort((a, b) => a.scorePercent - b.scorePercent || a.topic.localeCompare(b.topic));
}
