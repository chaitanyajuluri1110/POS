const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1_000;
const SAFE_INTEGER_LIMIT = BigInt(Number.MAX_SAFE_INTEGER);

export function toSafePaise(value: bigint, label: string): number {
  if (value > SAFE_INTEGER_LIMIT || value < -SAFE_INTEGER_LIMIT) {
    throw new RangeError(`${label} exceeds the supported safe integer range.`);
  }

  return Number(value);
}

export function getIndiaDayRange(now = new Date()): {
  start: Date;
  end: Date;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;

  if (!year || !month || !day) {
    throw new RangeError("Could not determine the India business date.");
  }

  const start = new Date(`${year}-${month}-${day}T00:00:00+05:30`);
  return {
    start,
    end: new Date(start.getTime() + MILLISECONDS_PER_DAY),
  };
}

export function getUtcDayStart(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}
