"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { QrScanner } from "@/components/QrScanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  calculateGstIncludedPrice,
  calculateSareePricing,
  calculateSuggestedAskingPaise,
  formatINR,
  rupeesToPaise,
} from "@/lib/money";

const CATEGORIES = ["Pattu", "Fancy", "Cotton", "Banaras", "Work"] as const;
type Category = (typeof CATEGORIES)[number];

interface SupplierOption {
  id: string;
  name: string;
}

interface BillOption {
  id: string;
  billNumber: string;
  billDate: string;
  totalPaise: number;
  paidPaise: number;
  status: string;
}

interface QuickAddSareeProps {
  onSaved?: () => void;
}

function localDate(value: string): string {
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function paiseToRupeesInput(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const remainingPaise = paise % 100;
  return remainingPaise === 0
    ? String(rupees)
    : `${rupees}.${String(remainingPaise).padStart(2, "0")}`;
}

function getQuickAddPricing(
  baseRateRupees: string,
  gstIncluded: boolean,
  overheadRupees: string,
) {
  if (!baseRateRupees.trim() || !overheadRupees.trim()) return null;

  const enteredPaise = rupeesToPaise(baseRateRupees);
  const overheadPaise = rupeesToPaise(overheadRupees);
  if (enteredPaise <= 0 || overheadPaise < 0) return null;

  const includedPrice = gstIncluded
    ? calculateGstIncludedPrice(enteredPaise)
    : null;
  const baseRatePaise = includedPrice?.baseRatePaise ?? enteredPaise;
  const pricing = calculateSareePricing({
    baseRatePaise,
    overheadPaise,
    markupBps: 0,
  });
  const gstPaise = includedPrice?.gstPaise ?? pricing.gstPaise;
  const minFloorPaise = baseRatePaise + gstPaise + overheadPaise;

  return {
    gstPaise,
    minFloorPaise,
    suggestedAskingPaise: calculateSuggestedAskingPaise(minFloorPaise),
  };
}

export function QuickAddSaree({ onSaved }: QuickAddSareeProps) {
  const [open, setOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [bills, setBills] = useState<BillOption[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [supplierBillId, setSupplierBillId] = useState("");
  const [category, setCategory] = useState<Category>("Pattu");
  const [description, setDescription] = useState("");
  const [vendorQrCode, setVendorQrCode] = useState("");
  const [baseRateRupees, setBaseRateRupees] = useState("");
  const [askingRupees, setAskingRupees] = useState("");
  const [askingPriceEdited, setAskingPriceEdited] = useState(false);
  const [overheadRupees, setOverheadRupees] = useState("20");
  const [gstIncluded, setGstIncluded] = useState(false);
  const [isAlreadyPaid, setIsAlreadyPaid] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  useEffect(() => {
    if (!open || suppliers.length > 0) return;

    let active = true;
    void fetch("/api/suppliers", { cache: "no-store" })
      .then(async (response) => {
        const result = (await response.json()) as {
          suppliers?: SupplierOption[];
          error?: string;
        };
        if (!response.ok || !Array.isArray(result.suppliers)) {
          throw new Error(result.error ?? "Could not load suppliers.");
        }
        if (active) setSuppliers(result.suppliers);
      })
      .catch((error: unknown) => {
        if (active) {
          setErrorMessage(error instanceof Error ? error.message : "Could not load suppliers.");
        }
      });

    return () => {
      active = false;
    };
  }, [open, suppliers.length]);

  useEffect(() => {
    if (!supplierId) return;

    let active = true;
    void fetch(`/api/suppliers/${encodeURIComponent(supplierId)}/bills`, {
      cache: "no-store",
    })
      .then(async (response) => {
        const result = (await response.json()) as {
          bills?: BillOption[];
          error?: string;
        };
        if (!response.ok || !Array.isArray(result.bills)) {
          throw new Error(result.error ?? "Could not load supplier bills.");
        }
        if (active) {
          setBills(result.bills);
        }
      })
      .catch((error: unknown) => {
        if (active) setErrorMessage(error instanceof Error ? error.message : "Could not load bills.");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [supplierId]);

  const selectedBill = bills.find((bill) => bill.id === supplierBillId);
  const amountPreview = useMemo(() => {
    try {
      return getQuickAddPricing(baseRateRupees, gstIncluded, overheadRupees);
    } catch (error) {
      if (error instanceof RangeError) return null;
      throw error;
    }
  }, [baseRateRupees, gstIncluded, overheadRupees]);

  function updateSuggestedAsking(
    nextBaseRateRupees: string,
    nextGstIncluded: boolean,
    nextOverheadRupees: string,
  ) {
    if (askingPriceEdited) return;
    try {
      const pricing = getQuickAddPricing(
        nextBaseRateRupees,
        nextGstIncluded,
        nextOverheadRupees,
      );
      setAskingRupees(
        pricing ? paiseToRupeesInput(pricing.suggestedAskingPaise) : "",
      );
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      setAskingRupees("");
    }
  }

  function rememberCategory(nextCategory: Category) {
    setCategory(nextCategory);
    if (!description.trim()) setDescription(`${nextCategory} saree`);
  }

  async function saveAndAddNext(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage("");
    setSuccessMessage("");
    if (!description.trim()) {
      setErrorMessage("Enter a saree description.");
      return;
    }

    let basePaise: number;
    let askingPaise: number;
    try {
      basePaise = rupeesToPaise(baseRateRupees);
      askingPaise = rupeesToPaise(askingRupees);
      const overheadPaise = rupeesToPaise(overheadRupees);
      if (
        basePaise <= 0 ||
        askingPaise <= 0 ||
        overheadPaise < 0 ||
        !Number.isSafeInteger(basePaise) ||
        !Number.isSafeInteger(askingPaise) ||
        !Number.isSafeInteger(overheadPaise)
      ) {
        throw new RangeError("Enter valid positive prices and a non-negative overhead.");
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Enter valid prices.");
      return;
    }

    setIsSaving(true);
    try {
      const response = await fetch("/api/stock/quick-add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorQrCode: vendorQrCode.trim() || null,
          description: description.trim(),
          supplierId: supplierId || null,
          supplierBillId: supplierBillId || null,
          isAlreadyPaid,
          baseRateRupees: baseRateRupees.trim(),
          gstIncluded,
          overheadRupees: overheadRupees.trim(),
          askingRupees: askingRupees.trim(),
        }),
      });
      const result = (await response.json()) as {
        item?: { internalCode: string };
        error?: string;
      };
      if (!response.ok || !result.item) {
        throw new Error(result.error ?? "Could not add this saree.");
      }

      setSuccessMessage(`${result.item.internalCode} added to stock.`);
      setDescription("");
      setVendorQrCode("");
      setBaseRateRupees("");
      setAskingRupees("");
      setAskingPriceEdited(false);
      onSaved?.();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Could not add this saree.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        onClick={() => {
          setErrorMessage("");
          setSuccessMessage("");
          setOpen(true);
        }}
        className="min-h-11 bg-slate-950 px-4 text-white hover:bg-slate-800"
      >
        + Quick Add Saree / చీర జోడించు
      </Button>

      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!isSaving) {
            setOpen(nextOpen);
            if (!nextOpen) setScanOpen(false);
          }
        }}
      >
        <DialogContent className="mx-auto max-h-[82dvh] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto rounded-2xl p-5 sm:w-full sm:p-6">
          <DialogHeader>
            <DialogTitle>Quick Add Saree / చీర జోడించు</DialogTitle>
            <DialogDescription>
              Add one audited piece to stock. Paid opening stock does not change supplier debt.
            </DialogDescription>
          </DialogHeader>

          {scanOpen ? (
            <div className="space-y-3">
              <QrScanner
                onScan={(value) => {
                  setVendorQrCode(value);
                  setScanOpen(false);
                }}
              />
              <Button type="button" variant="outline" onClick={() => setScanOpen(false)}>
                Close scanner
              </Button>
            </div>
          ) : (
            <form className="space-y-4" onSubmit={(event) => void saveAndAddNext(event)}>
              <Button
                type="button"
                variant="outline"
                onClick={() => setScanOpen(true)}
                className="min-h-12 w-full border-slate-200"
              >
                Scan Tag / ట్యాగ్ స్కాన్ చేయండి
              </Button>

              <div className="grid grid-cols-5 gap-2">
                {CATEGORIES.map((itemCategory) => (
                  <button
                    key={itemCategory}
                    type="button"
                    aria-pressed={category === itemCategory}
                    onClick={() => rememberCategory(itemCategory)}
                    className={`min-h-10 rounded-xl border px-1 text-xs font-semibold ${
                      category === itemCategory
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-white text-slate-700"
                    }`}
                  >
                    {itemCategory}
                  </button>
                ))}
              </div>

              <label className="block space-y-1.5 text-sm font-medium text-slate-700">
                Vendor QR / tag
                <Input
                  value={vendorQrCode}
                  onChange={(event) => setVendorQrCode(event.target.value)}
                  maxLength={160}
                  placeholder="Optional"
                  className="h-11 border-slate-200"
                />
              </label>
              <label className="block space-y-1.5 text-sm font-medium text-slate-700">
                Description
                <Input
                  required
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={500}
                  placeholder={`${category} saree, colour, design…`}
                  className="h-11 border-slate-200"
                />
              </label>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1.5 text-sm font-medium text-slate-700">
                  Supplier
                  <select
                    value={supplierId}
                    onChange={(event) => {
                      const nextSupplierId = event.target.value;
                      setSupplierId(nextSupplierId);
                      setSupplierBillId("");
                      setBills([]);
                      setIsLoading(Boolean(nextSupplierId));
                    }}
                    className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
                  >
                    <option value="">No supplier</option>
                    {suppliers.map((supplier) => (
                      <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1.5 text-sm font-medium text-slate-700">
                  Link to Bill / బిల్లు ఎంచుకోండి
                  <select
                    value={supplierBillId}
                    onChange={(event) => setSupplierBillId(event.target.value)}
                    disabled={!supplierId || isLoading}
                    className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm disabled:bg-slate-50"
                  >
                    <option value="">{isLoading ? "Loading bills…" : "No bill linked"}</option>
                    {bills.map((bill) => (
                      <option key={bill.id} value={bill.id}>
                        {bill.billNumber} · {localDate(bill.billDate)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1.5 text-sm font-medium text-slate-700">
                  {gstIncluded ? "Amount including GST (₹)" : "Base rate (₹)"}
                  <Input
                    required
                    type="number"
                    inputMode="decimal"
                    min="0.01"
                    step="0.01"
                    value={baseRateRupees}
                    onChange={(event) => {
                      const nextValue = event.target.value;
                      setBaseRateRupees(nextValue);
                      updateSuggestedAsking(nextValue, gstIncluded, overheadRupees);
                    }}
                    className="h-11 border-slate-200 tabular-nums"
                  />
                </label>
                <div className="block space-y-1.5 text-sm font-medium text-slate-700">
                  <span className="flex items-center justify-between gap-2">
                    <span id="quick-add-asking-price-label">Asking price (₹)</span>
                    {askingPriceEdited && amountPreview && (
                      <button
                        type="button"
                        onClick={() => {
                          setAskingRupees(
                            paiseToRupeesInput(amountPreview.suggestedAskingPaise),
                          );
                          setAskingPriceEdited(false);
                        }}
                        className="text-xs font-semibold text-slate-500 underline underline-offset-2 hover:text-slate-900"
                      >
                        Reset +50%
                      </button>
                    )}
                  </span>
                  <Input
                    aria-labelledby="quick-add-asking-price-label"
                    required
                    type="number"
                    inputMode="decimal"
                    min="0.01"
                    step="0.01"
                    value={askingRupees}
                    onChange={(event) => {
                      setAskingPriceEdited(true);
                      setAskingRupees(event.target.value);
                    }}
                    className="h-11 border-slate-200 tabular-nums"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block space-y-1.5 text-sm font-medium text-slate-700">
                  Overhead (₹)
                  <Input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={overheadRupees}
                    onChange={(event) => {
                      const nextValue = event.target.value;
                      setOverheadRupees(nextValue);
                      updateSuggestedAsking(baseRateRupees, gstIncluded, nextValue);
                    }}
                    className="h-11 border-slate-200 tabular-nums"
                  />
                </label>
                {amountPreview && (
                  <div className="rounded-xl bg-slate-50 px-3 py-2 text-sm">
                    <p className="text-slate-500">GST · floor</p>
                    <p className="mt-1 tabular-nums font-semibold text-slate-900">
                      {formatINR(amountPreview.gstPaise)} · {formatINR(amountPreview.minFloorPaise)}
                    </p>
                  </div>
                )}
              </div>

              <label className="flex min-h-12 items-center gap-3 rounded-xl border border-slate-200 px-3 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={gstIncluded}
                  onChange={(event) => {
                    const nextValue = event.target.checked;
                    setGstIncluded(nextValue);
                    updateSuggestedAsking(baseRateRupees, nextValue, overheadRupees);
                  }}
                  className="size-4 accent-slate-900"
                />
                Price includes 5% GST
              </label>
              <label className="flex min-h-12 items-center gap-3 rounded-xl border border-slate-200 px-3 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={isAlreadyPaid}
                  onChange={(event) => setIsAlreadyPaid(event.target.checked)}
                  className="size-4 accent-slate-900"
                />
                Already Paid / Opening Stock
              </label>
              {!isAlreadyPaid && !supplierBillId && (
                <p className="text-xs text-amber-800">
                  Choose a bill to add this purchase as supplier credit.
                </p>
              )}
              {selectedBill && isAlreadyPaid && (
                <p className="text-xs text-slate-500">
                  Linked to {selectedBill.billNumber}; paid opening stock will not change its bill total.
                </p>
              )}

              {errorMessage && (
                <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                  {errorMessage}
                </p>
              )}
              {successMessage && (
                <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                  {successMessage}
                </p>
              )}
              <Button
                type="submit"
                disabled={isSaving || (!isAlreadyPaid && !supplierBillId)}
                className="min-h-12 w-full bg-slate-950 text-white hover:bg-slate-800"
              >
                {isSaving ? "Saving…" : "Save & Add Next"}
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
