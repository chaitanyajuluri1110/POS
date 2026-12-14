import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { withApiErrorHandling } from "@/lib/api-error";

const POSTGRES_INTEGER_MAX = 2_147_483_647;

interface CheckoutLine {
  sareeItemId: string | null;
  manualLabel: string | null;
  soldPaise: number;
}

interface NewCustomerInput {
  name: string;
  phone: string;
  villageOrArea: string | null;
}

class CustomerNotFoundError extends Error {}
class DuplicateCustomerPhoneError extends Error {}
class OutOfStockError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePaise(value: unknown): number | null {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > POSTGRES_INTEGER_MAX
  ) {
    return null;
  }

  return value;
}

function parseNewCustomer(value: unknown): NewCustomerInput | null | undefined {
  if (value === undefined || value === null) {
    return null;
  }

  if (!isRecord(value)) {
    return undefined;
  }

  const name = typeof value.name === "string" ? value.name.trim() : "";
  const phone = typeof value.phone === "string" ? value.phone.trim() : "";
  const villageOrArea =
    typeof value.villageOrArea === "string"
      ? value.villageOrArea.trim() || null
      : null;

  if (!name || !phone || name.length > 120 || phone.length > 40) {
    return undefined;
  }

  return { name, phone, villageOrArea };
}

