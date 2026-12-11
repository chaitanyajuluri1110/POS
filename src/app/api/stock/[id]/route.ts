import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { rupeesToPaise } from "@/lib/money";
import { withApiErrorHandling } from "@/lib/api-error";

const POSTGRES_INTEGER_MAX = 2_147_483_647;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function patchStockItem(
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

  let askingPaise: number;
  try {
    if (
      typeof payload.askingRupees !== "string" &&
      typeof payload.askingRupees !== "number"
    ) {
      return Response.json({ error: "Enter a valid asking price." }, { status: 400 });
    }
    askingPaise = rupeesToPaise(payload.askingRupees);
  } catch (error) {
    if (error instanceof RangeError) {
      return Response.json({ error: "Enter a valid asking price." }, { status: 400 });
    }
    throw error;
  }

  if (
    !Number.isSafeInteger(askingPaise) ||
    askingPaise <= 0 ||
    askingPaise > POSTGRES_INTEGER_MAX
  ) {
    return Response.json(
      { error: "Asking price must be positive and within the supported range." },
      { status: 400 },
    );
  }

  try {
    const item = await prisma.sareeItem.update({
      where: { id },
      data: { askingPaise },
      select: { id: true, askingPaise: true },
    });
    return Response.json({ item });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    ) {
      return Response.json({ error: "Saree not found." }, { status: 404 });
    }
    throw error;
  }
}

export const PATCH = withApiErrorHandling(
  "PATCH /api/stock/[id]",
  patchStockItem,
);
