import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

class InvoiceNotFoundError extends Error {}
class InvoiceNotVoidableError extends Error {}
class InvoiceStockConflictError extends Error {}
class MissingKhataCustomerError extends Error {}

async function postVoidInvoice(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;

  try {
    await prisma.$transaction(async (tx) => {
      const lockedInvoice = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Invoice"
        WHERE "id" = ${id}
        FOR UPDATE
      `;
      if (lockedInvoice.length === 0) {
        throw new InvoiceNotFoundError();
      }

      const invoice = await tx.invoice.findUnique({
        where: { id },
        select: {
          id: true,
          invoiceNumber: true,
          customerId: true,
          creditPaise: true,
          voidedAt: true,
          items: {
            select: {
              sareeItemId: true,
              returnedAt: true,
              sareeItem: { select: { status: true, description: true } },
            },
          },
        },
      });

      if (!invoice) {
        throw new InvoiceNotFoundError();
      }
      if (invoice.voidedAt || invoice.items.some((item) => item.returnedAt)) {
        throw new InvoiceNotVoidableError();
      }

      const sareeItemIds = invoice.items
        .map((item) => item.sareeItemId)
        .filter((itemId): itemId is string => itemId !== null);
      if (
        invoice.items.some(
          (item) => item.sareeItemId !== null && item.sareeItem?.status !== "SOLD",
        )
      ) {
        throw new InvoiceStockConflictError();
      }

      if (sareeItemIds.length > 0) {
        const restored = await tx.sareeItem.updateMany({
          where: { id: { in: sareeItemIds }, status: "SOLD" },
          data: { status: "IN_STOCK" },
        });
        if (restored.count !== sareeItemIds.length) {
          throw new InvoiceStockConflictError();
        }
      }

      for (const item of invoice.items) {
        if (!item.sareeItemId) continue;

        const detached = await tx.invoiceItem.updateMany({
          where: { invoiceId: invoice.id, sareeItemId: item.sareeItemId },
          data: {
            sareeItemId: null,
            manualLabel: item.sareeItem?.description ?? "Voided sale",
          },
        });
        if (detached.count !== 1) {
          throw new InvoiceStockConflictError();
        }
      }

      if (invoice.creditPaise > 0) {
        if (!invoice.customerId) {
          throw new MissingKhataCustomerError();
        }
        await tx.customerLedger.create({
          data: {
            customerId: invoice.customerId,
            invoiceId: invoice.id,
            type: "CREDIT",
            amountPaise: invoice.creditPaise,
            note: `Unpaid balance reversal — Bill #${invoice.invoiceNumber}`,
          },
        });
      }

      await tx.invoice.update({
        where: { id: invoice.id },
        data: { voidedAt: new Date() },
      });
    });

    return Response.json({ success: true });
  } catch (error) {
    if (error instanceof InvoiceNotFoundError) {
      return Response.json({ error: "Invoice not found." }, { status: 404 });
    }
    if (error instanceof InvoiceNotVoidableError) {
      return Response.json(
        { error: "This invoice is already voided or contains a returned item." },
        { status: 409 },
      );
    }
    if (error instanceof InvoiceStockConflictError) {
      return Response.json(
        { error: "Stock changed after this invoice; it cannot be safely voided." },
        { status: 409 },
      );
    }
    if (error instanceof MissingKhataCustomerError) {
      return Response.json(
        { error: "This invoice has Khata credit but no linked customer." },
        { status: 409 },
      );
    }
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    ) {
      return Response.json({ error: "Invoice changed before the void completed." }, { status: 409 });
    }

    throw error;
  }
}

export const POST = withApiErrorHandling(
  "POST /api/invoices/[id]/void",
  postVoidInvoice,
);
