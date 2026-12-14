import { useEffect, useRef, useState } from "react";
import { api, post } from "../api";
import { roleLabel, roleNames } from "../roles";
import Dialog from "../components/Modal/Dialog";
import "./Management.css";

const titles = {
  invite: "Invite by email", create: "Add employee", reset: "Reset password?", role: "Change role?",
};
const labels = {
  invite: "Send invitation", create: "Create employee", reset: "Confirm reset", role: "Confirm change",
};

const invited = person => ({ ...person, invited: true });

function uniqueStaff(people) {
  const byEmail = new Map(people.map(person => [person.email.toLowerCase(), person]));
  return Array.from(byEmail.values());
}

function TeamDialog({ action, person, nextRole, close, saved }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const replaceInvite = action === "role" && person.invited;

  async function submit(event) {
    event.preventDefault();
    if (busy || !event.currentTarget.reportValidity()) return;
    const fields = new FormData(event.currentTarget);
    const email = person?.email || fields.get("email").trim();
    const name = fields.get("name")?.trim();
    setBusy(true);
    setError("");
    try {
      if (action === "invite" || replaceInvite) {
        const role = replaceInvite ? nextRole : fields.get("role");
        const result = await post("/invite", { email, name: person?.name ?? name, role });
        saved(invited(result), "Invitation sent to " + email + ". The link expires in 24 hours.");
      } else {
        const result = await post("/users", { action, email, name, role: action === "role" ? nextRole : undefined });
        saved(result.user, action === "reset" ? "Password reset." : "Account saved.");
      }
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Dialog title={replaceInvite ? "Change invited role?" : titles[action]} busy={busy} onClose={close}>
      <form method="post" onSubmit={submit}>
        {person ? (
          <p className="team-notice">
            {action === "reset" ? <>Restore the temporary password for <strong>{person.email}</strong>?
              They’ll need to set a new password at their next sign-in.</> :
              <>Change the role for <strong>{person.email}</strong> to <strong>{roleNames[nextRole]}</strong>?{" "}
                {replaceInvite
                  ? "We’ll email a new invitation that expires in 24 hours. The previous link will stop working."
                  : "This will sign them out."}
              </>}
          </p>
        ) : <>
          <div className="form-group">
            <label htmlFor="staff-name">Full name</label>
            <input id="staff-name" name="name" autoComplete="off" required maxLength={100}
              pattern=".*\S.*" title="Enter a full name." />
          </div>
          <div className="form-group">
            <label htmlFor="staff-email">Email</label>
            <input id="staff-email" type="email" name="email" autoComplete="off" required maxLength={254} />
          </div>
          {action === "invite" ? <>
            <div className="form-group">
              <label htmlFor="role">Role</label>
              <select id="role" name="role">
                {Object.entries(roleNames).map(([role, label]) =>
                  <option key={role} value={role}>{label}</option>)}
              </select>
            </div>
            <p>Managers can edit inventory and schedules. Admins can also manage staff and timecards. The link expires in 24 hours and replaces any previous invitation.</p>
          </> : <p>For in-person setup, share the temporary employee password privately. They’ll change it at first sign-in.</p>}
        </>}
        {error && <div className="error-banner" role="alert">{error}</div>}
        <div className="staff-actions">
          <button type="button" className="btn-secondary" disabled={busy} onClick={close}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? "Please wait…" : replaceInvite ? "Send new invitation" : labels[action]}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export default function Team({ user }) {
  const [users, setUsers] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const pendingLoad = useRef(null);

  useEffect(() => {
    async function refresh() {
      if (document.hidden) return;
      pendingLoad.current?.abort();
      const request = new AbortController();
      pendingLoad.current = request;
      try {
        const { users, invitations = [] } = await api("/users", { signal: request.signal });
        if (request.signal.aborted) return;
        setError("");
        // Prefer the active account if someone accepts while the list loads.
        setUsers(uniqueStaff([...invitations.map(invited), ...users]));
      } catch (err) {
        if (!request.signal.aborted) setError(err.message);
      }
    }
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      pendingLoad.current?.abort();
    };
  }, []);

  function saved(updated, status) {
    pendingLoad.current?.abort();
    setError("");
    setUsers(current => uniqueStaff([...current, updated]));
    setMessage(status);
    setDialog(null);
  }

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="title">Team</h1>
          <p className="subtitle">Manage staff access and sign-in.</p>
        </div>
        <div className="staff-actions">
          <button className="btn-secondary" disabled={!users} onClick={() => setDialog({ action: "create" })}>Add employee</button>
          <button className="btn-primary" disabled={!users} onClick={() => setDialog({ action: "invite" })}>Invite by email</button>
        </div>
      </div>
      {error && <div role="alert" className="error-banner">{error}</div>}
      <div role="status" className="staff-status">{users ? message : !error && "Loading team…"}</div>
      {users && <div className="sales-table-wrapper staff">
        <table className="sales-table" aria-label="Staff accounts">
          <thead><tr><th>Team member</th><th>Role</th><th>Sign-in status</th><th>Actions</th></tr></thead>
          <tbody>{users.map(person => {
            const name = person.name?.trim();
            const status = person.invited ? "Invited" : person.mustChangePassword ? "Password required" : "Active";
            const editable = !person.isRoot && user.email !== person.email;
            return (
              <tr key={person.email}>
                <td className="staff-identity">
                  <strong dir="auto">{name || person.email}</strong>
                  {name && name !== person.email && <span>{person.email}</span>}
                </td>
                <td>{roleLabel(person)}</td>
                <td><span className={status === "Active" ? "active-staff" : "pending"}>{status}</span>
                  {editable && person.mustChangePassword && <small className="setup-note">
                    They must set a personal password before promotion.
                  </small>}
                </td>
                <td><div className="staff-actions">
                  {!editable && (person.email === user.email ? "You" : "Protected")}
                  {editable && !person.mustChangePassword && Object.keys(roleNames)
                    .filter(role => role !== person.role)
                    .map(nextRole => <button key={nextRole} className="btn-row"
                      onClick={() => setDialog({ action: "role", person, nextRole })}>
                      Make {nextRole}
                    </button>)}
                  {editable && !person.invited && person.role === "employee" && <button className="btn-row"
                    onClick={() => setDialog({ action: "reset", person })}>Reset password</button>}
                </div></td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>}
      {dialog && <TeamDialog {...dialog} close={() => setDialog(null)} saved={saved} />}
    </>
  );
}
