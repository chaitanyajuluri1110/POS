import { PaymentMode, Prisma } from "@prisma/client";
import { toSafePaise } from "@/lib/accounting";
import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

const POSTGRES_INTEGER_MAX = 2_147_483_647;
const PAYMENT_MODES = ["CASH", "UPI", "BANK"] as const;
type KhataPaymentMode = (typeof PAYMENT_MODES)[number];

class CustomerNotFoundError extends Error {}
class InsufficientDueError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function postKhataPayment(request: Request) {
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

  const customerId =
    typeof payload.customerId === "string" ? payload.customerId.trim() : "";
  const amountPaise = payload.amountPaise;
  const paymentMode = payload.paymentMode;
  const note =
    payload.note === undefined || payload.note === null
      ? null
      : typeof payload.note === "string"
        ? payload.note.trim() || null
        : undefined;

  if (
    !customerId ||
    typeof amountPaise !== "number" ||
    !Number.isSafeInteger(amountPaise) ||
    amountPaise < 1 ||
    amountPaise > POSTGRES_INTEGER_MAX ||
    typeof paymentMode !== "string" ||
    !PAYMENT_MODES.includes(paymentMode as KhataPaymentMode) ||
    note === undefined ||
    (typeof note === "string" && note.length > 500)
  ) {
    return Response.json(
      { error: "Provide a customer, positive amount in paise, and payment mode." },
      { status: 400 },
    );
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const lockedCustomer = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Customer"
        WHERE "id" = ${customerId}
        FOR UPDATE
      `;

      if (lockedCustomer.length === 0) {
        throw new CustomerNotFoundError();
      }

      const ledgerTotals = await tx.customerLedger.groupBy({
        by: ["type"],
        where: { customerId },
        _sum: { amountPaise: true },
      });
      const totals = ledgerTotals.reduce(
        (current, group) => {
          const amount = BigInt(group._sum.amountPaise ?? 0);
          if (group.type === "DEBIT") {
            current.debits += amount;
          } else {
            current.credits += amount;
          }
          return current;
        },
        { debits: BigInt(0), credits: BigInt(0) },
      );
      const due = totals.debits - totals.credits;

      if (BigInt(amountPaise) > due) {
        throw new InsufficientDueError();
      }

      const entry = await tx.customerLedger.create({
        data: {
          customerId,
          type: "CREDIT",
          amountPaise,
          paymentMode: paymentMode as PaymentMode,
          note,
        },
        select: {
          id: true,
          type: true,
          amountPaise: true,
          paymentMode: true,
          note: true,
          createdAt: true,
        },
      });

      return {
        entry,
        duePaise: toSafePaise(due - BigInt(amountPaise), "Customer due"),
      };
    });

    return Response.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof CustomerNotFoundError) {
      return Response.json({ error: "Customer not found." }, { status: 404 });
    }

    if (error instanceof InsufficientDueError) {
      return Response.json(
        { error: "Payment exceeds the customer's outstanding balance." },
        { status: 409 },
      );
    }

    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return Response.json(
        { error: "The payment could not be recorded because of a uniqueness conflict." },
        { status: 409 },
      );
    }

    throw error;
  }
}

export const POST = withApiErrorHandling(
  "POST /api/khata/pay",
  postKhataPayment,
);
