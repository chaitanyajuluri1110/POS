import { afterEach, describe, expect, it, vi } from "vitest";
import { evaluateBargainPrice } from "@/lib/margin-status";
import {
  calculateGstIncludedPrice,
  calculateSareePricing,
  calculateSuggestedAskingPaise,
  rupeesToPaise,
} from "@/lib/money";
import { getSupplierBillAging } from "@/lib/supplier-aging";
import { generateSwappedSlsCode } from "@/lib/sticker-code";
import { getStockAgeDays } from "@/lib/stock-aging";
import { getSupplierBillBalancePaise } from "@/lib/supplier-balances";

describe("integer-paise saree pricing", () => {
  it("calculates base, 5% GST, and overhead without floating-point drift", () => {
    const pricing = calculateSareePricing({
      baseRatePaise: rupeesToPaise("1440.00"),
      overheadPaise: 2_000,
      markupBps: 0,
    });

    expect(pricing.gstPaise).toBe(7_200);
    expect(pricing.minFloorPaise).toBe(153_200);
    expect(144_000 + pricing.gstPaise + 2_000).toBe(153_200);
  });

  it("rejects fractional paise and invalid pricing inputs", () => {
    expect(() => rupeesToPaise("1.001")).toThrow(RangeError);
    expect(() =>
      calculateSareePricing({ baseRatePaise: -1 }),
    ).toThrow(RangeError);
  });

  it("rounds GST-included totals and suggested prices in integer units", () => {
    expect(calculateGstIncludedPrice(105_000)).toEqual({
      baseRatePaise: 100_000,
      gstPaise: 5_000,
    });
    expect(calculateSareePricing({ baseRatePaise: 10, overheadPaise: 0 }).gstPaise)
      .toBe(1);
    expect(calculateSuggestedAskingPaise(153_200)).toBe(230_000);
  });
});

describe("bargaining margin tiers", () => {
  const floorPaise = 153_200;

  it.each([153_199, 153_200])(
    "marks sold price %i paise red at or below cost",
    (soldPaise) => {
      expect(evaluateBargainPrice(soldPaise, floorPaise).zone).toBe("RED");
    },
  );

  it.each([153_300, 183_800, 183_840])(
    "marks sold price %i paise yellow through the exact 20%% boundary",
    (soldPaise) => {
      expect(evaluateBargainPrice(soldPaise, floorPaise).zone).toBe("YELLOW");
    },
  );

  it("marks ₹1,839 green and rejects invalid paise", () => {
    expect(evaluateBargainPrice(183_900, floorPaise).zone).toBe("GREEN");
    expect(() => evaluateBargainPrice(1.5, floorPaise)).toThrow(RangeError);
  });
});

describe("90-day supplier bill aging", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("classifies 45 days fresh/green, 80 days due soon/amber, and 91 days overdue/red", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T06:00:00.000Z"));
    const now = new Date();
    const billDaysAgo = (days: number) =>
      new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
          days * 24 * 60 * 60 * 1_000,
      );

    const fresh = getSupplierBillAging(billDaysAgo(45));
    expect(fresh).toMatchObject({
      daysOld: 45,
      daysOverdue: 0,
      isOverdue: false,
      status: "FRESH",
      badgeClass: "bg-emerald-100 text-emerald-800",
    });
    expect(fresh.badgeLabel).toContain("Fresh");

    expect(getSupplierBillAging(billDaysAgo(80))).toMatchObject({
      daysOld: 80,
      daysOverdue: 0,
      isOverdue: false,
      status: "DUE_SOON",
      badgeClass: "bg-amber-100 text-amber-800",
    });
    expect(getSupplierBillAging(billDaysAgo(91))).toMatchObject({
      daysOld: 91,
      daysOverdue: 1,
      isOverdue: true,
      status: "OVERDUE",
      badgeLabel: "Overdue by 1 day",
      badgeClass: "bg-red-100 text-red-800",
    });
  });

  it("rejects invalid dates and credit windows", () => {
    expect(() => getSupplierBillAging("not-a-date")).toThrow(RangeError);
    expect(() => getSupplierBillAging(new Date(), -1)).toThrow(RangeError);
  });
});

describe("stock aging and payable arithmetic", () => {
  it.each([
    [0, 0],
    [60, 60],
    [61, 61],
    [120, 120],
    [121, 121],
  ])("returns an exact %i-day stock age", (daysOld, expectedDays) => {
    const now = new Date("2026-12-14T06:00:00.000Z");
    const createdAt = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
        daysOld * 24 * 60 * 60 * 1_000,
    );
    expect(getStockAgeDays(createdAt, now)).toBe(expectedDays);
  });

  it("clamps stock dates in the future and supplier balances below zero", () => {
    const now = new Date("2026-12-14T06:00:00.000Z");
    expect(getStockAgeDays(new Date("2026-12-15T00:00:00.000Z"), now)).toBe(0);
    expect(
      getSupplierBillBalancePaise(
        { id: "bill", totalPaise: 100_000, paidPaise: 60_000 },
        50_000,
      ),
    ).toBe(0);
  });
});

describe("swapped SLS sticker codes", () => {
  it("matches the required SLS-32227015 example", () => {
    expect(
      generateSwappedSlsCode({
        baseRatePaise: 143_810,
        gstPaise: 7_190,
        minFloorPaise: 153_200,
      }),
    ).toEqual({
      slsCode: "SLS-32227015",
      floorRupees: 1_532,
      plus50Rupees: 2_270,
    });
  });

  it("preserves five-digit floor values and pads prices below ₹1,000", () => {
    expect(
      generateSwappedSlsCode({
        baseRatePaise: 950_000,
        gstPaise: 49_000,
        minFloorPaise: 1_000_000,
      }),
    ).toEqual({
      slsCode: "SLS-0001499010",
      floorRupees: 10_000,
      plus50Rupees: 14_990,
    });
    expect(
      generateSwappedSlsCode({
        baseRatePaise: 88_571,
        gstPaise: 4_429,
        minFloorPaise: 95_000,
      }),
    ).toEqual({
      slsCode: "SLS-50140009",
      floorRupees: 950,
      plus50Rupees: 1_400,
    });
  });

  it("rejects non-integer paise inputs", () => {
    expect(() =>
      generateSwappedSlsCode({
        baseRatePaise: 1.5,
        gstPaise: 0,
        minFloorPaise: 2,
      }),
    ).toThrow(RangeError);
  });
});
