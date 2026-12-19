import React, { useState } from "react";
import { api } from "../../api";
import Dialog from "./Dialog";
import CheckoutForm from "./CheckoutForm";

export default function Modal({ onClose, setGlobalTodaySales }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    async function submit(sale) {
        if (busy) return;
        setBusy(true);
        setError("");
        try {
            const result = await api("/sales", { method: "POST", body: JSON.stringify(sale) });
            setGlobalTodaySales((sales) => [...sales, result.salesData]);
            onClose();
        } catch (e) {
            setError(e.message);
            setBusy(false);
        }
    }

    return (
        <Dialog title="Create Sale" onClose={onClose} busy={busy}>
            <CheckoutForm submit={submit} busy={busy} />
            {error && <p role="alert" className="error-banner">{error}</p>}
        </Dialog>
    );
}