async function postCheckout(request: Request) {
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

  const idempotencyKey =
    typeof payload.idempotencyKey === "string"
      ? payload.idempotencyKey.trim()
      : "";
  const customerId =
    typeof payload.customerId === "string" && payload.customerId.trim()
      ? payload.customerId.trim()
      : null;
  const newCustomer = parseNewCustomer(payload.newCustomer);
  const paidCashPaise = parsePaise(payload.paidCashPaise ?? 0);
  const paidUpiPaise = parsePaise(payload.paidUpiPaise ?? 0);
  const paidBankPaise = parsePaise(payload.paidBankPaise ?? 0);

  if (
    !idempotencyKey ||
    idempotencyKey.length > 200 ||
    (customerId && newCustomer) ||
    newCustomer === undefined ||
    paidCashPaise === null ||
    paidUpiPaise === null ||
    paidBankPaise === null ||
    !Array.isArray(payload.items) ||
    payload.items.length === 0
  ) {
    return Response.json(
      { error: "Provide a valid idempotency key, payment split, and cart." },
      { status: 400 },
    );
  }

  const lines: CheckoutLine[] = [];
  const trackedIds = new Set<string>();

  for (const rawLine of payload.items) {
    if (!isRecord(rawLine)) {
      return Response.json({ error: "Each cart item must be an object." }, { status: 400 });
    }

    const sareeItemId =
      typeof rawLine.sareeItemId === "string" && rawLine.sareeItemId.trim()
        ? rawLine.sareeItemId.trim()
        : null;
    const manualLabel =
      typeof rawLine.manualLabel === "string"
        ? rawLine.manualLabel.trim() || null
        : null;
    const soldPaise = parsePaise(rawLine.soldPaise);

    if (
      soldPaise === null ||
      soldPaise < 1 ||
      (sareeItemId === null && manualLabel === null) ||
      (sareeItemId !== null && manualLabel !== null)
    ) {
      return Response.json(
        { error: "Each cart item needs a positive price and either a saree or manual label." },
        { status: 400 },
      );
    }

    if (sareeItemId && trackedIds.has(sareeItemId)) {
      return Response.json(
        { error: "The same saree cannot be checked out more than once." },
        { status: 400 },
      );
    }

    if (sareeItemId) {
      trackedIds.add(sareeItemId);
    }

    lines.push({ sareeItemId, manualLabel, soldPaise });
  }

  const totalPaiseBigInt = lines.reduce(
    (total, line) => total + BigInt(line.soldPaise),
    BigInt(0),
  );
  const paidTotalBigInt =
    BigInt(paidCashPaise) + BigInt(paidUpiPaise) + BigInt(paidBankPaise);

  if (
    totalPaiseBigInt > BigInt(POSTGRES_INTEGER_MAX) ||
    paidTotalBigInt > totalPaiseBigInt
  ) {
    return Response.json(
      { error: "Payment split exceeds the cart total or supported amount." },
      { status: 400 },
    );
  }

  const totalPaise = Number(totalPaiseBigInt);
  const creditPaise = Number(totalPaiseBigInt - paidTotalBigInt);

  if (creditPaise > 0 && !customerId && !newCustomer) {
    return Response.json(
      { error: "Select or create a customer before recording a credit balance." },
      { status: 400 },
    );
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ locked: boolean }>>`
        SELECT pg_advisory_xact_lock(hashtextextended(${idempotencyKey}, 0)) IS NULL AS "locked"
      `;

      const existing = await tx.invoice.findUnique({
        where: { idempotencyKey },
        select: {
          id: true,
          invoiceNumber: true,
          totalPaise: true,
          paidCashPaise: true,
          paidUpiPaise: true,
          paidBankPaise: true,
          creditPaise: true,
          createdAt: true,
        },
      });

      if (existing) {
        return { ...existing, replayed: true };
      }

      let resolvedCustomerId = customerId;

      if (customerId) {
        const customer = await tx.customer.findUnique({
          where: { id: customerId },
          select: { id: true },
        });

        if (!customer) {
          throw new CustomerNotFoundError();
        }
      } else if (newCustomer) {
        const existingCustomer = await tx.customer.findUnique({
          where: { phone: newCustomer.phone },
          select: { id: true },
        });

        if (existingCustomer) {
          throw new DuplicateCustomerPhoneError();
        }

        const customer = await tx.customer.create({
          data: newCustomer,
          select: { id: true },
        });
        resolvedCustomerId = customer.id;
      }

      const trackedItemIds = Array.from(trackedIds);
      const inventory = trackedItemIds.length
        ? await tx.sareeItem.findMany({
            where: { id: { in: trackedItemIds } },
            select: { id: true, minFloorPaise: true, status: true },
          })
        : [];
      const inventoryById = new Map(inventory.map((item) => [item.id, item]));

      if (
        inventory.length !== trackedItemIds.length ||
        inventory.some((item) => item.status !== "IN_STOCK")
      ) {
        throw new OutOfStockError();
      }

      if (trackedItemIds.length > 0) {
        const updated = await tx.sareeItem.updateMany({
          where: {
            id: { in: trackedItemIds },
            status: "IN_STOCK",
          },
          data: { status: "SOLD" },
        });

        if (updated.count !== trackedItemIds.length) {
          throw new OutOfStockError();
        }
      }

      const invoice = await tx.invoice.create({
        data: {
          invoiceNumber: `INV-${randomUUID().toUpperCase()}`,
          idempotencyKey,
          customerId: resolvedCustomerId,
          totalPaise,
          paidCashPaise,
          paidUpiPaise,
          paidBankPaise,
          creditPaise,
        },
        select: {
          id: true,
          invoiceNumber: true,
          totalPaise: true,
          paidCashPaise: true,
          paidUpiPaise: true,
          paidBankPaise: true,
          creditPaise: true,
          createdAt: true,
        },
      });

      await tx.invoiceItem.createMany({
        data: lines.map((line) => ({
          invoiceId: invoice.id,
          sareeItemId: line.sareeItemId,
          manualLabel: line.manualLabel,
          soldPaise: line.soldPaise,
          profitPaise: line.sareeItemId
            ? line.soldPaise -
              (inventoryById.get(line.sareeItemId)?.minFloorPaise ?? 0)
            : null,
        })),
      });

      if (creditPaise > 0 && resolvedCustomerId) {
        const paidAtCheckoutPaise = Number(paidTotalBigInt);
        const primaryPaymentMode = [
          { mode: "CASH" as const, amountPaise: paidCashPaise },
          { mode: "UPI" as const, amountPaise: paidUpiPaise },
          { mode: "BANK" as const, amountPaise: paidBankPaise },
        ]
          .filter((payment) => payment.amountPaise > 0)
          .sort((left, right) => right.amountPaise - left.amountPaise)[0]?.mode;

        await tx.customerLedger.create({
          data: {
            customerId: resolvedCustomerId,
            invoiceId: invoice.id,
            type: "DEBIT",
            amountPaise: totalPaise,
            note: `Bill #${invoice.invoiceNumber} — Saree purchase`,
          },
        });
        if (paidAtCheckoutPaise > 0 && primaryPaymentMode) {
          await tx.customerLedger.create({
            data: {
              customerId: resolvedCustomerId,
              invoiceId: invoice.id,
              type: "CREDIT",
              amountPaise: paidAtCheckoutPaise,
              paymentMode: primaryPaymentMode,
              note: `Paid at billing — Bill #${invoice.invoiceNumber}`,
            },
          });
        }
      }

      return { ...invoice, replayed: false };
    });

    return Response.json(result, { status: result.replayed ? 200 : 201 });
  } catch (error) {
    if (error instanceof CustomerNotFoundError) {
      return Response.json({ error: "Customer not found." }, { status: 404 });
    }

    if (error instanceof DuplicateCustomerPhoneError) {
      return Response.json(
        { error: "A customer with this phone already exists; select that customer instead." },
        { status: 409 },
      );
    }

    if (error instanceof OutOfStockError) {
      return Response.json(
        { error: "One or more sarees are no longer in stock. Refresh the inventory and try again." },
        { status: 409 },
      );
    }

    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const existing = await prisma.invoice.findUnique({
        where: { idempotencyKey },
        select: {
          id: true,
          invoiceNumber: true,
          totalPaise: true,
          paidCashPaise: true,
          paidUpiPaise: true,
          paidBankPaise: true,
          creditPaise: true,
          createdAt: true,
        },
      });

      if (existing) {
        return Response.json({ ...existing, replayed: true }, { status: 200 });
      }

      return Response.json(
        { error: "Checkout conflicts with an existing unique record." },
        { status: 409 },
      );
    }

    throw error;
  }
}

export const POST = withApiErrorHandling("POST /api/checkout", postCheckout);
