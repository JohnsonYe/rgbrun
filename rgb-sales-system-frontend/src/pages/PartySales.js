import React, { useEffect, useState } from "react";
import Loading from "../components/Modal/Loading";

import { api } from "../api";
import { getTodayDate } from "./saleDisplay";
const DEPOSIT_AMOUNT = 100;
function PartySales() {
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [parties, setParties] = useState([]);
  const [editRow, setEditRow] = useState(null);
  const [tempEdits, setTempEdits] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Fetch data on page load
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const urlFromDate = urlParams.get("fromDate");
    const dateToUse = urlFromDate || getTodayDate();

    setFromDate(dateToUse);
    fetchParties(dateToUse, dateToUse);

    if (!urlFromDate) {
        const url = new URL(window.location.href);
        url.searchParams.set("fromDate", dateToUse);
        window.history.replaceState(window.history.state, "", url);
    }
  }, []);

    const fetchParties = async (from, to) => {
        const fromDateFinal = from;
        const toDateFinal = to || from; // Default toDate if empty

        const query = new URLSearchParams({
        fromDate: fromDateFinal,
        toDate: toDateFinal,
        });

        try {
            setIsSubmitting(true);
            const data = await api("/party?" + query);

            const enriched = data.data.map((party, index) => ({
                ...party,
                id: party.id || index,
                paidDeposit: party.paidDeposit || false,
                paidCompleted: party.paidCompleted || false,
                remainingAmount: party.amount,
            }));

            setParties(enriched);
        } catch (error) {
            console.error("Error fetching parties:", error);
            alert("Failed to fetch parties");
        } finally {
            setIsSubmitting(false);
        }
    };

  const handleSearch = async () => {
    if (!fromDate) return alert("Please select a from date");
    fetchParties(fromDate, toDate);
    const url = new URL(window.location.href);
    url.searchParams.set("fromDate", fromDate);
    if (toDate) {
        url.searchParams.set("toDate", toDate);
    } else {
        url.searchParams.delete("toDate");
    }
    window.history.replaceState(window.history.state, "", url);
  };

  const handleEdit = (id) => {
    setEditRow(id);
    const party = parties.find((p) => p.id === id);
    setTempEdits({
        PK: party.PK,
        SK: party.SK,
        paidDeposit: party.paidDeposit,
        paidCompleted: party.paidCompleted,
        comment: party.comment || "",
    });
  };

  const handleCancel = () => {
    setEditRow(null);
    setTempEdits({});
  };

  const handleDone = async (id) => {
    const updated = parties.map((party) =>
      party.id === id ? { ...party, ...tempEdits } : party
    );

    setIsSubmitting(true);
  
    try {
      await api("/party", {
        method: "PUT",
        body: JSON.stringify(tempEdits),
      });
      setParties(updated);
      setEditRow(null);
    } catch (err) {
      console.error("Update failed:", err);
      alert(err.message);
    } finally {
        setIsSubmitting(false);
    }
  };

  return (
    <>
        {isSubmitting && <Loading />}
        <div style={{ padding: "20px" }}>
        <div style={{ marginBottom: "20px" }}>
            <label style={{ marginRight: "10px" }}>
            From:
            <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                style={{ marginLeft: "5px" }}
            />
            </label>

            <label style={{ marginRight: "10px" }}>
            To:
            <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                style={{ marginLeft: "5px" }}
            />
            </label>

            <button onClick={handleSearch}>Search</button>
        </div>
        <div>Parties: {parties.length}</div>
        {parties.length > 0 && (
            <table border="1" cellPadding="8" cellSpacing="0" style={{ width: "100%" }}>
            <thead>
                <tr>
                <th>Date</th>
                <th>Time</th>
                <th>Customer</th>
                <th>Package</th>
                <th>Email</th>
                <th>Phone</th>
                <th>Comment</th>
                <th>Total Amount</th>
                <th>Remaining Amount</th>
                <th>Paid Deposit</th>
                <th>Paid Completed</th>
                <th>Update</th>
                </tr>
            </thead>
            <tbody>
                {parties.map((party) => (
                <tr key={party.id}>
                    <td>{party.eventDate}</td>
                    <td>{party.eventTime}</td>
                    <td>{party.customerName}</td>
                    <td>{party.packageOption.name}</td>
                    <td>{party.emailAddress}</td>
                    <td>{party.phoneNumber}</td>
                    <td>
                        {editRow === party.id ? (
                            <input
                            aria-label="Comment" type="text"
                            value={tempEdits.comment}
                            onChange={(e) =>
                                setTempEdits((prev) => ({
                                    ...prev,
                                    comment: e.target.value,
                                }))
                            }
                            style={{ width: "100%" }}
                            />
                        ) : (
                            party.comment
                        )}
                    </td>
                    <td>${party.amount}</td>
                    <td>
                        ${party.paidDeposit
                            ? party.paidCompleted
                                ? party.amount - party.remainingAmount
                                : party.amount - DEPOSIT_AMOUNT 
                            : party.amount}
                    </td>
                    <td>
                    {editRow === party.id ? (
                        <input
                            type="checkbox" aria-label="Paid deposit"
                            checked={tempEdits.paidDeposit}
                            onChange={(e) =>
                                setTempEdits((prev) => ({
                                    ...prev,
                                    paidDeposit: e.target.checked,
                                }))
                            }
                        />
                    ) : party.paidDeposit ? (
                        "✓"
                    ) : (
                        ""
                    )}
                    </td>
                    <td>
                    {editRow === party.id ? (
                        <input
                            type="checkbox" aria-label="Paid completed"
                            checked={tempEdits.paidCompleted}
                            onChange={(e) =>
                                setTempEdits((prev) => ({
                                    ...prev,
                                    paidCompleted: e.target.checked,
                                }))
                            }
                        />
                    ) : party.paidCompleted ? (
                        "✓"
                    ) : (
                        ""
                    )}
                    </td>
                    <td>
                    {editRow === party.id ? (
                        <>
                        <button onClick={handleCancel}>Cancel</button>{" "}
                        <button onClick={() => handleDone(party.id)}>Done</button>
                        </>
                    ) : (
                        <button onClick={() => handleEdit(party.id)}>Update</button>
                    )}
                    </td>
                </tr>
                ))}
            </tbody>
            </table>
        )}
        </div>
    </>
  );
};

export default PartySales;
