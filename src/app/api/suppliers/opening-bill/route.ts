import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { rupeesToPaise } from "@/lib/money";
import { withApiErrorHandling } from "@/lib/api-error";

const POSTGRES_INTEGER_MAX = 2_147_483_647;
const PAYMENT_MODES = ["CASH", "UPI", "BANK"] as const;
type PaymentMode = (typeof PAYMENT_MODES)[number];
type OpeningAdjustment = "PAYMENT" | "PURCHASE_RETURN";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDate(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function postOpeningBill(request: Request) {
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

  const supplierId = typeof payload.supplierId === "string" ? payload.supplierId.trim() : "";
  const billNumber = typeof payload.billNumber === "string" ? payload.billNumber.trim() : "";
  const billDate = parseDate(payload.billDate);
  const adjustmentInput = payload.alreadyPaidOrCnRupees;
  const adjustmentType =
    payload.adjustmentType === undefined ? "PAYMENT" : payload.adjustmentType;
  const paymentMode = payload.paymentMode;
  let totalPaise: number | null = null;
  let adjustmentPaise: number | null =
    adjustmentInput === undefined ? 0 : null;
  try {
    if (
      typeof payload.totalRupees === "string" ||
      typeof payload.totalRupees === "number"
    ) {
      totalPaise = rupeesToPaise(payload.totalRupees);
    }
    if (typeof adjustmentInput === "string" || typeof adjustmentInput === "number") {
      adjustmentPaise = rupeesToPaise(adjustmentInput);
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    adjustmentPaise = null;
  }

  if (
    !supplierId ||
    !billNumber ||
    billNumber.length > 120 ||
    !billDate ||
    totalPaise === null ||
    !Number.isSafeInteger(totalPaise) ||
    totalPaise <= 0 ||
    totalPaise > POSTGRES_INTEGER_MAX ||
    adjustmentPaise === null ||
    !Number.isSafeInteger(adjustmentPaise) ||
    adjustmentPaise < 0 ||
    adjustmentPaise > totalPaise ||
    adjustmentPaise > POSTGRES_INTEGER_MAX ||
    (adjustmentType !== "PAYMENT" && adjustmentType !== "PURCHASE_RETURN") ||
    (adjustmentPaise > 0 &&
      adjustmentType === "PAYMENT" &&
      (typeof paymentMode !== "string" ||
        !PAYMENT_MODES.includes(paymentMode as PaymentMode)))
  ) {
    return Response.json(
      { error: "Provide valid bill details and an adjustment no greater than the bill total." },
      { status: 400 },
    );
  }

  try {
    const bill = await prisma.$transaction(async (tx) => {
      const lockedSupplier = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Supplier"
        WHERE "id" = ${supplierId}
        FOR UPDATE
      `;
      if (lockedSupplier.length === 0) return null;

      const paidPaise =
        adjustmentType === "PAYMENT" ? adjustmentPaise : 0;
      const returnedPaise =
        adjustmentType === "PURCHASE_RETURN" ? adjustmentPaise : 0;
      const status =
        paidPaise + returnedPaise >= totalPaise
          ? "PAID"
          : paidPaise + returnedPaise > 0
            ? "PARTIAL"
            : "OPEN";

      const created = await tx.supplierBill.create({
        data: {
          supplierId,
          billNumber,
          billDate,
          totalPaise,
          paidPaise,
          status,
        },
        select: {
          id: true,
          billNumber: true,
          totalPaise: true,
          billDate: true,
          paidPaise: true,
          status: true,
        },
      });

      await tx.supplierLedger.create({
        data: {
          supplierId,
          billId: created.id,
          type: "CREDIT_PURCHASE",
          amountPaise: totalPaise,
          referenceNote: `Opening due bill ${billNumber}`,
          txDate: billDate,
        },
      });
      if (adjustmentPaise > 0) {
        await tx.supplierLedger.create({
          data: {
            supplierId,
            billId: created.id,
            type: adjustmentType as OpeningAdjustment,
            amountPaise: adjustmentPaise,
            ...(adjustmentType === "PAYMENT"
              ? { paymentMode: paymentMode as PaymentMode }
              : {}),
            referenceNote:
              adjustmentType === "PAYMENT"
                ? "Opening balance · already paid"
                : "Opening balance · credit note",
            txDate: billDate,
          },
        });
      }
      return created;
    });

    if (!bill) {
      return Response.json({ error: "Supplier not found." }, { status: 404 });
    }
    return Response.json({ bill }, { status: 201 });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return Response.json(
        { error: "A bill with this number already exists for the supplier." },
        { status: 409 },
      );
    }
    throw error;
  }
}

export const POST = withApiErrorHandling(
  "POST /api/suppliers/opening-bill",
  postOpeningBill,
);
