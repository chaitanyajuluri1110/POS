"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import QRCode from "qrcode";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  calculateGstIncludedPrice,
  calculateSareePricing,
  calculateSuggestedAskingPaise,
  formatINR,
  rupeesToPaise,
} from "@/lib/money";
import { parsePastedBill } from "@/lib/inward-bill-json";
import { QuickAddSaree } from "@/components/QuickAddSaree";

interface SupplierOption {
  id: string;
  name: string;
}

interface InwardLineDraft {
  id: number;
  vendorQrCode: string;
  description: string;
  unit: "PCS" | "BOX";
  qty: string;
  baseRateRupees: string;
  askingRupees: string;
  askingPriceEdited: boolean;
}

interface CalculatedLine extends InwardLineDraft {
  quantity: number;
  baseRatePaise: number;
  gstPaise: number;
  overheadPaise: number;
  minFloorPaise: number;
  suggestedAskingPaise: number;
  askingPaise: number | null;
  billLineTotalPaise: bigint;
}

interface SupplierResponse {
  suppliers: SupplierOption[];
}

interface NewStockLabel {
  id: string;
  internalCode: string;
  askingPaise: number;
  qrDataUrl: string;
}

function makeLine(id: number): InwardLineDraft {
  return {
    id,
    vendorQrCode: "",
    description: "",
    unit: "PCS",
    qty: "1",
    baseRateRupees: "",
    askingRupees: "",
    askingPriceEdited: false,
  };
}

function toRupeesInput(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const remainingPaise = paise % 100;
  return `${rupees}.${remainingPaise.toString().padStart(2, "0")}`;
}

function calculateLine(
  line: InwardLineDraft,
  overheadRupees: string,
  gstIncluded: boolean,
): CalculatedLine | null {
  const quantity = Number(line.qty);

  if (
    !Number.isSafeInteger(quantity) ||
    quantity < 1 ||
    line.baseRateRupees.trim() === "" ||
    overheadRupees.trim() === ""
  ) {
    return null;
  }

  try {
    const enteredRatePaise = rupeesToPaise(line.baseRateRupees);
    const overheadPaise = rupeesToPaise(overheadRupees);
    const includedPrice = gstIncluded
      ? calculateGstIncludedPrice(enteredRatePaise)
      : null;
    const baseRatePaise =
      includedPrice?.baseRatePaise ?? enteredRatePaise;
    const pricing = calculateSareePricing({
      baseRatePaise,
      overheadPaise,
      markupBps: 0,
    });
    const gstPaise = includedPrice?.gstPaise ?? pricing.gstPaise;
    const minFloorPaise = baseRatePaise + gstPaise + overheadPaise;
    const suggestedAskingPaise =
      calculateSuggestedAskingPaise(minFloorPaise);
    let askingPaise: number | null = suggestedAskingPaise;
    if (line.askingPriceEdited) {
      try {
        askingPaise = rupeesToPaise(line.askingRupees);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        askingPaise = null;
      }
    }

    return {
      ...line,
      quantity,
      baseRatePaise,
      gstPaise,
      overheadPaise,
      minFloorPaise,
      suggestedAskingPaise,
      askingPaise,
      billLineTotalPaise:
        BigInt(quantity) * BigInt(baseRatePaise + gstPaise),
    };
  } catch (error) {
    if (error instanceof RangeError) {
      return null;
    }

    throw error;
  }
}

function formatBigIntINR(paise: bigint): string {
  const asNumber = Number(paise);
  return Number.isSafeInteger(asNumber) ? formatINR(asNumber) : "Amount too large";
}

