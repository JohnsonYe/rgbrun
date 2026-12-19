import { useEffect, useState } from "react";
import { ReminderButton, ReminderDialog } from "./ClockOutReminder";
import { api } from "../api";
import PunchPanel from "./PunchPanel";
import ShiftDialog from "./ShiftDialog";
import "./TimeClock.css";

const zone = "America/Los_Angeles";
const dateLabel = new Intl.DateTimeFormat("en-US", { timeZone: zone, month: "short", day: "numeric" });
const timeLabel = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" });
const isoDate = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
const range = (start, end) => dateLabel.format(start) + " – " + dateLabel.format(end - 1);
const shiftDay = (date, offset) => new Date(Date.parse(date) + offset * 86400000).toISOString().slice(0, 10);

function hours(ms) {
  const minutes = Math.floor(ms / 60000);
  if (ms > 0 && minutes === 0) return "<1m";
  return Math.floor(minutes / 60) + "h " + String(minutes % 60).padStart(2, "0") + "m";
}

function totals(person, data, now) {
  const extra = (start, end) => person.open
    ? Math.max(0, Math.min(now, end) - Math.max(data.now, start, person.open.start)) : 0;
  return [
    person.dayMs + extra(data.dayStart, data.dayEnd),
    person.weekMs + extra(data.weekStart, data.weekEnd),
    person.periodMs + extra(data.periodStart, data.periodEnd),
  ];
}

function Summary({ people, data, now }) {
  const values = people.reduce((sum, person) => totals(person, data, now).map((v, i) => sum[i] + v), [0, 0, 0]);
  const periods = [dateLabel.format(data.dayStart), range(data.weekStart, data.weekEnd),
    range(data.periodStart, data.periodEnd)];
  return <dl className="hours-summary">
    {["Day", "Week", "Two weeks"].map((label, index) => <div key={label}>
      <dt>{label}<span>{periods[index]}</span></dt>
      <dd>{hours(values[index])}</dd>
    </div>)}
  </dl>;
}

function TeamHours({ data, now, choose, reminder }) {
  return <section className="time-records">
    <h2>All staff <span>{data.people.filter(p => p.open).length} on the clock</span></h2>
    <table aria-label="Staff hours">
      <thead><tr><th scope="col">Staff member</th><th scope="col">Day</th><th scope="col">Week</th>
        <th scope="col">Two weeks</th></tr></thead>
      <tbody>{data.people.map(person => <tr key={person.email}>
        <th scope="row"><button className="time-person" onClick={() => choose(person.email)}>
          <strong dir="auto">{person.name || person.email}</strong>
          {person.name && <span>{person.email}</span>}
        </button>{person.open && <span className="time-live">On the clock</span>}{reminder(person)}</th>
        {totals(person, data, now).map((value, i) =>
          <td key={i} data-label={["Day", "Week", "Two weeks"][i]}>{hours(value)}</td>)}
      </tr>)}</tbody>
    </table>
  </section>;
}

function ShiftHistory({ data, now, person, view, reminder }) {
  const shifts = [...person.shifts].reverse();
  return <section className="time-records">
    <h2>Shifts <span>{range(data.periodStart, data.periodEnd)}</span></h2>
    {!shifts.length ? <p className="time-empty">No shifts in this pay period.</p> :
      <ul>{shifts.map(shift => {
        const end = shift.end ?? now;
        const duration = Math.min(end, data.periodEnd) - Math.max(shift.start, data.periodStart);
        return <li key={shift.id}>
          <div className="time-shift"><strong>{dateLabel.format(shift.start)}</strong>
            <span>{timeLabel.format(shift.start)} – {shift.end == null ? "In progress" :
              (isoDate.format(shift.start) !== isoDate.format(end) ? dateLabel.format(end) + ", " : "") + timeLabel.format(end)}</span>
          </div>
          {shift.lastEdit && <span className="time-edited">Edited</span>}
          <strong>{hours(Math.max(0, duration))}</strong>
          {shift.id === person.open?.id && reminder(person)}
          {view && <button className="btn-secondary" onClick={() => view({ person, shift })}>View details</button>}
        </li>;
      })}</ul>}
    <p className="time-footnote">Hours include time worked in this period only. Open shifts count up to now.</p>
  </section>;
}

