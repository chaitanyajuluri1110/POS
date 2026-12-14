import { toSafePaise } from "@/lib/accounting";
import { getStockAgeDays } from "@/lib/stock-aging";
import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

async function getStockSummary() {
  const select = {
    id: true,
    vendorQrCode: true,
    internalCode: true,
    description: true,
    baseRatePaise: true,
    gstPaise: true,
    minFloorPaise: true,
    askingPaise: true,
    stickerPrinted: true,
    createdAt: true,
    supplier: { select: { name: true } },
    supplierBill: { select: { billNumber: true } },
  } as const;
  const [inventory, returnedInventory] = await Promise.all([
    prisma.sareeItem.findMany({
      where: { status: "IN_STOCK" },
      orderBy: [{ createdAt: "desc" }, { internalCode: "asc" }],
      select,
    }),
    prisma.sareeItem.findMany({
      where: { status: "RETURNED_TO_SUPPLIER" },
      orderBy: [{ createdAt: "desc" }, { internalCode: "asc" }],
      select,
    }),
  ]);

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
      baseRatePaise: item.baseRatePaise,
      gstPaise: item.gstPaise,
      minFloorPaise: item.minFloorPaise,
      askingPaise: item.askingPaise,
      stickerPrinted: item.stickerPrinted,
      ageDays,
      createdAt: item.createdAt,
      supplierName: item.supplier?.name ?? null,
      supplierBillNumber: item.supplierBill?.billNumber ?? null,
    };
  });
  const returnedItems = returnedInventory.map((item) => ({
    id: item.id,
    vendorQrCode: item.vendorQrCode,
    internalCode: item.internalCode,
    description: item.description,
    baseRatePaise: item.baseRatePaise,
    gstPaise: item.gstPaise,
    minFloorPaise: item.minFloorPaise,
    askingPaise: item.askingPaise,
    stickerPrinted: item.stickerPrinted,
    ageDays: getStockAgeDays(item.createdAt, now),
    createdAt: item.createdAt,
    supplierName: item.supplier?.name ?? null,
    supplierBillNumber: item.supplierBill?.billNumber ?? null,
  }));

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
      returnedItems,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export const GET = withApiErrorHandling(
  "GET /api/stock/summary",
  getStockSummary,
);
