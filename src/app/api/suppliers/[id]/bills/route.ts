import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

async function getSupplierBills(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  const supplier = await prisma.supplier.findUnique({
    where: { id },
    select: {
      bills: {
        orderBy: [{ billDate: "desc" }, { createdAt: "desc" }],
        select: {
          id: true,
          billNumber: true,
          billDate: true,
          totalPaise: true,
          paidPaise: true,
          status: true,
        },
      },
    },
  });

  if (!supplier) {
    return Response.json({ error: "Supplier not found." }, { status: 404 });
  }

  return Response.json(
    { bills: supplier.bills },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export const GET = withApiErrorHandling(
  "GET /api/suppliers/[id]/bills",
  getSupplierBills,
);
