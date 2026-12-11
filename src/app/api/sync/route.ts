import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

async function getSync() {
  const sarees = await prisma.sareeItem.findMany({
    where: { status: "IN_STOCK" },
    select: {
      id: true,
      vendorQrCode: true,
      internalCode: true,
      description: true,
      minFloorPaise: true,
      askingPaise: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
  });

  return Response.json(sarees, {
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
}

export const GET = withApiErrorHandling("GET /api/sync", getSync);
