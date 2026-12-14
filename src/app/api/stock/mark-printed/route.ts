import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

const MAX_LABELS_PER_REQUEST = 2_000;

class LabelsNotAvailableError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function postMarkPrinted(request: Request) {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }
    throw error;
  }

  if (!isRecord(payload) || !Array.isArray(payload.itemIds)) {
    return Response.json({ error: "Provide stock item IDs to mark as printed." }, { status: 400 });
  }

  const itemIds = payload.itemIds;
  if (
    itemIds.length < 1 ||
    itemIds.length > MAX_LABELS_PER_REQUEST ||
    !itemIds.every((id): id is string => typeof id === "string" && id.trim().length > 0) ||
    new Set(itemIds).size !== itemIds.length
  ) {
    return Response.json(
      { error: `Provide 1 to ${MAX_LABELS_PER_REQUEST.toLocaleString("en-IN")} unique stock item IDs.` },
      { status: 400 },
    );
  }

  try {
    const printedCount = await prisma.$transaction(async (tx) => {
      const available = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "SareeItem"
        WHERE "id" IN (${Prisma.join(itemIds)})
          AND "status" = 'IN_STOCK'::"ItemStatus"
        FOR UPDATE
      `;
      if (available.length !== itemIds.length) {
        throw new LabelsNotAvailableError();
      }

      const updated = await tx.sareeItem.updateMany({
        where: { id: { in: itemIds }, status: "IN_STOCK" },
        data: { stickerPrinted: true },
      });
      if (updated.count !== itemIds.length) {
        throw new LabelsNotAvailableError();
      }
      return updated.count;
    });
    return Response.json({ printedCount });
  } catch (error) {
    if (error instanceof LabelsNotAvailableError) {
      return Response.json(
        { error: "Some selected sarees are no longer in stock; refresh before marking stickers." },
        { status: 409 },
      );
    }
    throw error;
  }
}

export const POST = withApiErrorHandling(
  "POST /api/stock/mark-printed",
  postMarkPrinted,
);
