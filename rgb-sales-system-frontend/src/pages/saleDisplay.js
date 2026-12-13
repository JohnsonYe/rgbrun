const pacific = "America/Los_Angeles";
const day = new Intl.DateTimeFormat("en-CA", {
  timeZone: pacific, year: "numeric", month: "2-digit", day: "2-digit",
});
const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: pacific, hour: "2-digit", minute: "2-digit", second: "2-digit",
  fractionalSecondDigits: 3, hourCycle: "h23",
});

export const getTodayDate = () => day.format(new Date());

// Existing sales used seconds with Pacific wall time encoded as UTC.
export function saleTime(key) {
  const timestamp = Number(key);
  if (!Number.isFinite(timestamp)) return "—";
  return timestamp < 1e12
    ? new Date(timestamp * 1000).toISOString().slice(11, 23)
    : clock.format(timestamp);
}

export function getSortableValue(sale, key) {
  switch (key) {
    case "date":
      return sale.PK;
    case "time":
      return sale.PK + saleTime(sale.SK);
    case "gameType":
      return (sale.items?.map((entry) => entry.name).join(", ") || sale.gameType || "").toUpperCase();
    case "quantity":
    case "totalAmount":
    case "discount":
    case "score":
      return Number(sale[key]) || 0;
    default:
      return (sale[key] || "").toLowerCase();
  }
}
