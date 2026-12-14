import { useState, useRef } from "react";
import { NavLink } from "react-router-dom";
import { canManageStaffing, roleLabel } from "../../roles";
import "./Navbar.css";

function Account({ user, signOut }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  return (
    <div className="account" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }} onKeyDown={event => {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current.focus();
      }
    }}>
      <button className="avatar" ref={trigger} aria-label="Account" aria-expanded={open}
        title={user.email} onClick={() => setOpen(!open)}>{user.email[0].toUpperCase()}</button>
      {open && <div className="account-panel">
        <strong>{user.email}</strong>
        <p>{roleLabel(user)}</p>
        <button className="btn-secondary" onClick={signOut}>Sign out</button>
      </div>}
    </div>
  );
}

export default function Navbar({ onCreateSales, onCreateParty, user, signOut }) {
  return (
    <nav className="navbar" aria-label="Main">
      <NavLink to="/" className="navbar-brand">
        <span className="run-mark" aria-hidden="true" />RGB Run
      </NavLink>
      <div className="navbar-center">
        <NavLink to="/" end>Today</NavLink>
        <NavLink to="/time">Time clock</NavLink>
        <NavLink to="/schedule">Schedule</NavLink>
        <NavLink to="/history-sales">History</NavLink>
        <NavLink to="/party-sales">Party</NavLink>
        {canManageStaffing(user.role) && <NavLink to="/inventory">Inventory</NavLink>}
        {user.role === "admin" && <>
          <NavLink to="/team">Team</NavLink>
          <NavLink to="/audit">Activity</NavLink>
        </>}
      </div>
      <div className="navbar-right">
        <button className="btn-secondary" onClick={onCreateParty}><span aria-hidden="true">+</span>Party</button>
        <button className="btn-primary" onClick={onCreateSales}><span aria-hidden="true">+</span>Sale</button>
        <Account user={user} signOut={signOut} />
      </div>
    </nav>
  );
}
