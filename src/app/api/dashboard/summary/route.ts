import { getIndiaDayRange, getUtcDayStart, toSafePaise } from "@/lib/accounting";
import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1_000;
const PERCENT_BASIS_POINTS = BigInt(10_000);
const SAREE_CATEGORIES = ["Pattu", "Fancy", "Cotton", "Banaras", "Work"] as const;

interface MonthRange {
  start: Date;
  end: Date;
  label: string;
}

interface ProfitBreakdownAccumulator {
  piecesSold: number;
  netProfitPaise: bigint;
  marginBasisPointsTotal: bigint;
}

function getIndiaMonthRanges(now: Date, count: number): MonthRange[] {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value) - 1;

  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 0) {
    throw new RangeError("Could not determine the India business month.");
  }

  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(year, month - (count - index - 1), 1));
    const nextMonth = new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1),
    );
    const start = new Date(
      `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-01T00:00:00+05:30`,
    );
    const end = new Date(
      `${nextMonth.getUTCFullYear()}-${String(nextMonth.getUTCMonth() + 1).padStart(2, "0")}-01T00:00:00+05:30`,
    );

    return {
      start,
      end,
      label: new Intl.DateTimeFormat("en-IN", {
        month: "short",
        timeZone: "Asia/Kolkata",
      }).format(start),
    };
  });
}

function toSafeInteger(value: bigint, label: string): number {
  if (
    value > BigInt(Number.MAX_SAFE_INTEGER) ||
    value < BigInt(Number.MIN_SAFE_INTEGER)
  ) {
    throw new RangeError(`${label} exceeds the supported safe integer range.`);
  }
  return Number(value);
}

function toPercentBasisPoints(
  numerator: bigint,
  denominator: bigint,
  label: string,
): number | null {
  if (denominator === BigInt(0)) return null;

  const scaledNumerator = numerator * PERCENT_BASIS_POINTS;
  const positiveDenominator =
    denominator < BigInt(0) ? -denominator : denominator;
  const sign = scaledNumerator < BigInt(0) ? -BigInt(1) : BigInt(1);
  const absoluteNumerator =
    scaledNumerator < BigInt(0) ? -scaledNumerator : scaledNumerator;
  const rounded =
    ((absoluteNumerator + positiveDenominator / BigInt(2)) /
      positiveDenominator) *
    sign;
  return toSafeInteger(rounded, label);
}

function getSareeCategory(description: string): string {
  const normalized = description.toLocaleLowerCase("en-IN");
  return (
    SAREE_CATEGORIES.find((category) =>
      normalized.includes(category.toLocaleLowerCase("en-IN")),
    ) ?? "Other"
  );
}

