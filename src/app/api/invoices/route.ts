import { prisma } from "@/lib/db";
import { toSafePaise } from "@/lib/accounting";
import { withApiErrorHandling } from "@/lib/api-error";

async function getInvoices() {
  const invoices = await prisma.invoice.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 100,
    select: {
      id: true,
      invoiceNumber: true,
      customerId: true,
      totalPaise: true,
      paidCashPaise: true,
      paidUpiPaise: true,
      paidBankPaise: true,
      creditPaise: true,
      voidedAt: true,
      createdAt: true,
      customer: { select: { name: true, phone: true } },
      items: {
        orderBy: { id: "asc" },
        select: {
          id: true,
          sareeItemId: true,
          manualLabel: true,
          soldPaise: true,
          profitPaise: true,
          returnedAt: true,
          returnMode: true,
          sareeItem: { select: { internalCode: true, description: true } },
        },
      },
    },
  });

  return Response.json(
    {
      invoices: invoices.map((invoice) => ({
        ...invoice,
        netProfitPaise: toSafePaise(
          invoice.voidedAt
            ? BigInt(0)
            : invoice.items.reduce(
                (total, item) =>
                  total +
                  (item.returnedAt || item.profitPaise === null
                    ? BigInt(0)
                    : BigInt(item.profitPaise)),
                BigInt(0),
              ),
          `Invoice ${invoice.invoiceNumber} net profit`,
        ),
      })),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export const GET = withApiErrorHandling("GET /api/invoices", getInvoices);
