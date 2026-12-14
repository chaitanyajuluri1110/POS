import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { calculateSareePricing, rupeesToPaise } from "@/lib/money";
import { withApiErrorHandling } from "@/lib/api-error";

const POSTGRES_INTEGER_MAX = 2_147_483_647;
const INTERNAL_CODE_LOCK = 518_202_610;

async function getQuickAddMatch(request: Request) {
  const code = new URL(request.url).searchParams.get("code")?.trim().toUpperCase() ?? "";
  if (!code || code.length > 160) {
    return Response.json({ error: "Provide a valid QR or vendor code." }, { status: 400 });
  }

  const [references, stockItems, currentInStockCount] = await Promise.all([
    prisma.pastBillReference.findMany({
      where: { vendorQrCode: { equals: code, mode: "insensitive" } },
      orderBy: [{ billDate: "desc" }, { createdAt: "desc" }],
      select: {
        supplierName: true,
        billNumber: true,
        billDate: true,
        description: true,
        unit: true,
        baseRatePaise: true,
      },
    }),
    prisma.sareeItem.findMany({
      where: { vendorQrCode: { equals: code, mode: "insensitive" } },
      orderBy: { createdAt: "desc" },
      select: {
        baseRatePaise: true,
        gstPaise: true,
        minFloorPaise: true,
        askingPaise: true,
        description: true,
        supplier: { select: { id: true, name: true } },
        supplierBill: { select: { billNumber: true, billDate: true } },
      },
    }),
    prisma.sareeItem.count({
      where: {
        vendorQrCode: { equals: code, mode: "insensitive" },
        status: "IN_STOCK",
      },
    }),
  ]);

  const supplierNames = [...new Set(references.map((reference) => reference.supplierName))];
  const suppliers = supplierNames.length
    ? await prisma.supplier.findMany({
        where: { name: { in: supplierNames } },
        select: { id: true, name: true },
      })
    : [];
  const supplierIds = new Map(suppliers.map((supplier) => [supplier.name, supplier.id]));
  const matches = [
    ...references.map((reference) => {
      const pricing = calculateSareePricing({ baseRatePaise: reference.baseRatePaise });
      return {
        source: "past-bill" as const,
        supplierId: supplierIds.get(reference.supplierName) ?? null,
        supplierName: reference.supplierName,
        billNumber: reference.billNumber,
        billDate: reference.billDate,
        description: reference.description,
        unit: reference.unit,
        baseRatePaise: reference.baseRatePaise,
        gstPaise: pricing.gstPaise,
        minFloorPaise: pricing.minFloorPaise,
        askingPaise: pricing.suggestedAskingPaise,
      };
    }),
    ...stockItems.map((item) => ({
      source: "stock" as const,
      supplierId: item.supplier?.id ?? null,
      supplierName: item.supplier?.name ?? null,
      billNumber: item.supplierBill?.billNumber ?? null,
      billDate: item.supplierBill?.billDate ?? null,
      description: item.description,
      unit: "PCS",
      baseRatePaise: item.baseRatePaise,
      gstPaise: item.gstPaise,
      minFloorPaise: item.minFloorPaise,
      askingPaise: item.askingPaise,
    })),
  ];

  const primaryMatch = matches[0] ?? null;
  return Response.json(
    {
      code,
      supplierName: primaryMatch?.supplierName ?? null,
      billNumber: primaryMatch?.billNumber ?? null,
      billDate: primaryMatch?.billDate ?? null,
      description: primaryMatch?.description ?? null,
      baseRatePaise: primaryMatch?.baseRatePaise ?? null,
      minFloorPaise: primaryMatch?.minFloorPaise ?? null,
      askingPaise: primaryMatch?.askingPaise ?? null,
      currentInStockCount,
      matches,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePaise(value: unknown): number | null {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    (typeof value === "string" && !value.trim())
  ) {
    return null;
  }
  try {
    const paise = rupeesToPaise(value);
    return paise >= 0 && paise <= POSTGRES_INTEGER_MAX ? paise : null;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function calculateBaseAndGst(
  amountPaise: number,
  gstIncluded: boolean,
): { baseRatePaise: number; gstPaise: number } {
  if (!gstIncluded) {
    const { gstPaise } = calculateSareePricing({
      baseRatePaise: amountPaise,
      overheadPaise: 0,
      markupBps: 0,
    });
    return { baseRatePaise: amountPaise, gstPaise };
  }

  const total = BigInt(amountPaise);
  const baseRate = (total * BigInt(10_000) + BigInt(5_250)) / BigInt(10_500);
  const gst = total - baseRate;
  if (baseRate > BigInt(POSTGRES_INTEGER_MAX) || gst > BigInt(POSTGRES_INTEGER_MAX)) {
    throw new RangeError("The included-GST price is too large.");
  }
  return { baseRatePaise: Number(baseRate), gstPaise: Number(gst) };
}

async function postQuickAdd(request: Request) {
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

  const description =
    typeof payload.description === "string" ? payload.description.trim() : "";
  const vendorQrCode =
    payload.vendorQrCode === undefined || payload.vendorQrCode === null
      ? null
      : typeof payload.vendorQrCode === "string"
        ? payload.vendorQrCode.trim().toUpperCase() || null
        : undefined;
  const supplierId =
    payload.supplierId === undefined || payload.supplierId === null
      ? null
      : typeof payload.supplierId === "string"
        ? payload.supplierId.trim() || null
        : undefined;
  const supplierBillId =
    payload.supplierBillId === undefined || payload.supplierBillId === null
      ? null
      : typeof payload.supplierBillId === "string"
        ? payload.supplierBillId.trim() || null
        : undefined;
  const isAlreadyPaid = payload.isAlreadyPaid === undefined ? true : payload.isAlreadyPaid;
  const gstIncluded = payload.gstIncluded;
  const amountPaise = parsePaise(payload.baseRateRupees);
  const overheadPaise =
    payload.overheadRupees === undefined ? 2_000 : parsePaise(payload.overheadRupees);
  const askingPaise = parsePaise(payload.askingRupees);

  if (
    !description ||
    description.length > 500 ||
    vendorQrCode === undefined ||
    (typeof vendorQrCode === "string" && vendorQrCode.length > 160) ||
    supplierId === undefined ||
    supplierBillId === undefined ||
    typeof isAlreadyPaid !== "boolean" ||
    typeof gstIncluded !== "boolean" ||
    amountPaise === null ||
    overheadPaise === null ||
    askingPaise === null ||
    amountPaise <= 0 ||
    askingPaise <= 0 ||
    (supplierBillId && !supplierId && !isAlreadyPaid)
  ) {
    return Response.json(
      { error: "Provide a description, valid prices, GST mode, and payment status." },
      { status: 400 },
    );
  }

  let pricing: { baseRatePaise: number; gstPaise: number; minFloorPaise: number };
  try {
    const costs = calculateBaseAndGst(amountPaise, gstIncluded);
    const calculated = calculateSareePricing({
      baseRatePaise: costs.baseRatePaise,
      overheadPaise,
      markupBps: 0,
    });
    pricing = {
      ...costs,
      minFloorPaise: calculated.minFloorPaise,
    };
  } catch (error) {
    if (error instanceof RangeError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    throw error;
  }

  if (
    pricing.baseRatePaise > POSTGRES_INTEGER_MAX ||
    pricing.gstPaise > POSTGRES_INTEGER_MAX ||
    overheadPaise > POSTGRES_INTEGER_MAX ||
    pricing.minFloorPaise > POSTGRES_INTEGER_MAX ||
    askingPaise > POSTGRES_INTEGER_MAX
  ) {
    return Response.json({ error: "A price exceeds the supported paise range." }, { status: 400 });
  }

  if (!isAlreadyPaid && !supplierBillId) {
    return Response.json(
      { error: "Link an open supplier bill to record this saree as unpaid." },
      { status: 400 },
    );
  }

  const purchasePaise = pricing.baseRatePaise + pricing.gstPaise;
  try {
    const item = await prisma.$transaction(async (tx) => {
      let linkedSupplierId = supplierId;
      if (supplierBillId) {
        const bill = await tx.supplierBill.findUnique({
          where: { id: supplierBillId },
          select: { id: true, supplierId: true },
        });
        if (!bill || (supplierId && bill.supplierId !== supplierId)) {
          throw new InvalidBillError();
        }
        linkedSupplierId = bill.supplierId;
        if (!isAlreadyPaid) {
          const lockedSupplier = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT "id"
            FROM "Supplier"
            WHERE "id" = ${bill.supplierId}
            FOR UPDATE
          `;
          if (lockedSupplier.length === 0) {
            throw new SupplierNotFoundError();
          }
          await tx.$queryRaw`SELECT "id" FROM "SupplierBill" WHERE "id" = ${bill.id} FOR UPDATE`;
          const currentBill = await tx.supplierBill.findUniqueOrThrow({
            where: { id: bill.id },
            select: { totalPaise: true },
          });
          if (currentBill.totalPaise + purchasePaise > POSTGRES_INTEGER_MAX) {
            throw new RangeError("The updated bill total exceeds the supported paise range.");
          }
          await tx.supplierBill.update({
            where: { id: bill.id },
            data: {
              totalPaise: { increment: purchasePaise },
              status: "OPEN",
            },
          });
          await tx.supplierLedger.create({
            data: {
              supplierId: bill.supplierId,
              billId: bill.id,
              type: "CREDIT_PURCHASE",
              amountPaise: purchasePaise,
              referenceNote: `Quick-added saree: ${description}`,
              txDate: new Date(),
            },
          });
        }
      } else if (linkedSupplierId) {
        const supplier = await tx.supplier.findUnique({
          where: { id: linkedSupplierId },
          select: { id: true },
        });
        if (!supplier) throw new SupplierNotFoundError();
      }

      await tx.$queryRaw<Array<{ locked: boolean }>>`
        SELECT pg_advisory_xact_lock(${INTERNAL_CODE_LOCK}) IS NULL AS "locked"
      `;
      const [codeRow] = await tx.$queryRaw<Array<{ maxCode: bigint }>>`
        SELECT COALESCE(
          MAX(SUBSTRING("internalCode" FROM 4)::bigint),
          1000::bigint
        ) AS "maxCode"
        FROM "SareeItem"
        WHERE "internalCode" ~ '^SR-[0-9]+$'
      `;
      const internalCode = `SR-${(codeRow.maxCode + BigInt(1)).toString()}`;

      return tx.sareeItem.create({
        data: {
          supplierId: linkedSupplierId,
          supplierBillId: supplierBillId ?? null,
          vendorQrCode,
          internalCode,
          description,
          baseRatePaise: pricing.baseRatePaise,
          gstPaise: pricing.gstPaise,
          overheadPaise,
          minFloorPaise: pricing.minFloorPaise,
          askingPaise,
          status: "IN_STOCK",
          stickerPrinted: false,
        },
        select: {
          id: true,
          internalCode: true,
          description: true,
          supplierBillId: true,
        },
      });
    });

    return Response.json({ item }, { status: 201 });
  } catch (error) {
    if (error instanceof SupplierNotFoundError) {
      return Response.json({ error: "Supplier not found." }, { status: 404 });
    }
    if (error instanceof InvalidBillError) {
      return Response.json({ error: "Selected bill does not belong to this supplier." }, { status: 400 });
    }
    if (error instanceof RangeError) {
      return Response.json({ error: error.message }, { status: 400 });
    }
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return Response.json({ error: "A record with the generated item code already exists; retry." }, { status: 409 });
    }
    throw error;
  }
}

class SupplierNotFoundError extends Error {}
class InvalidBillError extends Error {}

export const POST = withApiErrorHandling(
  "POST /api/stock/quick-add",
  postQuickAdd,
);

export const GET = withApiErrorHandling(
  "GET /api/stock/quick-add",
  getQuickAddMatch,
);
