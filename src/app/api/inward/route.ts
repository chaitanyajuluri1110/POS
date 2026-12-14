import { Prisma } from "@prisma/client";
import {
  calculateGstIncludedPrice,
  calculateSareePricing,
  rupeesToPaise,
} from "@/lib/money";
import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

const POSTGRES_INTEGER_MAX = 2_147_483_647;
const INTERNAL_CODE_LOCK = 518_202_610;

interface InwardLine {
  vendorQrCode: string | null;
  description: string;
  qty: number;
  baseRatePaise: number;
  gstPaise: number;
  overheadPaise: number;
  minFloorPaise: number;
  askingPaise: number;
}

class SupplierNotFoundError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRupees(value: unknown): number | null {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    (typeof value === "string" && value.trim() === "")
  ) {
    return null;
  }

  try {
    const paise = rupeesToPaise(value);
    return paise >= 0 && paise <= POSTGRES_INTEGER_MAX ? paise : null;
  } catch (error) {
    if (error instanceof RangeError) {
      return null;
    }

    throw error;
  }
}

function parseDate(value: unknown): Date | null {
  if (typeof value !== "string" || value.trim() === "") {
    return null;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function postInward(request: Request) {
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
  const billNumber =
    typeof payload.billNumber === "string" ? payload.billNumber.trim() : "";
  const billDate = parseDate(payload.billDate);
  const gstIncluded =
    payload.gstIncluded === undefined ? false : payload.gstIncluded;
  const overheadRupees =
    payload.overheadRupees === undefined ? 20 : payload.overheadRupees;
  const overheadPaise = parseRupees(overheadRupees);

  if (
    !supplierId ||
    !billNumber ||
    !billDate ||
    overheadPaise === null ||
    typeof gstIncluded !== "boolean"
  ) {
    return Response.json(
      { error: "Supplier, bill number, bill date, and valid overhead are required." },
      { status: 400 },
    );
  }

  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    return Response.json(
      { error: "Add at least one valid line item." },
      { status: 400 },
    );
  }

  const lines: InwardLine[] = [];

  for (const rawLine of payload.items) {
    if (!isRecord(rawLine)) {
      return Response.json({ error: "Each line item must be an object." }, { status: 400 });
    }

    const description =
      typeof rawLine.description === "string" ? rawLine.description.trim() : "";
    const vendorQrCode =
      typeof rawLine.vendorQrCode === "string" && rawLine.vendorQrCode.trim()
        ? rawLine.vendorQrCode.trim()
        : null;
    const qty = rawLine.qty;
    const enteredRatePaise = parseRupees(rawLine.baseRateRupees);
    const askingPaise = parseRupees(rawLine.askingRupees);

    if (
      !description ||
      typeof qty !== "number" ||
      !Number.isSafeInteger(qty) ||
      qty < 1 ||
      enteredRatePaise === null ||
      enteredRatePaise <= 0 ||
      askingPaise === null ||
      askingPaise <= 0
    ) {
      return Response.json(
        { error: "Each line needs a description, positive whole quantity, and valid prices." },
        { status: 400 },
      );
    }

    let baseRatePaise: number;
    let gstPaise: number;
    let minFloorPaise: number;
    try {
      if (gstIncluded) {
        const includedPrice = calculateGstIncludedPrice(enteredRatePaise);
        baseRatePaise = includedPrice.baseRatePaise;
        gstPaise = includedPrice.gstPaise;
        minFloorPaise = baseRatePaise + gstPaise + overheadPaise;
      } else {
        const pricing = calculateSareePricing({
          baseRatePaise: enteredRatePaise,
          overheadPaise,
          markupBps: 0,
        });
        baseRatePaise = enteredRatePaise;
        gstPaise = pricing.gstPaise;
        minFloorPaise = pricing.minFloorPaise;
      }
    } catch (error) {
      if (error instanceof RangeError) {
        return Response.json({ error: error.message }, { status: 400 });
      }
      throw error;
    }

    if (
      baseRatePaise > POSTGRES_INTEGER_MAX ||
      gstPaise > POSTGRES_INTEGER_MAX ||
      minFloorPaise > POSTGRES_INTEGER_MAX
    ) {
      return Response.json(
        { error: "A line item price exceeds the supported paise range." },
        { status: 400 },
      );
    }

    lines.push({
      vendorQrCode,
      description,
      qty,
      baseRatePaise,
      gstPaise,
      overheadPaise,
      minFloorPaise,
      askingPaise,
    });
  }

  const billTotal = lines.reduce(
    (total, line) =>
      total +
      BigInt(line.qty) *
        (BigInt(line.baseRatePaise) + BigInt(line.gstPaise)),
    BigInt(0),
  );
  const itemCount = lines.reduce((total, line) => total + line.qty, 0);

  if (
    billTotal > BigInt(POSTGRES_INTEGER_MAX) ||
    !Number.isSafeInteger(itemCount)
  ) {
    return Response.json(
      { error: "The bill total or item quantity exceeds the supported range." },
      { status: 400 },
    );
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const supplier = await tx.supplier.findUnique({
        where: { id: supplierId },
        select: { id: true },
      });

      if (!supplier) {
        throw new SupplierNotFoundError();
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

      let nextCode = codeRow.maxCode + BigInt(1);
      const bill = await tx.supplierBill.create({
        data: {
          supplierId,
          billNumber,
          billDate,
          totalPaise: Number(billTotal),
        },
        select: { id: true },
      });

      await tx.supplierLedger.create({
        data: {
          supplierId,
          billId: bill.id,
          type: "CREDIT_PURCHASE",
          amountPaise: Number(billTotal),
          referenceNote: `Purchase bill ${billNumber}`,
          txDate: billDate,
        },
      });

      const sareeItems = [];

      for (const line of lines) {
        for (let index = 0; index < line.qty; index += 1) {
          sareeItems.push({
            supplierId,
            supplierBillId: bill.id,
            vendorQrCode: line.vendorQrCode,
            internalCode: `SR-${nextCode.toString()}`,
            description: line.description,
            baseRatePaise: line.baseRatePaise,
            gstPaise: line.gstPaise,
            overheadPaise: line.overheadPaise,
            minFloorPaise: line.minFloorPaise,
            askingPaise: line.askingPaise,
            stickerPrinted: false,
          });
          nextCode += BigInt(1);
        }
      }

      await tx.sareeItem.createMany({ data: sareeItems });
      const newItems = await tx.sareeItem.findMany({
        where: { supplierBillId: bill.id },
        orderBy: { internalCode: "asc" },
        select: { id: true, internalCode: true, askingPaise: true },
      });

      return {
        billId: bill.id,
        totalPaise: Number(billTotal),
        itemCount,
        newItems,
      };
    });

    return Response.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof SupplierNotFoundError) {
      return Response.json({ error: "Supplier not found." }, { status: 404 });
    }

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

export const POST = withApiErrorHandling("POST /api/inward", postInward);
