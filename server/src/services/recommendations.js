// Deterministic, data-driven recommendations (SRS FR-14). Every recommendation is
// derived from the student's actual topic results and attempt behaviour.
const TOPIC_GUIDES = {
  'Arrays': 'Revise index arithmetic, insertion/deletion shifting costs, two-pointer and prefix-sum techniques.',
  'Linked Lists': 'Practise pointer manipulation: insertion/deletion at head/tail, reversal, and cycle detection (Floyd).',
  'Stacks': 'Work through push/pop traces, infix-to-postfix conversion and postfix evaluation.',
  'Queues': 'Review circular queue full/empty conditions, deque operations and BFS usage of queues.',
  'Trees': 'Draw traversals (in/pre/post/level order) by hand and review BST insertion, deletion and height properties.',
  'Sorting': 'Compare best/average/worst complexities and stability of merge, quick, heap and insertion sort.',
  'Searching': 'Review binary search preconditions, boundary handling and complexity versus linear search.',
  'SQL': 'Practise queries using JOIN types, GROUP BY with HAVING, subqueries and aggregate functions.',
  'Normalization': 'Identify functional dependencies and practise decomposing relations into 2NF, 3NF and BCNF.',
  'Transactions': 'Revise ACID properties, isolation levels and anomalies (dirty read, non-repeatable read, phantom).',
  'Indexing': 'Compare B+ tree and hash indexes, and when each helps equality versus range queries.',
  'ER Model': 'Practise drawing ER diagrams with weak entities, cardinality and participation constraints.',
  'Keys': 'Distinguish superkey, candidate, primary, foreign and composite keys with examples.',
  'OSI Model': 'Map each OSI layer to its responsibilities, data units and example protocols.',
  'TCP/IP': 'Revise TCP vs UDP, the three-way handshake, flow control and congestion control.',
  'Routing': 'Compare distance-vector and link-state routing; trace Dijkstra and Bellman-Ford on small graphs.',
  'HTTP': 'Review HTTP methods (idempotency, safety), status code classes and headers.',
  'DNS': 'Trace recursive vs iterative resolution and know the common record types (A, AAAA, CNAME, MX, NS).',
  'Network Security': 'Contrast symmetric and asymmetric cryptography, hashing, digital signatures and TLS.',
};

export function buildRecommendations({ topicStats, attempts, totalViolations = 0 }) {
  const recs = [];
  const weak = topicStats.filter((t) => t.isWeak).sort((a, b) => a.scorePercent - b.scorePercent);

  for (const t of weak) {
    const missed = t.total - t.correct;
    recs.push({
      type: 'topic',
      topic: t.topic,
      priority: t.scorePercent < 40 ? 'high' : 'medium',
      title: `Strengthen ${t.topic} (${t.scorePercent}%)`,
      detail: `${t.correct} of ${t.total} questions correct; ${missed} missed. ${TOPIC_GUIDES[t.topic] || `Revise the core concepts of ${t.topic} and re-read the explanations of the questions you missed.`}`,
    });
  }

  const totals = attempts.reduce(
    (a, x) => ({ q: a.q + x.totalQuestions, un: a.un + x.unansweredCount, inc: a.inc + x.incorrectCount, cor: a.cor + x.correctCount }),
    { q: 0, un: 0, inc: 0, cor: 0 }
  );
  if (totals.q > 0 && totals.un / totals.q >= 0.2) {
    recs.push({
      type: 'behaviour', priority: 'medium', title: 'Improve time management',
      detail: `${totals.un} of ${totals.q} questions (${Math.round((totals.un / totals.q) * 100)}%) were left unanswered. Attempt every question and use "Mark for review" to return to uncertain ones.`,
    });
  }
  if (totals.cor + totals.inc > 0 && totals.inc > totals.cor) {
    recs.push({
      type: 'behaviour', priority: 'medium', title: 'Focus on accuracy',
      detail: `More answers were incorrect (${totals.inc}) than correct (${totals.cor}). Read each question fully and eliminate options before answering.`,
    });
  }
  if (totalViolations > 0) {
    recs.push({
      type: 'integrity', priority: 'low', title: 'Keep the exam window in focus',
      detail: `${totalViolations} proctoring event(s) were recorded across your exams. Close other apps and keep the exam tab active and camera on to avoid review flags.`,
    });
  }
  if (attempts.length > 0 && weak.length === 0) {
    recs.push({
      type: 'progress', priority: 'low', title: 'All topics at or above 70%',
      detail: 'No weak topics detected in your attempts so far. Attempt remaining exams or harder question sets to keep improving.',
    });
  }
  return recs;
}
