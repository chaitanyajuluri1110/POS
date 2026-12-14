import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getSupplierBillBalancePaise } from "@/lib/supplier-balances";
import { withApiErrorHandling } from "@/lib/api-error";

const POSTGRES_INTEGER_MAX = 2_147_483_647;
const PAYMENT_MODES = ["CASH", "UPI", "BANK"] as const;
type PaymentMode = (typeof PAYMENT_MODES)[number];

class SupplierNotFoundError extends Error {}
class InsufficientBalanceError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDate(value: unknown): Date | null {
  if (typeof value !== "string" || value.trim() === "") {
    return null;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function postSupplierPayment(request: Request) {
  let payload: unknown;

  try {
    payload = await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }

    throw error;
  }

  if (!isRecord(payload)) {
    return Response.json({ error: "Request body must be a JSON object." }, { status: 400 });
  }

  const supplierId =
    typeof payload.supplierId === "string" ? payload.supplierId.trim() : "";
  const amountPaise = payload.amountPaise;
  const paymentMode = payload.paymentMode;
  const txDate = payload.date === undefined ? new Date() : parseDate(payload.date);
  const referenceNote =
    payload.referenceNote === undefined
      ? null
      : typeof payload.referenceNote === "string"
        ? payload.referenceNote.trim() || null
        : undefined;

  if (
    !supplierId ||
    typeof amountPaise !== "number" ||
    !Number.isSafeInteger(amountPaise) ||
    amountPaise < 1 ||
    amountPaise > POSTGRES_INTEGER_MAX ||
    typeof paymentMode !== "string" ||
    !PAYMENT_MODES.includes(paymentMode as PaymentMode) ||
    !txDate ||
    referenceNote === undefined ||
    (typeof referenceNote === "string" && referenceNote.length > 500)
  ) {
    return Response.json(
      { error: "Provide a supplier, positive amount in paise, payment mode, and valid date." },
      { status: 400 },
    );
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const lockedSupplier = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Supplier"
        WHERE "id" = ${supplierId}
        FOR UPDATE
      `;

      if (lockedSupplier.length === 0) {
        throw new SupplierNotFoundError();
      }

      const bills = await tx.supplierBill.findMany({
        where: { supplierId, status: { in: ["OPEN", "PARTIAL"] } },
        orderBy: [{ billDate: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          billNumber: true,
          totalPaise: true,
          paidPaise: true,
        },
      });
      const returnRows = await tx.supplierLedger.groupBy({
        by: ["billId"],
        where: {
          supplierId,
          type: "PURCHASE_RETURN",
          billId: { not: null },
        },
        _sum: { amountPaise: true },
      });
      const returnsByBillId = new Map(
        returnRows.flatMap((entry) =>
          entry.billId
            ? [[entry.billId, entry._sum.amountPaise ?? 0] as const]
            : [],
        ),
      );

      const totalOutstanding = bills.reduce(
        (total, bill) =>
          total +
          BigInt(
            getSupplierBillBalancePaise(
              bill,
              returnsByBillId.get(bill.id) ?? 0,
            ),
          ),
        BigInt(0),
      );

      if (BigInt(amountPaise) > totalOutstanding) {
        throw new InsufficientBalanceError();
      }

      let remainingPaise = amountPaise;
      const allocations: Array<{
        billId: string;
        billNumber: string;
        amountPaise: number;
      }> = [];

      for (const bill of bills) {
        const returnedPaise = returnsByBillId.get(bill.id) ?? 0;
        const outstandingPaise = getSupplierBillBalancePaise(
          bill,
          returnedPaise,
        );

        if (outstandingPaise === 0 || remainingPaise === 0) {
          continue;
        }

        const appliedPaise = Math.min(remainingPaise, outstandingPaise);
        const newPaidPaise = bill.paidPaise + appliedPaise;

        await tx.supplierBill.update({
          where: { id: bill.id },
          data: {
            paidPaise: newPaidPaise,
            status:
              newPaidPaise + returnedPaise >= bill.totalPaise
                ? "PAID"
                : newPaidPaise + returnedPaise > 0
                  ? "PARTIAL"
                  : "OPEN",
          },
        });

        await tx.supplierLedger.create({
          data: {
            supplierId,
            billId: bill.id,
            type: "PAYMENT",
            amountPaise: appliedPaise,
            paymentMode: paymentMode as PaymentMode,
            referenceNote,
            txDate,
          },
        });

        allocations.push({
          billId: bill.id,
          billNumber: bill.billNumber,
          amountPaise: appliedPaise,
        });
        remainingPaise -= appliedPaise;
      }

      return { allocations, amountPaise };
    });

    return Response.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof SupplierNotFoundError) {
      return Response.json({ error: "Supplier not found." }, { status: 404 });
    }

    if (error instanceof InsufficientBalanceError) {
      return Response.json(
        { error: "Payment exceeds the supplier's outstanding bill balance." },
        { status: 409 },
      );
    }

    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return Response.json(
        { error: "The payment could not be recorded because of a uniqueness conflict." },
        { status: 409 },
      );
    }

    throw error;
  }
}

export const POST = withApiErrorHandling(
  "POST /api/suppliers/pay",
  postSupplierPayment,
);
