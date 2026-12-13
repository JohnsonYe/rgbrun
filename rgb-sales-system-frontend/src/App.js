import { useEffect, useState } from "react";
import { BrowserRouter } from "react-router-dom";
import Navbar from "./components/Navbar/Navbar";
import MainContent from "./components/MainContent/MainContent";
import Modal from "./components/Modal/Modal";
import PartyModal from "./components/Modal/PartyModal";
import SignIn from "./pages/SignIn";
import { api, endSession, post, saveSession, session } from "./api";
import "./App.css";

function Workspace({ user, signOut }) {
  const [modal, setModal] = useState(null);
  const [globalTodaySales, setGlobalTodaySales] = useState([]);
  const sales = { globalTodaySales, setGlobalTodaySales };
  const close = () => setModal(null);
  return (
    <div className="RgbRunSalesApp">
      <BrowserRouter basename={process.env.REACT_APP_BASE_PATH || "/"}>
        <Navbar user={user} signOut={signOut} onCreateSales={() => setModal("sale")}
          onCreateParty={() => setModal("party")} />
        <MainContent user={user} {...sales} />
        {modal === "sale" && <Modal onClose={close} {...sales} />}
        {modal === "party" && <PartyModal onClose={close} />}
      </BrowserRouter>
    </div>
  );
}

export default function App() {
  const [invite, setInvite] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("invite"));
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(() => Boolean(session() && !invite));
  const [error, setError] = useState("");
  useEffect(() => {
    const clear = () => setUser(null);
    window.addEventListener("signed-out", clear);
    if (invite) {
      window.history.replaceState(null, "", window.location.pathname);
      endSession();
    } else if (loading) {
      api("/me").then(result => setUser(result.user)).catch(err => {
        endSession();
        setError(err.message);
      }).finally(() => setLoading(false));
    }
    return () => window.removeEventListener("signed-out", clear);
  }, [invite, loading]);

  function signedIn(result) {
    saveSession(result.token);
    setUser(result.user);
    setError("");
    setInvite(null);
  }

  async function signOut() {
    try {
      if (session()) await post("/logout", {});
    } catch {
      setError("Signed out on this device. The server could not confirm sign-out.");
    } finally {
      endSession();
      setInvite(null);
    }
  }

  if (loading) return <main className="auth-page" role="status">Checking your session…</main>;
  if (!user || user.mustChangePassword) {
    return <SignIn key={invite || user?.email || "login"} user={user} invite={invite}
      signedIn={signedIn} signOut={signOut} initialError={error} />;
  }
  return <Workspace user={user} signOut={signOut} />;
}
