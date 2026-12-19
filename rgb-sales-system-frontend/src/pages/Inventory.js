import { useState } from "react";
import { api } from "../api";
import Dialog from "../components/Modal/Dialog";
import useInventory, { categoryName, dollars, toCents } from "../components/useInventory";
import "./Inventory.css";
import "./Table.css";
import "./SalesShared.css";

function ItemFields({ item }) {
  return (
    <>
      <div className="form-group">
        <label htmlFor="item-name">Item name</label>
        <input id="item-name" name="name" defaultValue={item?.name} required autoFocus
          maxLength={100} pattern=".*\S.*" title="Enter an item name." />
      </div>
      <div className="form-group">
        <label htmlFor="item-category">Category</label>
        <select id="item-category" name="category" defaultValue={item?.category || "SNACK"}>
          <option value="SNACK">Snack</option>
          <option value="DRINK">Drink</option>
        </select>
      </div>
      <div className="item-numbers">
        <div className="form-group">
          <label htmlFor="item-price">Unit price ($)</label>
          <input id="item-price" name="price" required type="number" inputMode="decimal"
            min="0" max="9999.99" step="0.01" defaultValue={item ? dollars(item.priceCents) : ""} />
        </div>
        <div className="form-group">
          <label htmlFor="item-stock">In stock</label>
          <input id="item-stock" name="stock" required type="number" inputMode="numeric"
            min="0" max="999999" defaultValue={item?.stock} />
        </div>
      </div>
    </>
  );
}

function ItemDialog({ item, remove, onClose, onSaved }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title = remove ? "Remove item?" : item ? "Edit item" : "Add item";
  async function save(event) {
    event.preventDefault();
    if (busy || !event.currentTarget.reportValidity()) return;
    const values = new FormData(event.currentTarget);
    const payload = {
      ...(item && { id: item.id, version: item.version }),
      ...(!remove && {
        name: values.get("name").trim(),
        category: values.get("category"),
        priceCents: toCents(values.get("price")),
        stock: Number(values.get("stock")),
      }),
    };
    setBusy(true);
    setError("");
    try {
      const result = await api("/inventory", {
        method: remove ? "DELETE" : item ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      onSaved(result.item);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <Dialog title={title} busy={busy} onClose={onClose}>
      <form method="post" onSubmit={save}>
        {remove ? (
          <p><strong>{item.name}</strong> will disappear from checkout. Past sales will keep their details.</p>
        ) : <ItemFields item={item} />}
        {error && <div className="error-banner" role="alert">{error}</div>}
        <div className="inventory-actions">
          <button type="button" autoFocus={remove} className="btn-row" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className={`btn-row ${remove ? "danger" : "primary"}`} disabled={busy}>
            {busy ? "Saving…" : remove ? "Remove item" : "Save item"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ItemTable({ items, edit }) {
  return (
    <div className="sales-table-wrapper inventory-table">
      <table className="sales-table" aria-label="Inventory">
        <thead>
          <tr>
            <th scope="col">Item name</th>
            <th scope="col">Category</th>
            <th scope="col">Unit price</th>
            <th scope="col">In stock</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <th scope="row">{item.name}</th>
              <td data-label="Category">
                <span className={item.category === "DRINK" ? "badge badge-drink" : "badge badge-snack"}>
                  {categoryName(item.category)}
                </span>
              </td>
              <td data-label="Unit price">${dollars(item.priceCents)}</td>
              <td data-label="In stock">
                {item.stock || <span className="stock-empty">Sold out</span>}
              </td>
              <td>
                <div className="inventory-actions">
                  <button className="btn-row" aria-label={`Edit ${item.name}`}
                    onClick={() => edit({ item })}>Edit</button>
                  <button className="btn-row danger" aria-label={`Remove ${item.name}`}
                    onClick={() => edit({ item, remove: true })}>Remove</button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Inventory() {
  const { items, setItems, loading, error, refresh } = useInventory();
  const [dialog, setDialog] = useState(null);
  const [message, setMessage] = useState("");
  const close = () => setDialog(null);
  function saved(updated) {
    setItems((current) => [
      ...current.filter(({ id }) => id !== dialog.item?.id),
      ...(updated ? [updated] : []),
    ]);
    setMessage(updated ? `${updated.name} saved.` : `${dialog.item.name} removed.`);
    close();
  }

  return (
    <div className="inventory-page">
      <div className="page-header">
        <div>
          <h1 className="title">Inventory</h1>
          <p className="subtitle">Manage prices and stock for snacks and drinks.</p>
        </div>
        <div className="inventory-actions">
          <button className="btn-row" disabled={loading} onClick={() => { setMessage(""); refresh(); }}>Refresh</button>
          <button className="btn-action" disabled={loading || !!error} onClick={() => setDialog({})}>Add item</button>
        </div>
      </div>
      <div role="status" className="inventory-status">{loading ? "Loading inventory…" : message}</div>
      {error && <div role="alert" className="error-banner">{error}</div>}
      {!loading && !error && (items.length ? <ItemTable items={items} edit={setDialog} /> : (
        <div className="empty-state">
          <h3>No items yet</h3>
          <p>Add an item to make it available at checkout.</p>
        </div>
      ))}
      {dialog && <ItemDialog {...dialog} onClose={close} onSaved={saved} />}
    </div>
  );
}
