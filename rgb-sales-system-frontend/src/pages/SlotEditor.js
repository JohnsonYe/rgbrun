import { useState } from "react";
import Dialog from "../components/Modal/Dialog";
import { addDays, clockValue, formatDate, timeRange } from "./scheduleCalendar";
import "./SlotEditor.css";

const minDate = "1970-01-07";
const maxDate = "9999-12-20";
const validDate = date => date.length === 10 && date >= minDate && date <= maxDate;
const fullDate = { month: "long", day: "numeric", year: "numeric" };
const titles = { create: "New shift", edit: "Edit shift", copy: "Copy shift", delete: "Delete shift" };
const submitLabels = { create: "Create shift", edit: "Save changes", copy: "Copy to dates" };
const monthStart = date => date.slice(0, 7) + "-01";

function DatePicker({ initialDate, exclude, dates, setDates }) {
  const [month, setMonth] = useState(() => monthStart(initialDate));
  const offset = new Date(month + "T00:00:00Z").getUTCDay();
  const count = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();

  function toggle(day) {
    setDates(dates.includes(day) ? dates.filter(date => date !== day) : [...dates, day].sort());
  }

  return (
    <section className="slot-picker" aria-label="Select shift dates">
      <div className="slot-picker-nav">
        <button type="button" aria-label="Previous month" disabled={month === monthStart(minDate)}
          onClick={() => setMonth(monthStart(addDays(month, -1)))}>‹</button>
        <strong aria-live="polite">{formatDate(month, { month: "long", year: "numeric" })}</strong>
        <button type="button" aria-label="Next month" disabled={month === monthStart(maxDate)}
          onClick={() => setMonth(addDays(month, count))}>›</button>
      </div>
      <div className="slot-days">
        {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map(day => <span key={day} aria-hidden="true">{day}</span>)}
        {Array.from({ length: count }, (_, index) => {
          const day = addDays(month, index);
          const selected = dates.includes(day);
          return (
            <button type="button" key={day} style={index === 0 ? { gridColumnStart: offset + 1 } : undefined}
              aria-label={formatDate(day, fullDate)} aria-pressed={selected} onClick={() => toggle(day)}
              disabled={!validDate(day) || day === exclude || (!selected && dates.length >= 31)}>{index + 1}</button>
          );
        })}
      </div>
      <div className="slot-picker-count">
        <span role="status">{dates.length} of 31 dates selected</span>
        {dates.length > 0 && <button type="button" onClick={() => setDates([])}>Clear dates</button>}
      </div>
      {dates.length > 0 && <p className="slot-list">{dates.map(day =>
        formatDate(day, { month: "short", day: "numeric", year: "numeric" })).join(" · ")}</p>}
    </section>
  );
}

function ShiftFields({ staff, draft, update, previous }) {
  const { start, end, email } = draft;
  return (
    <>
      <div className="slot-hours">
        <label>Start time<input required type="time" value={start} onChange={e => update({ start: e.target.value })} /></label>
        <label>End time<input required type="time" value={end} onChange={e => update({ end: e.target.value })} /></label>
      </div>
      <p className="slot-hint" aria-live="polite">
        Pacific time{start && end && end < start && " · Ends the next day"}
        {start && start === end && " · Choose different start and end times."}
      </p>
      <label>Assign to
        <select value={email} onChange={e => update({ email: e.target.value })}>
          <option value="">Open shift</option>
          {staff.map(person => <option key={person.email} value={person.email}>
            {person.name ? person.name + " · " + person.email : person.email}
          </option>)}
        </select>
      </label>
      {!email && <label className="notify-open">
        <input type="checkbox" checked={draft.notifyOpen} onChange={e => update({notifyOpen:e.target.checked})}/>
        Email all employees
      </label>}
      <p className="slot-hint" aria-live="polite">
        {!email && "Only upcoming shifts are announced. The person who posted the shift gets an email when it’s claimed."}
        {!email && previous && " The previous assignee will be emailed."}
        {email && (!previous ? "The assignee will receive the shift details by email."
          : previous !== email ? "The previous and new assignees will both receive an email."
          : "The assignee will be emailed if the date or hours change.")}
      </p>
    </>
  );
}

