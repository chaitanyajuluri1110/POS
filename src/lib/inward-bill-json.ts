import { rupeesToPaise } from "@/lib/money";

const MAX_ITEMS = 200;
const POSTGRES_INTEGER_MAX = 2_147_483_647;

export interface PastedBillItem {
  vendorQrCode: string;
  description: string;
  unit: "PCS" | "BOX";
  qty: string;
  baseRateRupees: string;
}

export interface PastedBill {
  supplierName: string;
  billNumber: string;
  billDate: string;
  netBillTotalRupees: string;
  items: PastedBillItem[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredText(value: unknown, label: string, maxLength: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > maxLength) {
    throw new Error(`${label} must be a non-empty string (up to ${maxLength} characters).`);
  }
  return value.trim();
}

function rupeesInput(value: unknown, label: string): string {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    (typeof value === "string" && !value.trim())
  ) {
    throw new Error(`${label} must be a positive amount in rupees.`);
  }

  let amountPaise: number;
  try {
    amountPaise = rupeesToPaise(value);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new Error(`${label} must be a valid amount with no more than two decimal places.`);
  }
  if (amountPaise <= 0 || amountPaise > POSTGRES_INTEGER_MAX) {
    throw new Error(`${label} must be a positive amount within the supported limit.`);
  }
  return typeof value === "number" ? value.toString() : value.trim();
}

function parseJsonText(input: string): unknown {
  const trimmed = input.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const jsonText = fenced ? fenced[1] : trimmed;

  try {
    return JSON.parse(jsonText) as unknown;
  } catch {
    throw new Error("Paste a valid JSON object, optionally wrapped in a ```json code block.");
  }
}

export function parsePastedBill(input: string): PastedBill {
  const value = parseJsonText(input);
  if (!isRecord(value)) {
    throw new Error("The pasted JSON must be a bill object.");
  }

  const supplierName = requiredText(value.supplierName, "Supplier name", 160);
  const billNumber = requiredText(value.billNumber, "Bill number", 120);
  const billDate = requiredText(value.billDate, "Bill date", 10);
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(billDate)
    ? new Date(`${billDate}T00:00:00.000Z`)
    : null;
  if (
    !parsedDate ||
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== billDate
  ) {
    throw new Error("Bill date must be a real date in YYYY-MM-DD format.");
  }

  const netBillTotalRupees = rupeesInput(
    value.netBillTotalRupees,
    "Net bill total",
  );
  if (!Array.isArray(value.items) || value.items.length < 1 || value.items.length > MAX_ITEMS) {
    throw new Error(`The bill must contain between 1 and ${MAX_ITEMS} item rows.`);
  }

  const items = value.items.map((candidate, index): PastedBillItem => {
    const row = index + 1;
    if (!isRecord(candidate)) {
      throw new Error(`Item ${row} must be a JSON object.`);
    }

    const description = requiredText(candidate.description, `Item ${row} description`, 500);
    if (candidate.unit !== "PCS" && candidate.unit !== "BOX") {
      throw new Error(`Item ${row} unit must be PCS or BOX.`);
    }

    const quantity =
      typeof candidate.qty === "number"
        ? candidate.qty
        : typeof candidate.qty === "string" && /^\d+$/.test(candidate.qty.trim())
          ? Number(candidate.qty.trim())
          : NaN;
    if (
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      quantity > POSTGRES_INTEGER_MAX
    ) {
      throw new Error(`Item ${row} quantity must be a positive whole number.`);
    }

    const vendorQrCode =
      candidate.vendorQrCode === undefined || candidate.vendorQrCode === null
        ? ""
        : typeof candidate.vendorQrCode === "string" &&
            candidate.vendorQrCode.length <= 160
          ? candidate.vendorQrCode.trim().toUpperCase()
          : (() => {
              throw new Error(`Item ${row} vendor QR code must be text.`);
            })();

    return {
      vendorQrCode,
      description,
      unit: candidate.unit,
      qty: String(quantity),
      baseRateRupees: rupeesInput(candidate.baseRateRupees, `Item ${row} base rate`),
    };
  });

  return {
    supplierName,
    billNumber,
    billDate,
    netBillTotalRupees,
    items,
  };
}
