import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { api } from "../api";
import TodaySales from "./TodaySales";
import HistorySales from "./HistorySales";
import { saleTime } from "./saleDisplay";

jest.mock("../api", () => ({ api: jest.fn() }));
const click = (name) => fireEvent.click(screen.getByRole("button", { name }));
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const request = (index) => JSON.parse(api.mock.calls[index][1].body);
const sale = {
  PK: "SALES#2026-12-01", SK: String(Date.parse("2026-12-01T17:15:00Z")),
  type: "GAME", quantity: 2, totalAmount: 39.98, gameType: "NORMAL", paymentType: "CARD",
};
const snack = {
  ...sale, SK: String(Number(sale.SK) + 5000), type: "SNACK", paymentType: "CASH",
  items: [{ id: "a", name: "Biscuit", unitPriceCents: 25, quantity: 2 }], totalAmount: 0.50,
};

beforeEach(() => api.mockReset());

function Today() {
  const [sales, setSales] = useState([]);
  return <TodaySales globalTodaySales={sales} setGlobalTodaySales={setSales} />;
}

test("historical wall-clock seconds and new UTC milliseconds show Pacific time", () => {
  const old = Date.parse("2026-12-01T09:15:00Z") / 1000;
  expect(saleTime(String(old))).toBe("09:15:00.000");
  expect(saleTime(sale.SK)).toBe("09:15:00.000");
  expect(saleTime(String(Date.parse("2026-07-01T17:15:00Z")))).toBe("10:15:00.000");
});

test("today includes snack revenue, grouping and sorting, and only edits score and notes", async () => {
  const edited = { ...sale, score: "23", comment: "Great!" };
  api.mockResolvedValueOnce({ data: [sale, snack] })
    .mockRejectedValueOnce(new Error("Update failed"))
    .mockResolvedValueOnce({ updatedSalesData: edited });
  render(<Today />);
  expect(await screen.findByText("$40.48")).toBeVisible();
  expect(api).toHaveBeenCalledWith(expect.stringMatching(/^\/sales\?fromDate=\d{4}-\d\d-\d\d&toDate=/));
  fireEvent.click(screen.getAllByRole("button", { name: "Payment" })[0]);
  expect(screen.getAllByText(/Subtotal/)).toHaveLength(2);
  click("None");
  click("Item");
  const row = within(screen.getAllByRole("row")[2]);
  expect(row.getByText("GAME")).toBeVisible();
  fireEvent.click(row.getByRole("button", { name: "Edit" }));
  click("Cancel");
  fireEvent.click(row.getByRole("button", { name: "Edit" }));
  change("Score", "23");
  change("Comment", "Great!");
  click("Save");
  expect(await screen.findByRole("alert")).toHaveTextContent("Update failed");
  click("Save");
  expect(await row.findByText("Great!")).toBeVisible();
  expect(request(2)).toEqual({ PK: sale.PK, SK: sale.SK, comment: "Great!", score: "23" });
});

test("history fetches the selected date range, sorts and groups by category", async () => {
  api.mockResolvedValueOnce({ data: [sale, snack] });
  render(<HistorySales />);
  change("From", "2026-12-01");
  change("To", "2026-12-02");
  click("Search");
  expect(await screen.findByText("$40.48")).toBeVisible();
  expect(api).toHaveBeenCalledWith("/sales?fromDate=2026-12-01&toDate=2026-12-02");
  click("Amount");
  expect(within(screen.getAllByRole("row")[1]).getByText("Biscuit")).toBeVisible();
  click("Amount");
  expect(within(screen.getAllByRole("row")[1]).getByText("GAME")).toBeVisible();
  fireEvent.click(screen.getAllByRole("button", { name: "Category" })[0]);
  expect(screen.getAllByText(/Subtotal/)).toHaveLength(2);
});

test("mixed receipts count once and show both items without a game score", async () => {
  const drink = { id: "b", category: "DRINK", name: "Coke", quantity: 1, unitPriceCents: 200 };
  api.mockResolvedValueOnce({ data: [{ ...snack, type: "MIXED", quantity: 3,
    items: [...snack.items, drink], totalAmount: 2.50 }] });
  render(<Today />);
  await screen.findByText("MIXED");
  expect(screen.getByText("Biscuit")).toBeVisible();
  expect(screen.getByText("Coke")).toBeVisible();
  click("Edit");
  expect(screen.queryByLabelText("Score")).toBeNull();
  expect(screen.getByLabelText("Comment")).toBeVisible();
});

test("empty sales and failed history requests show different states", async () => {
  api.mockResolvedValueOnce({ data: [] }).mockRejectedValueOnce(new Error("Invalid date range"));
  const { unmount } = render(<Today />);
  expect(await screen.findByText(/No sales yet/)).toBeVisible();
  unmount();
  render(<HistorySales />);
  change("From", "2026-12-02");
  change("To", "2026-12-01");
  click("Search");
  expect(await screen.findByText(/Invalid date range/)).toBeVisible();
});

test("today sorts mixed game and drink sales in either direction", async () => {
  const drink = { ...sale, type: "DRINK", gameType: "", SK: String(Number(sale.SK) + 5000) };
  api.mockResolvedValueOnce({ data: [sale, drink] });
  render(<Today />);
  await screen.findByText("DRINK");
  click("Item");
  expect(within(screen.getAllByRole("row")[1]).getByText("DRINK")).toBeVisible();
  click("Item");
  expect(within(screen.getAllByRole("row")[1]).getByText("GAME")).toBeVisible();
  click("Date");
  click("Comment");
  click("Score");
  expect(screen.getAllByRole("row")).toHaveLength(3);
});
