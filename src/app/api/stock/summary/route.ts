import { toSafePaise } from "@/lib/accounting";
import { getStockAgeDays } from "@/lib/stock-aging";
import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

async function getStockSummary() {
  const inventory = await prisma.sareeItem.findMany({
    where: { status: "IN_STOCK" },
    orderBy: [{ createdAt: "desc" }, { internalCode: "asc" }],
    select: {
      id: true,
      vendorQrCode: true,
      internalCode: true,
      description: true,
      baseRatePaise: true,
      gstPaise: true,
      minFloorPaise: true,
      askingPaise: true,
      createdAt: true,
      supplier: { select: { name: true } },
      supplierBill: { select: { billNumber: true } },
    },
  });

  const now = new Date();
  let purchaseValue = BigInt(0);
  let landedFloorValue = BigInt(0);
  let oldStockValue = BigInt(0);
  let oldStockCount = 0;

  const items = inventory.map((item) => {
    const ageDays = getStockAgeDays(item.createdAt, now);
    const purchasePaise = item.baseRatePaise + item.gstPaise;
    purchaseValue += BigInt(purchasePaise);
    landedFloorValue += BigInt(item.minFloorPaise);

    if (ageDays > 120) {
      oldStockValue += BigInt(item.minFloorPaise);
      oldStockCount += 1;
    }

    return {
      id: item.id,
      vendorQrCode: item.vendorQrCode,
      internalCode: item.internalCode,
      description: item.description,
      minFloorPaise: item.minFloorPaise,
      askingPaise: item.askingPaise,
      ageDays,
      createdAt: item.createdAt,
      supplierName: item.supplier?.name ?? null,
      supplierBillNumber: item.supplierBill?.billNumber ?? null,
    };
  });

  return Response.json(
    {
      summary: {
        totalSarees: items.length,
        purchaseValuePaise: toSafePaise(purchaseValue, "Stock purchase value"),
        landedFloorValuePaise: toSafePaise(landedFloorValue, "Stock floor value"),
        oldStockValuePaise: toSafePaise(oldStockValue, "Old stock value"),
        oldStockCount,
      },
      items,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export const GET = withApiErrorHandling(
  "GET /api/stock/summary",
  getStockSummary,
);
