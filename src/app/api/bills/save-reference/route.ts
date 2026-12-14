import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { rupeesToPaise } from "@/lib/money";
import { withApiErrorHandling } from "@/lib/api-error";

const POSTGRES_INTEGER_MAX = 2_147_483_647;
const MAX_ITEMS = 200;

interface ReferenceItem {
  vendorQrCode: string;
  description: string;
  unit: "PCS" | "BOX";
  qty: number;
  baseRatePaise: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDate(value: unknown): Date | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
    ? date
    : null;
}

async function postSaveReference(request: Request) {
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

  const supplierName =
    typeof payload.supplierName === "string" ? payload.supplierName.trim() : "";
  const billNumber =
    typeof payload.billNumber === "string" ? payload.billNumber.trim() : "";
  const billDate = parseDate(payload.billDate);
  if (
    !supplierName ||
    supplierName.length > 160 ||
    !billNumber ||
    billNumber.length > 120 ||
    !billDate ||
    !Array.isArray(payload.items) ||
    payload.items.length < 1 ||
    payload.items.length > MAX_ITEMS
  ) {
    return Response.json(
      { error: "Provide a supplier, bill number, bill date, and 1 to 200 reviewed rows." },
      { status: 400 },
    );
  }

  const rows = new Map<string, ReferenceItem>();
  for (const rawItem of payload.items) {
    if (!isRecord(rawItem)) {
      return Response.json({ error: "Each reference row must be an object." }, { status: 400 });
    }
    const vendorQrCode =
      typeof rawItem.vendorQrCode === "string"
        ? rawItem.vendorQrCode.trim().toUpperCase()
        : "";
    const description =
      typeof rawItem.description === "string" ? rawItem.description.trim() : "";
    const unit = rawItem.unit;
    const qty = rawItem.qty;
    let baseRatePaise: number;
    try {
      if (
        typeof rawItem.baseRateRupees !== "string" &&
        typeof rawItem.baseRateRupees !== "number"
      ) {
        return Response.json({ error: "Every row needs a valid base rate." }, { status: 400 });
      }
      baseRatePaise = rupeesToPaise(rawItem.baseRateRupees);
    } catch (error) {
      if (error instanceof RangeError) {
        return Response.json({ error: "Every row needs a valid base rate." }, { status: 400 });
      }
      throw error;
    }

    if (
      !vendorQrCode ||
      vendorQrCode.length > 160 ||
      !description ||
      description.length > 500 ||
      (unit !== "PCS" && unit !== "BOX") ||
      typeof qty !== "number" ||
      !Number.isSafeInteger(qty) ||
      qty < 1 ||
      qty > POSTGRES_INTEGER_MAX ||
      baseRatePaise <= 0 ||
      baseRatePaise > POSTGRES_INTEGER_MAX
    ) {
      return Response.json(
        { error: "Each row needs a vendor code, description, PCS/BOX unit, positive quantity, and valid rate." },
        { status: 400 },
      );
    }

    const key = `${vendorQrCode}\u0000${baseRatePaise}`;
    const existing = rows.get(key);
    if (existing) {
      if (existing.description !== description || existing.unit !== unit) {
        return Response.json(
          { error: `Rows for ${vendorQrCode} at the same rate must share description and unit.` },
          { status: 400 },
        );
      }
      existing.qty += qty;
      if (!Number.isSafeInteger(existing.qty) || existing.qty > POSTGRES_INTEGER_MAX) {
        return Response.json({ error: "Combined row quantity exceeds the supported range." }, { status: 400 });
      }
    } else {
      rows.set(key, {
        vendorQrCode,
        description,
        unit,
        qty,
        baseRatePaise,
      });
    }
  }

  try {
    const savedCount = await prisma.$transaction(async (tx) => {
      for (const item of rows.values()) {
        await tx.pastBillReference.upsert({
          where: {
            supplierName_billNumber_vendorQrCode_baseRatePaise: {
              supplierName,
              billNumber,
              vendorQrCode: item.vendorQrCode,
              baseRatePaise: item.baseRatePaise,
            },
          },
          create: {
            supplierName,
            billNumber,
            billDate,
            vendorQrCode: item.vendorQrCode,
            description: item.description,
            unit: item.unit,
            qty: item.qty,
            baseRatePaise: item.baseRatePaise,
          },
          update: {
            billDate,
            description: item.description,
            unit: item.unit,
            qty: item.qty,
          },
        });
      }
      return rows.size;
    });

    return Response.json({ savedCount }, { status: 201 });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return Response.json({ error: "A bill reference with the same details already exists." }, { status: 409 });
    }
    throw error;
  }
}

export const POST = withApiErrorHandling(
  "POST /api/bills/save-reference",
  postSaveReference,
);
