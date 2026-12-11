import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

const RETURN_MODES = ["CASH", "KHATA"] as const;
type ReturnMode = (typeof RETURN_MODES)[number];

class InvoiceNotFoundError extends Error {}
class InvoiceItemNotReturnableError extends Error {}
class MissingKhataCustomerError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function postReturnInvoiceItem(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: invoiceId } = await context.params;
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
  const itemId = typeof payload.itemId === "string" ? payload.itemId.trim() : "";
  const refundMode = payload.refundMode;
  if (
    !itemId ||
    typeof refundMode !== "string" ||
    !RETURN_MODES.includes(refundMode as ReturnMode)
  ) {
    return Response.json(
      { error: "Provide an invoice item and refund mode (CASH or KHATA)." },
      { status: 400 },
    );
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const lockedInvoice = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Invoice"
        WHERE "id" = ${invoiceId}
        FOR UPDATE
      `;
      if (lockedInvoice.length === 0) {
        throw new InvoiceNotFoundError();
      }

      const invoice = await tx.invoice.findUnique({
        where: { id: invoiceId },
        select: {
          id: true,
          invoiceNumber: true,
          customerId: true,
          voidedAt: true,
        },
      });
      const invoiceItem = await tx.invoiceItem.findFirst({
        where: { id: itemId, invoiceId },
        select: {
          id: true,
          sareeItemId: true,
          soldPaise: true,
          returnedAt: true,
          sareeItem: { select: { status: true } },
        },
      });

      if (!invoice) {
        throw new InvoiceNotFoundError();
      }
      if (
        invoice.voidedAt ||
        !invoiceItem ||
        !invoiceItem.sareeItemId ||
        invoiceItem.returnedAt ||
        invoiceItem.sareeItem?.status !== "SOLD"
      ) {
        throw new InvoiceItemNotReturnableError();
      }
      if (refundMode === "KHATA" && !invoice.customerId) {
        throw new MissingKhataCustomerError();
      }

      const restored = await tx.sareeItem.updateMany({
        where: { id: invoiceItem.sareeItemId, status: "SOLD" },
        data: { status: "IN_STOCK" },
      });
      if (restored.count !== 1) {
        throw new InvoiceItemNotReturnableError();
      }

      const marked = await tx.invoiceItem.updateMany({
        where: { id: invoiceItem.id, returnedAt: null },
        data: { returnedAt: new Date(), returnMode: refundMode as ReturnMode },
      });
      if (marked.count !== 1) {
        throw new InvoiceItemNotReturnableError();
      }

      if (refundMode === "KHATA" && invoice.customerId) {
        await tx.customerLedger.create({
          data: {
            customerId: invoice.customerId,
            invoiceId: invoice.id,
            type: "CREDIT",
            amountPaise: invoiceItem.soldPaise,
            note: `Item return credit for invoice ${invoice.invoiceNumber}`,
          },
        });
      }

      return {
        itemId: invoiceItem.id,
        refundMode,
        refundPaise: invoiceItem.soldPaise,
      };
    });

    return Response.json(result);
  } catch (error) {
    if (error instanceof InvoiceNotFoundError) {
      return Response.json({ error: "Invoice not found." }, { status: 404 });
    }
    if (error instanceof InvoiceItemNotReturnableError) {
      return Response.json(
        { error: "This invoice item cannot be returned; it may already be returned or stock has changed." },
        { status: 409 },
      );
    }
    if (error instanceof MissingKhataCustomerError) {
      return Response.json(
        { error: "Khata refund requires a customer linked to this invoice." },
        { status: 409 },
      );
    }
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    ) {
      return Response.json({ error: "Invoice item changed before the return completed." }, { status: 409 });
    }
    throw error;
  }
}

export const POST = withApiErrorHandling(
  "POST /api/invoices/[id]/return-item",
  postReturnInvoiceItem,
);
