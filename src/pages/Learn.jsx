import { Input } from "../components/kit/input";
import { Button } from "../components/kit/button";
import { useMemo, useState } from 'react';
import { useStore } from '../lib/store.jsx';
import { Link, Icon } from '../components/ui.jsx';
import { buildLessons, lessonStats, readProgress, writeProgress } from '../lib/lessons.js';

function Question({ task, solved, onSolve }) {
  const [value, setValue] = useState('');
  const [misses, setMisses] = useState(0);
  const [last, setLast] = useState(null); // 'wrong' | null
  const check = (e) => {
    e.preventDefault();
    if (value === '') return;
    const ok = task.type === 'number' ? Number(String(value).replace(/[,\s]/g, '')) === Number(task.answer) : value === task.answer;
    if (ok) { setLast(null); onSolve(); } else { setMisses(misses + 1); setLast('wrong'); }
  };
  if (solved) {
    const shown = task.type === 'select' ? task.options.find((o) => o.value === task.answer)?.label : Number(task.answer).toLocaleString();
    return <p className="fb right"><Icon name="check" /> <b>{shown}.</b> {task.right}</p>;
  }
  return (
    <>
      <form className="answer" onSubmit={check}>
        {task.type === 'number'
          ? <Input inputMode="numeric" value={value} onChange={(e) => { setValue(e.target.value); setLast(null); }} placeholder="Your answer" aria-label="Your answer" />
          : (
            <div className="choices" role="radiogroup">
              {task.options.map((o) => (
                <label key={o.value} className={value === o.value ? 'on' : ''}>
                  <input type="radio" name={task.id} value={o.value} checked={value === o.value} onChange={() => { setValue(o.value); setLast(null); }} />
                  {o.label}
                </label>
              ))}
            </div>
          )}
        <Button type="submit" disabled={value === ''}>Check</Button>
      </form>
      {last === 'wrong' && misses === 1 && <p className="fb wrong"><Icon name="x" /> Not yet. Hint: {task.hint}</p>}
      {misses >= 2 && <p className="fb wrong"><Icon name="info" /> {last === 'wrong' ? 'Not yet. ' : ''}Worked answer: {task.worked} Enter it to continue.</p>}
    </>
  );
}

export default function Learn() {
  const { s, notify } = useStore();
  const [progress, setProgress] = useState(readProgress);
  const lessons = useMemo(() => buildLessons(s), [s]);
  const stats = lessonStats(lessons, progress);
  const firstOpen = stats.per.find((p) => p.done < p.total)?.id || lessons[0].id;
  const [open, setOpen] = useState(firstOpen);

  const solve = (id) => { const p = { ...progress, [id]: true }; setProgress(p); writeProgress(p); };
  const resetProgress = () => { setProgress({}); writeProgress({}); notify('Answers cleared. Steps done in the app stay done until you reset the demo data on Home.'); };

  return (
    <div className="learn">
      <div className="page-head">
        <div>
          <h1>Learn PLM by doing</h1>
          <p className="muted">Five short lessons for a planner. Each task sends you into the app to find something or do something, then checks it. About 30 minutes in total.</p>
        </div>
        <div className="learn-total"><b>{stats.done}</b> of {stats.total} tasks done</div>
      </div>
      <div className="bar light"><i style={{ width: `${(stats.done / stats.total) * 100}%` }} /></div>

      <ol className="lessons">
        {lessons.map((l, i) => {
          const st = stats.per[i];
          const complete = st.done === st.total;
          const isOpen = open === l.id;
          const nextTask = l.tasks.find((t) => !stats.isDone(t));
          return (
            <li key={l.id} className={`lesson ${isOpen ? 'open' : ''} ${complete ? 'complete' : ''}`}>
              <Button className="lesson-head" onClick={() => setOpen(isOpen ? null : l.id)} aria-expanded={isOpen}>
                <span className="lesson-num">{complete ? <Icon name="check" size={16} /> : i + 1}</span>
                <span className="lesson-title"><b>{l.title}</b><small>{l.objective}</small></span>
                <span className="lesson-meta">{st.done} of {st.total} · {l.minutes} min</span>
                <Icon name={isOpen ? 'down' : 'right'} />
              </Button>
              {isOpen && (
                <div className="lesson-body">
                  <p className="why">{l.why}</p>
                  <ol className="tasks">
                    {l.tasks.map((t) => {
                      const done = stats.isDone(t);
                      return (
                        <li key={t.id} className={`task ${done ? 'done' : t === nextTask ? 'next' : ''}`}>
                          <span className="task-dot" aria-hidden="true">{done ? <Icon name="check" size={16} /> : ''}</span>
                          <div>
                            <p className="task-prompt">{t.prompt}</p>
                            <p className="task-go">
                              {t.who && <span className="who-chip">{t.who}</span>}
                              {t.go && <Link to={t.go.to}>{t.go.label} <Icon name="arrow" size={16} /></Link>}
                              {t.type === 'state' && <span className="muted">{done ? 'Done. The app checked it.' : 'Ticks by itself when you have done it in the app.'}</span>}
                            </p>
                            {t.type !== 'state' && <Question task={t} solved={done} onSolve={() => solve(t.id)} />}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                  {complete && i < lessons.length - 1 && <Button onClick={() => setOpen(lessons[i + 1].id)}>Next lesson: {lessons[i + 1].title}</Button>}
                  {complete && i === lessons.length - 1 && <p className="fb right"><Icon name="check" /> You found what the first request missed, and you know how to size the buy that covers it. That is the planner's job in PLM.</p>}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <p className="learn-foot">
        Stuck on a word? <Link to="guide">Open the glossary</Link>, or hover any dotted word in the app.
        <Button variant="outline" size="sm" className="ghost small" onClick={resetProgress}>Clear my answers</Button>
      </p>
    </div>
  );
}
