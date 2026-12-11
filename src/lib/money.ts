const BASIS_POINTS = BigInt(10_000);
const TEN_RUPEES_IN_PAISE = BigInt(1_000);

const rupeeFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

function requireSafeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${name} must be a safe integer.`);
  }
}

function requireNonNegativeSafeInteger(value: number, name: string): void {
  requireSafeInteger(value, name);

  if (value < 0) {
    throw new RangeError(`${name} must not be negative.`);
  }
}

function toSafeNumber(value: bigint, name: string): number {
  const result = Number(value);
  requireSafeInteger(result, name);
  return result;
}

export function formatINR(paise: number): string {
  requireSafeInteger(paise, "paise");

  const absolutePaise = Math.abs(paise);
  const rupees = Math.floor(absolutePaise / 100);
  const remainingPaise = absolutePaise % 100;
  const sign = paise < 0 ? "-" : "";
  const amount = `${rupeeFormatter.format(rupees)}${
    remainingPaise === 0
      ? ""
      : `.${remainingPaise.toString().padStart(2, "0")}`
  }`;

  return `${sign}${amount}`;
}

export function rupeesToPaise(rupees: number | string): number {
  const input =
    typeof rupees === "number" && Number.isFinite(rupees)
      ? rupees.toString()
      : typeof rupees === "string"
        ? rupees.trim()
        : "";

  if (!input) {
    throw new RangeError("Rupees must be a non-empty number.");
  }

  const normalizedInput = input.replace(
    /^([+-]?)\./,
    (_match, sign: string) => `${sign}0.`,
  );
  const match = /^([+-]?)(\d+)(?:\.(\d{0,2}))?$/.exec(normalizedInput);

  if (!match) {
    throw new RangeError("Rupees must have no more than two decimal places.");
  }

  const wholeRupees = BigInt(match[2]);
  const fractionalPaise = BigInt((match[3] ?? "").padEnd(2, "0") || "0");
  const absolutePaise = wholeRupees * BigInt(100) + fractionalPaise;
  const signedPaise = match[1] === "-" ? -absolutePaise : absolutePaise;
  return toSafeNumber(signedPaise, "converted paise");
}

export function calculateGstIncludedPrice(totalPaise: number): {
  baseRatePaise: number;
  gstPaise: number;
} {
  requireNonNegativeSafeInteger(totalPaise, "totalPaise");
  const total = BigInt(totalPaise);
  const baseRate =
    (total * BASIS_POINTS + BigInt(5_250)) / BigInt(10_500);

  return {
    baseRatePaise: toSafeNumber(baseRate, "baseRatePaise"),
    gstPaise: toSafeNumber(total - baseRate, "gstPaise"),
  };
}

export function calculateSuggestedAskingPaise(
  minFloorPaise: number,
  markupBps = 5_000,
): number {
  requireNonNegativeSafeInteger(minFloorPaise, "minFloorPaise");
  requireNonNegativeSafeInteger(markupBps, "markupBps");

  const markedUpNumerator =
    BigInt(minFloorPaise) * (BASIS_POINTS + BigInt(markupBps));
  const paisePerTenRupees = BASIS_POINTS * TEN_RUPEES_IN_PAISE;
  const askingInTenRupeeUnits =
    (markedUpNumerator + paisePerTenRupees - BigInt(1)) /
    paisePerTenRupees;

  return toSafeNumber(
    askingInTenRupeeUnits * TEN_RUPEES_IN_PAISE,
    "suggestedAskingPaise",
  );
}

interface CalculateSareePricingInput {
  baseRatePaise: number;
  gstBps?: number;
  overheadPaise?: number;
  markupBps?: number;
}

export function calculateSareePricing({
  baseRatePaise,
  gstBps = 500,
  overheadPaise = 2_000,
  markupBps = 5_000,
}: CalculateSareePricingInput): {
  gstPaise: number;
  minFloorPaise: number;
  suggestedAskingPaise: number;
} {
  requireNonNegativeSafeInteger(baseRatePaise, "baseRatePaise");
  requireNonNegativeSafeInteger(gstBps, "gstBps");
  requireNonNegativeSafeInteger(overheadPaise, "overheadPaise");
  requireNonNegativeSafeInteger(markupBps, "markupBps");

  const baseRate = BigInt(baseRatePaise);
  const gstRate = BigInt(gstBps);
  const overhead = BigInt(overheadPaise);

  // Round GST to the nearest paise, with half-paise amounts rounded up.
  const gstPaise =
    (baseRate * gstRate + BASIS_POINTS / BigInt(2)) / BASIS_POINTS;
  const minFloorPaise = baseRate + gstPaise + overhead;
  const safeMinFloorPaise = toSafeNumber(minFloorPaise, "minFloorPaise");
  const suggestedAskingPaise = calculateSuggestedAskingPaise(
    safeMinFloorPaise,
    markupBps,
  );

  return {
    gstPaise: toSafeNumber(gstPaise, "gstPaise"),
    minFloorPaise: safeMinFloorPaise,
    suggestedAskingPaise,
  };
}
