import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { api } from "../api";
import Inventory from "./Inventory";
import Modal from "../components/Modal/Modal";
import SalesTable from "./Table";

jest.mock("../api", () => ({ api: jest.fn() }));
const chips = { id: "a", name: "Chips", priceCents: 125, stock: 5, version: 1 };
const gum = { id: "b", name: "Gum", priceCents: 75, stock: 3, version: 2 };
const soldOut = { ...gum, name: "Mint", id: "c", stock: 0 };
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name) => fireEvent.click(screen.getByRole("button", { name }));
const request = (index) => JSON.parse(api.mock.calls[index][1].body);

beforeEach(() => api.mockReset());

function checkout() {
  const setSales = jest.fn();
  const close = jest.fn();
  render(<Modal onClose={close} setGlobalTodaySales={setSales} />);
  click("Snacks");
  return { setSales, close };
}

test("checkout enforces remaining stock, handles multiple lines and requires a reason for changed prices", async () => {
  const sale = { SK: "123", totalAmount: 2.95 };
  api.mockResolvedValueOnce({ items: [chips, gum, soldOut] }).mockResolvedValueOnce({ salesData: sale });
  const { setSales, close } = checkout();
  expect(await screen.findByRole("option", { name: /Mint/ })).toBeDisabled();
  change("Add snack", "a");
  change(/Quantity for Chips/, "6");
  expect(screen.getByLabelText(/Quantity for Chips/)).toBeInvalid();
  change(/Quantity for Chips/, "2");
  change(/Unit price .*for Chips/, "1.10");
  change(/Reason for override for Chips/, "  ");
  expect(screen.getByLabelText(/Reason for override for Chips/)).toBeInvalid();
  click(/Record sale/);
  expect(api).toHaveBeenCalledTimes(1);
  change(/Reason for override for Chips/, "  Loyalty  ");
  change("Add snack", "b");
  click("Cash");
  click(/Record sale.*\$2.95/);
  expect(screen.getByRole("button", { name: "Snacks" })).toBeDisabled();
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(api).toHaveBeenCalledTimes(2);
  expect(api).toHaveBeenCalledWith("/sales", expect.objectContaining({ method: "POST" }));
  expect(request(1)).toMatchObject({
    salesType: "SNACK", paymentType: "CASH",
    items: [{ id: "a", quantity: 2, unitPriceCents: 110, reason: "Loyalty" },
      { id: "b", quantity: 1, unitPriceCents: 75 }],
  });
  expect(setSales.mock.calls[0][0]([{}])).toEqual([{}, sale]);
});

test("checkout keeps the form visible after conflicts and can remove lines", async () => {
  api.mockResolvedValueOnce({ items: [chips, gum] }).mockRejectedValueOnce(new Error("Stock changed"));
  const { close } = checkout();
  await screen.findByLabelText("Add snack");
  change("Add snack", "b");
  change("Add snack", "a");
  click("Remove Gum");
  change(/Unit price .*for Chips/, "0");
  expect(screen.getByLabelText(/Reason for override/)).toBeRequired();
  change(/Unit price .*for Chips/, "1.25");
  expect(screen.queryByLabelText(/Reason for override/)).not.toBeInTheDocument();
  click(/Record sale.*\$1.25/);
  expect(await screen.findByRole("alert")).toHaveTextContent("Stock changed");
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByLabelText(/Quantity for Chips/)).toHaveValue(1);
});

test("unavailable and empty inventory are distinguishable", async () => {
  api.mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({items: []});
  checkout();
  expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
  click("Try again");
  expect(await screen.findByText(/No snacks/)).toBeInTheDocument();
});

