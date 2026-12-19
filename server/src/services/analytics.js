import { db } from '../db/index.js';
import { WEAK_TOPIC_THRESHOLD } from '../constants.js';
import { pct, round2 } from '../util.js';
import { topicBreakdown } from './evaluation.js';
import { buildRecommendations } from './recommendations.js';
import { scopeClause } from './access.js';

const avg = (arr) => (arr.length ? round2(arr.reduce((s, x) => s + x, 0) / arr.length) : 0);

// Student analytics from actual submitted attempts only (SRS FR-13, FR-14, FR-17).
// `extra`: an additional filter, e.g. a faculty member's scope (only attempts they may see).
export async function studentAnalytics(studentId, extra = {}) {
  const attempts = await db().find('attempts', { studentId, status: 'submitted', ...extra }, { sort: { submittedAt: 1 } });
  const allQuestionResults = attempts.flatMap((a) => a.questionResults || []);
  const topicStats = topicBreakdown(allQuestionResults);
  const totalViolations = attempts.reduce((s, a) => s + (a.violationCount || 0), 0);
  const correct = attempts.reduce((s, a) => s + a.correctCount, 0);
  const attempted = attempts.reduce((s, a) => s + a.correctCount + a.incorrectCount + (a.partialCount || 0), 0);

  return {
    completedExams: attempts.length,
    averageScore: avg(attempts.map((a) => a.percentage)),
    bestScore: attempts.length ? Math.max(...attempts.map((a) => a.percentage)) : 0,
    accuracy: pct(correct, attempted),
    totalViolations,
    threshold: WEAK_TOPIC_THRESHOLD,
    topicStats,
    strengths: topicStats.filter((t) => !t.isWeak).sort((a, b) => b.scorePercent - a.scorePercent),
    weaknesses: topicStats.filter((t) => t.isWeak),
    history: attempts
      .map((a) => ({
        attemptId: a._id, examId: a.examId, examTitle: a.examTitle, submittedAt: a.submittedAt,
        score: a.score, totalMarks: a.totalMarks, percentage: a.percentage, accuracy: a.accuracy,
        violationCount: a.violationCount, passed: a.passed, submitReason: a.submitReason,
      }))
      .reverse(),
    recommendations: buildRecommendations({ topicStats, attempts, totalViolations }),
  };
}

// scope: null = all departments; otherwise only students/attempts in the faculty member's scope.
export async function overview(scope = null) {
  const store = db();
  const sc = scopeClause(scope);
  const [exams, students, attempts, allViolations, pendingFaculty] = await Promise.all([
    store.find('exams'),
    store.find('users', { role: 'student', ...sc }),
    store.find('attempts', sc, { sort: { startedAt: -1 } }),
    store.find('violations', {}, { sort: { timestamp: -1 } }),
    scope ? 0 : store.count('users', { role: 'admin', status: 'pending' }),
  ]);
  const visible = new Set(attempts.map((a) => a._id));
  const violations = scope ? allViolations.filter((v) => visible.has(v.attemptId)) : allViolations;
  const submitted = attempts.filter((a) => a.status === 'submitted');
  const userName = Object.fromEntries(students.map((s) => [s._id, s]));
  return {
    totals: {
      exams: exams.length,
      publishedExams: exams.filter((e) => e.status === 'published').length,
      candidates: students.length,
      completedAttempts: submitted.length,
      inProgressAttempts: attempts.filter((a) => a.status === 'in_progress').length,
      averageScore: avg(submitted.map((a) => a.percentage)),
      violations: violations.filter((v) => v.counted !== false).length,
      attemptsWithEvents: submitted.filter((a) => a.violationCount > 0).length,
      flaggedAttempts: attempts.filter((a) => a.flagged).length,
      pendingReviews: attempts.filter((a) => a.flagged && (a.review?.status || 'pending') === 'pending').length,
      pendingFaculty,
    },
    recentAttempts: attempts.slice(0, 8).map((a) => ({
      _id: a._id, examTitle: a.examTitle, status: a.status, percentage: a.percentage, startedAt: a.startedAt,
      submittedAt: a.submittedAt, violationCount: a.violationCount, flagged: Boolean(a.flagged),
      studentName: userName[a.studentId]?.name, studentCode: userName[a.studentId]?.studentId,
    })),
    recentViolations: violations.slice(0, 8).map((v) => ({
      ...v, studentName: userName[v.studentId]?.name, studentCode: userName[v.studentId]?.studentId,
    })),
  };
}

