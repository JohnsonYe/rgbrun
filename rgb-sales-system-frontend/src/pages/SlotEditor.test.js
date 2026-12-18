import { fireEvent, render, screen } from "@testing-library/react";
import SlotEditor from "./SlotEditor";

const staff = [{ name: "Sam Lee", email: "sam@example.com", role: "employee" }];
const slot = {
  id: "shift", version: "v1", date: "2026-12-14", email: staff[0].email,
  start: Date.parse("2026-12-14T17:30:00Z"), end: Date.parse("2026-12-15T02:00:00Z"),
};

function show(existing) {
  const props = { onClose: jest.fn(), onSave: jest.fn().mockResolvedValue(undefined) };
  render(<SlotEditor date={slot.date} slot={existing} staff={staff} {...props} />);
  return props;
}

const button = name => screen.getByRole("button", { name });
const click = name => fireEvent.click(button(name));
const change = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });

test("creates an open overnight shift on selected dates across two months", () => {
  const { onSave } = show();
  expect(screen.getByRole("dialog", { name: "New shift" })).toBeVisible();
  change("Start time", "22:00");
  change("End time", "02:30");
  expect(screen.getByText(/next day/i)).toBeVisible();
  click("Add dates");
  click("December 20, 2026");
  click("December 15, 2026");
  click("December 20, 2026");
  click("Next month");
  click("January 4, 2027");
  click("Previous month");
  expect(button("December 15, 2026")).toHaveAttribute("aria-pressed", "true");
  click("Create shift");
  expect(onSave).toHaveBeenCalledWith({
    action: "create", dates: [slot.date, "2026-12-15", "2027-01-04"], start: "22:00", end: "02:30", email: null, notifyOpen:true,
  });
});

test("copies Pacific times and the assignee to new dates without editing the original", () => {
  const { onSave } = show(slot);
  click("Copy shift");
  expect(button("Copy to dates")).toBeDisabled();
  expect(button("December 14, 2026")).toBeDisabled();
  click("December 16, 2026");
  click("December 15, 2026");
  click("Copy to dates");
  expect(onSave).toHaveBeenCalledWith({
    action: "create", dates: ["2026-12-15", "2026-12-16"], start: "09:30", end: "18:00", email: slot.email,
  });
});

test("opens an assigned slot, moves the date, and keeps changes when saving fails", async () => {
  const { onSave } = show(slot);
  onSave.mockRejectedValueOnce(new Error("Shift changed. Refresh."));
  change("Assign to", "");
  change("Date", "2026-12-20");
  click("Save changes");
  expect(await screen.findByRole("alert")).toHaveTextContent("Shift changed");
  expect(screen.getByLabelText("Date")).toHaveValue("2026-12-20");
  expect(onSave).toHaveBeenCalledWith({
    action: "edit", id: slot.id, version: slot.version, dates: ["2026-12-20"],
    start: "09:30", end: "18:00", email: null, notifyOpen:true,
  });
});

test("requires confirmation to delete and prevents another action while saving", () => {
  const { onSave } = show(slot);
  click("Delete shift");
  click("Cancel");
  expect(onSave).not.toHaveBeenCalled();
  click("Delete shift");
  click("Confirm delete");
  expect(onSave).toHaveBeenCalledWith({ action: "delete", id: slot.id, version: slot.version });
  expect(button("Close")).toBeDisabled();
});

test("assigns an open shift and guards against equal times", () => {
  const { onSave } = show({ ...slot, email: null });
  change("Assign to", slot.email);
  change("Start time", "18:00");
  expect(button("Save changes")).toBeDisabled();
  change("Start time", "12:15");
  click("Save changes");
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ email: slot.email, start: "12:15" }));
});

test("canceling a copy restores the draft edit including its date and assignment", () => {
  show(slot);
  change("Date", "2026-12-18");
  click("Copy shift");
  change("Assign to", "");
  change("End time", "20:30");
  click("Cancel");
  expect(screen.getByLabelText("Date")).toHaveValue("2026-12-18");
  expect(screen.getByLabelText("Assign to")).toHaveValue(slot.email);
  expect(screen.getByLabelText("End time")).toHaveValue("18:00");
});

test.each([
  ["1970-01-07", "Previous month", "January 6, 1970"],
  ["9999-12-20", "Next month", "December 21, 9999"],
])("bounds the selection calendar at %s", (date, control, excluded) => {
  show();
  change("Date", date);
  click("Add dates");
  expect(button(control)).toBeDisabled();
  expect(button(excluded)).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent("1 of 31");
});

test("caps a batch at 31 dates and allows clearing the selection", () => {
  show();
  click("Add dates");
  const days = screen.getAllByRole("button", { name: /^December \d+, 2026$/ });
  for (const day of days) {
    if (day.getAttribute("aria-pressed") === "false") fireEvent.click(day);
  }
  expect(screen.getByRole("status")).toHaveTextContent("31 of 31");
  click("Next month");
  expect(button("January 1, 2027")).toBeDisabled();
  click("Clear dates");
  expect(button("January 1, 2027")).toBeEnabled();
  expect(button("Create shift")).toBeDisabled();
});

test("open shifts notify by default but the manager can opt out", () => {
  const {onSave} = show();
  const checkbox = screen.getByRole("checkbox",{name:"Email all employees"});
  expect(checkbox).toBeChecked();
  fireEvent.click(checkbox);
  click("Create shift");
  expect(onSave).toHaveBeenCalledWith(expect.objectContaining({email:null,notifyOpen:false}));
});

test("assigning to a different employee explains both emails", () => {
  show({...slot,email:"other@example.com"});
  change("Assign to", slot.email);
  expect(screen.getByText(/previous and new assignees/i)).toBeVisible();
  expect(screen.queryByRole("checkbox")).toBeNull();
});

test("editing an existing open shift does not reannounce it by default", () => {
  show({...slot,email:null});
  expect(screen.getByRole("checkbox",{name:"Email all employees"})).not.toBeChecked();
  click("Copy shift");
  expect(screen.getByRole("checkbox",{name:"Email all employees"})).toBeChecked();
});
