import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

async function getSupplierBillItems(
  _request: Request,
  context: { params: Promise<{ billId: string }> },
) {
  const { billId } = await context.params;
  const bill = await prisma.supplierBill.findUnique({
    where: { id: billId },
    select: {
      id: true,
      items: {
        orderBy: [{ createdAt: "asc" }, { internalCode: "asc" }],
        select: {
          id: true,
          vendorQrCode: true,
          internalCode: true,
          description: true,
          minFloorPaise: true,
          status: true,
        },
      },
    },
  });

  if (!bill) {
    return Response.json({ error: "Supplier bill not found." }, { status: 404 });
  }

  return Response.json(
    { items: bill.items },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export const GET = withApiErrorHandling(
  "GET /api/suppliers/bills/[billId]/items",
  getSupplierBillItems,
);
