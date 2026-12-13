import { useLayoutEffect, useRef } from "react";
import "./Modal.css";

export default function Dialog({ title, onClose, busy, children, className = "" }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      className={`modal ${className}`}
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="modal-header">
        <h1 className="modal-title">{title}</h1>
        <button type="button" className="close-btn" onClick={onClose} disabled={busy} aria-label="Close">
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}
