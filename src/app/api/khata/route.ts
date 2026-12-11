import { CustomerTxType } from "@prisma/client";
import { getIndiaDayRange, toSafePaise } from "@/lib/accounting";
import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

const PAYMENT_MODES = ["CASH", "UPI", "BANK"] as const;
type KhataPaymentMode = (typeof PAYMENT_MODES)[number];

function customerLedgerTotals(
  entries: Array<{ type: CustomerTxType; amountPaise: number }>,
): { debits: bigint; credits: bigint } {
  return entries.reduce(
    (totals, entry) => {
      if (entry.type === "DEBIT") {
        totals.debits += BigInt(entry.amountPaise);
      } else {
        totals.credits += BigInt(entry.amountPaise);
      }

      return totals;
    },
    { debits: BigInt(0), credits: BigInt(0) },
  );
}

async function getKhata() {
  const { start, end } = getIndiaDayRange();
  const [customers, todaysCredits] = await Promise.all([
    prisma.customer.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        phone: true,
        villageOrArea: true,
        ledgerEntries: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: {
            id: true,
            type: true,
            amountPaise: true,
            paymentMode: true,
            note: true,
            createdAt: true,
            invoice: {
              select: {
                invoiceNumber: true,
                totalPaise: true,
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
        createdAt: { gte: start, lt: end },
      },
      _sum: { amountPaise: true },
    }),
  ]);

  const totalsByMode: Record<KhataPaymentMode, bigint> = {
    CASH: BigInt(0),
    UPI: BigInt(0),
    BANK: BigInt(0),
  };

  for (const group of todaysCredits) {
    if (group.paymentMode && PAYMENT_MODES.includes(group.paymentMode)) {
      totalsByMode[group.paymentMode] += BigInt(group._sum.amountPaise ?? 0);
    }
  }

  let totalReceivable = BigInt(0);
  const responseCustomers = customers.map((customer) => {
    const totals = customerLedgerTotals(customer.ledgerEntries);
    const due = totals.debits - totals.credits;
    totalReceivable += due;

    return {
      ...customer,
      duePaise: toSafePaise(due, `Customer ${customer.id} due`),
    };
  });

  return Response.json(
    {
      totalReceivablePaise: toSafePaise(totalReceivable, "Shop receivables"),
      totalCollectionsTodayPaise: toSafePaise(
        totalsByMode.CASH + totalsByMode.UPI + totalsByMode.BANK,
        "Today's collections",
      ),
      collectionsTodayPaise: {
        CASH: toSafePaise(totalsByMode.CASH, "Cash collections"),
        UPI: toSafePaise(totalsByMode.UPI, "UPI collections"),
        BANK: toSafePaise(totalsByMode.BANK, "Bank collections"),
      },
      customers: responseCustomers,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export const GET = withApiErrorHandling("GET /api/khata", getKhata);
