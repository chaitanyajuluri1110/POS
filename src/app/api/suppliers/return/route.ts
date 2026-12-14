import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getSupplierBillBalancePaise } from "@/lib/supplier-balances";
import { withApiErrorHandling } from "@/lib/api-error";

const MAX_RETURN_ITEMS = 500;

class SupplierNotFoundError extends Error {}
class InvalidReturnItemsError extends Error {}
class InvalidReturnBillError extends Error {}
class InvalidReturnAmountError extends Error {}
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
      supplierBillId: true,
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
  const targetBillId =
    typeof payload.targetBillId === "string" ? payload.targetBillId.trim() : "";
  const itemIds = payload.sareeItemIds === undefined ? [] : payload.sareeItemIds;
  const manualCnPaise =
    payload.manualCnPaise === undefined ? 0 : payload.manualCnPaise;
  const txDate = payload.date === undefined ? new Date() : parseDate(payload.date);
  const referenceNote =
    payload.referenceNote === undefined || payload.referenceNote === null
      ? "Purchase return"
      : typeof payload.referenceNote === "string"
        ? payload.referenceNote.trim() || "Purchase return"
        : undefined;

  if (
    !supplierId ||
    !targetBillId ||
    !Array.isArray(itemIds) ||
    itemIds.length > MAX_RETURN_ITEMS ||
    !itemIds.every((id) => typeof id === "string" && id.trim().length > 0) ||
    new Set(itemIds).size !== itemIds.length ||
    typeof manualCnPaise !== "number" ||
    !Number.isSafeInteger(manualCnPaise) ||
    manualCnPaise < 0 ||
    manualCnPaise > 2_147_483_647 ||
    (itemIds.length === 0 && manualCnPaise === 0) ||
    !txDate ||
    referenceNote === undefined ||
    referenceNote.length > 500
  ) {
    return Response.json(
      { error: "Provide a supplier, target bill, sarees or a positive credit note, and valid date." },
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

      const lockedBill = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "SupplierBill"
        WHERE "id" = ${targetBillId}
          AND "supplierId" = ${supplierId}
        FOR UPDATE
      `;
      if (lockedBill.length === 0) {
        throw new InvalidReturnBillError();
      }

      const bill = await tx.supplierBill.findUnique({
        where: { id: targetBillId },
        select: { id: true, billNumber: true, totalPaise: true, paidPaise: true },
      });
      if (!bill || bill.totalPaise <= 0) {
        throw new InvalidReturnBillError();
      }

      let items: Array<{ id: string; baseRatePaise: number; gstPaise: number }> = [];
      if (itemIds.length > 0) {
        const lockedItems = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "SareeItem"
          WHERE "id" IN (${Prisma.join(itemIds)})
            AND "supplierId" = ${supplierId}
            AND "supplierBillId" = ${targetBillId}
            AND "status" = 'IN_STOCK'::"ItemStatus"
          FOR UPDATE
        `;
        if (lockedItems.length !== itemIds.length) {
          throw new InvalidReturnItemsError();
        }

        items = await tx.sareeItem.findMany({
          where: {
            id: { in: itemIds },
            supplierId,
            supplierBillId: targetBillId,
            status: "IN_STOCK",
          },
          select: { id: true, baseRatePaise: true, gstPaise: true },
        });
        if (items.length !== itemIds.length) {
          throw new InvalidReturnItemsError();
        }
      }

      const itemReturnPaise = items.reduce(
        (sum, item) => sum + BigInt(item.baseRatePaise) + BigInt(item.gstPaise),
        BigInt(0),
      );
      const returnedPaiseBigInt = itemReturnPaise + BigInt(manualCnPaise);
      if (returnedPaiseBigInt <= BigInt(0) || returnedPaiseBigInt > BigInt(2_147_483_647)) {
        throw new InvalidReturnAmountError();
      }
      const returnedPaise = Number(returnedPaiseBigInt);

      const priorReturns = await tx.supplierLedger.aggregate({
        where: { supplierId, billId: targetBillId, type: "PURCHASE_RETURN" },
        _sum: { amountPaise: true },
      });
      const previousReturnPaise = priorReturns._sum.amountPaise ?? 0;
      const outstandingPaise = getSupplierBillBalancePaise(bill, previousReturnPaise);
      if (returnedPaise > outstandingPaise) {
        throw new InsufficientPayableError();
      }

      if (items.length > 0) {
        const markedReturned = await tx.sareeItem.updateMany({
          where: {
            id: { in: itemIds },
            supplierId,
            supplierBillId: targetBillId,
            status: "IN_STOCK",
          },
          data: { status: "RETURNED_TO_SUPPLIER" },
        });
        if (markedReturned.count !== itemIds.length) {
          throw new InvalidReturnItemsError();
        }
      }

      await tx.supplierLedger.create({
        data: {
          supplierId,
          billId: targetBillId,
          type: "PURCHASE_RETURN",
          amountPaise: returnedPaise,
          referenceNote,
          txDate,
        },
      });
      const newPaidAndReturned = bill.paidPaise + previousReturnPaise + returnedPaise;
      await tx.supplierBill.update({
        where: { id: targetBillId },
        data: {
          status:
            newPaidAndReturned >= bill.totalPaise
              ? "PAID"
              : newPaidAndReturned > 0
                ? "PARTIAL"
                : "OPEN",
        },
      });

      return {
        returnedPaise,
        itemCount: items.length,
        billId: targetBillId,
        billNumber: bill.billNumber,
      };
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
    if (error instanceof InvalidReturnBillError) {
      return Response.json(
        { error: "Select an existing bill belonging to this supplier." },
        { status: 404 },
      );
    }
    if (error instanceof InvalidReturnAmountError) {
      return Response.json(
        { error: "The combined saree return and credit note exceed the supported amount." },
        { status: 400 },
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
