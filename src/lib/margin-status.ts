export type BargainZone = "RED" | "YELLOW" | "GREEN";

export interface BargainStatus {
  zone: BargainZone;
  label: string;
  pillClass: string;
}

function requireNonNegativeSafeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer.`);
  }
}

export function evaluateBargainPrice(
  soldPaise: number,
  minFloorPaise: number,
): BargainStatus {
  requireNonNegativeSafeInteger(soldPaise, "soldPaise");
  requireNonNegativeSafeInteger(minFloorPaise, "minFloorPaise");

  if (soldPaise <= minFloorPaise) {
    return {
      zone: "RED",
      label: "Stop / Below Cost",
      pillClass: "bg-red-100 text-red-800",
    };
  }

  const profitPaise = BigInt(soldPaise) - BigInt(minFloorPaise);

  if (profitPaise * BigInt(100) <= BigInt(minFloorPaise) * BigInt(20)) {
    return {
      zone: "YELLOW",
      label: "Low margin",
      pillClass: "bg-amber-100 text-amber-800",
    };
  }

  return {
    zone: "GREEN",
    label: "Good profit",
    pillClass: "bg-emerald-100 text-emerald-800",
  };
}
