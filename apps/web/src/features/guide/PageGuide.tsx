import { Fragment } from 'react';
import type { Locale } from '../../i18n/locale';
import { GUIDES, type GuideId } from './guides';
import './guide.css';

/** `[name](#/view)` becomes a link; everything else stays text. */
function Linked({ text }: { text: string }) {
  return text.split(/(\[[^\]]+\]\(#\/[\w/-]*\))/).map((part, i) => {
    const link = /^\[([^\]]+)\]\((#\/[\w/-]*)\)$/.exec(part);
    return <Fragment key={i}>{link ? <a href={link[2]}>{link[1]}</a> : part}</Fragment>;
  });
}

/** How to use a tool of the site, what it covers and where its limits are. */
export function PageGuide({ id, locale }: { id: GuideId; locale: Locale }) {
  return (
    <div className="page-guide">
      {GUIDES[id][locale].map(({ title, text = [], steps = [], list = [], faq = [], table: [head, ...rows] = [] }) => (
        <section key={title}>
          <h2>{title}</h2>
          {steps.length > 0 && <ol>{steps.map((row) => <li key={row}><Linked text={row} /></li>)}</ol>}
          {faq.map(([question, answer]) => (
            <Fragment key={question}>
              <h3>{question}</h3>
              <p><Linked text={answer} /></p>
            </Fragment>
          ))}
          {text.map((row) => <p key={row}><Linked text={row} /></p>)}
          {list.length > 0 && <ul>{list.map((row) => <li key={row}><Linked text={row} /></li>)}</ul>}
          {head && (
            <div className="guide-table">
              <table>
                <thead>
                  <tr>{head.map((name, i) => (name ? <th key={i} scope="col">{name}</th> : <td key={i} />))}</tr>
                </thead>
                <tbody>
                  {rows.map(([name, ...cells]) => (
                    <tr key={name}>
                      <th scope="row">{name}</th>
                      {cells.map((cell, i) => <td key={i}>{cell}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