// Examination report (SRS FR-18).
export async function examReport(examId, scope = null) {
  const store = db();
  const exam = await store.findOne('exams', { _id: examId });
  if (!exam) return null;
  const [attempts, students, allViolations] = await Promise.all([
    store.find('attempts', { examId, status: 'submitted', ...scopeClause(scope) }, { sort: { submittedAt: 1 } }),
    store.find('users', { role: 'student' }),
    store.find('violations', { examId }),
  ]);
  const visible = new Set(attempts.map((a) => a._id));
  const violations = scope ? allViolations.filter((v) => visible.has(v.attemptId)) : allViolations;
  const byId = Object.fromEntries(students.map((s) => [s._id, s]));
  const pcts = attempts.map((a) => a.percentage);

  // Per-question difficulty from actual responses.
  const qMap = new Map();
  for (const a of attempts) {
    for (const r of a.questionResults) {
      const s = qMap.get(r.questionId) || { questionId: r.questionId, number: r.number, type: r.type || 'mcq', questionText: r.type === 'coding' ? `${r.title}` : r.questionText, topic: r.topic, attempts: 0, correct: 0, incorrect: 0, partial: 0, unanswered: 0, marksAwarded: 0, marks: 0 };
      s.attempts += 1;
      s[r.status] = (s[r.status] || 0) + 1;
      s.marksAwarded += r.marksAwarded;
      s.marks += r.marks;
      qMap.set(r.questionId, s);
    }
  }
  const violationTypes = {};
  for (const v of violations) if (v.counted !== false) violationTypes[v.type] = (violationTypes[v.type] || 0) + 1;

  return {
    exam: { _id: exam._id, title: exam.title, subject: exam.subject, duration: exam.duration, totalMarks: exam.totalMarks, passPercentage: exam.passPercentage, questionCount: exam.questionCount, status: exam.status },
    summary: {
      attempts: attempts.length,
      averageScore: avg(pcts),
      highestScore: pcts.length ? Math.max(...pcts) : 0,
      lowestScore: pcts.length ? Math.min(...pcts) : 0,
      passCount: attempts.filter((a) => a.passed).length,
      passRate: pct(attempts.filter((a) => a.passed).length, attempts.length),
      averageAccuracy: avg(attempts.map((a) => a.accuracy)),
      averageTimeTaken: Math.round(avg(attempts.map((a) => a.timeTaken))),
      totalViolations: violations.filter((v) => v.counted !== false).length,
      attemptsWithEvents: attempts.filter((a) => a.violationCount > 0).length,
      flaggedAttempts: attempts.filter((a) => a.flagged).length,
      violationTypes,
    },
    topicPerformance: topicBreakdown(attempts.flatMap((a) => a.questionResults)),
    questionStats: [...qMap.values()].map((s) => ({ ...s, correctRate: pct(s.correct, s.attempts), scoreRate: pct(s.marksAwarded, s.marks) })).sort((a, b) => a.number - b.number),
    candidates: attempts.map((a) => ({
      attemptId: a._id, studentName: byId[a.studentId]?.name || 'Unknown', studentCode: byId[a.studentId]?.studentId,
      score: a.score, totalMarks: a.totalMarks, percentage: a.percentage, accuracy: a.accuracy,
      correctCount: a.correctCount, incorrectCount: a.incorrectCount, unansweredCount: a.unansweredCount,
      timeTaken: a.timeTaken, violationCount: a.violationCount, passed: a.passed, submittedAt: a.submittedAt,
      flagged: Boolean(a.flagged), reviewStatus: a.review?.status || null, mcqScore: a.mcqScore ?? a.score, codingScore: a.codingScore ?? 0, partialCount: a.partialCount || 0,
    })),
  };
}
