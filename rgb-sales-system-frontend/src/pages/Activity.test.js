import { render, screen } from "@testing-library/react";
import { api } from "../api";
import Activity from "./Activity";

jest.mock("../api", () => ({ api: jest.fn() }));
test("request activity lists both participants and the original trade hours", async () => {
  const at = "2026-12-10T19:00:00Z";
  const start = Date.parse(at);
  const offered = {email:"casey@example.org", start, end:start+3600000};
  const other = {email:"alex@example.org", start:start+86400000, end:start+90000000};
  api.mockResolvedValue({events:[{SK:"r",at,actor:offered.email,target:other.email,
    action:"schedule.request",details:{offered,other}}]});
  render(<Activity />);
  expect(await screen.findByText("Requested a shift change")).toBeVisible();
  expect(screen.getByText(/Offered · casey@example.org/)).toHaveTextContent("11:00");
  expect(screen.getByText(/In return · alex@example.org/)).toHaveTextContent("12:00");
});

test("admins can identify a failed notification and its recipient", async () => {
  api.mockResolvedValue({events:[{SK:"mail",at:"2026-12-10T19:00:00Z",actor:"Schedule mailer",
    action:"schedule.email.failed",target:"casey@example.org",details:{kind:"requested"}}]});
  render(<Activity />);
  expect(await screen.findByText("Schedule email failed")).toBeVisible();
  expect(screen.getByText(/casey@example.org/)).toHaveTextContent("Shift request");
});
