interface SwappedSlsCodeInput {
  baseRatePaise: number;
  gstPaise: number;
  minFloorPaise: number;
}

export function generateSwappedSlsCode({
  baseRatePaise,
  gstPaise,
  minFloorPaise,
}: SwappedSlsCodeInput): {
  slsCode: string;
  floorRupees: number;
  plus50Rupees: number;
} {
  if (
    !Number.isSafeInteger(baseRatePaise) ||
    !Number.isSafeInteger(gstPaise) ||
    !Number.isSafeInteger(minFloorPaise) ||
    baseRatePaise < 0 ||
    gstPaise < 0 ||
    minFloorPaise < 0
  ) {
    throw new RangeError("Sticker-code prices must be non-negative integer paise.");
  }

  const floorRupees = Math.round(minFloorPaise / 100);
  const costPlusGstRupees = Math.round((baseRatePaise + gstPaise) / 100);
  const plus50Rupees =
    Math.floor((costPlusGstRupees * 15 + 99) / 100) * 10;
  const floorStr = String(floorRupees).padStart(4, "0");
  const mid = Math.floor(floorStr.length / 2);

  return {
    slsCode: `SLS-${floorStr.slice(mid)}${plus50Rupees}${floorStr.slice(0, mid)}`,
    floorRupees,
    plus50Rupees,
  };
}
