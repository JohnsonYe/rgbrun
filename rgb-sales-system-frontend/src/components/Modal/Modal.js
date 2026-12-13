import React, { useState } from "react";
import { GAME_PRICE, GAME_TYPE, CHALLENGE_GAME_PRICE, SALES_TYPE } from "../../constants/GameConstant";
import DFRINK_ITEM_LIST from "../../constants/DrinkConstant";
import { api } from "../../api";
import Dialog from "./Dialog";
import SnacksForm from "./SnacksForm";

const FORMS = { Games: SalesForm, Drinks: DrinksForm, Snacks: SnacksForm };

function Modal({ onClose, setGlobalTodaySales }) {
    const [activeForm, setActiveForm] = useState("Games");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const Form = FORMS[activeForm];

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
            <div className="form-switch" role="group" aria-label="Sale category">
                {Object.keys(FORMS).map((name) => (
                    <button type="button" key={name} aria-pressed={name === activeForm}
                        className={`form-switch-btn ${name === activeForm ? "active" : ""}`}
                        onClick={() => { setActiveForm(name); setError(""); }} disabled={busy}>
                        {name}
                    </button>
                ))}
            </div>
            <Form submit={submit} busy={busy} />
            {error && <p role="alert" className="error-banner">{error}</p>}
        </Dialog>
    );
}

