import { useEffect, useId, useRef, useState } from "react";
import { categoryName, dollars } from "../useInventory";
import "./ItemSearch.css";

const filters = { ALL: "All items", SNACK: "Snacks", DRINK: "Drinks" };

export default function ItemSearch({ items, lines, onAdd, busy }) {
  const id = useId();
  const input = useRef(null);
  const [category, setCategory] = useState("ALL");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(null);
  const selected = new Set(lines.map(line => line.item.id));
  const term = query.trim().toLowerCase();
  const matches = items.filter(item => (category === "ALL" || category === item.category)
    && item.name.toLowerCase().includes(term));
  const available = matches.filter(item => item.stock && !selected.has(item.id));
  const full = lines.length >= 50;
  const expanded = open && !busy && !full;
  const activeId = expanded && active ? id + active : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  function reset(show) {
    setActive(null);
    setQuery("");
    setOpen(show);
  }

  function choose(item) {
    if (!item || !item.stock || selected.has(item.id) || full || busy) return;
    onAdd(item);
    reset(false);
  }

  function navigate(event) {
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    if (key === "Escape" && expanded) {
      event.preventDefault();
      reset(false);
    } else if (key === "Enter") {
      event.preventDefault();
      if (!expanded) setOpen(true);
      else if (active) choose(available.find(item => item.id === active));
      else if (available.length === 1) choose(available[0]);
      else setActive(available[0]?.id);
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      const index = available.findIndex(item => item.id === active);
      const next = key === "ArrowDown" ? index + 1 : index <= 0 ? available.length - 1 : index - 1;
      setActive(available[next]?.id ?? available[0]?.id);
    }
  }

  return (
    <div className="item-search">
      <div className="toggle-button" role="group" aria-label="Filter by category">
        {Object.entries(filters).map(([value, label]) => (
          <button key={value} type="button" disabled={busy || full} aria-pressed={category === value}
            className={category === value ? "toggle-option active" : "toggle-option"}
            onClick={() => { setCategory(value); reset(true); input.current.focus(); }}>
            {label}
          </button>
        ))}
      </div>
      <div className="item-picker">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
        </svg>
        <input ref={input} autoFocus type="text" role="combobox" aria-label="Search items"
          autoComplete="off" aria-autocomplete="list" aria-expanded={expanded}
          aria-controls={expanded ? id : undefined} aria-activedescendant={activeId}
          placeholder={full ? "50 items selected" : category === "ALL" ? "Search snacks and drinks"
            : "Search " + filters[category].toLowerCase()}
          disabled={busy || full} value={query} onKeyDown={navigate}
          onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
          // Keep the initial list in place so the centered dialog cannot move during a click.
          onBlur={() => { if (lines.length) reset(false); }}
          onChange={e => { setQuery(e.target.value); setActive(null); setOpen(true); }} />
        {expanded && (
          <div className={lines.length ? "item-results floating" : "item-results"}
            onPointerDown={e => e.preventDefault()}>
            <ul role="listbox" id={id} aria-label="Inventory items">
              {matches.map(item => {
                const added = selected.has(item.id);
                return (
                  <li key={item.id} role="option" id={id + item.id}
                    aria-selected={item.id === active} aria-disabled={added || !item.stock}
                    onClick={() => choose(item)}>
                    <div>
                      <strong>{item.name}</strong>
                      <span>{categoryName(item.category)} · {added ? "Added" : item.stock ? item.stock + " in stock" : "Sold out"}</span>
                    </div>
                    <strong>${dollars(item.priceCents)}</strong>
                  </li>
                );
              })}
            </ul>
            {!matches.length && <p role="status">No matches. Try another name or category.</p>}
          </div>
        )}
      </div>
    </div>
  );
}
