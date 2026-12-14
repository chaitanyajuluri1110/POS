import { afterEach, describe, expect, it, vi } from "vitest";

const gemini = vi.hoisted(() => ({ generateContent: vi.fn() }));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent: gemini.generateContent };
  },
  Type: {
    OBJECT: "OBJECT",
    STRING: "STRING",
    NUMBER: "NUMBER",
    ARRAY: "ARRAY",
    INTEGER: "INTEGER",
  },
}));

import { POST } from "@/app/api/bills/parse/route";

const previousApiKey = process.env.GEMINI_API_KEY;

function photoRequest(): Request {
  const formData = new FormData();
  formData.append(
    "images[]",
    new File(["bill image"], "bill.png", { type: "image/png" }),
  );
  return new Request("http://localhost/api/bills/parse", {
    method: "POST",
    body: formData,
  });
}

afterEach(() => {
  gemini.generateContent.mockReset();
  vi.restoreAllMocks();
  if (previousApiKey === undefined) {
    delete process.env.GEMINI_API_KEY;
  } else {
    process.env.GEMINI_API_KEY = previousApiKey;
  }
});

describe("POST /api/bills/parse", () => {
  it("parses a supported image and returns calculated per-item pricing", async () => {
    process.env.GEMINI_API_KEY = "test-api-key";
    gemini.generateContent.mockResolvedValue({
      text: JSON.stringify({
        supplierName: "Sandhya Silks",
        billNumber: "SS-014",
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
      }),
    });

    const response = await POST(photoRequest());
    const body = (await response.json()) as {
      bill: { items: Array<{ vendorQrCode: string; minFloorPaise: number }> };
    };

    expect(response.status).toBe(200);
    expect(body.bill.items[0]).toMatchObject({
      vendorQrCode: "A7456",
      minFloorPaise: 153_200,
    });
  });

  it("reports missing server configuration clearly", async () => {
    delete process.env.GEMINI_API_KEY;

    const response = await POST(photoRequest());
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining("Set GEMINI_API_KEY"),
    });
    expect(gemini.generateContent).not.toHaveBeenCalled();
  });

  it("provides a specific retry/fallback message for Gemini rate limits", async () => {
    process.env.GEMINI_API_KEY = "test-api-key";
    vi.spyOn(console, "error").mockImplementation(() => {});
    gemini.generateContent.mockRejectedValue(
      Object.assign(new Error("quota exhausted"), { status: 429 }),
    );

    const response = await POST(photoRequest());
    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining("Paste JSON"),
    });
  });
});
