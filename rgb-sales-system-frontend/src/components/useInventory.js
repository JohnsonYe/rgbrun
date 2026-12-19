import { useEffect, useState } from "react";
import { api } from "../api";

export const categoryName = category => category === "DRINK" ? "Drink" : "Snack";
export const dollars = (cents) => (cents / 100).toFixed(2);
export const toCents = (amount) => Math.round(Number(amount) * 100);

export default function useInventory() {
  const [items, setItems] = useState([]);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const refresh = () => setRevision((n) => n + 1);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api("/inventory")
      .then(({ items }) => { if (active) setItems(items.map(item => ({ category: "SNACK", ...item }))); })
      .catch((e) => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);

  return {
    items: [...items].sort((a, b) => a.name.localeCompare(b.name)),
    setItems, loading, error, refresh,
  };
}
