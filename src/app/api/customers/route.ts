import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

const POSTGRES_INTEGER_MAX = 2_147_483_647;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function getCustomers() {
  const customers = await prisma.customer.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      phone: true,
      villageOrArea: true,
    },
  });

  return Response.json(
    { customers },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

async function postCustomer(request: Request) {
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
  const phone = typeof payload.phone === "string" ? payload.phone.trim() : "";
  const villageOrArea =
    payload.villageOrArea === undefined || payload.villageOrArea === null
      ? null
      : typeof payload.villageOrArea === "string"
        ? payload.villageOrArea.trim() || null
        : undefined;
  const openingDuePaise = payload.openingDuePaise ?? 0;

  if (
    !name ||
    !phone ||
    name.length > 120 ||
    phone.length > 40 ||
    villageOrArea === undefined ||
    (typeof villageOrArea === "string" && villageOrArea.length > 160) ||
    typeof openingDuePaise !== "number" ||
    !Number.isSafeInteger(openingDuePaise) ||
    openingDuePaise < 0 ||
    openingDuePaise > POSTGRES_INTEGER_MAX
  ) {
    return Response.json(
      { error: "Provide a valid name, phone, area, and opening balance in paise." },
      { status: 400 },
    );
  }

  try {
    const customer = await prisma.$transaction(async (tx) => {
      const created = await tx.customer.create({
        data: { name, phone, villageOrArea },
        select: {
          id: true,
          name: true,
          phone: true,
          villageOrArea: true,
          createdAt: true,
        },
      });

      if (openingDuePaise > 0) {
        await tx.customerLedger.create({
          data: {
            customerId: created.id,
            type: "DEBIT",
            amountPaise: openingDuePaise,
            note: "Opening balance",
          },
        });
      }

      return { ...created, openingDuePaise };
    });

    return Response.json({ customer }, { status: 201 });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return Response.json(
        { error: "A customer with this phone number already exists." },
        { status: 409 },
      );
    }

    throw error;
  }
}

export const GET = withApiErrorHandling("GET /api/customers", getCustomers);
export const POST = withApiErrorHandling("POST /api/customers", postCustomer);
