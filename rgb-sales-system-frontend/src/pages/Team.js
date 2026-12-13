import { useEffect, useState } from "react";
import { api, post } from "../api";
import Dialog from "../components/Modal/Dialog";
import "./Management.css";

const titles = {
  invite: "Invite by email", create: "Add employee", reset: "Reset password?", role: "Change role?",
};
const labels = {
  invite: "Send invitation", create: "Create employee", reset: "Confirm reset", role: "Confirm change",
};

function TeamDialog({ action, person, close, saved }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const nextRole = person?.role === "admin" ? "employee" : "admin";

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const email = person?.email || fields.get("email").trim();
    setBusy(true);
    setError("");
    try {
      if (action === "invite") {
        await post("/invite", { email, role: fields.get("role") });
        saved(null, "Invitation sent to " + email + ". The link expires in 48 hours.");
      } else {
        const result = await post("/users", { action, email, role: action === "role" ? nextRole : undefined });
        saved(result.user, action === "reset" ? "Password reset." : "Account saved.");
      }
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <Dialog title={titles[action]} busy={busy} onClose={close}>
      <form method="post" onSubmit={submit}>
        {person ? (
          <p className="team-notice">
            {action === "reset" ? <>Restore the temporary password for <strong>{person.email}</strong>?
              They’ll need to set a new password at their next sign-in.</> :
              <>Make <strong>{person.email}</strong> an {nextRole}? This will sign them out.</>}
          </p>
        ) : <>
          <div className="form-group">
            <label htmlFor="staff-email">Email</label>
            <input id="staff-email" type="email" name="email" autoComplete="off" required maxLength={254} />
          </div>
          {action === "invite" ? <>
            <div className="form-group">
              <label htmlFor="role">Role</label>
              <select id="role" name="role">
                <option value="employee">Employee</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <p>Admins can manage staff and stock. The link expires in 48 hours. Sending another invite replaces the previous link.</p>
          </> : <p>For in-person setup, share the temporary employee password privately. They’ll change it at first sign-in.</p>}
        </>}
        {error && <div className="error-banner" role="alert">{error}</div>}
        <div className="staff-actions">
          <button type="button" className="btn-secondary" disabled={busy} onClick={close}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Please wait…" : labels[action]}</button>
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
  useEffect(() => {
    api("/users").then(result => setUsers(result.users)).catch(err => setError(err.message));
  }, []);

  function saved(updated, status) {
    if (updated) setUsers(current => [...current.filter(u => u.email !== updated.email), updated]);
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
          <thead><tr><th>Email</th><th>Role</th><th>Sign-in status</th><th>Actions</th></tr></thead>
          <tbody>{users.map(person => {
            const editable = !person.isRoot && user.email !== person.email;
            return (
              <tr key={person.email}>
                <td>{person.email}</td>
                <td>{person.isRoot ? "Root admin" : person.role === "admin" ? "Admin" : "Employee"}</td>
                <td><span className={person.mustChangePassword ? "pending" : "active-staff"}>
                  {person.mustChangePassword ? "Password required" : "Active"}
                </span></td>
                <td><div className="staff-actions">
                  {!editable && (person.email === user.email ? "You" : "Protected")}
                  {editable && !person.mustChangePassword && <button className="btn-row"
                    onClick={() => setDialog({ action: "role", person })}>
                    Make {person.role === "admin" ? "employee" : "admin"}
                  </button>}
                  {editable && person.role === "employee" && <button className="btn-row"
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
