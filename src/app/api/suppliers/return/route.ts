import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getSupplierBillBalancePaise } from "@/lib/supplier-balances";
import { withApiErrorHandling } from "@/lib/api-error";

const MAX_RETURN_ITEMS = 500;

class SupplierNotFoundError extends Error {}
class InvalidReturnItemsError extends Error {}
class InsufficientPayableError extends Error {}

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

async function getSupplierReturnableItems(request: Request) {
  const supplierId = new URL(request.url).searchParams.get("supplierId")?.trim();
  if (!supplierId) {
    return Response.json({ error: "A supplierId is required." }, { status: 400 });
  }

  const supplier = await prisma.supplier.findUnique({
    where: { id: supplierId },
    select: { id: true },
  });
  if (!supplier) {
    return Response.json({ error: "Supplier not found." }, { status: 404 });
  }

  const items = await prisma.sareeItem.findMany({
    where: {
      supplierId,
      supplierBillId: { not: null },
      status: "IN_STOCK",
    },
    orderBy: [{ createdAt: "asc" }, { internalCode: "asc" }],
    select: {
      id: true,
      internalCode: true,
      vendorQrCode: true,
      description: true,
      baseRatePaise: true,
      gstPaise: true,
      createdAt: true,
      supplierBill: { select: { billNumber: true } },
    },
  });

  return Response.json(
    { items },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

async function postSupplierReturn(request: Request) {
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
  const itemIds = payload.sareeItemIds;
  const txDate = payload.date === undefined ? new Date() : parseDate(payload.date);
  const referenceNote =
    payload.referenceNote === undefined || payload.referenceNote === null
      ? "Purchase return"
      : typeof payload.referenceNote === "string"
        ? payload.referenceNote.trim() || "Purchase return"
        : undefined;

  if (
    !supplierId ||
    !Array.isArray(itemIds) ||
    itemIds.length === 0 ||
    itemIds.length > MAX_RETURN_ITEMS ||
    !itemIds.every((id) => typeof id === "string" && id.trim().length > 0) ||
    new Set(itemIds).size !== itemIds.length ||
    !txDate ||
    referenceNote === undefined ||
    referenceNote.length > 500
  ) {
    return Response.json(
      { error: "Provide a supplier, unique in-stock item IDs, and a valid return date." },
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

      const lockedItems = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "SareeItem"
        WHERE "id" IN (${Prisma.join(itemIds)})
          AND "supplierId" = ${supplierId}
          AND "supplierBillId" IS NOT NULL
          AND "status" = 'IN_STOCK'::"ItemStatus"
        FOR UPDATE
      `;
      if (lockedItems.length !== itemIds.length) {
        throw new InvalidReturnItemsError();
      }

      const items = await tx.sareeItem.findMany({
        where: {
          id: { in: itemIds },
          supplierId,
          supplierBillId: { not: null },
          status: "IN_STOCK",
        },
        select: {
          id: true,
          baseRatePaise: true,
          gstPaise: true,
        },
      });

      if (items.length !== itemIds.length) {
        throw new InvalidReturnItemsError();
      }

      const markedReturned = await tx.sareeItem.updateMany({
        where: {
          id: { in: itemIds },
          supplierId,
          status: "IN_STOCK",
        },
        data: { status: "RETURNED" },
      });
      if (markedReturned.count !== itemIds.length) {
        throw new InvalidReturnItemsError();
      }

      const returnedPaiseBigInt = items.reduce(
        (sum, item) => sum + BigInt(item.baseRatePaise) + BigInt(item.gstPaise),
        BigInt(0),
      );
      if (
        returnedPaiseBigInt <= BigInt(0) ||
        returnedPaiseBigInt > BigInt(Number.MAX_SAFE_INTEGER)
      ) {
        throw new RangeError("Purchase return value exceeds the supported paise range.");
      }
      const returnedPaise = Number(returnedPaiseBigInt);

      const bills = await tx.supplierBill.findMany({
        where: { supplierId, status: "OPEN" },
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
      const outstandingPaise = bills.reduce(
        (sum, bill) =>
          sum +
          BigInt(
            getSupplierBillBalancePaise(
              bill,
              returnsByBillId.get(bill.id) ?? 0,
            ),
          ),
        BigInt(0),
      );

      if (returnedPaiseBigInt > outstandingPaise) {
        throw new InsufficientPayableError();
      }

      let remainingPaise = returnedPaise;
      const allocations: Array<{
        billId: string;
        billNumber: string;
        amountPaise: number;
      }> = [];

      for (const bill of bills) {
        const balancePaise = getSupplierBillBalancePaise(
          bill,
          returnsByBillId.get(bill.id) ?? 0,
        );
        if (balancePaise === 0 || remainingPaise === 0) {
          continue;
        }

        const appliedPaise = Math.min(balancePaise, remainingPaise);
        await tx.supplierLedger.create({
          data: {
            supplierId,
            billId: bill.id,
            type: "PURCHASE_RETURN",
            amountPaise: appliedPaise,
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

      return { returnedPaise, allocations, itemCount: items.length };
    });

    return Response.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof SupplierNotFoundError) {
      return Response.json({ error: "Supplier not found." }, { status: 404 });
    }
    if (error instanceof InvalidReturnItemsError) {
      return Response.json(
        { error: "One or more selected sarees are not in stock for this supplier." },
        { status: 409 },
      );
    }
    if (error instanceof InsufficientPayableError) {
      return Response.json(
        { error: "The return value exceeds this supplier's outstanding payable." },
        { status: 409 },
      );
    }
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    ) {
      return Response.json({ error: "One or more records changed during return." }, { status: 409 });
    }

    throw error;
  }
}

export const GET = withApiErrorHandling(
  "GET /api/suppliers/return",
  getSupplierReturnableItems,
);
export const POST = withApiErrorHandling(
  "POST /api/suppliers/return",
  postSupplierReturn,
);
