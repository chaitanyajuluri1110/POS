import { toSafePaise } from "@/lib/accounting";
import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

async function getInvoiceReceipt(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const invoice = await prisma.invoice.findUnique({
    where: { id },
    select: {
      id: true,
      invoiceNumber: true,
      createdAt: true,
      totalPaise: true,
      paidCashPaise: true,
      paidUpiPaise: true,
      paidBankPaise: true,
      creditPaise: true,
      customerId: true,
      customer: {
        select: { name: true, phone: true, villageOrArea: true },
      },
      items: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          soldPaise: true,
          manualLabel: true,
          returnedAt: true,
          returnMode: true,
          sareeItem: { select: { description: true } },
        },
      },
    },
  });

  if (!invoice) {
    return Response.json({ error: "Invoice not found." }, { status: 404 });
  }

  let account: {
    previousDuePaise: number;
    currentTotalDuePaise: number;
    openHistory: {
      id: string;
      type: "DEBIT" | "CREDIT";
      amountPaise: number;
      paymentMode: "CASH" | "UPI" | "BANK" | null;
      note: string | null;
      createdAt: Date;
      invoiceNumber: string | null;
    }[];
  } | null = null;

  if (invoice.customerId) {
    const [priorLedger, ledgerHistory] = await Promise.all([
      prisma.customerLedger.findMany({
        where: {
          customerId: invoice.customerId,
          createdAt: { lt: invoice.createdAt },
          invoiceId: { not: invoice.id },
        },
        select: { type: true, amountPaise: true },
      }),
      prisma.customerLedger.findMany({
        where: { customerId: invoice.customerId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          type: true,
          amountPaise: true,
          paymentMode: true,
          note: true,
          createdAt: true,
          invoice: { select: { invoiceNumber: true } },
        },
      }),
    ]);

    const previousDue = priorLedger.reduce(
      (balance, entry) =>
        balance +
        (entry.type === "DEBIT"
          ? BigInt(entry.amountPaise)
          : -BigInt(entry.amountPaise)),
      BigInt(0),
    );
    let runningBalance = BigInt(0);
    let lastSettledIndex = -1;
    for (let index = 0; index < ledgerHistory.length; index += 1) {
      const entry = ledgerHistory[index];
      runningBalance +=
        entry.type === "DEBIT"
          ? BigInt(entry.amountPaise)
          : -BigInt(entry.amountPaise);
      if (runningBalance === BigInt(0)) lastSettledIndex = index;
    }

    account = {
      previousDuePaise: toSafePaise(previousDue, "Previous customer due"),
      currentTotalDuePaise: toSafePaise(
        runningBalance,
        "Current customer due",
      ),
      openHistory: ledgerHistory.slice(lastSettledIndex + 1).map((entry) => ({
        id: entry.id,
        type: entry.type,
        amountPaise: entry.amountPaise,
        paymentMode: entry.paymentMode,
        note: entry.note,
        createdAt: entry.createdAt,
        invoiceNumber: entry.invoice?.invoiceNumber ?? null,
      })),
    };
  }

  return Response.json(
    {
      invoice: {
        id: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        createdAt: invoice.createdAt,
        totalPaise: invoice.totalPaise,
        paidCashPaise: invoice.paidCashPaise,
        paidUpiPaise: invoice.paidUpiPaise,
        paidBankPaise: invoice.paidBankPaise,
        creditPaise: invoice.creditPaise,
        customer: invoice.customer,
        items: invoice.items.map((item) => ({
          id: item.id,
          description:
            item.sareeItem?.description ?? item.manualLabel ?? "Saree",
          soldPaise: item.soldPaise,
          returnedAt: item.returnedAt,
          returnMode: item.returnMode,
        })),
      },
      account,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export const GET = withApiErrorHandling(
  "GET /api/invoices/[id]/receipt",
  getInvoiceReceipt,
);