function ShiftForm({ mode, originalDate, previous, staff, fields, update, busy, changeMode, cancel, submit }) {
  const [multiple, setMultiple] = useState(false);
  const { start, end, dates } = fields;
  return (
    <form onSubmit={submit}>
      <fieldset disabled={busy}>
        {multiple || mode === "copy"
          ? <DatePicker initialDate={dates[0] || originalDate} exclude={originalDate}
             dates={dates} setDates={days => update({ dates: days })} />
          : <div className="slot-date">
            <label>Date<input required type="date" min={minDate} max={maxDate} value={dates[0]}
              onChange={e => update({ dates: [e.target.value] })} /></label>
            {mode === "create" && <button type="button" className="btn-secondary" disabled={!validDate(dates[0])}
              onClick={() => setMultiple(true)}>Add dates</button>}
          </div>}
        <ShiftFields staff={staff} previous={previous} draft={fields} update={update} />
        <div className="slot-actions">
          {mode === "edit" && <>
            <button type="button" className="slot-delete" onClick={() => changeMode("delete")}>Delete shift</button>
            <button type="button" className="btn-secondary" onClick={() => changeMode("copy")}>Copy shift</button>
          </>}
          {mode !== "edit" && <button type="button" className="btn-secondary"
            onClick={cancel}>Cancel</button>}
          <button className="btn-primary" type="submit" disabled={!dates.length || start === end}>
            {busy ? "Saving…" : submitLabels[mode]}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

export default function SlotEditor({ slot, date, staff, onClose, onSave }) {
  const [mode, setMode] = useState(slot ? "edit" : "create");
  const [draft, setDraft] = useState(() => ({
    email: slot?.email || "",
    notifyOpen: !slot || Boolean(slot.email),
    start: slot ? clockValue(slot.start) : "09:00",
    end: slot ? clockValue(slot.end) : "17:00",
    dates: [slot?.date || date],
  }));
  const [copy, setCopy] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fields = copy || draft;
  const identity = slot && { id: slot.id, version: slot.version };
  const { start, end, email, dates } = fields;

  function update(changes) {
    const setFields = copy ? setCopy : setDraft;
    setFields({ ...fields, ...changes });
  }

  function changeMode(next) {
    setMode(next);
    setError("");
    setCopy(next === "copy" ? { ...draft, dates: [], notifyOpen:true } : null);
  }

  async function save(body) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await onSave(body);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    if (!dates.length || !dates.every(validDate) || !start || !end || start === end) return;
    const changes = { dates, start, end, email: email || null, ...(!email && {notifyOpen:fields.notifyOpen}) };
    save(mode === "edit" ? { action: "edit", ...identity, ...changes } : { action: "create", ...changes });
  }

  return (
    <Dialog title={titles[mode]} className="slot-editor" busy={busy} onClose={onClose}>
      {mode === "delete" ? <>
        <p>Remove the {timeRange(slot)} Pacific shift on {formatDate(slot.date, fullDate)}
          {slot.email ? " for " + slot.email : ""}?</p>
        {slot.email && <p className="slot-hint">The assignee will be notified by email.</p>}
        <div className="slot-actions">
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => changeMode("edit")}>Cancel</button>
          <button type="button" className="btn-primary slot-confirm" disabled={busy}
            onClick={() => save({ action: "delete", ...identity })}>Confirm delete</button>
        </div>
      </> : (
        <ShiftForm mode={mode} originalDate={slot?.date} staff={staff} previous={mode === "edit" ? slot.email : null}
          fields={fields} update={update} busy={busy} changeMode={changeMode}
          cancel={mode === "copy" ? () => changeMode("edit") : onClose} submit={submit} />
      )}
      {error && <div className="error-banner" role="alert">{error}</div>}
    </Dialog>
  );
}