test("inventory creates, edits and removes items using the last saved version", async () => {
  const updated = { ...chips, stock: 0, version: 2 };
  api.mockResolvedValueOnce({ items: [] }).mockResolvedValueOnce({ item: chips })
    .mockResolvedValueOnce({ item: updated }).mockResolvedValueOnce({ id: chips.id });
  render(<Inventory />);
  await screen.findByText(/No snacks/);
  click("Add item");
  change("Item name", " Chips ");
  change("Unit price ($)", "1.25");
  change("In stock", "5");
  click("Save item");
  await screen.findByRole("button", { name: "Edit Chips" });
  expect(request(1)).toEqual({ name: "Chips", priceCents: 125, stock: 5 });
  click("Edit Chips");
  change("In stock", "0");
  click("Save item");
  await screen.findByText("Sold out");
  expect(request(2)).toEqual({ ...chips, stock: 0 });
  click("Remove Chips");
  click("Cancel");
  expect(api).toHaveBeenCalledTimes(3);
  click("Remove Chips");
  click("Remove item");
  await screen.findByText(/No snacks/);
  expect(request(3)).toEqual({ id: "a", version: 2 });
  expect(api.mock.calls.slice(1).map(([, init]) => init.method)).toEqual(["POST", "PUT", "DELETE"]);
});

test("inventory keeps unsaved values visible on failure", async () => {
  api.mockResolvedValueOnce({ items: [chips] }).mockRejectedValueOnce(new Error("Stock changed"));
  render(<Inventory />);
  await screen.findByRole("button", { name: "Edit Chips" });
  click("Edit Chips");
  change("In stock", "3");
  click("Save item");
  expect(await screen.findByRole("alert")).toHaveTextContent("Stock changed");
  expect(screen.getByLabelText("In stock")).toHaveValue(3);
});

test("table preserves the recorded price, override reason and seller", () => {
  render(<SalesTable sales={[{
    PK: "SALES#2026-12-10", SK: "123.4", type: "SNACK", quantity: 3,
    createdBy: "worker@example.com", totalAmount: 3,
    items: [{ ...chips, quantity: 3, unitPriceCents: 100, reason: "Coupon" }],
  }]} />);
  const table = within(screen.getByRole("table"));
  expect(table.getByText(/Chips/)).toHaveTextContent("Chips");
  expect(table.getByText(/Coupon/)).toBeVisible();
  expect(table.getByText(/worker@example.com/)).toBeVisible();
  expect(screen.getByRole("table")).toHaveTextContent("$1.00");
  expect(screen.getByRole("table")).toHaveTextContent("$1.25");
});

test("sold-out inventory cannot be added and Escape closes the idle dialog", async () => {
  api.mockResolvedValueOnce({ items: [soldOut] });
  const { close } = checkout();
  expect(await screen.findByText("All snacks are sold out.")).toBeVisible();
  expect(screen.queryByRole("button", { name: /Record sale/ })).toBeNull();
  fireEvent(screen.getByRole("dialog"), new Event("cancel", { cancelable: true }));
  expect(close).toHaveBeenCalled();
});

test("refresh recovers from inventory errors and invalid inputs never save", async () => {
  api.mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({ items: [chips, gum] });
  render(<Inventory />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
  click("Refresh");
  expect(await screen.findByRole("button", { name: "Edit Chips" })).toBeVisible();
  click("Edit Gum");
  change("Item name", "  ");
  change("In stock", "-1");
  change("Unit price ($)", "1.234");
  click("Save item");
  expect(screen.getByLabelText("Item name")).toBeInvalid();
  expect(screen.getByLabelText("In stock")).toBeInvalid();
  expect(screen.getByLabelText("Unit price ($)")).toBeInvalid();
  expect(api).toHaveBeenCalledTimes(2);
});

test("a checkout retry reuses the original receipt ID", async () => {
  api.mockResolvedValueOnce({ items: [chips] }).mockRejectedValueOnce(new Error("Connection lost"))
    .mockResolvedValueOnce({ salesData: { SK: "123" } });
  const { close } = checkout();
  await screen.findByLabelText("Add snack");
  change("Add snack", "a");
  click(/Record sale/);
  await screen.findByRole("alert");
  click(/Record sale/);
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(request(1).checkoutId).toBeTruthy();
  expect(request(2).checkoutId).toBe(request(1).checkoutId);
});
