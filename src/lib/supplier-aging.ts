const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1_000;
const AMBER_WINDOW_DAYS = 15;

export interface SupplierBillAging {
  daysOld: number;
  daysOverdue: number;
  isOverdue: boolean;
  status: "FRESH" | "DUE_SOON" | "OVERDUE";
  badgeLabel: string;
  badgeClass: string;
}

function utcDayStart(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function getSupplierBillAging(
  billDate: Date | string,
  creditDays = 90,
): SupplierBillAging {
  if (!Number.isSafeInteger(creditDays) || creditDays < 0) {
    throw new RangeError("creditDays must be a non-negative safe integer.");
  }

  const parsedBillDate =
    billDate instanceof Date ? new Date(billDate.getTime()) : new Date(billDate);

  if (Number.isNaN(parsedBillDate.getTime())) {
    throw new RangeError("billDate must be a valid date.");
  }

  const daysOld = Math.max(
    0,
    Math.floor(
      (utcDayStart(new Date()) - utcDayStart(parsedBillDate)) /
        MILLISECONDS_PER_DAY,
    ),
  );
  const isOverdue = daysOld > creditDays;
  const daysOverdue = Math.max(0, daysOld - creditDays);
  const amberStartsAt = Math.max(0, creditDays - AMBER_WINDOW_DAYS);

  if (isOverdue) {
    return {
      daysOld,
      daysOverdue,
      isOverdue,
      status: "OVERDUE",
      badgeLabel: `Overdue by ${daysOverdue} day${daysOverdue === 1 ? "" : "s"}`,
      badgeClass: "bg-red-100 text-red-800",
    };
  }

  if (daysOld >= amberStartsAt) {
    return {
      daysOld,
      daysOverdue,
      isOverdue,
      status: "DUE_SOON",
      badgeLabel:
        daysOld === creditDays
          ? "Due today"
          : `Due in ${creditDays - daysOld} day${creditDays - daysOld === 1 ? "" : "s"}`,
      badgeClass: "bg-amber-100 text-amber-800",
    };
  }

  return {
    daysOld,
    daysOverdue,
    isOverdue,
    status: "FRESH",
    badgeLabel: `Fresh · Due in ${creditDays - daysOld} days`,
    badgeClass: "bg-emerald-100 text-emerald-800",
  };
}
