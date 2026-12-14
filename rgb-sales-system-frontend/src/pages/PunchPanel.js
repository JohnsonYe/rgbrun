import { useEffect, useRef, useState } from "react";
import { post } from "../api";

const rad = angle => angle * Math.PI / 180;
const deviceTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit", second: "2-digit",
});
const started = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});

function elapsed(ms) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(part => String(part).padStart(2, "0")).join(":");
}

function readPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) throw new Error("Location is unavailable. Use a browser with location access.");
    navigator.geolocation.getCurrentPosition(resolve, err => reject(new Error(err.code === 1
      ? "Allow location in your browser settings, then check again."
      : "Couldn’t get a location. Move near a window and check again.")),
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  });
}

async function checkSite(site) {
  const { coords, timestamp } = await readPosition();
  const { latitude, longitude, accuracy } = coords;
  if (![latitude, longitude, accuracy, timestamp].every(Number.isFinite) ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || accuracy <= 0 || accuracy > site.maxAccuracyMeters) {
    throw new Error("Enable precise location on your device and check again.");
  }
  const age = Date.now() - timestamp;
  if (age > site.maxAgeMs || age < -10000) throw new Error("Location expired. Check again.");
  const a = Math.sin(rad(latitude - site.latitude) / 2) ** 2 +
    Math.cos(rad(site.latitude)) * Math.cos(rad(latitude)) * Math.sin(rad(longitude - site.longitude) / 2) ** 2;
  const meters = 2 * 6371008.8 * Math.asin(Math.sqrt(Math.min(1, a)));
  if (meters > site.radiusMeters + 1e-7) {
    throw new Error("You’re outside the 1-mile radius. Check again at RGB Run.");
  }
  if (meters + accuracy > site.radiusMeters + 1e-7) {
    throw new Error("Location is too close to the boundary to verify. Move closer to RGB Run and check again.");
  }
  return { latitude, longitude, accuracy, timestamp };
}

export default function PunchPanel({ site, open, now, saved }) {
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [expires, setExpires] = useState(0);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (!expires) return;
    const clear = () => setExpires(0);
    const timer = window.setTimeout(clear, Math.max(0, expires - Date.now()));
    document.addEventListener("visibilitychange", clear);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", clear);
    };
  }, [expires]);

  async function punch(action) {
    if (busy || (action === "in" && Date.now() >= expires)) return;
    setBusy(action);
    setError("");
    setExpires(0);
    try {
      if (action === "out") {
        await post("/time", { action, id: open.id });
      } else {
        setChecked(true);
        // Always obtain a new fix at punch time, even when the earlier check passed.
        const location = await checkSite(site);
        if (!active.current) return;
        if (action === "check") {
          setExpires(location.timestamp + site.maxAgeMs);
          return;
        }
        await post("/time", { action, location });
      }
      if (active.current) saved(action === "in" ? "Clocked in." : "Clocked out.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="punch-panel" aria-label="Current shift">
      <div className="punch-time">
        <span className={"clock-status" + (open ? " working" : "")}>{open ? "On the clock" : "Clocked out"}</span>
        <strong>{open ? elapsed(now - open.start) : deviceTime.format(now)}</strong>
        <span>{open ? "Started " + started.format(open.start) : "Pacific time"}</span>
      </div>
      <div className="punch-worksite">
        <strong>RGB Run · Tustin</strong>
        <span>{site.address}</span>
        <p>{open ? "You can clock out anywhere. Your network IP and browser are recorded." :
          "Clock in within 1 mile. We save location at clock-in and network IP and browser details at both punches."}</p>
        <div className="punch-notice" role="status">
          {busy === "check" ? "Checking location…" : expires > Date.now() ? "Location verified · Within 1 mile" : ""}
        </div>
        {error && <div role="alert" className="punch-error">{error}</div>}
        <div className="punch-actions">
          {open ? <button className="btn-primary" disabled={!!busy} onClick={() => punch("out")}>
            {busy ? "Saving…" : "Clock out"}</button> : <>
            <button className="btn-secondary" disabled={!!busy} onClick={() => punch("check")}>
              {checked ? "Check again" : "Check location"}
            </button>
            <button className="btn-primary" disabled={!!busy || expires <= Date.now()} onClick={() => punch("in")}>
              {busy === "in" ? "Saving…" : "Clock in"}
            </button>
          </>}
        </div>
      </div>
    </section>
  );
}
