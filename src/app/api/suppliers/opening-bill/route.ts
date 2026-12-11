import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { rupeesToPaise } from "@/lib/money";
import { withApiErrorHandling } from "@/lib/api-error";

const POSTGRES_INTEGER_MAX = 2_147_483_647;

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
  let totalPaise: number | null = null;
  try {
    if (
      typeof payload.totalRupees === "string" ||
      typeof payload.totalRupees === "number"
    ) {
      totalPaise = rupeesToPaise(payload.totalRupees);
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }

  if (
    !supplierId ||
    !billNumber ||
    billNumber.length > 120 ||
    !billDate ||
    totalPaise === null ||
    !Number.isSafeInteger(totalPaise) ||
    totalPaise <= 0 ||
    totalPaise > POSTGRES_INTEGER_MAX
  ) {
    return Response.json(
      { error: "Provide a supplier, bill number, bill date, and positive total." },
      { status: 400 },
    );
  }

  try {
    const bill = await prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.findUnique({
        where: { id: supplierId },
        select: { id: true },
      });
      if (!supplier) return null;

      const created = await tx.supplierBill.create({
        data: {
          supplierId,
          billNumber,
          billDate,
          totalPaise,
          paidPaise: 0,
          status: "OPEN",
        },
        select: {
          id: true,
          billNumber: true,
          totalPaise: true,
          billDate: true,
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
