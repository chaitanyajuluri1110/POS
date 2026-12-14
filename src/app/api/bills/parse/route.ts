import { GoogleGenAI, Type } from "@google/genai";
import {
  calculateSareePricing,
  calculateSuggestedAskingPaise,
  rupeesToPaise,
} from "@/lib/money";
import { withApiErrorHandling } from "@/lib/api-error";

const MAX_IMAGES = 5;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_BYTES = 30 * 1024 * 1024;
const MAX_ITEMS = 200;
const POSTGRES_INTEGER_MAX = 2_147_483_647;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

interface ParsedBillItem {
  vendorQrCode?: string;
  description: string;
  unit: "PCS" | "BOX";
  qty: number;
  baseRateRupees: number;
  baseRatePaise: number;
  gstPaise: number;
  overheadPaise: number;
  minFloorPaise: number;
  suggestedAskingPaise: number;
}

interface ParsedBill {
  supplierName: string;
  billNumber: string;
  billDate: string;
  netBillTotalRupees: number;
  netBillTotalPaise: number;
  items: ParsedBillItem[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseBill(value: unknown): ParsedBill | null {
  if (
    !isRecord(value) ||
    typeof value.supplierName !== "string" ||
    !value.supplierName.trim() ||
    value.supplierName.length > 160 ||
    typeof value.billNumber !== "string" ||
    !value.billNumber.trim() ||
    value.billNumber.length > 120 ||
    !validDate(value.billDate) ||
    typeof value.netBillTotalRupees !== "number" ||
    !Number.isFinite(value.netBillTotalRupees) ||
    !Array.isArray(value.items) ||
    value.items.length === 0 ||
    value.items.length > MAX_ITEMS
  ) {
    return null;
  }

  let netBillTotalPaise: number;
  try {
    netBillTotalPaise = rupeesToPaise(value.netBillTotalRupees);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
  if (netBillTotalPaise <= 0 || netBillTotalPaise > POSTGRES_INTEGER_MAX) return null;

  const items: ParsedBillItem[] = [];
  for (const candidate of value.items) {
    if (
      !isRecord(candidate) ||
      typeof candidate.description !== "string" ||
      !candidate.description.trim() ||
      candidate.description.length > 500 ||
      (candidate.vendorQrCode !== undefined &&
        candidate.vendorQrCode !== null &&
        (typeof candidate.vendorQrCode !== "string" ||
          candidate.vendorQrCode.length > 160)) ||
      (candidate.unit !== "PCS" && candidate.unit !== "BOX") ||
      typeof candidate.qty !== "number" ||
      !Number.isSafeInteger(candidate.qty) ||
      candidate.qty < 1 ||
      candidate.qty > POSTGRES_INTEGER_MAX ||
      typeof candidate.baseRateRupees !== "number" ||
      !Number.isFinite(candidate.baseRateRupees) ||
      candidate.baseRateRupees <= 0
    ) {
      return null;
    }

    let baseRatePaise: number;
    try {
      baseRatePaise = rupeesToPaise(candidate.baseRateRupees);
    } catch (error) {
      if (error instanceof RangeError) return null;
      throw error;
    }
    if (baseRatePaise <= 0 || baseRatePaise > POSTGRES_INTEGER_MAX) return null;

    try {
      const pricing = calculateSareePricing({
        baseRatePaise,
        overheadPaise: 2_000,
        markupBps: 0,
      });
      if (pricing.minFloorPaise > POSTGRES_INTEGER_MAX) return null;
      items.push({
        ...(typeof candidate.vendorQrCode === "string" && candidate.vendorQrCode.trim()
          ? { vendorQrCode: candidate.vendorQrCode.trim().toUpperCase() }
          : {}),
        description: candidate.description.trim(),
        unit: candidate.unit,
        qty: candidate.qty,
        baseRateRupees: candidate.baseRateRupees,
        baseRatePaise,
        gstPaise: pricing.gstPaise,
        overheadPaise: 2_000,
        minFloorPaise: pricing.minFloorPaise,
        suggestedAskingPaise: calculateSuggestedAskingPaise(pricing.minFloorPaise),
      });
    } catch (error) {
      if (error instanceof RangeError) return null;
      throw error;
    }
  }

  return {
    supplierName: value.supplierName.trim(),
    billNumber: value.billNumber.trim(),
    billDate: value.billDate,
    netBillTotalRupees: value.netBillTotalRupees,
    netBillTotalPaise,
    items,
  };
}

function getGeminiFailure(error: unknown): { error: string; status: number } {
  const details =
    typeof error === "object" && error !== null
      ? (error as { status?: unknown; code?: unknown; message?: unknown })
      : {};
  const statusValue = Number(details.status ?? details.code);
  const message = typeof details.message === "string" ? details.message : "";

  if (
    statusValue === 429 ||
    /RESOURCE_EXHAUSTED|rate.?limit|too many requests/i.test(message)
  ) {
    return {
      error: "Gemini is rate-limited right now. Wait a minute and retry, or use Paste JSON.",
      status: 429,
    };
  }
  if (statusValue === 401 || statusValue === 403 || /API key not valid|unauthorized/i.test(message)) {
    return {
      error: "Gemini rejected the server API key. Check GEMINI_API_KEY, or use Paste JSON.",
      status: 503,
    };
  }
  if (statusValue >= 500) {
    return {
      error: "Gemini is temporarily unavailable. Retry later, or use Paste JSON.",
      status: 502,
    };
  }
  return {
    error: "Could not reach Gemini to scan the bill. Check the connection, retry, or use Paste JSON.",
    status: 502,
  };
}

async function postParseBill(request: Request) {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return Response.json({ error: "Upload bill photos using multipart form data." }, { status: 400 });
  }

  const uploadedImages = [
    ...formData.getAll("images[]"),
    ...(formData.getAll("images[]").length === 0 ? formData.getAll("images") : []),
  ];
  if (
    uploadedImages.length < 1 ||
    uploadedImages.length > MAX_IMAGES ||
    !uploadedImages.every((entry): entry is File => entry instanceof File)
  ) {
    return Response.json({ error: "Choose between 1 and 5 bill photos." }, { status: 400 });
  }

  const images = uploadedImages as File[];
  let totalBytes = 0;
  for (const image of images) {
    if (!ALLOWED_IMAGE_TYPES.has(image.type)) {
      return Response.json(
        { error: "Use JPEG, PNG, or WebP bill photos." },
        { status: 415 },
      );
    }
    if (image.size === 0 || image.size > MAX_IMAGE_BYTES) {
      return Response.json(
        { error: "Each bill photo must be smaller than 10 MB." },
        { status: 413 },
      );
    }
    totalBytes += image.size;
  }
  if (totalBytes > MAX_TOTAL_BYTES) {
    return Response.json({ error: "Combined bill photos must be smaller than 30 MB." }, { status: 413 });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "Bill photo scanning is not configured. Set GEMINI_API_KEY on the server." },
      { status: 503 },
    );
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const imageParts = await Promise.all(
      images.map(async (image) => ({
        inlineData: {
          mimeType: image.type,
          data: Buffer.from(await image.arrayBuffer()).toString("base64"),
        },
      })),
    );
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        {
          role: "user",
          parts: [
            ...imageParts,
            {
              text: "These photos are pages of one wholesaler bill, in page order. Combine all pages into one bill and do not duplicate lines. Extract supplier name, bill number, bill date as YYYY-MM-DD, net bill total in rupees, and every item with vendor QR/product code when visible, description, unit (PCS or BOX), integer quantity, and per-unit base rate in rupees before GST. Do not invent illegible values. If the printed rate includes GST, calculate the base rate before GST. Return only the requested JSON.",
            },
          ],
        },
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            supplierName: { type: Type.STRING },
            billNumber: { type: Type.STRING },
            billDate: { type: Type.STRING },
            netBillTotalRupees: { type: Type.NUMBER },
            items: {
              type: Type.ARRAY,
              minItems: "1",
              maxItems: String(MAX_ITEMS),
              items: {
                type: Type.OBJECT,
                properties: {
                  vendorQrCode: { type: Type.STRING, nullable: true },
                  description: { type: Type.STRING },
                  unit: {
                    type: Type.STRING,
                    format: "enum",
                    enum: ["PCS", "BOX"],
                  },
                  qty: { type: Type.INTEGER, minimum: 1 },
                  baseRateRupees: { type: Type.NUMBER, minimum: 0.01 },
                },
                required: ["description", "unit", "qty", "baseRateRupees"],
              },
            },
          },
          required: [
            "supplierName",
            "billNumber",
            "billDate",
            "netBillTotalRupees",
            "items",
          ],
        },
      },
    });

    if (!response.text) {
      return Response.json(
        { error: "The bill photos could not be read. Try clearer images." },
        { status: 422 },
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(response.text);
    } catch {
      return Response.json({ error: "The bill scan returned unreadable data." }, { status: 502 });
    }
    const bill = parseBill(parsed);
    if (!bill) {
      return Response.json(
        { error: "Could not identify all required bill details. Review the photos or enter the bill manually." },
        { status: 422 },
      );
    }
    return Response.json({ bill });
  } catch (error) {
    console.error("Multi-page Gemini bill parsing failed.", error);
    const failure = getGeminiFailure(error);
    return Response.json(failure, { status: failure.status });
  }
}

export const POST = withApiErrorHandling("POST /api/bills/parse", postParseBill);