async function getDashboardSummary() {
  try {
  const now = new Date();
  const { start, end } = getIndiaDayRange(now);
  const oldStockCutoff = new Date(
    getUtcDayStart(now) - 120 * MILLISECONDS_PER_DAY,
  );
  const monthRanges = getIndiaMonthRanges(now, 6);
  const firstMonth = monthRanges[0];
  const currentMonth = monthRanges[monthRanges.length - 1];

  const [
    todayInvoices,
    returnedItemsToday,
    voidedInvoicesToday,
    customerLedgerByType,
    collectionsByMode,
    openBills,
    supplierReturns,
    oldStock,
    monthlyInvoices,
    khataCollectionsThisMonth,
    supplierPaymentsThisMonth,
    cashRefundsThisMonth,
  ] = await Promise.all([
    prisma.invoice.findMany({
      where: { createdAt: { gte: start, lt: end } },
      select: {
        voidedAt: true,
        totalPaise: true,
        paidCashPaise: true,
        paidUpiPaise: true,
        paidBankPaise: true,
        items: {
          select: {
            soldPaise: true,
            profitPaise: true,
            returnedAt: true,
          },
        },
      },
    }),
    prisma.invoiceItem.findMany({
      where: {
        returnedAt: { gte: start, lt: end },
      },
      select: {
        soldPaise: true,
        profitPaise: true,
        returnMode: true,
        invoice: { select: { createdAt: true } },
      },
    }),
    prisma.invoice.findMany({
      where: {
        voidedAt: { gte: start, lt: end },
        createdAt: { lt: start },
      },
      select: {
        totalPaise: true,
        items: {
          where: { returnedAt: null },
          select: { profitPaise: true },
        },
      },
    }),
    prisma.customerLedger.groupBy({
      by: ["type"],
      _sum: { amountPaise: true },
    }),
    prisma.customerLedger.groupBy({
      by: ["paymentMode"],
      where: { type: "CREDIT", createdAt: { gte: start, lt: end } },
      _sum: { amountPaise: true },
    }),
    prisma.supplierBill.findMany({
      where: { status: { in: ["OPEN", "PARTIAL"] } },
      select: { id: true, totalPaise: true, paidPaise: true },
    }),
    prisma.supplierLedger.groupBy({
      by: ["billId"],
      where: { type: "PURCHASE_RETURN", billId: { not: null } },
      _sum: { amountPaise: true },
    }),
    prisma.sareeItem.aggregate({
      where: {
        status: "IN_STOCK",
        createdAt: { lt: oldStockCutoff },
      },
      _count: { _all: true },
      _sum: { minFloorPaise: true },
    }),
    prisma.invoice.findMany({
      where: {
        createdAt: { gte: firstMonth.start, lt: currentMonth.end },
      },
      select: {
        createdAt: true,
        voidedAt: true,
        totalPaise: true,
        paidCashPaise: true,
        paidUpiPaise: true,
        paidBankPaise: true,
        creditPaise: true,
        items: {
          select: {
            soldPaise: true,
            profitPaise: true,
            sareeItemId: true,
            returnedAt: true,
            sareeItem: {
              select: {
                description: true,
                supplier: { select: { name: true } },
              },
            },
          },
        },
      },
    }),
    prisma.customerLedger.groupBy({
      by: ["paymentMode"],
      where: {
        type: "CREDIT",
        invoiceId: null,
        paymentMode: { not: null },
        createdAt: { gte: currentMonth.start, lt: currentMonth.end },
      },
      _sum: { amountPaise: true },
    }),
    prisma.supplierLedger.aggregate({
      where: {
        type: "PAYMENT",
        txDate: { gte: currentMonth.start, lt: currentMonth.end },
      },
      _sum: { amountPaise: true },
    }),
    prisma.invoiceItem.aggregate({
      where: {
        returnMode: "CASH",
        returnedAt: { gte: currentMonth.start, lt: currentMonth.end },
      },
      _sum: { soldPaise: true },
    }),
  ]);

  const sales = todayInvoices.reduce(
    (total, invoice) =>
      total +
      (invoice.voidedAt
        ? BigInt(0)
        : invoice.items.reduce(
            (itemTotal, item) =>
              itemTotal +
              (item.returnedAt ? BigInt(0) : BigInt(item.soldPaise)),
            BigInt(0),
          )),
    BigInt(0),
  ) -
    returnedItemsToday.reduce(
      (total, item) =>
        total +
        (item.invoice.createdAt < start ? BigInt(item.soldPaise) : BigInt(0)),
      BigInt(0),
    ) -
    voidedInvoicesToday.reduce(
      (total, invoice) => total + BigInt(invoice.totalPaise),
      BigInt(0),
    );
  const netProfit = todayInvoices.reduce(
    (total, invoice) =>
      total +
      (invoice.voidedAt
        ? BigInt(0)
        : invoice.items.reduce(
        (itemTotal, item) =>
          itemTotal +
          (item.returnedAt || item.profitPaise === null
            ? BigInt(0)
            : BigInt(item.profitPaise)),
        BigInt(0),
        )),
    BigInt(0),
  ) -
    returnedItemsToday.reduce(
      (total, item) =>
        total +
        (item.invoice.createdAt < start && item.profitPaise !== null
          ? BigInt(item.profitPaise)
          : BigInt(0)),
      BigInt(0),
    ) -
    voidedInvoicesToday.reduce(
      (total, invoice) =>
        total +
        invoice.items.reduce(
          (itemTotal, item) =>
            itemTotal +
            (item.profitPaise === null ? BigInt(0) : BigInt(item.profitPaise)),
          BigInt(0),
        ),
      BigInt(0),
    );
  const uncostedManualItems = todayInvoices.reduce(
    (total, invoice) =>
      total +
      (invoice.voidedAt
        ? 0
        : invoice.items.filter(
            (item) => !item.returnedAt && item.profitPaise === null,
          ).length),
    0,
  );

  const customerTotals = customerLedgerByType.reduce(
    (totals, group) => {
      const amount = BigInt(group._sum.amountPaise ?? 0);
      if (group.type === "DEBIT") {
        totals.debits += amount;
      } else {
        totals.credits += amount;
      }
      return totals;
    },
    { debits: BigInt(0), credits: BigInt(0) },
  );

  const collections = { CASH: BigInt(0), UPI: BigInt(0), BANK: BigInt(0) };
  for (const group of collectionsByMode) {
    if (group.paymentMode && group.paymentMode in collections) {
      collections[group.paymentMode as keyof typeof collections] += BigInt(
        group._sum.amountPaise ?? 0,
      );
    }
  }

  const invoiceDrawerTotals = todayInvoices.reduce(
    (totals, invoice) => ({
      CASH: totals.CASH + BigInt(invoice.paidCashPaise),
      UPI: totals.UPI + BigInt(invoice.paidUpiPaise),
      BANK: totals.BANK + BigInt(invoice.paidBankPaise),
    }),
    { CASH: BigInt(0), UPI: BigInt(0), BANK: BigInt(0) },
  );
  const cashRefundsToday = returnedItemsToday.reduce(
    (total, item) =>
      total + (item.returnMode === "CASH" ? BigInt(item.soldPaise) : BigInt(0)),
    BigInt(0),
  );
  const returnsByBillId = new Map(
    supplierReturns.flatMap((entry) =>
      entry.billId
        ? [[entry.billId, entry._sum.amountPaise ?? 0] as const]
        : [],
    ),
  );
  const supplierPayable = openBills.reduce(
    (total, bill) =>
      total +
      BigInt(
        Math.max(
          0,
          bill.totalPaise -
            bill.paidPaise -
            (returnsByBillId.get(bill.id) ?? 0),
        ),
      ),
    BigInt(0),
  );

  const monthlyTotals = monthRanges.map(() => ({
    grossSalesPaise: BigInt(0),
    trackedSalesPaise: BigInt(0),
    netProfitPaise: BigInt(0),
    untrackedSalesPaise: BigInt(0),
    untrackedSalesCount: 0,
  }));
  const supplierProfit = new Map<string, ProfitBreakdownAccumulator>();
  const categoryProfit = new Map<string, ProfitBreakdownAccumulator>();
  const currentMonthIndex = monthRanges.length - 1;

  for (const invoice of monthlyInvoices) {
    const monthIndex = monthRanges.findIndex(
      (range) => invoice.createdAt >= range.start && invoice.createdAt < range.end,
    );
    if (monthIndex < 0 || invoice.voidedAt) continue;

    const totals = monthlyTotals[monthIndex];
    for (const item of invoice.items) {
      if (item.returnedAt) continue;

      const soldPaise = BigInt(item.soldPaise);
      totals.grossSalesPaise += soldPaise;

      if (item.sareeItemId === null) {
        totals.untrackedSalesPaise += soldPaise;
        totals.untrackedSalesCount += 1;
        continue;
      }

      totals.trackedSalesPaise += soldPaise;
      if (item.profitPaise !== null) {
        totals.netProfitPaise += BigInt(item.profitPaise);
      }

      if (monthIndex !== currentMonthIndex || item.profitPaise === null) {
        continue;
      }

      const supplierName = item.sareeItem?.supplier?.name ?? "Unassigned";
      const category = item.sareeItem
        ? getSareeCategory(item.sareeItem.description)
        : "Other";
      const marginBps = toPercentBasisPoints(
        BigInt(item.profitPaise),
        soldPaise,
        "Saree margin",
      );
      if (marginBps === null) continue;

      for (const [key, groups] of [
        [supplierName, supplierProfit],
        [category, categoryProfit],
      ] as const) {
        const group = groups.get(key) ?? {
          piecesSold: 0,
          netProfitPaise: BigInt(0),
          marginBasisPointsTotal: BigInt(0),
        };
        group.piecesSold += 1;
        group.netProfitPaise += BigInt(item.profitPaise);
        group.marginBasisPointsTotal += BigInt(marginBps);
        groups.set(key, group);
      }
    }

  }

  const currentMonthTotals = monthlyTotals[currentMonthIndex];
  const previousMonthTotals = monthlyTotals[currentMonthIndex - 1];
  const profitChangePaise =
    currentMonthTotals.netProfitPaise - previousMonthTotals.netProfitPaise;

  function serializeProfitBreakdown(
    groups: Map<string, ProfitBreakdownAccumulator>,
  ) {
    return Array.from(groups, ([name, group]) => ({
      name,
      piecesSold: group.piecesSold,
      netProfitPaise: toSafePaise(
        group.netProfitPaise,
        `${name} net profit`,
      ),
      averageMarginBps: toSafeInteger(
        group.marginBasisPointsTotal / BigInt(group.piecesSold),
        `${name} average margin`,
      ),
    })).sort((left, right) => right.netProfitPaise - left.netProfitPaise);
  }

  const khataCollections = {
    CASH: BigInt(0),
    UPI: BigInt(0),
    BANK: BigInt(0),
  };
  for (const group of khataCollectionsThisMonth) {
    if (group.paymentMode && group.paymentMode in khataCollections) {
      khataCollections[group.paymentMode as keyof typeof khataCollections] +=
        BigInt(group._sum.amountPaise ?? 0);
    }
  }

  const invoiceCollectionsThisMonth = monthlyInvoices.reduce(
    (totals, invoice) => {
      if (
        invoice.createdAt < currentMonth.start ||
        invoice.createdAt >= currentMonth.end
      ) {
        return totals;
      }
      totals.CASH += BigInt(invoice.paidCashPaise);
      totals.UPI += BigInt(invoice.paidUpiPaise);
      totals.BANK += BigInt(invoice.paidBankPaise);
      return totals;
    },
    { CASH: BigInt(0), UPI: BigInt(0), BANK: BigInt(0) },
  );
  const khataIssuedThisMonth = monthlyInvoices.reduce(
    (total, invoice) =>
      invoice.createdAt >= currentMonth.start &&
      invoice.createdAt < currentMonth.end &&
      !invoice.voidedAt
        ? total + BigInt(invoice.creditPaise)
        : total,
    BigInt(0),
  );
  const cashRefundsPaise = BigInt(cashRefundsThisMonth._sum.soldPaise ?? 0);

  return Response.json(
    {
      today: {
        salesPaise: toSafePaise(sales, "Today's sales"),
        netProfitPaise: toSafePaise(netProfit, "Today's net profit"),
        cashCollectedPaise: toSafePaise(
          invoiceDrawerTotals.CASH + collections.CASH - cashRefundsToday,
          "Today's cash tally",
        ),
        upiCollectedPaise: toSafePaise(
          invoiceDrawerTotals.UPI + collections.UPI,
          "Today's UPI tally",
        ),
        bankCollectedPaise: toSafePaise(
          invoiceDrawerTotals.BANK + collections.BANK,
          "Today's bank tally",
        ),
        invoiceCount: todayInvoices.filter((invoice) => !invoice.voidedAt).length,
        uncostedManualItems,
      },
      customerReceivablePaise: toSafePaise(
        customerTotals.debits - customerTotals.credits,
        "Customer receivables",
      ),
      supplierPayablePaise: toSafePaise(supplierPayable, "Supplier payables"),
      oldStockCount: oldStock._count._all,
      oldStockValuePaise: toSafePaise(
        BigInt(oldStock._sum.minFloorPaise ?? 0),
        "Old stock value",
      ),
      monthly: {
        monthLabel: currentMonth.label,
        grossSalesPaise: toSafePaise(
          currentMonthTotals.grossSalesPaise,
          "This month's gross sales",
        ),
        trackedSalesPaise: toSafePaise(
          currentMonthTotals.trackedSalesPaise,
          "This month's tracked sales",
        ),
        netProfitPaise: toSafePaise(
          currentMonthTotals.netProfitPaise,
          "This month's net profit",
        ),
        netMarginBps: toPercentBasisPoints(
          currentMonthTotals.netProfitPaise,
          currentMonthTotals.trackedSalesPaise,
          "This month's net margin",
        ),
        lastMonthProfitPaise: toSafePaise(
          previousMonthTotals.netProfitPaise,
          "Last month's net profit",
        ),
        profitChangePaise: toSafePaise(
          profitChangePaise,
          "Monthly profit change",
        ),
        profitChangePercentBps: toPercentBasisPoints(
          profitChangePaise,
          previousMonthTotals.netProfitPaise < BigInt(0)
            ? -previousMonthTotals.netProfitPaise
            : previousMonthTotals.netProfitPaise,
          "Monthly profit change percentage",
        ),
        untrackedSalesCount: currentMonthTotals.untrackedSalesCount,
        untrackedSalesPaise: toSafePaise(
          currentMonthTotals.untrackedSalesPaise,
          "This month's untracked sales",
        ),
      },
      monthlyTrend: monthRanges.map((range, index) => ({
        monthLabel: range.label,
        salesPaise: toSafePaise(
          monthlyTotals[index].grossSalesPaise,
          `${range.label} sales`,
        ),
        netProfitPaise: toSafePaise(
          monthlyTotals[index].netProfitPaise,
          `${range.label} net profit`,
        ),
      })),
      profitBySupplier: serializeProfitBreakdown(supplierProfit),
      profitByCategory: serializeProfitBreakdown(categoryProfit),
      monthlyCashFlow: {
        netProfitPaise: toSafePaise(
          currentMonthTotals.netProfitPaise,
          "Monthly net profit",
        ),
        cashCollectedPaise: toSafePaise(
          invoiceCollectionsThisMonth.CASH +
            khataCollections.CASH -
            cashRefundsPaise,
          "Monthly cash collections",
        ),
        upiCollectedPaise: toSafePaise(
          invoiceCollectionsThisMonth.UPI + khataCollections.UPI,
          "Monthly UPI collections",
        ),
        bankCollectedPaise: toSafePaise(
          invoiceCollectionsThisMonth.BANK + khataCollections.BANK,
          "Monthly bank collections",
        ),
        newKhataCreditPaise: toSafePaise(
          khataIssuedThisMonth,
          "New Khata credit",
        ),
        paidToWholesalersPaise: toSafePaise(
          BigInt(supplierPaymentsThisMonth._sum.amountPaise ?? 0),
          "Supplier payments",
        ),
      },
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
  } catch (error) {
    console.error("Could not build the dashboard summary.", error);
    return Response.json(
      { error: "Could not load the dashboard overview. Please try again." },
      {
        status: 500,
        headers: {
          "Cache-Control": "private, no-store",
          "Content-Type": "application/json",
        },
      },
    );
  }
}

export const GET = withApiErrorHandling(
  "GET /api/dashboard/summary",
  getDashboardSummary,
);