function SalesForm({ submit, busy }) {
    const [quantity, setQuantity] = useState(2);
    const [kidQuantity, setKidQuantity] = useState(0);
    const [discount, setDiscount] = useState(0);
    const [totalAmount, setTotalAmount] = useState(quantity * GAME_PRICE[quantity]);
    const [comment, setComment] = useState("");
    const [paymentType, setPaymentType] = useState("CARD");
    const [gameType, setGameType] = useState(GAME_TYPE.NORMAL);
    const [isCommentUpdated, setIsCommentUpdated] = useState(false);

    const calculateTotal = (adultQty, kidQty, disc, type = GAME_TYPE.NORMAL) => {
        let pricePerPerson = 0;
        const totalQty = adultQty + kidQty;

        if (type === GAME_TYPE.CHALLENGE) {
            pricePerPerson = CHALLENGE_GAME_PRICE;
        } else {
            if (totalQty < 2) pricePerPerson = GAME_PRICE[2];
            else if (totalQty > 10) pricePerPerson = GAME_PRICE[10];
            else pricePerPerson = GAME_PRICE[totalQty];
        }

        const baseAmount = adultQty * pricePerPerson;
        const baseKidAmount = kidQty * pricePerPerson * 0.5;
        const discountedAmount = baseAmount - baseAmount * (disc / 100) + baseKidAmount;
        const roundedAmount = Math.ceil(discountedAmount * 100) / 100;

        setComment(adultQty + " adults and " + kidQty + " kids under 4ft");
        setTotalAmount(roundedAmount);
        setIsCommentUpdated(true);
        return roundedAmount;
    };

    const handleQuantityChange = (e) => {
        const qty = Math.max(parseInt(e.target.value, 10), 0);
        setQuantity(qty);
        calculateTotal(qty, kidQuantity, discount, gameType);
    };

    const handleKidQuantityChange = (e) => {
        const qty = Math.max(parseInt(e.target.value, 10), 0);
        setKidQuantity(qty);
        calculateTotal(quantity, qty, discount, gameType);
    };

    const handleDiscountChange = (e) => {
        const disc = Math.max(0, parseFloat(e.target.value) || 0);
        setDiscount(disc);
        calculateTotal(quantity, kidQuantity, disc, gameType);
    };

    const handleTotalAmountChange = (e) => {
        const originalTotalAmount = calculateTotal(quantity, kidQuantity, discount, gameType);
        const overridedAmount = Math.max(0, parseFloat(e.target.value) || 0);
        setTotalAmount(overridedAmount);
        setComment(
            `Override amount: $${overridedAmount}, Original amount: $${originalTotalAmount} for ${quantity} adults and ${kidQuantity} kids under 3.5ft`
        );
    };

    const handlePaymentTypeToggle = (method) => {
        setPaymentType(method);
        calculateTotal(quantity, kidQuantity, discount, gameType);
    };

    const handleGameTypeToggle = (type) => {
        setGameType(type);
        calculateTotal(quantity, kidQuantity, discount, type);
    };

    const handleSaleSubmit = (e) => {
        e.preventDefault();
        let manualComment = comment;
        if (!isCommentUpdated) {
            setComment(quantity + " adults and 0 kids under 4ft");
            manualComment = quantity + " adults and 0 kids under 4ft";
        }

        const salesData = {
            quantity: quantity + kidQuantity,
            totalAmount,
            discount,
            comment: manualComment,
            paymentType,
            salesType: SALES_TYPE.GAME,
            gameType,
        };

        submit(salesData);
    };

    return (
        <>
            <form onSubmit={handleSaleSubmit}>
                <div className="form-group">
                    <label>Game Type</label>
                    <div className="toggle-button">
                        <button
                            type="button"
                            className={`toggle-option ${gameType === GAME_TYPE.NORMAL ? "active" : ""}`}
                            onClick={() => handleGameTypeToggle(GAME_TYPE.NORMAL)}
                        >
                            Normal
                        </button>
                        <button
                            type="button"
                            className={`toggle-option ${gameType === GAME_TYPE.CHALLENGE ? "active" : ""}`}
                            onClick={() => handleGameTypeToggle(GAME_TYPE.CHALLENGE)}
                        >
                            Challenge
                        </button>
                    </div>
                </div>

                <div className="form-row">
                    <div className="form-group">
                        <label htmlFor="adults">Adults</label>
                        <input
                            type="number"
                            id="adults" min="0" required value={quantity}
                            onChange={handleQuantityChange}
                            placeholder="0"
                        />
                    </div>
                    <div className="form-group">
                        <label htmlFor="kids">Kids (under 4ft)</label>
                        <input
                            type="number"
                            id="kids" min="0" required value={kidQuantity}
                            onChange={handleKidQuantityChange}
                            placeholder="0"
                        />
                    </div>
                </div>

                <div className="form-group">
                    <label htmlFor="discount">Discount (%)</label>
                    <input
                        type="number"
                        id="discount" max="100" step="0.01" min="0" required value={discount}
                        onChange={handleDiscountChange}
                        placeholder="0"
                    />
                </div>

                <div className="amount-preview">
                    <div>
                        <div className="amount-label">Total Amount</div>
                        <div className="amount-value">${Number(totalAmount).toFixed(2)}</div>
                    </div>
                    <input
                        type="number"
                        className="amount-input" step="0.01" min="0" aria-label="Total amount"
                        value={totalAmount}
                        onChange={handleTotalAmountChange}
                        placeholder={totalAmount}
                    />
                </div>

                <div className="form-group">
                    <label>Payment Type</label>
                    <div className="toggle-button">
                        <button
                            type="button"
                            className={`toggle-option ${paymentType === "CARD" ? "active" : ""}`}
                            onClick={() => handlePaymentTypeToggle("CARD")}
                        >
                            Card
                        </button>
                        <button
                            type="button"
                            className={`toggle-option ${paymentType === "CASH" ? "active" : ""}`}
                            onClick={() => handlePaymentTypeToggle("CASH")}
                        >
                            Cash
                        </button>
                    </div>
                </div>

                <div className="form-group">
                    <label htmlFor="comment">Comment</label>
                    <textarea id="comment"
                        value={comment}
                        onChange={(e) => setComment(e.target.value)}
                        placeholder="Any notes..."
                    />
                </div>

                <button type="submit" className="submit-btn" disabled={busy}>
                    {busy ? "Recording…" : "Record Sale"}
                </button>
            </form>
        </>
    );
}

