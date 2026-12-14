import { Prisma } from "@prisma/client";
import { getSupplierBillAging } from "@/lib/supplier-aging";
import { prisma } from "@/lib/db";
import { getSupplierBillBalancePaise } from "@/lib/supplier-balances";
import { withApiErrorHandling } from "@/lib/api-error";

const SAFE_INTEGER_MAX = BigInt(Number.MAX_SAFE_INTEGER);

function toSafePaise(value: bigint): number {
  if (value > SAFE_INTEGER_MAX) {
    throw new RangeError("Supplier balance exceeds the supported safe integer range.");
  }

  return Number(value);
}

async function getSuppliers() {
  const [suppliers, returnedByBill] = await Promise.all([
    prisma.supplier.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      phone: true,
      city: true,
      creditDays: true,
      bills: {
        where: { status: { in: ["OPEN", "PARTIAL"] } },
        orderBy: [{ billDate: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          billNumber: true,
          billDate: true,
          totalPaise: true,
          paidPaise: true,
          status: true,
        },
      },
      ledgerEntries: {
        orderBy: { txDate: "desc" },
        take: 8,
        select: {
          id: true,
          type: true,
          amountPaise: true,
          paymentMode: true,
          referenceNote: true,
          txDate: true,
          bill: { select: { billNumber: true } },
        },
      },
    },
    }),
    prisma.supplierLedger.groupBy({
      by: ["billId"],
      where: { type: "PURCHASE_RETURN", billId: { not: null } },
      _sum: { amountPaise: true },
    }),
  ]);
  const returnsByBillId = new Map(
    returnedByBill.flatMap((entry) =>
      entry.billId
        ? [[entry.billId, entry._sum.amountPaise ?? 0] as const]
        : [],
    ),
  );

  const response = suppliers.map((supplier) => {
    const openBills = supplier.bills
      .map((bill) => {
        const balancePaise = getSupplierBillBalancePaise(
          bill,
          returnsByBillId.get(bill.id) ?? 0,
        );
        const aging = getSupplierBillAging(bill.billDate, supplier.creditDays);

        return { ...bill, balancePaise, aging };
      })
      .filter((bill) => bill.balancePaise > 0);

    const totalNetPayablePaise = toSafePaise(
      openBills.reduce(
        (total, bill) => total + BigInt(bill.balancePaise),
        BigInt(0),
      ),
    );
    const overdueAmountPaise = toSafePaise(
      openBills.reduce(
        (total, bill) =>
          total + (bill.aging.isOverdue ? BigInt(bill.balancePaise) : BigInt(0)),
        BigInt(0),
      ),
    );

    return {
      id: supplier.id,
      name: supplier.name,
      phone: supplier.phone,
      city: supplier.city,
      creditDays: supplier.creditDays,
      totalNetPayablePaise,
      overdueAmountPaise,
      openBills,
      recentLedgerEntries: supplier.ledgerEntries,
    };
  });

  return Response.json(
    { suppliers: response },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

const POSTGRES_INTEGER_MAX = 2_147_483_647;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function postSupplier(request: Request) {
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

  const name = typeof payload.name === "string" ? payload.name.trim() : "";
  const phone =
    payload.phone === undefined || payload.phone === null
      ? null
      : typeof payload.phone === "string"
        ? payload.phone.trim() || null
        : undefined;
  const city = payload.city === undefined ? "Hyderabad" : payload.city;
  const creditDays = payload.creditDays === undefined ? 90 : payload.creditDays;

  if (
    !name ||
    name.length > 160 ||
    phone === undefined ||
    (typeof phone === "string" && phone.length > 40) ||
    typeof city !== "string" ||
    !city.trim() ||
    city.trim().length > 120 ||
    typeof creditDays !== "number" ||
    !Number.isInteger(creditDays) ||
    creditDays < 0 ||
    creditDays > POSTGRES_INTEGER_MAX
  ) {
    return Response.json(
      { error: "Provide a valid supplier name, phone, city, and credit window." },
      { status: 400 },
    );
  }

  try {
    const supplier = await prisma.supplier.create({
      data: {
        name,
        phone,
        city: city.trim(),
        creditDays,
      },
      select: {
        id: true,
        name: true,
        phone: true,
        city: true,
        creditDays: true,
      },
    });

    return Response.json({ supplier }, { status: 201 });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return Response.json(
        { error: "A supplier with this name already exists." },
        { status: 409 },
      );
    }

    throw error;
  }
}

export const GET = withApiErrorHandling("GET /api/suppliers", getSuppliers);
export const POST = withApiErrorHandling("POST /api/suppliers", postSupplier);
