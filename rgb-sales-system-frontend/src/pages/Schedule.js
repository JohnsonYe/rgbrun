import { useEffect, useState } from "react";
import { api, post } from "../api";
import { canManageStaffing } from "../roles";
import Dialog from "../components/Modal/Dialog";
import SlotEditor from "./SlotEditor";
import { addDays, formatDate, isoDay, timeRange, weekStart } from "./scheduleCalendar";
import "./Schedule.css";

const shortDate = { month: "short", day: "numeric" };
const fullDate = { weekday: "long", month: "long", day: "numeric" };
const minDate = "1970-01-07";
const maxDate = "9999-12-20";

function WeekTools({ date, first, change, refresh }) {
  const end = addDays(first, 6);
  const rangeStart = formatDate(first, first.slice(0,4) === end.slice(0,4) ? shortDate : {...shortDate, year:"numeric"});
  return <div className="week-tools">
    <div className="week-range">
      <button aria-label="Previous week" disabled={first <= minDate} onClick={() => change(addDays(first,-7))}>‹</button>
      <h2 aria-live="polite">{rangeStart} – {formatDate(end, {...shortDate, year:"numeric"})}</h2>
      <button aria-label="Next week" disabled={end >= maxDate} onClick={() => change(addDays(first,7))}>›</button>
    </div>
    <div className="week-jump">
      <button onClick={() => change(isoDay(Date.now()))}>Today</button>
      <input aria-label="Go to date" type="date" min={minDate} max={maxDate} value={date}
        onChange={e => e.target.value && e.target.validity.valid && change(e.target.value)} />
      <button aria-label="Refresh schedule" title="Refresh schedule" onClick={refresh}>↻</button>
    </div>
  </div>;
}

function attendanceCards({ slots, actual }) {
  const bySlot = new Map();
  const extra = [];
  for (const punch of actual) {
    if (punch.slotId) {
      if (!bySlot.has(punch.slotId)) bySlot.set(punch.slotId, []);
      bySlot.get(punch.slotId).push(punch);
    } else {
      extra.push({ ...punch, id:"worked-" + punch.email + "-" + punch.start, unscheduled:true, punches:[punch] });
    }
  }
  const planned = slots.map(slot => ({ ...slot, punches:bySlot.get(slot.id) || [] }));
  return [...planned, ...extra].sort((a, b) => a.start - b.start);
}

function ShiftCard({ slot, manage, select, now }) {
  const available = slot.open && slot.start > now;
  const editable = manage && !slot.unscheduled;
  const late = !slot.unscheduled && slot.punches[0]?.start > slot.start;
  const missing = slot.punches.some(punch => punch.missingAt <= now);
  const base = available ? "vacant" : slot.mine ? "own" : "";
  const alert = missing ? "missing" : late ? "late" : "";
  const style = ("shift-card " + base + " " + alert).trim();
  const body = <>
    <strong>{slot.name}</strong>
    <span className="shift-plan">{slot.unscheduled ? "Unscheduled" : timeRange(slot)}</span>
    {slot.mine && <small>You</small>}
    {slot.open && <small>{available ? (manage ? "Unassigned" : "Pick up shift") : "Closed"}</small>}
    {slot.punches.length > 0 && <span className="punch-list">
      <b>Actual</b>
      {slot.punches.map(punch => <span key={punch.start}>
        {timeRange(punch, true, missing)}
      </span>)}
    </span>}
    {(late || missing) && <span className="shift-flags">
      {late && <b className="late-flag">Late</b>}
      {missing && <b className="missing-flag">Missing clock-out</b>}
    </span>}
  </>;
  return editable || available
    ? <button className={style} onClick={() => select({ date:slot.date, slot })}>{body}</button>
    : <div className={style}>{body}</div>;
}

function DayColumn({ day, slots, manage, select, now }) {
  const title = formatDate(day, fullDate);
  return <section className="shift-day" aria-label={title}>
    <h3 aria-current={day === isoDay(now) ? "date" : undefined}>
      {formatDate(day, { weekday:"short" })} <span>{Number(day.slice(-2))}</span>
    </h3>
    <div className="day-list">
      {slots.map(slot => <ShiftCard key={slot.id} {...{slot, manage, select, now}} />)}
      {manage && day >= minDate && day <= maxDate
        ? <button className="day-add" aria-label={"Add shift on " + title} onClick={() => select({date:day})}>+ Add</button>
        : slots.length === 0 && <span className="day-empty">No shifts</span>}
    </div>
  </section>;
}

