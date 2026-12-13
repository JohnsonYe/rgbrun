import React, { useState } from "react";
import "./Modal.css";
import { useNavigate } from "react-router-dom";
import Dialog from "./Dialog";

import { post } from "../../api";

const PACKAGE_OPTIONS = [
    {
        tag: "PRIVATE_GAME_10",
        name: "Private Game Up to 10 People",
        price: 149,
        addOn30MinutesPrice: 50,
        duration: 60
    },
    {
        tag: "PRIVATE_GAME_15",
        name: "Private Game Up to 15 People",
        price: 199,
        addOn30MinutesPrice: 50,
        duration: 60
    },
    {
        tag: "PRIVATE_EVENT_WEEKDAY",
        name: "Private event on weekdays",
        price: 360,
        addOn30MinutesPrice: 100,
        duration: 90
    },
    {
        tag: "PRIVATE_EVENT_WEEKEND",
        name: "Private event on weekends",
        price: 450,
        addOn30MinutesPrice: 100,
        duration: 90
    }
]

function PartyModal({ onClose }) {
    const navigate = useNavigate();
    const [error, setError] = useState("");
    const [formData, setFormData] = useState({
        eventDate: "",
        eventTime: "",
        customerName: "",
        phoneNumber: "",
        emailAddress: "",
        packageOption: null,
        addOn30Minutes: 0,
        comment: "",
        amount: 0,
        endTime: "",
    });
    const [isSubmitting, setIsSubmitting] = useState(false);

    // Handle input changes
    const handleChange = (e) => {
        const { name, value } = e.target;
        setFormData((prevData) => ({
            ...prevData,
            [name]: value,
        }));
    };

    // Handle package selection and update amount & end time
    const handlePackageChange = (e) => {
        const selectedPackage = PACKAGE_OPTIONS.find(pkg => pkg.tag === e.target.value);
        setFormData((prevData) => ({
            ...prevData,
            packageOption: selectedPackage,
            amount: calculateAmount(selectedPackage, prevData.addOn30Minutes),
            endTime: calculateEndTime(prevData.eventTime, selectedPackage, prevData.addOn30Minutes),
        }));
    };

    // Handle additional 30-minute sections
    const handleAddOnChange = (e) => {
        const addOnCount = parseInt(e.target.value, 10) || 0;
        setFormData((prevData) => ({
            ...prevData,
            addOn30Minutes: addOnCount,
            amount: calculateAmount(prevData.packageOption, addOnCount),
            endTime: calculateEndTime(prevData.eventTime, prevData.packageOption, addOnCount),
        }));
    };

    // Handle event time change and recalculate end time
    const handleTimeChange = (e) => {
        const eventTime = e.target.value;
        setFormData((prevData) => ({
            ...prevData,
            eventTime,
            endTime: calculateEndTime(eventTime, prevData.packageOption, prevData.addOn30Minutes),
        }));
    };

    // Function to calculate total amount
    const calculateAmount = (selectedPackage, addOnCount) => {
        if (!selectedPackage) return 0;
        return selectedPackage.price + (selectedPackage.addOn30MinutesPrice * addOnCount);
    };

    // Function to calculate end time
    const calculateEndTime = (startTime, selectedPackage, addOnCount) => {
        if (!startTime || !selectedPackage) return "";

        const [hours, minutes] = startTime.split(":").map(Number);
        let totalMinutes = hours * 60 + minutes; // Convert start time to total minutes
        totalMinutes += selectedPackage.duration + (addOnCount * 30); // Add duration and add-on time

        const endHours = Math.floor(totalMinutes / 60) % 24; // Ensure it wraps around 24 hours
        const endMinutes = totalMinutes % 60;

        return `${String(endHours).padStart(2, "0")}:${String(endMinutes).padStart(2, "0")}`;
    };

    // Handle form submission
    const handleSubmit = async (e) => {
        e.preventDefault();
        try {
            setIsSubmitting(true);
            await post("/party", formData);
            navigate("/party-sales?fromDate=" + formData.eventDate);
            onClose();
        } catch (error) {
            setError(error.message);
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <Dialog title="Create Party" onClose={onClose} busy={isSubmitting}>
          <form method="post" onSubmit={handleSubmit}>
                <div className="form-group">
                    <label htmlFor="eventDate">Event Date</label>
                    <input type="date" name="eventDate" id="eventDate" value={formData.eventDate} onChange={handleChange} required />
                </div>

                <div className="form-group">
                    <label htmlFor="eventTime">Event Start Time</label>
                    <input type="time" name="eventTime" id="eventTime" value={formData.eventTime} onChange={handleTimeChange} required />
                </div>

                <div className="form-group">
                    <label htmlFor="endTime">Event End Time</label>
                    <input id="endTime" type="text" value={formData.endTime || "Select start time and package"} readOnly />
                </div>

                <div className="form-group">
                    <label htmlFor="packageOption">Package Options</label>
                    <select className="party-package-selection" name="packageOption" id="packageOption" onChange={handlePackageChange} required>
                        <option value="">Select Package</option>
                        {PACKAGE_OPTIONS.map((pkg) => (
                        <option key={pkg.tag} value={pkg.tag}>
                            {pkg.name} (${pkg.price})
                        </option>
                        ))}
                    </select>
                </div>

                <div className="form-group">
                    <label htmlFor="customerName">Customer Name</label>
                    <input type="text" name="customerName" id="customerName" value={formData.customerName} onChange={handleChange} required />
                </div>

                <div className="form-group">
                    <label htmlFor="phoneNumber">Phone Number</label>
                    <input type="tel" name="phoneNumber" id="phoneNumber" value={formData.phoneNumber} onChange={handleChange} required />
                </div>

                <div className="form-group">
                    <label htmlFor="emailAddress">Email Address</label>
                    <input type="email" name="emailAddress" id="emailAddress" value={formData.emailAddress} onChange={handleChange} required />
                </div>

                <div className="form-group">
                    <label htmlFor="addOn30Minutes">Additional 30-Minute Sections</label>
                    <input type="number" name="addOn30Minutes" id="addOn30Minutes" value={formData.addOn30Minutes} onChange={handleAddOnChange} min="0" />
                </div>

                <div className="form-group">
                    <label htmlFor="comment">Comment (Number of Participants, Additional Info)</label>
                    <textarea name="comment" id="comment" value={formData.comment} onChange={handleChange} rows="3" />
                </div>

                <div className="amount-preview">
                    <div>
                        <div className="amount-label">Total Amount</div>
                        <div className="amount-value">${Number(formData.amount || 0).toFixed(2)}</div>
                    </div>
                    <input
                        type="number"
                        className="amount-input"
                        aria-label="Total amount" min="0" step="0.01" required name="amount"
                        value={formData.amount}
                        onChange={handleChange}
                    />
                </div>

                {error && <p className="error-banner" role="alert">{error}</p>}
                <button type="submit" className="submit-btn" disabled={isSubmitting}>Book Party</button>
          </form>
        </Dialog>
      );
}
export default PartyModal;