// Read-only preview of an exam as students will see it (answers optionally revealed).
import { useState } from 'react';
import { Badge } from '../../components/ui.jsx';
import { LANG_LABEL } from '../../format.js';

const KEYS = 'ABCDEF';

export default function ExamPreview({ exam, questions }) {
  const [showAnswers, setShowAnswers] = useState(false);
  const [i, setI] = useState(0);
  const q = questions[i];
  if (!q) return <p className="muted">No questions to preview.</p>;
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="info-box xs">Preview only — nothing is recorded. Students never see correct answers, explanations or hidden tests during the exam.</div>
      <div className="row between">
        <div>
          <strong>{exam.title || 'Untitled exam'}</strong>
          <div className="xs muted">{exam.duration} min · {questions.length} questions</div>
        </div>
        <label className="checkbox xs"><input type="checkbox" checked={showAnswers} onChange={(e) => setShowAnswers(e.target.checked)} /> Show answer key</label>
      </div>
      <div className="row" style={{ gap: 4 }}>
        {questions.map((qq, j) => <button key={qq.key || j} className={`btn btn-sm ${j === i ? 'btn-primary' : ''}`} onClick={() => setI(j)}>{j + 1}</button>)}
      </div>
      <div className="qr">
        <div className="row"><strong>Question {i + 1}</strong><Badge tone={q.type === 'coding' ? 'violet' : 'blue'}>{q.type === 'coding' ? 'Coding' : 'MCQ'}</Badge><Badge tone="gray">{q.topic || 'no topic'}</Badge><Badge tone="gray">{q.difficulty}</Badge><span className="xs muted">{q.marks} marks</span></div>
        {q.type === 'coding' ? (
          <>
            <h3 className="mt">{q.title || 'Untitled problem'}</h3>
            <p className="small pre mt-s">{q.questionText}</p>
            {q.inputFormat && <p className="small mt-s"><strong>Input:</strong> {q.inputFormat}</p>}
            {q.outputFormat && <p className="small"><strong>Output:</strong> {q.outputFormat}</p>}
            {q.constraints && <p className="small"><strong>Constraints:</strong> {q.constraints}</p>}
            {q.examples.map((e, j) => (
              <div key={j} className="sample"><div className="xs strong">Example {j + 1}</div><div className="io-grid" style={{ gridTemplateColumns: '1fr 1fr' }}><pre>{e.input || '(empty)'}</pre><pre>{e.output}</pre></div></div>
            ))}
            <p className="xs muted mt-s">Languages: {q.languages.map((l) => LANG_LABEL[l]).join(', ')} · {q.hiddenTests.length} hidden test(s) · {q.timeLimitSec}s / {q.memoryLimitMb} MB</p>
            {showAnswers && q.hiddenTests.map((t, j) => <div key={j} className="io-grid" style={{ gridTemplateColumns: '90px 1fr 1fr' }}><span className="xs strong">Hidden {j + 1}</span><pre className="block light">{t.input}</pre><pre className="block light">{t.output}</pre></div>)}
          </>
        ) : (
          <>
            <p className="mt-s" style={{ fontWeight: 550 }}>{q.questionText || '(no question text)'}</p>
            <div className="options mt-s">
              {q.options.map((o, j) => (
                <div key={j} className={`option ${showAnswers && j === q.correctAnswer ? 'selected' : ''}`} style={{ cursor: 'default' }}>
                  <span className="option-key">{KEYS[j]}</span><span>{o || '(empty)'}</span>
                </div>
              ))}
            </div>
            {showAnswers && q.explanation && <p className="small muted mt-s"><strong>Explanation:</strong> {q.explanation}</p>}
          </>
        )}
      </div>
    </div>
  );
}
