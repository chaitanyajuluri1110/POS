import { GoogleGenAI, Type } from "@google/genai";
import { withApiErrorHandling } from "@/lib/api-error";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

interface ParsedBillItem {
  vendorQrCode?: string;
  description: string;
  qty: number;
  baseRateRupees: number;
}

interface ParsedBill {
  supplierName?: string;
  billNumber?: string;
  billDate?: string;
  items: ParsedBillItem[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateBill(value: unknown): ParsedBill | null {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 200) {
    return null;
  }

  const items: ParsedBillItem[] = [];
  for (const candidate of value.items) {
    if (
      !isRecord(candidate) ||
      typeof candidate.description !== "string" ||
      !candidate.description.trim() ||
      candidate.description.length > 500 ||
      typeof candidate.qty !== "number" ||
      !Number.isSafeInteger(candidate.qty) ||
      candidate.qty < 1 ||
      candidate.qty > 10_000 ||
      typeof candidate.baseRateRupees !== "number" ||
      !Number.isFinite(candidate.baseRateRupees) ||
      candidate.baseRateRupees <= 0 ||
      candidate.baseRateRupees > 2_147_483_647 / 100 ||
      (candidate.vendorQrCode !== undefined &&
        (typeof candidate.vendorQrCode !== "string" ||
          candidate.vendorQrCode.length > 160))
    ) {
      return null;
    }

    items.push({
      ...(typeof candidate.vendorQrCode === "string" && candidate.vendorQrCode.trim()
        ? { vendorQrCode: candidate.vendorQrCode.trim() }
        : {}),
      description: candidate.description.trim(),
      qty: candidate.qty,
      baseRateRupees: candidate.baseRateRupees,
    });
  }
  if (items.length === 0) return null;

  const optionalText = (key: string, maxLength: number): string | undefined => {
    const entry = value[key];
    return typeof entry === "string" && entry.trim() && entry.length <= maxLength
      ? entry.trim()
      : undefined;
  };
  const billDate = optionalText("billDate", 40);
  const validBillDate =
    billDate && /^\d{4}-\d{2}-\d{2}$/.test(billDate) && !Number.isNaN(Date.parse(billDate))
      ? billDate
      : undefined;

  return {
    ...(optionalText("supplierName", 160)
      ? { supplierName: optionalText("supplierName", 160) }
      : {}),
    ...(optionalText("billNumber", 120)
      ? { billNumber: optionalText("billNumber", 120) }
      : {}),
    ...(validBillDate ? { billDate: validBillDate } : {}),
    items,
  };
}

async function postParseBill(request: Request) {
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return Response.json({ error: "Upload an image using multipart form data." }, { status: 400 });
  }

  const image = formData.get("image");
  if (!(image instanceof File)) {
    return Response.json({ error: "A bill image is required." }, { status: 400 });
  }
  if (!ALLOWED_IMAGE_TYPES.has(image.type)) {
    return Response.json(
      { error: "Use a JPEG, PNG, or WebP bill image." },
      { status: 415 },
    );
  }
  if (image.size === 0 || image.size > MAX_IMAGE_BYTES) {
    return Response.json(
      { error: "The bill image must be smaller than 10 MB." },
      { status: 413 },
    );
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
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        {
          role: "user",
          parts: [
            {
              inlineData: {
                mimeType: image.type,
                data: Buffer.from(await image.arrayBuffer()).toString("base64"),
              },
            },
            {
              text: "Read this wholesaler purchase bill. Return the supplier name, bill number, bill date as YYYY-MM-DD when legible, and each saree line item with its vendor QR/tag if present, description, piece quantity, and per-piece base rate in rupees before GST. Do not invent missing values. If an amount is per-piece, report it directly; do not report line totals as piece rates.",
            },
          ],
        },
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            supplierName: { type: Type.STRING, nullable: true },
            billNumber: { type: Type.STRING, nullable: true },
            billDate: { type: Type.STRING, nullable: true },
            items: {
              type: Type.ARRAY,
              minItems: "1",
              maxItems: "200",
              items: {
                type: Type.OBJECT,
                properties: {
                  vendorQrCode: { type: Type.STRING, nullable: true },
                  description: { type: Type.STRING },
                  qty: { type: Type.INTEGER, minimum: 1 },
                  baseRateRupees: { type: Type.NUMBER, minimum: 0.01 },
                },
                required: ["description", "qty", "baseRateRupees"],
              },
            },
          },
          required: ["items"],
        },
      },
    });

    const text = response.text;
    if (!text) {
      return Response.json(
        { error: "The bill image could not be read. Try a clearer photo." },
        { status: 422 },
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return Response.json(
        { error: "The bill scan returned unreadable data. Try another photo." },
        { status: 502 },
      );
    }
    const bill = validateBill(parsed);
    if (!bill) {
      return Response.json(
        { error: "Could not identify valid line items. Please enter the bill manually." },
        { status: 422 },
      );
    }

    return Response.json({ bill });
  } catch (error) {
    console.error("Gemini bill photo parsing failed.", error);
    return Response.json(
      { error: "Bill photo scan failed. Check the connection and try again." },
      { status: 502 },
    );
  }
}

export const POST = withApiErrorHandling(
  "POST /api/inward/parse-bill",
  postParseBill,
);
