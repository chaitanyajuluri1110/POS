"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  calculateGstIncludedPrice,
  calculateSareePricing,
  calculateSuggestedAskingPaise,
  formatINR,
  rupeesToPaise,
} from "@/lib/money";
import { QuickAddSaree } from "@/components/QuickAddSaree";

interface SupplierOption {
  id: string;
  name: string;
}

interface InwardLineDraft {
  id: number;
  vendorQrCode: string;
  description: string;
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

function makeLine(id: number): InwardLineDraft {
  return {
    id,
    vendorQrCode: "",
    description: "",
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
  const [isLoadingSuppliers, setIsLoadingSuppliers] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isParsingBill, setIsParsingBill] = useState(false);
  const billPhotoInputRef = useRef<HTMLInputElement>(null);
  const nextLineId = useRef(1);

  useEffect(() => {
    async function loadSuppliers() {
      try {
        const response = await fetch("/api/suppliers", { cache: "no-store" });

        if (!response.ok) {
          throw new Error("Could not load suppliers.");
        }

        const data = (await response.json()) as SupplierResponse;
        setSuppliers(data.suppliers);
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
  const totalQuantity = calculatedLines.reduce(
    (total, line) => total + (line?.quantity ?? 0),
    0,
  );
  const isReadyToSubmit =
    supplierId !== "" &&
    billNumber.trim() !== "" &&
    billDate !== "" &&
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

  async function submitInward(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmissionError("");
    setSuccessMessage("");

    if (!isReadyToSubmit) {
      setSubmissionError("Complete the supplier, bill details, and each line item.");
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
      };

      if (!response.ok) {
        throw new Error(result.error ?? "Could not save this purchase bill.");
      }

      setSuccessMessage(
        `Bill saved. ${result.itemCount ?? totalQuantity} sarees added; purchase total ${formatINR(result.totalPaise ?? Number(billTotalPaise))}.`,
      );
      setBillNumber("");
      setLines([makeLine(nextLineId.current++)]);
    } catch (error) {
      setSubmissionError(
        error instanceof Error ? error.message : "Could not save this purchase bill.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  async function parseBillPhoto(file: File | undefined) {
    if (!file) return;
    setSubmissionError("");
    setSuccessMessage("");
    setIsParsingBill(true);
    try {
      const body = new FormData();
      body.append("image", file);
      const response = await fetch("/api/inward/parse-bill", {
        method: "POST",
        body,
      });
      const result = (await response.json()) as {
        bill?: {
          supplierName?: string;
          billNumber?: string;
          billDate?: string;
          items: Array<{
            vendorQrCode?: string;
            description: string;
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
      setLines(
        parsedBill.items.map((item) => ({
          id: nextLineId.current++,
          vendorQrCode: item.vendorQrCode ?? "",
          description: item.description,
          qty: String(item.qty),
          baseRateRupees: String(item.baseRateRupees),
          askingRupees: "",
          askingPriceEdited: false,
        })),
      );
      setSuccessMessage(
        `Read ${parsedBill.items.length} bill line${parsedBill.items.length === 1 ? "" : "s"}. Review all details before saving.`,
      );
    } catch (error) {
      setSubmissionError(
        error instanceof Error ? error.message : "Could not read the bill photo.",
      );
    } finally {
      setIsParsingBill(false);
      if (billPhotoInputRef.current) billPhotoInputRef.current.value = "";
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
            <input
              ref={billPhotoInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              className="hidden"
              onChange={(event) => void parseBillPhoto(event.target.files?.[0])}
            />
            <Button
              type="button"
              variant="outline"
              disabled={isParsingBill}
              onClick={() => billPhotoInputRef.current?.click()}
              className="min-h-11 border-slate-200"
            >
              {isParsingBill ? "Reading bill photo…" : "Scan Bill Photo (AI)"}
            </Button>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
            <span className="font-medium text-slate-950">Purchase terms</span>
            <span className="mx-2 text-slate-300">/</span>
            5% GST · configurable overhead
          </div>
        </div>
      </div>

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
                onChange={(event) => setSupplierId(event.target.value)}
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
                The bill total includes base rate and GST; overhead is added to each item&apos;s floor.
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
                {isSubmitting ? "Saving bill…" : "Save purchase bill"}
              </Button>
            </div>
          </div>
        </section>
      </form>
    </div>
  );
}
