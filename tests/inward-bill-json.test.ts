import { describe, expect, it } from "vitest";
import { parsePastedBill } from "@/lib/inward-bill-json";

const validBill = {
  supplierName: "Sandhya Silks",
  billNumber: "SS-2026-014",
  billDate: "2026-12-10",
  netBillTotalRupees: 1512,
  items: [
    {
      vendorQrCode: "a7456",
      description: "Silk saree",
      unit: "PCS",
      qty: 1,
      baseRateRupees: 1440,
    },
  ],
};

describe("pasted inward bill JSON", () => {
  it("loads a JSON code block and normalizes product codes for the review table", () => {
    expect(parsePastedBill(`\`\`\`json\n${JSON.stringify(validBill)}\n\`\`\``)).toEqual({
      ...validBill,
      netBillTotalRupees: "1512",
      items: [
        {
          vendorQrCode: "A7456",
          description: "Silk saree",
          unit: "PCS",
          qty: "1",
          baseRateRupees: "1440",
        },
      ],
    });
  });

  it("rejects malformed, invalid-date, and fractional-paise input", () => {
    expect(() => parsePastedBill("{not json")).toThrow(/valid JSON/i);
    expect(() =>
      parsePastedBill(JSON.stringify({ ...validBill, billDate: "2026-02-30" })),
    ).toThrow(/YYYY-MM-DD/i);
    expect(() =>
      parsePastedBill(
        JSON.stringify({
          ...validBill,
          items: [{ ...validBill.items[0], baseRateRupees: "10.001" }],
        }),
      ),
    ).toThrow(/two decimal places/i);
  });
});
