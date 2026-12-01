import { discoveryDue, firm, matter } from '../matter'
import { Check, Icon, Tab } from '../parts'

export function Deadlines() {
  return <section id="deadlines" className="band band-paper deadlines" aria-labelledby="deadlines-title">
    <div className="sheet">
      <Tab n={2} name="Deadlines" />
      <div className="deadlines-head">
        <h2 id="deadlines-title">Review what changed in an amended order.</h2>
        <p className="lead-body">Read the earlier and amended passages side by side. Check the cited originals and approve the dates that belong on Satchel’s Calendar.</p>
      </div>
      <div className="card docket">
        <h3>{matter.title} · {matter.court}</h3>
        <p className="docket-number">{matter.number}</p>
        <p className="moved"><Icon name="calendar" />Amended scheduling order · 2 date changes</p>
        <table>
          <thead><tr><th scope="col">Deadline</th><th scope="col">Earlier passage</th><th scope="col">Amended passage</th><th scope="col">Decision</th></tr></thead>
          <tbody>
            <tr><th scope="row">Trial setting</th><td className="was">“Trial is set for Feb 8, 2027.”</td><td className="now">“Trial is set for Mar 22, 2027.”</td><td className="rule">Approved</td></tr>
            <tr><th scope="row">Exhibit exchange</th><td className="was">“Exchange exhibits by Feb 1, 2027.”</td><td className="now">“Exchange exhibits by 3/8/2027.”</td><td className="rule">Uncertain · review required</td></tr>
          </tbody>
        </table>
        <p className="docket-number">Scheduling order, version 1, page 1 · Amended order, version 2, page 1</p>
        <ul className="synced">
          <li><Check />Approved trial date added to Satchel’s Calendar</li>
        </ul>
      </div>
      <p className="card reminder"><Icon name="bell" /><span>Discovery responses due {discoveryDue} ·<br /> reminder to {firm.associate} 7 days before.</span></p>
    </div>
  </section>
}