export default function StockInwardPage() {
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [billNumber, setBillNumber] = useState("");
  const [billDate, setBillDate] = useState("");
  const [overheadRupees, setOverheadRupees] = useState("20");
  const [gstIncluded, setGstIncluded] = useState(false);
  const [lines, setLines] = useState<InwardLineDraft[]>([makeLine(0)]);
  const [supplierError, setSupplierError] = useState("");
  const [submissionError, setSubmissionError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [aiBillReviewed, setAiBillReviewed] = useState(false);
  const [referenceSupplierName, setReferenceSupplierName] = useState("");
  const [netBillTotalRupees, setNetBillTotalRupees] = useState("");
  const [isPasteJsonOpen, setIsPasteJsonOpen] = useState(false);
  const [pastedBillJson, setPastedBillJson] = useState("");
  const [pasteJsonError, setPasteJsonError] = useState("");
  const [billPhotoNames, setBillPhotoNames] = useState<string[]>([]);
  const [isSavingReference, setIsSavingReference] = useState(false);
  const [newStockLabels, setNewStockLabels] = useState<NewStockLabel[]>([]);
  const [isLoadingSuppliers, setIsLoadingSuppliers] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isParsingBill, setIsParsingBill] = useState(false);
  const [isPreparingNewStockPrint, setIsPreparingNewStockPrint] = useState(false);
  const billPhotoInputRef = useRef<HTMLInputElement>(null);
  const nextLineId = useRef(1);
  const referenceSupplierNameRef = useRef("");

  function updateReferenceSupplierName(name: string) {
    referenceSupplierNameRef.current = name;
    setReferenceSupplierName(name);
    const matchingSupplier = suppliers.find(
      (supplier) =>
        supplier.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase(),
    );
    if (matchingSupplier) setSupplierId(matchingSupplier.id);
  }

  useEffect(() => {
    async function loadSuppliers() {
      try {
        const response = await fetch("/api/suppliers", { cache: "no-store" });

        if (!response.ok) {
          throw new Error("Could not load suppliers.");
        }

        const data = (await response.json()) as SupplierResponse;
        setSuppliers(data.suppliers);
        const matchingSupplier = data.suppliers.find(
          (supplier) =>
            supplier.name.trim().toLocaleLowerCase() ===
            referenceSupplierNameRef.current.trim().toLocaleLowerCase(),
        );
        if (matchingSupplier) setSupplierId(matchingSupplier.id);
      } catch {
        setSupplierError("Suppliers could not be loaded. Check your connection and retry.");
      } finally {
        setIsLoadingSuppliers(false);
      }
    }

    void loadSuppliers();
  }, []);

  const calculatedLines = useMemo(
    () => lines.map((line) => calculateLine(line, overheadRupees, gstIncluded)),
    [lines, overheadRupees, gstIncluded],
  );

  const billTotalPaise = calculatedLines.reduce(
    (total, line) => total + (line?.billLineTotalPaise ?? BigInt(0)),
    BigInt(0),
  );
  const reportedBillTotalPaise = useMemo(() => {
    if (!netBillTotalRupees.trim()) return null;
    try {
      return rupeesToPaise(netBillTotalRupees);
    } catch (error) {
      if (error instanceof RangeError) return null;
      throw error;
    }
  }, [netBillTotalRupees]);
  const isBillTotalReconciled =
    reportedBillTotalPaise !== null &&
    calculatedLines.every(
      (line) => line !== null && line.baseRatePaise > 0 && line.quantity > 0,
    ) &&
    BigInt(reportedBillTotalPaise) === billTotalPaise;
  const hasReviewableItems = lines.some(
    (line) =>
      line.vendorQrCode.trim() ||
      line.description.trim() ||
      line.baseRateRupees.trim() ||
      line.askingRupees.trim(),
  );
  const hasValidReferenceTotal =
    aiBillReviewed || netBillTotalRupees.trim()
      ? isBillTotalReconciled
      : true;
  const totalQuantity = calculatedLines.reduce(
    (total, line) => total + (line?.quantity ?? 0),
    0,
  );
  const isReadyToSubmit =
    !isParsingBill &&
    !isSavingReference &&
    supplierId !== "" &&
    billNumber.trim() !== "" &&
    billDate !== "" &&
    (!aiBillReviewed ||
      (isBillTotalReconciled && lines.every((line) => line.unit === "PCS"))) &&
    lines.length > 0 &&
    calculatedLines.every(
      (line, index) =>
        line !== null &&
        line.askingPaise !== null &&
        line.askingPaise > 0 &&
        lines[index].description.trim() !== "" &&
        Number.isSafeInteger(Number(lines[index].qty)) &&
        Number(lines[index].qty) > 0,
    );

  function updateLine(id: number, patch: Partial<InwardLineDraft>) {
    setLines((current) =>
      current.map((line) => (line.id === id ? { ...line, ...patch } : line)),
    );
    setSubmissionError("");
    setSuccessMessage("");
  }

  function addLine() {
    setLines((current) => [...current, makeLine(nextLineId.current++)]);
  }

  function removeLine(id: number) {
    setLines((current) =>
      current.length > 1 ? current.filter((line) => line.id !== id) : current,
    );
  }

  function loadPastedBill() {
    setPasteJsonError("");
    try {
      const parsedBill = parsePastedBill(pastedBillJson);
      updateReferenceSupplierName(parsedBill.supplierName);
      const matchingSupplier = suppliers.find(
        (supplier) =>
          supplier.name.trim().toLocaleLowerCase() ===
          parsedBill.supplierName.trim().toLocaleLowerCase(),
      );
      setSupplierId(matchingSupplier?.id ?? "");
      setBillNumber(parsedBill.billNumber);
      setBillDate(parsedBill.billDate);
      setNetBillTotalRupees(parsedBill.netBillTotalRupees);
      setGstIncluded(false);
      setOverheadRupees("20");
      setAiBillReviewed(true);
      setLines(
        parsedBill.items.map((item) => ({
          id: nextLineId.current++,
          vendorQrCode: item.vendorQrCode,
          description: item.description,
          unit: item.unit,
          qty: item.qty,
          baseRateRupees: item.baseRateRupees,
          askingRupees: "",
          askingPriceEdited: false,
        })),
      );
      setIsPasteJsonOpen(false);
      setSuccessMessage(
        `Loaded ${parsedBill.items.length} bill line${parsedBill.items.length === 1 ? "" : "s"}. Review details and reconcile the bill total.`,
      );
      setSubmissionError("");
    } catch (error) {
      setPasteJsonError(
        error instanceof Error ? error.message : "Could not read the pasted bill JSON.",
      );
    }
  }

  async function submitInward(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmissionError("");
    setSuccessMessage("");

    if (!isReadyToSubmit) {
      setSubmissionError(
        aiBillReviewed && !isBillTotalReconciled
          ? "Reconcile the reviewed rows with the bill net total before saving."
          : aiBillReviewed && lines.some((line) => line.unit !== "PCS")
            ? "Only PCS rows can be added as physical in-stock sarees. Change BOX rows before saving stock."
            : "Complete the supplier, bill details, and each line item.",
      );
      return;
    }

    setIsSubmitting(true);

    try {
      const items = lines.map((line, index) => {
        const calculated = calculatedLines[index];

        if (!calculated || calculated.askingPaise === null) {
          throw new Error("A line item has an invalid price.");
        }

        return {
          vendorQrCode: line.vendorQrCode.trim() || null,
          description: line.description.trim(),
          qty: calculated.quantity,
          baseRateRupees: line.baseRateRupees,
          askingRupees: toRupeesInput(calculated.askingPaise),
        };
      });

      const response = await fetch("/api/inward", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplierId,
          billNumber: billNumber.trim(),
          billDate,
          overheadRupees,
          gstIncluded,
          items,
        }),
      });
      const result = (await response.json()) as {
        error?: string;
        itemCount?: number;
        totalPaise?: number;
        newItems?: Array<{ id: string; internalCode: string; askingPaise: number }>;
      };

      if (!response.ok) {
        throw new Error(result.error ?? "Could not save this purchase bill.");
      }

      setSuccessMessage(
        `Bill saved. ${result.itemCount ?? totalQuantity} sarees added; purchase total ${formatINR(result.totalPaise ?? Number(billTotalPaise))}.`,
      );
      setNewStockLabels(
        (result.newItems ?? []).map((item) => ({
          ...item,
          qrDataUrl: "",
        })),
      );
      setBillNumber("");
      setLines([makeLine(nextLineId.current++)]);
      setAiBillReviewed(false);
      setNetBillTotalRupees("");
    } catch (error) {
      setSubmissionError(
        error instanceof Error ? error.message : "Could not save this purchase bill.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function parseBillPhotos(files: File[]) {
    if (files.length < 1 || files.length > 5) {
      setSubmissionError("Choose between 1 and 5 bill photos.");
      return;
    }
    setSubmissionError("");
    setSuccessMessage("");
    setNewStockLabels([]);
    setBillPhotoNames(files.map((file) => file.name));
    setIsParsingBill(true);
    try {
      const body = new FormData();
      files.forEach((file) => body.append("images[]", file));
      const response = await fetch("/api/bills/parse", {
        method: "POST",
        body,
      });
      const result = (await response.json()) as {
        bill?: {
          supplierName?: string;
          billNumber?: string;
          billDate?: string;
          netBillTotalRupees: number;
          items: Array<{
            vendorQrCode?: string;
            description: string;
            unit: "PCS" | "BOX";
            qty: number;
            baseRateRupees: number;
          }>;
        };
        error?: string;
      };
      if (!response.ok || !result.bill) {
        throw new Error(result.error ?? "Could not read the bill photo.");
      }

      const parsedBill = result.bill;
      updateReferenceSupplierName(parsedBill.supplierName ?? "");
      setSupplierId("");
      if (parsedBill.supplierName) {
        const matchingSupplier = suppliers.find(
          (supplier) =>
            supplier.name.trim().toLocaleLowerCase() ===
            parsedBill.supplierName?.trim().toLocaleLowerCase(),
        );
        if (matchingSupplier) setSupplierId(matchingSupplier.id);
      }
      if (parsedBill.billNumber) setBillNumber(parsedBill.billNumber);
      if (parsedBill.billDate) setBillDate(parsedBill.billDate);
      setNetBillTotalRupees(String(parsedBill.netBillTotalRupees));
      setGstIncluded(false);
      setOverheadRupees("20");
      setAiBillReviewed(true);
      setLines(
        parsedBill.items.map((item) => ({
          id: nextLineId.current++,
          vendorQrCode: item.vendorQrCode ?? "",
          description: item.description,
          unit: item.unit,
          qty: String(item.qty),
          baseRateRupees: String(item.baseRateRupees),
          askingRupees: "",
          askingPriceEdited: false,
        })),
      );
      setSuccessMessage(
        `Read ${files.length} photo${files.length === 1 ? "" : "s"} and ${parsedBill.items.length} bill line${parsedBill.items.length === 1 ? "" : "s"}. Review the details before saving.`,
      );
    } catch (error) {
      setSubmissionError(
        error instanceof TypeError
          ? "Could not reach the bill scan service. Check your connection or use Paste JSON."
          : error instanceof Error
            ? error.message
            : "Could not read the bill photo. Try Paste JSON as a fallback.",
      );
    } finally {
      setIsParsingBill(false);
    }
  }

  async function saveBillReference() {
    if (!hasValidReferenceTotal) {
      setSubmissionError("Reconcile the reviewed rows with the bill net total before saving.");
      return;
    }
    if (lines.some((line) => !line.vendorQrCode.trim())) {
      setSubmissionError("Add a vendor QR/product code to every old-bill reference row.");
      return;
    }
    setIsSavingReference(true);
    setSubmissionError("");
    setSuccessMessage("");
    try {
      const response = await fetch("/api/bills/save-reference", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplierName: referenceSupplierName.trim(),
          billNumber: billNumber.trim(),
          billDate,
          items: lines.map((line, index) => ({
            vendorQrCode: line.vendorQrCode.trim(),
            description: line.description.trim(),
            unit: line.unit,
            qty: Number(line.qty),
            baseRateRupees: calculatedLines[index]
              ? toRupeesInput(calculatedLines[index].baseRatePaise)
              : line.baseRateRupees,
          })),
        }),
      });
      const result = (await response.json()) as { savedCount?: number; error?: string };
      if (!response.ok) {
        throw new Error(result.error ?? "Could not save this old bill reference.");
      }

      setSuccessMessage(
        `Saved ${result.savedCount ?? lines.length} item reference${(result.savedCount ?? lines.length) === 1 ? "" : "s"} to the old-bills catalog. No stock or supplier debt was created.`,
      );
      setAiBillReviewed(false);
      setLines([makeLine(nextLineId.current++)]);
      setBillNumber("");
      setNetBillTotalRupees("");
      setBillPhotoNames([]);
    } catch (error) {
      setSubmissionError(
        error instanceof Error ? error.message : "Could not save this old bill reference.",
      );
    } finally {
      setIsSavingReference(false);
    }
  }

  async function printNewStockLabels() {
    if (newStockLabels.length === 0) return;
    setIsPreparingNewStockPrint(true);
    setSubmissionError("");
    try {
      const printableLabels = await Promise.all(
        newStockLabels.map(async (label) => ({
          ...label,
          qrDataUrl: await QRCode.toDataURL(label.internalCode, {
            errorCorrectionLevel: "M",
            margin: 1,
            width: 240,
          }),
        })),
      );
      setNewStockLabels(printableLabels);
      await new Promise<void>((resolve) => window.setTimeout(resolve, 150));
      window.print();

      const response = await fetch("/api/stock/labels/printed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemIds: printableLabels.map((label) => label.id) }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error ?? "Labels printed but could not be marked as printed.");
      }
      setNewStockLabels([]);
      setSuccessMessage("Stickers printed and marked for the newly added in-stock sarees.");
    } catch (error) {
      setSubmissionError(
        error instanceof Error ? error.message : "Could not print the new stock stickers.",
      );
    } finally {
      setIsPreparingNewStockPrint(false);
    }
  }

  return (
    <div className="space-y-7">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-sm font-medium text-slate-500">Inventory / Purchases</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-slate-950">
            Stock inward
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-600">
            Record a wholesaler bill and create one inventory item per saree.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:items-end">
          <div className="flex flex-wrap gap-2">
            <QuickAddSaree />
          </div>
          <input
            ref={billPhotoInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              if (files.length > 0) void parseBillPhotos(files);
              event.target.value = "";
            }}
          />
          <div className="flex flex-col gap-2 sm:flex-row">
            <div
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                void parseBillPhotos(Array.from(event.dataTransfer.files));
              }}
              className="flex min-h-20 flex-1 flex-col items-start justify-center gap-1 rounded-xl border border-dashed border-slate-300 bg-white px-4 py-3 text-left sm:min-w-72"
            >
              <button
                type="button"
                disabled={isParsingBill}
                onClick={() => billPhotoInputRef.current?.click()}
                className="text-sm font-semibold text-slate-900 underline decoration-slate-300 underline-offset-4 disabled:opacity-50"
              >
                {isParsingBill ? "Reading bill pages…" : "Upload bill photos for AI scan"}
              </button>
              <span className="text-xs text-slate-500">
                Drop 1–5 JPG, PNG, or WebP pages · reads them as one bill
              </span>
              {billPhotoNames.length > 0 && (
                <span className="max-w-72 truncate text-xs text-slate-600">
                  Selected: {billPhotoNames.join(", ")}
                </span>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setPasteJsonError("");
                setIsPasteJsonOpen(true);
              }}
              className="min-h-20 border-slate-200 bg-white px-4"
            >
              Paste JSON from ChatGPT / Gemini
            </Button>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
            <span className="font-medium text-slate-950">Purchase terms</span>
            <span className="mx-2 text-slate-300">/</span>
            5% GST · configurable overhead
          </div>
        </div>
      </div>

      {newStockLabels.length > 0 && (
        <section className="flex flex-col justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-4 sm:flex-row sm:items-center">
          <div>
            <p className="font-semibold text-emerald-950">New stock saved</p>
            <p className="mt-1 text-sm text-emerald-800">
              {newStockLabels.length} physical sarees were added with stickers not yet printed.
            </p>
          </div>
          <Button
            type="button"
            disabled={isPreparingNewStockPrint}
            onClick={() => void printNewStockLabels()}
            className="min-h-11 bg-slate-950 text-white hover:bg-slate-800"
          >
            {isPreparingNewStockPrint
              ? "Preparing stickers…"
              : "Print Stickers for Newly Added Sarees"}
          </Button>
        </section>
      )}

      <form className="space-y-6" onSubmit={submitInward}>
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-5">
            <h2 className="text-base font-semibold text-slate-950">Bill details</h2>
            <p className="mt-1 text-sm text-slate-500">
              Choose the supplier and enter the details exactly as shown on the bill.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="space-y-1.5 text-sm font-medium text-slate-700">
              Supplier
              <select
                required
                value={supplierId}
                onChange={(event) => {
                  const selectedSupplier = suppliers.find(
                    (supplier) => supplier.id === event.target.value,
                  );
                  setSupplierId(event.target.value);
                  if (selectedSupplier) updateReferenceSupplierName(selectedSupplier.name);
                }}
                disabled={isLoadingSuppliers || suppliers.length === 0}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none transition focus:border-slate-400 focus:ring-2 focus:ring-slate-200 disabled:bg-slate-50"
              >
                <option value="">
                  {isLoadingSuppliers ? "Loading suppliers…" : "Select supplier"}
                </option>
                {suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1.5 text-sm font-medium text-slate-700">
              Bill number
              <Input
                required
                value={billNumber}
                onChange={(event) => setBillNumber(event.target.value)}
                placeholder="e.g. SS-2026-014"
                className="h-10 border-slate-200"
              />
            </label>

            <label className="space-y-1.5 text-sm font-medium text-slate-700">
              Bill date
              <Input
                required
                type="date"
                value={billDate}
                onChange={(event) => setBillDate(event.target.value)}
                className="h-10 border-slate-200"
              />
            </label>

            <label className="space-y-1.5 text-sm font-medium text-slate-700">
              Overhead per saree (₹)
              <Input
                required
                type="number"
                min="0"
                step="0.01"
                value={overheadRupees}
                onChange={(event) => setOverheadRupees(event.target.value)}
                className="h-10 border-slate-200 tabular-nums"
              />
            </label>
          </div>
          {hasReviewableItems && (
            <div className="mt-4 grid gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
              <label className="space-y-1.5 text-sm font-medium text-slate-700">
                Supplier name for old-bill catalog
                <Input
                  maxLength={160}
                  value={referenceSupplierName}
                  onChange={(event) => updateReferenceSupplierName(event.target.value)}
                  className="h-10 border-slate-200 bg-white"
                />
              </label>
              <label className="space-y-1.5 text-sm font-medium text-slate-700">
                Net bill total (₹)
                <Input
                  inputMode="decimal"
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={netBillTotalRupees}
                  onChange={(event) => setNetBillTotalRupees(event.target.value)}
                  required={aiBillReviewed}
                  placeholder={aiBillReviewed ? "" : "Optional for manual entry"}
                  className="h-10 border-slate-200 bg-white tabular-nums"
                />
              </label>
            </div>
          )}
          {supplierError && (
            <p className="mt-3 text-sm text-red-700" role="alert">
              {supplierError}
            </p>
          )}
        </section>

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-col justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:px-6">
            <div>
              <h2 className="text-base font-semibold text-slate-950">Saree line items</h2>
              <p className="mt-1 text-sm text-slate-500">
                The bill total includes base rate and GST; ₹20 overhead is added to each item&apos;s floor.
              </p>
              <label className="mt-3 inline-flex min-h-11 items-center gap-3 rounded-xl border border-slate-200 px-3 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={gstIncluded}
                  onChange={(event) => setGstIncluded(event.target.checked)}
                  className="size-4 accent-slate-900"
                />
                Price includes 5% GST
              </label>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={addLine}
              className="h-10 border-slate-200 px-4"
            >
              Add line
            </Button>
          </div>

          <div className="overflow-x-auto [contain:layout]">
            <table className="w-full min-w-[1050px] border-collapse text-sm">
              <thead className="bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3 text-left">Vendor QR</th>
                  <th scope="col" className="px-4 py-3 text-left">Description</th>
                  <th scope="col" className="w-24 px-4 py-3 text-left">Unit</th>
                  <th scope="col" className="w-24 px-4 py-3 text-right">Qty</th>
                  <th scope="col" className="w-36 px-4 py-3 text-right">
                    {gstIncluded ? "Amount inc. GST" : "Base rate"}
                  </th>
                  <th scope="col" className="w-32 px-4 py-3 text-right">GST / piece</th>
                  <th scope="col" className="w-32 px-4 py-3 text-right">Min floor</th>
                  <th scope="col" className="w-44 px-4 py-3 text-right">Asking price (₹)</th>
                  <th scope="col" className="w-16 px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lines.map((line, index) => {
                  const calculated = calculatedLines[index];

                  return (
                    <tr key={line.id} className="align-top">
                      <td className="min-w-36 px-3 py-3">
                        <Input
                          aria-label={`Line ${index + 1} vendor QR code`}
                          value={line.vendorQrCode}
                          onChange={(event) =>
                            updateLine(line.id, { vendorQrCode: event.target.value })
                          }
                          placeholder="Optional"
                          className="h-10 border-slate-200"
                        />
                      </td>
                      <td className="min-w-52 px-3 py-3">
                        <Input
                          required
                          aria-label={`Line ${index + 1} description`}
                          value={line.description}
                          onChange={(event) =>
                            updateLine(line.id, { description: event.target.value })
                          }
                          placeholder="Silk saree, colour, design…"
                          className="h-10 border-slate-200"
                        />
                      </td>
                      <td className="px-3 py-3">
                        <select
                          aria-label={`Line ${index + 1} unit`}
                          value={line.unit}
                          onChange={(event) =>
                            updateLine(line.id, { unit: event.target.value as "PCS" | "BOX" })
                          }
                          className="h-10 w-20 rounded-lg border border-slate-200 bg-white px-2 text-sm"
                        >
                          <option value="PCS">PCS</option>
                          <option value="BOX">BOX</option>
                        </select>
                      </td>
                      <td className="px-3 py-3">
                        <Input
                          required
                          aria-label={`Line ${index + 1} quantity`}
                          type="number"
                          min="1"
                          step="1"
                          value={line.qty}
                          onChange={(event) =>
                            updateLine(line.id, { qty: event.target.value })
                          }
                          className="h-10 border-slate-200 text-right tabular-nums"
                        />
                      </td>
                      <td className="px-3 py-3">
                        <Input
                          required
                          aria-label={`Line ${index + 1} ${gstIncluded ? "amount including GST" : "base rate"} in rupees`}
                          type="number"
                          min="0"
                          step="0.01"
                          value={line.baseRateRupees}
                          onChange={(event) =>
                            updateLine(line.id, { baseRateRupees: event.target.value })
                          }
                          placeholder="0.00"
                          className="h-10 border-slate-200 text-right tabular-nums"
                        />
                      </td>
                      <td className="px-4 py-5 text-right tabular-nums text-slate-600">
                        {calculated ? formatINR(calculated.gstPaise) : "—"}
                      </td>
                      <td className="px-4 py-5 text-right font-medium tabular-nums text-slate-900">
                        {calculated ? formatINR(calculated.minFloorPaise) : "—"}
                      </td>
                      <td className="min-w-44 px-3 py-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="sr-only">Asking price for line {index + 1}</span>
                          {line.askingPriceEdited && calculated && (
                            <button
                              type="button"
                              onClick={() =>
                                updateLine(line.id, {
                                  askingPriceEdited: false,
                                  askingRupees: "",
                                })
                              }
                              className="shrink-0 text-[11px] font-semibold text-slate-500 underline underline-offset-2 hover:text-slate-900"
                            >
                              Reset +50%
                            </button>
                          )}
                        </div>
                        <Input
                          required
                          aria-label={`Line ${index + 1} asking price in rupees`}
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={
                            line.askingPriceEdited
                              ? line.askingRupees
                              : calculated
                                ? toRupeesInput(calculated.suggestedAskingPaise)
                                : ""
                          }
                          onChange={(event) =>
                            updateLine(line.id, {
                              askingRupees: event.target.value,
                              askingPriceEdited: true,
                            })
                          }
                          placeholder="Auto +50%"
                          className="h-10 border-slate-200 text-right tabular-nums"
                        />
                      </td>
                      <td className="px-3 py-3 text-right">
                        <button
                          type="button"
                          aria-label={`Remove line ${index + 1}`}
                          onClick={() => removeLine(line.id)}
                          disabled={lines.length === 1}
                          className="grid size-10 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:cursor-not-allowed disabled:opacity-30"
                        >
                          <span aria-hidden="true">×</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {(aiBillReviewed || netBillTotalRupees.trim()) && (
            <div
              className={`flex flex-col gap-3 border-t px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 ${
                isBillTotalReconciled
                  ? "border-emerald-200 bg-emerald-50/70"
                  : "border-amber-200 bg-amber-50/70"
              }`}
              role="status"
            >
              <div>
                <p className="font-semibold text-slate-900">
                  {isBillTotalReconciled ? "Bill total reconciles" : "Bill total needs review"}
                </p>
                <p className="mt-1 text-sm text-slate-600">
                  Rows {formatBigIntINR(billTotalPaise)} · Bill net{" "}
                  {reportedBillTotalPaise === null
                    ? "—"
                    : formatINR(reportedBillTotalPaise)}
                  {reportedBillTotalPaise !== null && (
                    <>
                      {" · Difference "}
                      {formatBigIntINR(
                        billTotalPaise - BigInt(reportedBillTotalPaise),
                      )}
                    </>
                  )}
                </p>
                {lines.some((line) => line.unit === "BOX") && (
                  <p className="mt-1 text-xs text-amber-800">
                    BOX rows are valid for the reference catalog; change them to PCS before adding stock.
                  </p>
                )}
              </div>
              <p className="max-w-md text-xs text-slate-600">
                Floor per saree = base rate + 5% GST + {formatINR(2_000)} overhead. The old-bill catalog never creates stock or supplier debt.
              </p>
            </div>
          )}

          <div className="flex flex-col justify-between gap-4 border-t border-slate-200 bg-slate-50/70 px-5 py-5 sm:flex-row sm:items-center sm:px-6">
            <div className="flex gap-8 text-sm">
              <div>
                <p className="text-slate-500">Individual sarees</p>
                <p className="mt-1 font-semibold tabular-nums text-slate-950">{totalQuantity}</p>
              </div>
              <div>
                <p className="text-slate-500">Purchase bill total</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-slate-950">
                  {formatBigIntINR(billTotalPaise)}
                </p>
              </div>
            </div>
            <div className="flex flex-col gap-3 sm:items-end">
              {submissionError && (
                <p className="text-sm text-red-700" role="alert">
                  {submissionError}
                </p>
              )}
              {successMessage && (
                <p className="text-sm text-emerald-700" role="status">
                  {successMessage}
                </p>
              )}
              <Button
                type="submit"
                disabled={!isReadyToSubmit || isSubmitting}
                className="h-11 bg-slate-950 px-5 text-white hover:bg-slate-800"
              >
                {isSubmitting
                  ? "Saving bill…"
                  : "Save as New Stock + 90-Day Supplier Credit"}
              </Button>
              {hasReviewableItems && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    !hasValidReferenceTotal ||
                    !referenceSupplierName.trim() ||
                    !billNumber.trim() ||
                    !billDate ||
                    lines.some(
                      (line) =>
                        !line.vendorQrCode.trim() ||
                        !line.description.trim() ||
                        !Number.isSafeInteger(Number(line.qty)) ||
                        Number(line.qty) < 1,
                    ) ||
                    calculatedLines.some(
                      (line) => line === null || line.baseRatePaise <= 0,
                    ) ||
                    isSavingReference ||
                    isParsingBill
                  }
                  onClick={() => void saveBillReference()}
                  className="min-h-11 border-slate-300 bg-white px-5"
                >
                  {isSavingReference
                    ? "Saving references…"
                    : "Save to Old Bills Lookup Catalog"}
                </Button>
              )}
            </div>
          </div>
        </section>
      </form>

      {isPasteJsonOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm"
          role="presentation"
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="paste-bill-json-title"
            className="max-h-[85dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="paste-bill-json-title" className="text-lg font-semibold text-slate-950">
                  Paste bill JSON
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  Paste a JSON object from ChatGPT or Gemini. Markdown JSON code fences are accepted.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close paste JSON dialog"
                onClick={() => setIsPasteJsonOpen(false)}
                className="grid size-10 shrink-0 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                ×
              </button>
            </div>
            <label htmlFor="pasted-bill-json" className="mt-5 block text-sm font-medium text-slate-700">
              Bill JSON
            </label>
            <textarea
              id="pasted-bill-json"
              value={pastedBillJson}
              onChange={(event) => {
                setPastedBillJson(event.target.value);
                setPasteJsonError("");
              }}
              placeholder={'{\n  "supplierName": "Sandhya Silks",\n  "billNumber": "SS-2026-014",\n  "billDate": "2026-12-10",\n  "netBillTotalRupees": 1512,\n  "items": [{ "vendorQrCode": "A7456", "description": "Silk saree", "unit": "PCS", "qty": 1, "baseRateRupees": 1440 }]\n}'}
              className="mt-2 min-h-64 w-full resize-y rounded-xl border border-slate-300 bg-white p-3 font-mono text-xs leading-5 text-slate-900 outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-200"
              spellCheck={false}
            />
            {pasteJsonError && (
              <p className="mt-3 text-sm text-red-700" role="alert">
                {pasteJsonError}
              </p>
            )}
            <div className="mt-5 flex flex-col-reverse justify-end gap-2 sm:flex-row">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsPasteJsonOpen(false)}
                className="min-h-11 border-slate-200"
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={loadPastedBill}
                disabled={!pastedBillJson.trim() || isLoadingSuppliers}
                className="min-h-11 bg-slate-950 text-white hover:bg-slate-800"
              >
                {isLoadingSuppliers ? "Loading suppliers…" : "Load into Review Table"}
              </Button>
            </div>
          </section>
        </div>
      )}

      <section id="inward-new-stock-labels" aria-label="Printable new stock stickers">
        {newStockLabels.map((label) => (
          <article key={label.id} className="inward-qr-label">
            {label.qrDataUrl && (
              <Image
                src={label.qrDataUrl}
                alt={`QR code for ${label.internalCode}`}
                width={240}
                height={240}
                unoptimized
              />
            )}
            <p className="inward-qr-label-code">{label.internalCode}</p>
            <p className="inward-qr-label-price tabular-nums">{formatINR(label.askingPaise)}</p>
          </article>
        ))}
      </section>

      <style jsx global>{`
        #inward-new-stock-labels {
          display: none;
        }

        @media print {
          body * {
            visibility: hidden !important;
          }

          #inward-new-stock-labels,
          #inward-new-stock-labels * {
            visibility: visible !important;
          }

          #inward-new-stock-labels {
            position: absolute;
            inset: 0;
            display: grid !important;
            grid-template-columns: repeat(4, minmax(0, 1fr));
            align-content: start;
            gap: 8mm;
            width: 100%;
            padding: 8mm;
            background: white;
          }

          .inward-qr-label {
            display: flex;
            min-height: 48mm;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            border: 1px dashed #94a3b8;
            padding: 3mm;
            text-align: center;
            page-break-inside: avoid;
          }

          .inward-qr-label img {
            width: 28mm;
            height: 28mm;
            object-fit: contain;
          }

          .inward-qr-label-code {
            margin-top: 1mm;
            font-size: 10pt;
            font-weight: 700;
          }

          .inward-qr-label-price {
            margin-top: 0.5mm;
            font-size: 9pt;
            font-weight: 600;
          }
        }
      `}</style>
    </div>
  );
}