function ClaimShift({ slot, onClose, onClaim }) {
  const [busy, setBusy] = useState(false);
  return <Dialog title="Pick up shift" className="claim-dialog" busy={busy} onClose={onClose}>
    <p>{formatDate(slot.date, fullDate)}</p>
    <strong>{timeRange(slot)} · Pacific</strong>
    <div className="claim-actions">
      <button className="btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
      <button className="btn-primary" disabled={busy} onClick={() => {
        setBusy(true);
        onClaim({action:"claim", id:slot.id, version:slot.version});
      }}>{busy ? "Saving…" : "I’ll work this shift"}</button>
    </div>
  </Dialog>;
}

export default function Schedule({ user }) {
  const manage = canManageStaffing(user.role);
  const [date, setDate] = useState(() => isoDay(Date.now()));
  const [filter, setFilter] = useState("Team");
  const [selection, select] = useState(null);
  const [data, setData] = useState(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState(null);
  const first = weekStart(date);
  const refresh = () => setRevision(v => v + 1);
  const change = next => { setDate(next); setMessage(null); };

  useEffect(() => {
    const request = new AbortController();
    setError("");
    setData(null);
    api("/schedule?first=" + first, { signal:request.signal }).then(result => {
      if (!request.signal.aborted) setData({ ...result, received:Date.now() });
    }).catch(err => { if (!request.signal.aborted) setError(err.message); });
    return () => request.abort();
  }, [first, revision]);

  useEffect(() => {
    if (selection) return;
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [selection]);

  useEffect(() => {
    if (!data || selection) return;
    const deadlines = data.actual.map(punch => punch.missingAt).filter(at => at > data.now);
    if (!deadlines.length) return;
    // Fetch fresh punches at the deadline in case the employee clocked out in another tab.
    const delay = Math.min(...deadlines) - data.now - (Date.now() - data.received);
    const timer = setTimeout(refresh, Math.max(0, delay));
    return () => clearTimeout(timer);
  }, [data, selection]);

  async function save(body) {
    try {
      await post("/schedule", body);
      const count = body.dates?.length;
      const labels = { edit:"Shift updated.", delete:"Shift removed.", claim:"Shift added to your schedule.",
        create:count > 1 ? count + " shifts created." : "Shift created." };
      setMessage({text:labels[body.action]});
      if (count) setDate(body.dates[0]);
      setFilter(body.action === "claim" ? "My shifts" : "Team");
    } catch (err) {
      if (body.action !== "claim") throw err;
      setMessage({text:err.message, failed:true});
    }
    select(null);
    refresh();
  }

  const visible = data && attendanceCards(data).filter(slot => filter === "Team" ||
    (filter === "My shifts" ? slot.mine : slot.open && slot.start > data.now));
  return <div className="schedule">
    <div className="page-header">
      <div><h1 className="title">Schedule</h1><p className="subtitle">Tustin · Pacific time</p></div>
      {manage && <button className="btn-primary" disabled={!data} onClick={() => select({date})}>
        <span aria-hidden="true">+</span> New shift</button>}
    </div>
    <WeekTools {...{date, first, change, refresh}} />
    {message && <p className={message.failed ? "error-banner" : "shift-success"} role={message.failed ? "alert" : "status"}>{message.text}</p>}
    {error ? <div className="error-banner"><span role="alert">{error}</span> <button className="btn-secondary" onClick={refresh}>Retry</button></div>
      : !data ? <p role="status">Loading schedule…</p> : <>
        <div className="schedule-filters">
          {["Team", "My shifts", "Open shifts"].map(label => <button key={label}
            aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}
        </div>
        <div className="shift-week">
          {Array.from({length:7}, (_,index) => {
            const day = addDays(first,index);
            return <DayColumn key={day} day={day} slots={visible.filter(slot => slot.date === day)}
              manage={manage} select={select} now={data.now} />;
          })}
        </div>
      </>}
    {selection && (manage
      ? <SlotEditor {...selection} staff={data.staff} onClose={() => select(null)} onSave={save} />
      : <ClaimShift slot={selection.slot} onClose={() => select(null)} onClaim={save} />)}
  </div>;
}
