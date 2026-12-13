import { useState } from "react";
import useInventory, { dollars, toCents } from "../useInventory";

function SnackLine({ line, update, remove, busy }) {
  const { item, quantity, price, reason } = line;
  const { id, name, stock, priceCents } = item;
  const override = price !== "" && toCents(price) !== priceCents;
  return (
    <fieldset className="snack-line" disabled={busy}>
      <legend>{name}</legend>
      <div className="snack-meta">
        <span>{stock} available · ${dollars(priceCents)} each</span>
        <button type="button" className="btn-row" aria-label={`Remove ${name}`} onClick={remove}>
          Remove
        </button>
      </div>
      <div className="snack-numbers">
        <div className="form-group">
          <label htmlFor={`qty-${id}`}>Quantity</label>
          <input id={`qty-${id}`} name={`qty-${id}`} aria-label={`Quantity for ${name}`}
            type="number" inputMode="numeric" required min="1" max={stock}
            value={quantity} onChange={(e) => update({ quantity: e.target.value })} />
        </div>
        <div className="form-group">
          <label htmlFor={`price-${id}`}>Unit price ($)</label>
          <input id={`price-${id}`} name={`price-${id}`} aria-label={`Unit price ($) for ${name}`}
            type="number" inputMode="decimal" required min="0" max="9999.99" step="0.01"
            value={price} onChange={(e) => update({ price: e.target.value })} />
        </div>
      </div>
      {override && (
        <div className="form-group">
          <label htmlFor={`reason-${id}`}>Reason for override (required)</label>
          <input id={`reason-${id}`} name={`reason-${id}`} aria-label={`Reason for override for ${name}`}
            required pattern=".*\S.*" maxLength={500} title="Enter a reason for the price change."
            value={reason} onChange={(e) => update({ reason: e.target.value })} />
        </div>
      )}
    </fieldset>
  );
}

function saleLine({ item, price, quantity, reason }) {
  const unitPriceCents = toCents(price);
  return {
    id: item.id, name: item.name, priceCents: item.priceCents,
    quantity: Number(quantity), unitPriceCents,
    ...(unitPriceCents !== item.priceCents && { reason: reason.trim() }),
  };
}

export default function SnacksForm({ submit, busy }) {
  const { items, loading, error, refresh } = useInventory();
  const [checkoutId] = useState(() => crypto.randomUUID());
  const [lines, setLines] = useState([]);
  const [paymentType, setPayment] = useState("CARD");
  const total = lines.reduce((sum, line) => sum + line.quantity * toCents(line.price), 0);

  function addItem(id) {
    const item = items.find((entry) => entry.id === id);
    if (item) setLines([...lines, { item, quantity: 1, price: dollars(item.priceCents), reason: "" }]);
  }

  if (loading) return <p>Loading snacks…</p>;
  if (error) return <p role="alert">{error} <button className="btn-row" onClick={refresh}>Try again</button></p>;
  if (!items.length) return <p>No snacks yet. Ask an admin to add items to inventory.</p>;

  return (
    <form method="post" onSubmit={(e) => {
      e.preventDefault();
      if (lines.length && e.currentTarget.reportValidity()) submit({ checkoutId, salesType: "SNACK", paymentType, items: lines.map(saleLine) });
    }}>
      <div className="form-group">
        <label htmlFor="add-snack">Add snack</label>
        <select id="add-snack" name="snack" value="" disabled={busy || lines.length >= 50}
          onChange={(e) => addItem(e.target.value)}>
          <option disabled value="">{lines.length >= 50 ? "50 items selected" : "Choose a snack"}</option>
          {items.map((item) => (
            <option key={item.id} value={item.id}
              disabled={!item.stock || lines.some((line) => line.item.id === item.id)}>
              {item.name} · ${dollars(item.priceCents)} · {item.stock ? `${item.stock} in stock` : "Sold out"}
            </option>
          ))}
        </select>
      </div>
      {!items.some((item) => item.stock > 0) && <p>All snacks are sold out.</p>}
      {lines.map((line) => (
        <SnackLine key={line.item.id} line={line} busy={busy}
          update={(patch) => setLines(lines.map((entry) => entry === line ? { ...entry, ...patch } : entry))}
          remove={() => setLines(lines.filter((entry) => entry !== line))} />
      ))}
      {lines.length > 0 && (
        <>
          <div className="toggle-button" role="group" aria-label="Payment type">
            {["Card", "Cash"].map((label) => (
              <button type="button" key={label} disabled={busy} aria-pressed={paymentType === label.toUpperCase()}
                className={`toggle-option ${paymentType === label.toUpperCase() ? "active" : ""}`}
                onClick={() => setPayment(label.toUpperCase())}>{label}</button>
            ))}
          </div>
          <button type="submit" className="submit-btn" disabled={busy}>
            {busy ? "Recording…" : `Record sale · $${dollars(total)}`}
          </button>
        </>
      )}
    </form>
  );
}
