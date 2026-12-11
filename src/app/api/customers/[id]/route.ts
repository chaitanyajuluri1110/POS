import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function patchCustomer(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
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

  const data: {
    name?: string;
    phone?: string;
    villageOrArea?: string | null;
  } = {};

  if ("name" in payload) {
    if (typeof payload.name !== "string" || !payload.name.trim() || payload.name.trim().length > 120) {
      return Response.json({ error: "Name must be between 1 and 120 characters." }, { status: 400 });
    }
    data.name = payload.name.trim();
  }

  if ("phone" in payload) {
    if (typeof payload.phone !== "string" || !payload.phone.trim() || payload.phone.trim().length > 40) {
      return Response.json({ error: "Phone must be between 1 and 40 characters." }, { status: 400 });
    }
    data.phone = payload.phone.trim();
  }

  if ("villageOrArea" in payload) {
    if (
      payload.villageOrArea !== null &&
      (typeof payload.villageOrArea !== "string" ||
        payload.villageOrArea.trim().length > 160)
    ) {
      return Response.json({ error: "Village or area must be at most 160 characters." }, { status: 400 });
    }
    data.villageOrArea =
      typeof payload.villageOrArea === "string"
        ? payload.villageOrArea.trim() || null
        : null;
  }

  if (Object.keys(data).length === 0) {
    return Response.json({ error: "Provide at least one customer field to update." }, { status: 400 });
  }

  try {
    const customer = await prisma.customer.update({
      where: { id },
      data,
      select: {
        id: true,
        name: true,
        phone: true,
        villageOrArea: true,
      },
    });

    return Response.json({ customer });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2002") {
        return Response.json(
          { error: "A customer with this phone number already exists." },
          { status: 409 },
        );
      }
      if (error.code === "P2025") {
        return Response.json({ error: "Customer not found." }, { status: 404 });
      }
    }

    throw error;
  }
}

export const PATCH = withApiErrorHandling(
  "PATCH /api/customers/[id]",
  patchCustomer,
);
