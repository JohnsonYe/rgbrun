import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { api } from "../api";
import ShiftDialog from "./ShiftDialog";

jest.mock("../api", () => ({ api: jest.fn() }));

const person = { name: "Sam Lee", email: "sam@example.org" };
const shift = {
  id: "shift-1", email: person.email, version: "v1",
  start: Date.parse("2025-06-30T16:15:45.987Z"), end: Date.parse("2025-07-01T01:00:07.100Z"),
  clockIn: {
    ip: "192.0.2.2", userAgent: "Mobile Safari",
    location: { latitude: 33.72, longitude: -117.81, distanceMeters: 804.672, accuracy: 11, timestamp: Date.parse("2025-06-30T16:15:40Z") },
  },
  clockOut: { ip: "192.0.2.4", userAgent: "Chrome" },
};

function openDialog(changes = {}) {
  const handlers = { onClose: jest.fn(), onSaved: jest.fn() };
  render(<ShiftDialog person={person} shift={{ ...shift, ...changes }} {...handlers} />);
  return handlers;
}

const fill = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
const postedBody = () => JSON.parse(api.mock.calls[0][1].body);

test("shows Pacific wall time, original punches, last correction and evidence for both devices", () => {
  const { onClose } = openDialog({
    originalStart: shift.start - 600000, originalEnd: shift.end,
    lastEdit: { by: "admin@example.org", at: shift.end + 10000, reason: "Forgot to punch" },
  });
  expect(screen.getByRole("dialog", { name: "Shift details" })).toBeVisible();
  expect(screen.getByText(person.name)).toBeVisible();
  expect(screen.getByText(person.email)).toBeVisible();
  expect(screen.getByLabelText("Clock in")).toHaveValue("2025-06-30T09:15");
  expect(screen.getByLabelText("Clock out")).toHaveValue("2025-06-30T18:00");
  expect(screen.getByText(/Forgot to punch/)).toBeVisible();
  expect(screen.getByText(/admin@example.org/)).toBeVisible();
  fireEvent.click(screen.getByText("Device and location"));
  for (const content of [/9:05/, "192.0.2.2", "192.0.2.4", "Mobile Safari", "Chrome", /0.50 mi/, /11 m/, /33.72/]) {
    expect(screen.getByText(content)).toBeVisible();
  }
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onClose).toHaveBeenCalled();
  expect(api).not.toHaveBeenCalled();
});

test("adds a missed clock-out in Pacific time and preserves exact clock-in milliseconds", async () => {
  const { onSaved } = openDialog({ end: null, clockOut: undefined });
  fill("Clock out", "2025-06-30T17:30");
  fill("Reason for change", "  Missed punch  ");
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(api).toHaveBeenCalledWith("/time", expect.objectContaining({ method: "PUT" }));
  expect(postedBody()).toEqual({
    email: person.email, id: shift.id, version: shift.version,
    start: shift.start, end: Date.parse("2025-07-01T00:30:00Z"), reason: "Missed punch",
  });
});

test("leaves an ongoing shift open and handles a conflicting save", async () => {
  api.mockRejectedValueOnce(new Error("Shift changed. Refresh and try again."));
  const { onSaved } = openDialog({ end: null, clockOut: undefined });
  fill("Clock in", "2025-06-30T08:30");
  fill("Reason for change", "Corrected start");
  save();
  expect(await screen.findByRole("alert")).toHaveTextContent("Shift changed");
  expect(postedBody()).toMatchObject({ start: Date.parse("2025-06-30T15:30:00Z"), end: null });
  expect(onSaved).not.toHaveBeenCalled();
});

test("prevents reopening a closed shift, blank reasons, unchanged or reversed punches", () => {
  openDialog();
  expect(screen.getByLabelText("Clock out")).toBeRequired();
  fill("Reason for change", "   ");
  save();
  expect(screen.getByRole("alert")).toHaveTextContent(/reason/i);
  fill("Reason for change", "Review");
  save();
  expect(screen.getByRole("alert")).toHaveTextContent(/change/i);
  fill("Clock in", "2025-06-30T19:30");
  save();
  expect(screen.getByRole("alert")).toHaveTextContent(/after/i);
  expect(api).not.toHaveBeenCalled();
});

test("rejects a nonexistent Pacific time during the spring DST change", () => {
  openDialog();
  fill("Clock in", "2025-03-09T02:30");
  fill("Reason for change", "Correct start");
  save();
  expect(screen.getByRole("alert")).toHaveTextContent(/does not exist/i);
  expect(api).not.toHaveBeenCalled();
});

test("lets an admin select the second repeated hour without changing the first punch", async () => {
  const start = Date.parse("2025-11-02T08:30:12.321Z");
  const { onSaved } = openDialog({ start, end: null, clockOut: undefined });
  fill("Clock out", "2025-11-02T01:45");
  expect(screen.getByLabelText("Clock out occurrence")).toBeInvalid();
  fill("Clock out occurrence", "1");
  fill("Reason for change", "Fall overnight shift");
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(postedBody()).toMatchObject({ start, end: Date.parse("2025-11-02T09:45:00Z") });
});
