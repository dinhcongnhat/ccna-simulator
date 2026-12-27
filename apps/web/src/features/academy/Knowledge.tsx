import { useState } from 'react';
import bank from './knowledge.json';
import { AskNori } from '../nori/AskNori';
import { lettered, pickedOptions, questionScene } from '../nori/scenes';

export default function Knowledge({ urls, onPass, vi }: { urls: string[]; onPass: () => void; vi: boolean }) {
  const id = urls.find((k) => Object.hasOwn(bank, k)) as keyof typeof bank | undefined;
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<number[]>([]);
  if (!id) return null;
  const questions = bank[id];
  const q = questions[index]!;
  const picked = answers[index],
    correct = picked === q.answer;
  const count = questions.filter((item, i) => answers[i] === item.answer).length;
  return (
    <section className="path-check">
      <div className="path-title">
        <strong>
          {vi ? 'Câu' : 'Question'} {index + 1}/{questions.length}
        </strong>
        <span>
          {count} {vi ? 'câu đúng' : 'correct'}
        </span>
        <AskNori
          testId="knowledge-ask-nori"
          scene={() =>
            questionScene({
              source: 'question-bank',
              questionId: `${id}#${index}`,
              type: 'single-choice',
              domainTag: '',
              stem: q.context,
              choices: lettered(q.choices),
              userSelectionSummary: picked === undefined ? undefined : pickedOptions(q.choices, [picked]),
              isChecked: picked !== undefined,
              isCorrect: correct,
              correctAnswerSummary: pickedOptions(q.choices, [q.answer]),
            })
          }
        />
      </div>
      <p className="exam-prompt" lang="en">
        {q.context}
      </p>
      {q.choices.map((choice, j) => (
        <label className="answer-choice" key={j}>
          <input
            type="radio"
            name={id}
            checked={j === picked}
            disabled={correct}
            onChange={() => {
              const next = answers.slice();
              next[index] = j;
              setAnswers(next);
              if (questions.every((item, i) => next[i] === item.answer)) onPass();
            }}
          />
          {choice}
        </label>
      ))}
      <p role="status">{correct ? '✓ ' + q.note : picked !== undefined ? (vi ? 'Chưa đúng. Hãy thử lại.' : 'Try again.') : ''}</p>
      <div className="path-title">
        <button disabled={!index} onClick={() => setIndex(index - 1)}>
          ← {vi ? 'Trước' : 'Previous'}
        </button>
        {index + 1 < questions.length ? (
          <button disabled={!correct} onClick={() => setIndex(index + 1)}>
            {vi ? 'Tiếp theo' : 'Next'} →
          </button>
        ) : (
          correct && <strong>✓ {vi ? 'Hoàn thành' : 'Complete'}</strong>
        )}
      </div>
    </section>
  );
}
