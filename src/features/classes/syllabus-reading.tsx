import { useEffect, useState } from 'react';

// What the reader is after, shown one at a time under the page while it reads.
const HINTS = ['Looking for the class name', 'Finding the meeting times', 'Finding the room', 'Checking the first and last dates', 'Looking for the professor', 'Finding office hours'];
const HINT_MS = 1700;

/**
 * A syllabus dropped on the Classes page, being read before the New class form opens filled in: a large page whose
 * lines get marked in turn while a scan runs down it, over the other pages of the file. `done`: read, the marks fill in
 * and a check is stamped on, just before the form takes its place.
 */
export function SyllabusReading({ file, done }: { file: string; done: boolean }) {
  const [hint, setHint] = useState(0);
  useEffect(() => {
    if (done) return;
    const t = setInterval(() => setHint((h) => (h + 1) % HINTS.length), HINT_MS);
    return () => clearInterval(t);
  }, [done]);

  return (
    <div className={`syllabus-reading-screen${done ? ' done' : ''}`}>
      <div className="reading-stage" aria-hidden>
        <span className="reading-sheet behind" />
        <span className="reading-sheet behind" />
        <span className="reading-sheet">
          <b /><b />
          <i /><i className="mark" /><i /><i className="mark" /><i />
          <i className="mark warn" /><i /><i className="mark" /><i />
          <span className="reading-scan" />
          <span className="reading-check"><svg viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9" /></svg></span>
        </span>
      </div>
      <p className="reading-title" role="status">{done ? 'All filled in' : `Reading ${file}…`}</p>
      <p className="reading-hint" aria-hidden>
        <span key={done ? 'done' : hint}>{done ? 'Opening the class' : `${HINTS[hint]}…`}</span>
      </p>
    </div>
  );
}