function DrinksForm({ submit, busy }) {
    const [rows, setRows] = useState([{ drink: "", quantity: 1, price: 0 }]);
    const [totalAmount, setTotalAmount] = useState(0);
    const [paymentType, setPaymentType] = useState("CARD");

    const handleDrinkChange = (index, value) => {
        const selectedDrink = DFRINK_ITEM_LIST.find((item) => item.name === value);
        const updatedRows = rows.map((row, i) => i === index ?
            { ...row, drink: value, price: selectedDrink?.price ?? 0 } : row);
        setRows(updatedRows);
        calculateTotal(updatedRows);
    };

    const handlePaymentTypeToggle = (method) => setPaymentType(method);

    const handleQuantityChange = (index, value) => {
        const qty = Math.max(1, parseInt(value, 10) || 1);
        const updatedRows = rows.map((row, i) => i === index ? { ...row, quantity: qty } : row);
        setRows(updatedRows);
        calculateTotal(updatedRows);
    };

    const addRow = () => setRows([...rows, { drink: "", quantity: 1, price: 0 }]);

    const removeRow = (index) => {
        const updatedRows = rows.filter((_, i) => i !== index);
        setRows(updatedRows);
        calculateTotal(updatedRows);
    };

    const calculateTotal = (rows) => {
        const total = rows.reduce((sum, row) => sum + row.quantity * row.price, 0);
        setTotalAmount(Math.ceil(total * 100) / 100);
    };

    const handleSaleSubmit = (e) => {
        e.preventDefault();
        let quantity = 0;
        let amount = 0;
        let comments = [];
        rows.forEach((row) => {
            quantity += row.quantity;
            amount += row.quantity * row.price;
            comments.push(row.drink + ": " + row.quantity);
        });

        if (amount <= 0) {
            alert("Please select a drink before submit.");
            return;
        }

        const salesData = {
            quantity,
            totalAmount: amount,
            discount: 0,
            comment: comments.join(", "),
            paymentType,
            salesType: SALES_TYPE.DRINK,
            gameType: "",
        };

        submit(salesData);
    };

    return (
        <>
            <form onSubmit={handleSaleSubmit}>
                {rows.map((row, index) => (
                    <div key={index} className="drink-row">
                        <select
                            required aria-label={`Drink ${index + 1}`} value={row.drink}
                            onChange={(e) => handleDrinkChange(index, e.target.value)}
                        >
                            <option value="">Select a drink</option>
                            {DFRINK_ITEM_LIST.map((item) => (
                                <option key={item.id} value={item.name}>
                                    {item.name} — ${item.price}
                                </option>
                            ))}
                        </select>
                        <input
                            type="number"
                            required min="1" aria-label={`Quantity for drink ${index + 1}`} value={row.quantity}
                            onChange={(e) => handleQuantityChange(index, e.target.value)}
                            placeholder="Qty"
                        />
                        {rows.length > 1 ? (
                            <button
                                type="button"
                                className="remove-btn"
                                onClick={() => removeRow(index)}
                                aria-label="Remove"
                            >
                                ×
                            </button>
                        ) : (
                            <span style={{ width: "36px" }} />
                        )}
                    </div>
                ))}

                <button type="button" className="add-btn" onClick={addRow}>
                    + Add another drink
                </button>

                <div className="form-group" style={{ marginTop: "16px" }}>
                    <label>Payment Type</label>
                    <div className="toggle-button">
                        <button
                            type="button"
                            className={`toggle-option ${paymentType === "CARD" ? "active" : ""}`}
                            onClick={() => handlePaymentTypeToggle("CARD")}
                        >
                            Card
                        </button>
                        <button
                            type="button"
                            className={`toggle-option ${paymentType === "CASH" ? "active" : ""}`}
                            onClick={() => handlePaymentTypeToggle("CASH")}
                        >
                            Cash
                        </button>
                    </div>
                </div>

                <div className="amount-preview">
                    <div>
                        <div className="amount-label">Total Amount</div>
                        <div className="amount-value">${Number(totalAmount).toFixed(2)}</div>
                    </div>
                </div>

                <button type="submit" className="submit-btn" disabled={busy}>
                    {busy ? "Recording…" : "Record Sale"}
                </button>
            </form>
        </>
    );
}

export default Modal;
