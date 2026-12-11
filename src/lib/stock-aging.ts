const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1_000;

export function getStockAgeDays(createdAt: Date, now = new Date()): number {
  const createdAtMs = createdAt.getTime();
  if (Number.isNaN(createdAtMs)) {
    throw new RangeError("createdAt must be a valid date.");
  }

  const ageDays = Math.floor(
    (Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
      Date.UTC(
        createdAt.getUTCFullYear(),
        createdAt.getUTCMonth(),
        createdAt.getUTCDate(),
      )) /
      MILLISECONDS_PER_DAY,
  );

  return Math.max(0, ageDays);
}