function WorkDate({ date, change, refresh }) {
  return <div className="time-date">
    <button aria-label="Previous day" disabled={date <= "1970-01-01"} onClick={() => change(shiftDay(date, -1))}>‹</button>
    <label>Work date<input type="date" min="1970-01-01" max="9999-12-31" value={date}
      onChange={e => e.target.value && e.target.validity.valid && change(e.target.value)} /></label>
    <button aria-label="Next day" disabled={date >= "9999-12-31"} onClick={() => change(shiftDay(date, 1))}>›</button>
    <button onClick={() => change("")}>Today</button>
    <button aria-label="Refresh hours" title="Refresh hours" onClick={refresh}>↻</button>
  </div>;
}

export default function TimeClock({ user }) {
  const [team, setTeam] = useState(false);
  const [selected, setSelected] = useState("");
  const [date, setDate] = useState("");
  const [reload, setReload] = useState(0);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(null);
  const [now, setNow] = useState(0);
  const refresh = () => setReload(v => v + 1);

  useEffect(() => {
    const request = new AbortController();
    setError("");
    setData(null);
    const params = new URLSearchParams({ scope: team ? "team" : "self" });
    if (date) params.set("date", date);
    api("/time?" + params, { signal: request.signal }).then(result => {
      if (request.signal.aborted) return;
      setData({ ...result, received: Date.now() });
      setNow(result.now);
    }).catch(err => { if (!request.signal.aborted) setError(err.message); });
    return () => request.abort();
  }, [team, date, reload]);

  useEffect(() => {
    if (!data) return;
    const timer = setInterval(() => {
      const current = data.now + Date.now() - data.received;
      if (!editing && !date && current >= data.dayEnd) refresh();
      else setNow(current);
    }, 1000);
    return () => clearInterval(timer);
  }, [data, date, editing]);

  function reminder({ name, email, open }) {
    if (!team || user.role !== "admin" || email === user.email || !open?.id || open.end !== null) return null;
    const punch = { ...open, name, email };
    return <ReminderButton punch={punch} now={now} onClick={() => setEditing({ reminder: punch })} />;
  }

  function reminded(remindAfter, message) {
    const { id, email } = editing.reminder;
    setData(current => ({ ...current, people: current.people.map(person =>
      person.email === email && person.open?.id === id
        ? { ...person, open: { ...person.open, remindAfter } } : person) }));
    setEditing(null);
    setNotice(message);
  }

  function saved(message) {
    setEditing(null);
    setNotice(message);
    refresh();
  }

  function switchView(next) {
    setTeam(next);
    setSelected("");
    setNotice("");
  }

  const person = team ? data?.people.find(row => row.email === selected) : data?.people[0];
  return <div className="time-clock">
    <div className="page-header">
      <div><h1 className="title">Time clock</h1><p className="subtitle">RGB Run · Pacific time</p></div>
      {user.role === "admin" && <div className="time-tabs">
        <button aria-pressed={!team} onClick={() => switchView(false)}>My time</button>
        <button aria-pressed={team} onClick={() => switchView(true)}>Team hours</button>
      </div>}
    </div>
    {notice && <p className="time-success" role="status">{notice}</p>}
    {error ? <div className="error-banner" role="alert"><span>{error}</span>{" "}
      <button className="btn-secondary" onClick={refresh}>Retry</button></div> :
      !data ? <p role="status">Loading hours…</p> : <>
        {!team && person && <PunchPanel site={data.site} open={person.open} now={now} saved={saved} />}
        <div className="time-tools">
          {team && person ? <div className="time-individual">
            <button onClick={() => setSelected("")}>All staff</button>
            <h2>{person.name || person.email}</h2>
            {person.name && <span>{person.email}</span>}
          </div> : <h2>{team ? "Team totals" : "My hours"}</h2>}
          <WorkDate date={data.date} change={value => { setDate(value); setNotice(""); }} refresh={refresh} />
        </div>
        <Summary people={person ? [person] : data.people} data={data} now={now} />
        {person ? <ShiftHistory person={person} data={data} now={now} view={team ? setEditing : null} reminder={reminder} />
          : <TeamHours data={data} now={now} choose={setSelected} reminder={reminder} />}
      </>}
    {editing && (editing.reminder
      ? <ReminderDialog punch={editing.reminder} onClose={() => setEditing(null)} onQueued={reminded} />
      : <ShiftDialog {...editing} onClose={() => setEditing(null)} onSaved={() => saved("Shift updated.")} />)}
  </div>;
}
