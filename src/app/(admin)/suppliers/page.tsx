"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatINR, rupeesToPaise } from "@/lib/money";

type PaymentMode = "CASH" | "UPI" | "BANK";
type OpeningAdjustment = "PAYMENT" | "PURCHASE_RETURN";

interface BillAging {
  daysOld: number;
  daysOverdue: number;
  isOverdue: boolean;
  badgeLabel: string;
  badgeClass: string;
}

interface OpenBill {
  id: string;
  billNumber: string;
  billDate: string;
  totalPaise: number;
  paidPaise: number;
  balancePaise: number;
  status: string;
  aging: BillAging;
}

interface BillItemSummary {
  id: string;
  internalCode: string;
  vendorQrCode: string | null;
  description: string;
  minFloorPaise: number;
  status: string;
}

interface SupplierLedgerEntry {
  id: string;
  type: string;
  amountPaise: number;
  paymentMode: PaymentMode | null;
  referenceNote: string | null;
  txDate: string;
  bill: { billNumber: string } | null;
}

interface SupplierAccount {
  id: string;
  name: string;
  phone: string | null;
  city: string;
  creditDays: number;
  totalNetPayablePaise: number;
  overdueAmountPaise: number;
  openBills: OpenBill[];
  recentLedgerEntries: SupplierLedgerEntry[];
}

interface SuppliersResponse {
  suppliers: SupplierAccount[];
}

interface ReturnableItem {
  id: string;
  internalCode: string;
  supplierBillId: string;
  vendorQrCode: string | null;
  description: string;
  baseRatePaise: number;
  gstPaise: number;
  createdAt: string;
  supplierBill: { billNumber: string } | null;
}

async function fetchSupplierAccounts(): Promise<SupplierAccount[]> {
  const response = await fetch("/api/suppliers", { cache: "no-store" });

  if (!response.ok) {
    throw new Error("Could not load supplier accounts.");
  }

  const data = (await response.json()) as SuppliersResponse;
  return data.suppliers;
}

function localDateInputValue(): string {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function SuppliersPage() {
  const [suppliers, setSuppliers] = useState<SupplierAccount[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [paymentError, setPaymentError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [selectedSupplier, setSelectedSupplier] = useState<SupplierAccount | null>(
    null,
  );
  const [amountRupees, setAmountRupees] = useState("");
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("CASH");
  const [referenceNote, setReferenceNote] = useState("");
  const [paymentDate, setPaymentDate] = useState("");
  const [isPaying, setIsPaying] = useState(false);
  const [supplierFormOpen, setSupplierFormOpen] = useState(false);
  const [supplierFormError, setSupplierFormError] = useState("");
  const [isSavingSupplier, setIsSavingSupplier] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState("");
  const [newSupplierPhone, setNewSupplierPhone] = useState("");
  const [newSupplierCity, setNewSupplierCity] = useState("Hyderabad");
  const [newSupplierCreditDays, setNewSupplierCreditDays] = useState("90");
  const [returnSupplier, setReturnSupplier] = useState<SupplierAccount | null>(null);
  const [returnTargetBillId, setReturnTargetBillId] = useState("");
  const [returnItems, setReturnItems] = useState<ReturnableItem[]>([]);
  const [selectedReturnItemIds, setSelectedReturnItemIds] = useState<string[]>([]);
  const [returnSearch, setReturnSearch] = useState("");
  const [manualCnRupees, setManualCnRupees] = useState("");
  const [returnNote, setReturnNote] = useState("");
  const [returnError, setReturnError] = useState("");
  const [isLoadingReturnItems, setIsLoadingReturnItems] = useState(false);
  const [isReturning, setIsReturning] = useState(false);
  const [openingBillSupplier, setOpeningBillSupplier] =
    useState<SupplierAccount | null>(null);
  const [openingBillNumber, setOpeningBillNumber] = useState("");
  const [openingBillDate, setOpeningBillDate] = useState("");
  const [openingBillTotalRupees, setOpeningBillTotalRupees] = useState("");
  const [openingBillAdjustmentRupees, setOpeningBillAdjustmentRupees] = useState("0");
  const [openingAdjustmentType, setOpeningAdjustmentType] =
    useState<OpeningAdjustment>("PAYMENT");
  const [openingPaymentMode, setOpeningPaymentMode] = useState<PaymentMode>("CASH");
  const [openingBillError, setOpeningBillError] = useState("");
  const [isSavingOpeningBill, setIsSavingOpeningBill] = useState(false);
  const [expandedBillId, setExpandedBillId] = useState("");
  const [billItemsById, setBillItemsById] = useState<
    Record<string, BillItemSummary[]>
  >({});
  const [loadingBillId, setLoadingBillId] = useState("");

  const loadSuppliers = useCallback(async () => {
    try {
      setSuppliers(await fetchSupplierAccounts());
      setLoadError("");
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "Could not load supplier accounts.",
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    void fetchSupplierAccounts()
      .then((supplierAccounts) => {
        if (active) {
          setSuppliers(supplierAccounts);
          setLoadError("");
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setLoadError(
            error instanceof Error
              ? error.message
              : "Could not load supplier accounts.",
          );
        }
      })
      .finally(() => {
        if (active) {
          setIsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  function openPaymentDialog(supplier: SupplierAccount) {
    setPaymentError("");
    setSuccessMessage("");
    setAmountRupees("");
    setPaymentMode("CASH");
    setReferenceNote("");
    setPaymentDate(localDateInputValue());
    setSelectedSupplier(supplier);
  }

  function openSupplierForm() {
    setNewSupplierName("");
    setNewSupplierPhone("");
    setNewSupplierCity("Hyderabad");
    setNewSupplierCreditDays("90");
    setSupplierFormError("");
    setSupplierFormOpen(true);
  }

  async function submitNewSupplier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSupplierFormError("");
    const creditDays = Number(newSupplierCreditDays);
    if (!Number.isInteger(creditDays) || creditDays < 0) {
      setSupplierFormError("Credit days must be a non-negative whole number.");
      return;
    }

    setIsSavingSupplier(true);
    try {
      const response = await fetch("/api/suppliers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newSupplierName.trim(),
          phone: newSupplierPhone.trim() || null,
          city: newSupplierCity.trim(),
          creditDays,
        }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error ?? "Could not add this supplier.");
      }

      setSupplierFormOpen(false);
      setSuccessMessage("Supplier added successfully.");
      await loadSuppliers();
    } catch (error) {
      setSupplierFormError(
        error instanceof Error ? error.message : "Could not add this supplier.",
      );
    } finally {
      setIsSavingSupplier(false);
    }
  }

  async function openReturnDialog(supplier: SupplierAccount) {
    setReturnSupplier(supplier);
    setReturnTargetBillId(supplier.openBills.find((bill) => bill.balancePaise > 0)?.id ?? "");
    setReturnItems([]);
    setSelectedReturnItemIds([]);
    setReturnSearch("");
    setManualCnRupees("");
    setReturnNote("");
    setReturnError("");
    setIsLoadingReturnItems(true);
    try {
      const response = await fetch(
        `/api/suppliers/return?supplierId=${encodeURIComponent(supplier.id)}`,
        { cache: "no-store" },
      );
      const result = (await response.json()) as {
        items?: ReturnableItem[];
        error?: string;
      };
      if (!response.ok || !result.items) {
        throw new Error(result.error ?? "Could not load eligible stock.");
      }
      setReturnItems(result.items);
    } catch (error) {
      setReturnError(
        error instanceof Error ? error.message : "Could not load eligible stock.",
      );
    } finally {
      setIsLoadingReturnItems(false);
    }
  }

  async function submitPurchaseReturn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!returnSupplier || !returnTargetBillId) {
      setReturnError("Select a target bill before recording a return.");
      return;
    }
    let manualCnPaise = 0;
    try {
      manualCnPaise = manualCnRupees.trim() ? rupeesToPaise(manualCnRupees) : 0;
    } catch (error) {
      setReturnError(error instanceof Error ? error.message : "Enter a valid credit note amount.");
      return;
    }
    if (
      selectedReturnItemIds.length === 0 &&
      (!Number.isSafeInteger(manualCnPaise) || manualCnPaise <= 0)
    ) {
      setReturnError("Select in-stock sarees or enter a positive manual credit note.");
      return;
    }
    if (!Number.isSafeInteger(manualCnPaise) || manualCnPaise < 0) {
      setReturnError("Credit note amount must be zero or a valid positive paise amount.");
      return;
    }
    setIsReturning(true);
    setReturnError("");
    try {
      const response = await fetch("/api/suppliers/return", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplierId: returnSupplier.id,
          targetBillId: returnTargetBillId,
          sareeItemIds: selectedReturnItemIds,
          manualCnPaise,
          referenceNote: returnNote.trim() || null,
          date: localDateInputValue(),
        }),
      });
      const result = (await response.json()) as {
        error?: string;
        returnedPaise?: number;
        itemCount?: number;
        billNumber?: string;
      };
      if (!response.ok || typeof result.returnedPaise !== "number") {
        throw new Error(result.error ?? "Could not record this purchase return.");
      }

      setReturnSupplier(null);
      const returnDescription =
        (result.itemCount ?? selectedReturnItemIds.length) > 0
          ? `${result.itemCount ?? selectedReturnItemIds.length} sarees returned`
          : "Manual credit note recorded";
      setSuccessMessage(
        `${returnDescription} · ${formatINR(result.returnedPaise)} credited to bill ${result.billNumber ?? ""}.`,
      );
      await loadSuppliers();
    } catch (error) {
      setReturnError(
        error instanceof Error ? error.message : "Could not record this purchase return.",
      );
    } finally {
      setIsReturning(false);
    }
  }

  function openOpeningBillDialog(supplier: SupplierAccount) {
    setOpeningBillSupplier(supplier);
    setOpeningBillNumber("");
    setOpeningBillDate(localDateInputValue());
    setOpeningBillTotalRupees("");
    setOpeningBillAdjustmentRupees("0");
    setOpeningAdjustmentType("PAYMENT");
    setOpeningPaymentMode("CASH");
    setOpeningBillError("");
  }

  async function submitOpeningBill(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!openingBillSupplier) return;

    let totalPaise: number;
    let adjustmentPaise: number;
    try {
      totalPaise = rupeesToPaise(openingBillTotalRupees);
      adjustmentPaise = rupeesToPaise(openingBillAdjustmentRupees || "0");
    } catch (error) {
      setOpeningBillError(error instanceof Error ? error.message : "Enter a valid amount.");
      return;
    }
    if (
      !Number.isSafeInteger(totalPaise) ||
      totalPaise <= 0 ||
      !Number.isSafeInteger(adjustmentPaise) ||
      adjustmentPaise < 0 ||
      adjustmentPaise > totalPaise
    ) {
      setOpeningBillError("Bill total must be positive, and the adjustment cannot exceed it.");
      return;
    }

    setIsSavingOpeningBill(true);
    setOpeningBillError("");
    try {
      const response = await fetch("/api/suppliers/opening-bill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplierId: openingBillSupplier.id,
          billNumber: openingBillNumber.trim(),
          billDate: openingBillDate,
          totalRupees: openingBillTotalRupees,
          alreadyPaidOrCnRupees: openingBillAdjustmentRupees || "0",
          adjustmentType: openingAdjustmentType,
          paymentMode: openingPaymentMode,
        }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(result.error ?? "Could not record this opening bill.");
      }

      setSuccessMessage(`Opening due bill recorded for ${openingBillSupplier.name}.`);
      setOpeningBillSupplier(null);
      await loadSuppliers();
    } catch (error) {
      setOpeningBillError(
        error instanceof Error ? error.message : "Could not record this opening bill.",
      );
    } finally {
      setIsSavingOpeningBill(false);
    }
  }

  async function toggleBillItems(billId: string) {
    if (expandedBillId === billId) {
      setExpandedBillId("");
      return;
    }
    setExpandedBillId(billId);
    if (billItemsById[billId]) return;

    setLoadingBillId(billId);
    try {
      const response = await fetch(
        `/api/suppliers/bills/${encodeURIComponent(billId)}/items`,
        { cache: "no-store" },
      );
      const result = (await response.json()) as {
        items?: BillItemSummary[];
        error?: string;
      };
      if (!response.ok || !Array.isArray(result.items)) {
        throw new Error(result.error ?? "Could not load bill items.");
      }
      setBillItemsById((current) => ({ ...current, [billId]: result.items ?? [] }));
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Could not load bill items.");
    } finally {
      setLoadingBillId("");
    }
  }

  async function submitPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPaymentError("");

    if (!selectedSupplier) {
      return;
    }

    let amountPaise: number;

    try {
      amountPaise = rupeesToPaise(amountRupees);
    } catch (error) {
      setPaymentError(
        error instanceof Error ? error.message : "Enter a valid payment amount.",
      );
      return;
    }

    if (amountPaise <= 0) {
      setPaymentError("Payment amount must be greater than ₹0.");
      return;
    }

    setIsPaying(true);

    try {
      const response = await fetch("/api/suppliers/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supplierId: selectedSupplier.id,
          amountPaise,
          paymentMode,
          referenceNote: referenceNote.trim() || null,
          date: paymentDate,
        }),
      });
      const result = (await response.json()) as { error?: string };

      if (!response.ok) {
        throw new Error(result.error ?? "Could not record this payment.");
      }

      setSelectedSupplier(null);
      setSuccessMessage(`Payment recorded for ${selectedSupplier.name}.`);
      await loadSuppliers();
    } catch (error) {
      setPaymentError(
        error instanceof Error ? error.message : "Could not record this payment.",
      );
    } finally {
      setIsPaying(false);
    }
  }

  const selectedReturnTotalPaise = returnItems
    .filter(
      (item) =>
        item.supplierBillId === returnTargetBillId &&
        selectedReturnItemIds.includes(item.id),
    )
    .reduce((total, item) => total + item.baseRatePaise + item.gstPaise, 0);
  const manualCnPaise = useMemo(() => {
    if (!manualCnRupees.trim()) return 0;
    try {
      return rupeesToPaise(manualCnRupees);
    } catch (error) {
      if (error instanceof RangeError) return null;
      throw error;
    }
  }, [manualCnRupees]);
  const returnTargetBill = returnSupplier?.openBills.find(
    (bill) => bill.id === returnTargetBillId,
  );
  const returnableItemsForBill = returnItems.filter(
    (item) => item.supplierBillId === returnTargetBillId,
  );
  const visibleReturnItems = returnableItemsForBill.filter((item) => {
    const query = returnSearch.trim().toLowerCase();
    return (
      !query ||
      [item.description, item.internalCode, item.vendorQrCode ?? ""].some((value) =>
        value.toLowerCase().includes(query),
      )
    );
  });

  return (
    <div className="space-y-7">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
        <p className="text-sm font-medium text-slate-500">Accounts / Suppliers</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight text-slate-950">
          Wholesaler credit
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Track 90-day terms, overdue bills, and supplier payments.
        </p>
        </div>
        <Button
          type="button"
          onClick={openSupplierForm}
          className="h-10 bg-slate-950 px-4 text-white hover:bg-slate-800"
        >
          + Add Supplier
        </Button>
      </div>

      {successMessage && (
        <p
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800"
          role="status"
        >
          {successMessage}
        </p>
      )}
      {loadError && (
        <p
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          role="alert"
        >
          {loadError}
        </p>
      )}

      {isLoading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-sm text-slate-500">
          Loading supplier accounts…
        </div>
      ) : suppliers.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-sm text-slate-600">
          No suppliers found. Add the supplier records before recording bills or payments.
        </div>
      ) : (
        <div className="space-y-6">
          {suppliers.map((supplier) => (
            <section
              key={supplier.id}
              className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
            >
              <div className="flex flex-col justify-between gap-4 border-b border-slate-200 px-5 py-5 sm:flex-row sm:items-center sm:px-6">
                <div>
                  <h2 className="text-lg font-semibold tracking-tight text-slate-950">
                    {supplier.name}
                  </h2>
                  <p className="mt-1 text-sm text-slate-500">
                    {supplier.city}
                    {supplier.phone ? ` · ${supplier.phone}` : ""}
                    {" · "}
                    {supplier.creditDays}-day credit
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => openOpeningBillDialog(supplier)}
                    className="h-10 border-slate-200 px-4"
                  >
                    Add Pending Bill (Opening Balance)
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void openReturnDialog(supplier)}
                    className="h-10 border-slate-200 px-4"
                  >
                    Return Sarees / Credit Note
                  </Button>
                  <Button
                    type="button"
                    onClick={() => openPaymentDialog(supplier)}
                    disabled={supplier.totalNetPayablePaise === 0}
                    className="h-10 bg-slate-950 px-4 text-white hover:bg-slate-800"
                  >
                    Record payment
                  </Button>
                </div>
              </div>

              <div className="grid gap-px border-b border-slate-200 bg-slate-200 sm:grid-cols-2">
                <div className="bg-white px-5 py-5 sm:px-6">
                  <p className="text-sm text-slate-500">Total net payable</p>
                  <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-slate-950">
                    {formatINR(supplier.totalNetPayablePaise)}
                  </p>
                </div>
                <div className="bg-white px-5 py-5 sm:px-6">
                  <p className="text-sm text-slate-500">Overdue · over {supplier.creditDays} days</p>
                  <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums text-red-700">
                    {formatINR(supplier.overdueAmountPaise)}
                  </p>
                </div>
              </div>

              <div className="border-b border-slate-200 px-5 py-5 sm:px-6">
                <div className="mb-4 flex items-baseline justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-950">Open bills</h3>
                    <p className="mt-1 text-xs text-slate-500">
                      Payments are allocated oldest bill first.
                    </p>
                  </div>
                  <span className="text-xs tabular-nums text-slate-500">
                    {supplier.openBills.length} bills
                  </span>
                </div>
                {supplier.openBills.length === 0 ? (
                  <p className="rounded-lg bg-slate-50 px-4 py-5 text-sm text-slate-500">
                    No open bills.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] text-sm">
                      <thead className="text-xs uppercase tracking-wide text-slate-500">
                        <tr className="border-b border-slate-100">
                          <th scope="col" className="pb-3 text-left font-medium">Bill</th>
                          <th scope="col" className="pb-3 text-left font-medium">Bill date</th>
                          <th scope="col" className="pb-3 text-left font-medium">Age</th>
                          <th scope="col" className="pb-3 text-right font-medium">Bill total</th>
                          <th scope="col" className="pb-3 text-right font-medium">Outstanding</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {supplier.openBills.map((bill) => (
                          <Fragment key={bill.id}>
                            <tr>
                              <td className="py-3 font-medium text-slate-900">
                                <button
                                  type="button"
                                  aria-expanded={expandedBillId === bill.id}
                                  onClick={() => void toggleBillItems(bill.id)}
                                  className="rounded px-1 text-left underline decoration-slate-300 underline-offset-4 hover:text-slate-600"
                                >
                                  {bill.billNumber}
                                  <span className="ml-1 text-xs text-slate-400">
                                    {expandedBillId === bill.id ? "−" : "+"}
                                  </span>
                                </button>
                              </td>
                              <td className="py-3 text-slate-600">{formatDate(bill.billDate)}</td>
                              <td className="py-3">
                                <span
                                  className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${bill.aging.badgeClass}`}
                                >
                                  {bill.aging.badgeLabel}
                                </span>
                              </td>
                              <td className="py-3 text-right tabular-nums text-slate-600">
                                {formatINR(bill.totalPaise)}
                              </td>
                              <td className="py-3 text-right font-medium tabular-nums text-slate-950">
                                {formatINR(bill.balancePaise)}
                              </td>
                            </tr>
                            {expandedBillId === bill.id && (
                              <tr>
                                <td colSpan={5} className="bg-slate-50 px-3 py-3 sm:px-4">
                                  {loadingBillId === bill.id ? (
                                    <p className="py-2 text-sm text-slate-500">Loading bill sarees…</p>
                                  ) : (billItemsById[bill.id] ?? []).length === 0 ? (
                                    <p className="py-2 text-sm text-slate-500">
                                      No sarees are linked to this bill.
                                    </p>
                                  ) : (
                                    <div className="space-y-2">
                                      {(billItemsById[bill.id] ?? []).map((item) => (
                                        <div
                                          key={item.id}
                                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                                        >
                                          <span className="min-w-0 flex-1">
                                            <span className="block font-medium text-slate-900">
                                              {item.description}
                                            </span>
                                            <span className="text-slate-500">
                                              {item.internalCode}
                                              {item.vendorQrCode ? ` · QR ${item.vendorQrCode}` : ""}
                                            </span>
                                          </span>
                                          <span className="tabular-nums text-slate-700">
                                            Floor {formatINR(item.minFloorPaise)}
                                          </span>
                                          <span
                                            className={`rounded-full px-2 py-1 font-medium ${
                                              item.status === "IN_STOCK"
                                                ? "bg-emerald-50 text-emerald-700"
                                                : item.status === "SOLD"
                                                  ? "bg-slate-100 text-slate-600"
                                                  : "bg-amber-50 text-amber-700"
                                            }`}
                                          >
                                            {item.status.replace(/_/g, " ")}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="px-5 py-5 sm:px-6">
                <h3 className="mb-4 text-sm font-semibold text-slate-950">
                  Recent ledger activity
                </h3>
                {supplier.recentLedgerEntries.length === 0 ? (
                  <p className="rounded-lg bg-slate-50 px-4 py-5 text-sm text-slate-500">
                    No ledger entries yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px] text-sm">
                      <thead className="text-xs uppercase tracking-wide text-slate-500">
                        <tr className="border-b border-slate-100">
                          <th scope="col" className="pb-3 text-left font-medium">Date</th>
                          <th scope="col" className="pb-3 text-left font-medium">Activity</th>
                          <th scope="col" className="pb-3 text-left font-medium">Reference</th>
                          <th scope="col" className="pb-3 text-right font-medium">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {supplier.recentLedgerEntries.map((entry) => (
                          <tr key={entry.id}>
                            <td className="py-3 text-slate-600">{formatDate(entry.txDate)}</td>
                            <td className="py-3 font-medium text-slate-900">
                              {entry.type.replace(/_/g, " ")}
                              {entry.paymentMode ? ` · ${entry.paymentMode}` : ""}
                            </td>
                            <td className="py-3 text-slate-600">
                              {entry.referenceNote ?? entry.bill?.billNumber ?? "—"}
                            </td>
                            <td className="py-3 text-right tabular-nums text-slate-950">
                              {formatINR(entry.amountPaise)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          ))}
        </div>
      )}

      <Dialog
        open={selectedSupplier !== null}
        onOpenChange={(open) => {
          if (!open && !isPaying) {
            setSelectedSupplier(null);
            setPaymentError("");
          }
        }}
      >
        <DialogContent className="mx-auto max-h-[85dvh] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto rounded-2xl p-5 pb-28 sm:w-full sm:p-6 sm:pb-6">
          <DialogHeader>
            <DialogTitle>Record supplier payment</DialogTitle>
            <DialogDescription>
              {selectedSupplier
                ? `Allocate FIFO against ${selectedSupplier.name}'s oldest open bills.`
                : "Record a payment against open supplier bills."}
            </DialogDescription>
          </DialogHeader>

          <form className="space-y-4" onSubmit={submitPayment}>
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Amount (₹)
              <Input
                required
                autoFocus
                type="number"
                min="0.01"
                step="0.01"
                value={amountRupees}
                onChange={(event) => setAmountRupees(event.target.value)}
                placeholder="0.00"
                className="h-10 border-slate-200 tabular-nums"
              />
              {selectedSupplier && (
                <span className="block text-xs font-normal text-slate-500">
                  Outstanding: {formatINR(selectedSupplier.totalNetPayablePaise)}
                </span>
              )}
            </label>

            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Payment mode
              <select
                value={paymentMode}
                onChange={(event) => setPaymentMode(event.target.value as PaymentMode)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-200"
              >
                <option value="CASH">Cash</option>
                <option value="UPI">UPI</option>
                <option value="BANK">Bank</option>
              </select>
            </label>

            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Payment date
              <Input
                required
                type="date"
                value={paymentDate}
                onChange={(event) => setPaymentDate(event.target.value)}
                className="h-10 border-slate-200"
              />
            </label>

            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Reference note <span className="font-normal text-slate-400">optional</span>
              <Input
                value={referenceNote}
                onChange={(event) => setReferenceNote(event.target.value)}
                placeholder="UPI reference, cheque number…"
                className="h-10 border-slate-200"
              />
            </label>

            {paymentError && (
              <p className="text-sm text-red-700" role="alert">
                {paymentError}
              </p>
            )}

            <DialogFooter className="-mx-6 -mb-6 mt-5 px-6 py-4">
              <Button
                type="button"
                variant="outline"
                disabled={isPaying}
                onClick={() => setSelectedSupplier(null)}
                className="h-10 border-slate-200"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isPaying}
                className="h-10 bg-slate-950 px-4 text-white hover:bg-slate-800"
              >
                {isPaying ? "Recording…" : "Record payment"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={supplierFormOpen}
        onOpenChange={(open) => {
          if (!open && !isSavingSupplier) {
            setSupplierFormOpen(false);
            setSupplierFormError("");
          }
        }}
      >
        <DialogContent className="mx-auto max-h-[85dvh] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto rounded-2xl p-5 pb-28 sm:w-full sm:p-6 sm:pb-6">
          <DialogHeader>
            <DialogTitle>Add supplier</DialogTitle>
            <DialogDescription>
              Add a wholesaler account for inward bills and payments.
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={submitNewSupplier}>
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Supplier name
              <Input
                required
                autoFocus
                maxLength={160}
                value={newSupplierName}
                onChange={(event) => setNewSupplierName(event.target.value)}
                className="h-10 border-slate-200"
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Phone <span className="font-normal text-slate-400">optional</span>
              <Input
                maxLength={40}
                value={newSupplierPhone}
                onChange={(event) => setNewSupplierPhone(event.target.value)}
                className="h-10 border-slate-200"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1.5 text-sm font-medium text-slate-700">
                City
                <Input
                  required
                  maxLength={120}
                  value={newSupplierCity}
                  onChange={(event) => setNewSupplierCity(event.target.value)}
                  className="h-10 border-slate-200"
                />
              </label>
              <label className="block space-y-1.5 text-sm font-medium text-slate-700">
                Credit days
                <Input
                  required
                  type="number"
                  min="0"
                  step="1"
                  value={newSupplierCreditDays}
                  onChange={(event) => setNewSupplierCreditDays(event.target.value)}
                  className="h-10 border-slate-200 tabular-nums"
                />
              </label>
            </div>
            {supplierFormError && (
              <p role="alert" className="text-sm text-red-700">{supplierFormError}</p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={isSavingSupplier}
                onClick={() => setSupplierFormOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isSavingSupplier}
                className="bg-slate-950 text-white hover:bg-slate-800"
              >
                {isSavingSupplier ? "Saving…" : "Add supplier"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={openingBillSupplier !== null}
        onOpenChange={(open) => {
          if (!open && !isSavingOpeningBill) {
            setOpeningBillSupplier(null);
            setOpeningBillError("");
          }
        }}
      >
        <DialogContent className="mx-auto max-h-[85dvh] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto rounded-2xl p-5 pb-28 sm:w-full sm:p-6 sm:pb-6">
          <DialogHeader>
            <DialogTitle>Add Pending Bill (Opening Balance)</DialogTitle>
            <DialogDescription>
              {openingBillSupplier
                ? `Record an existing unpaid bill for ${openingBillSupplier.name}. No sarees will be created.`
                : "Record an existing unpaid supplier bill."}
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={(event) => void submitOpeningBill(event)}>
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Bill number
              <Input
                required
                maxLength={120}
                value={openingBillNumber}
                onChange={(event) => setOpeningBillNumber(event.target.value)}
                className="h-10 border-slate-200"
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Bill date
              <Input
                required
                type="date"
                value={openingBillDate}
                onChange={(event) => setOpeningBillDate(event.target.value)}
                className="h-10 border-slate-200"
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Original bill total (₹)
              <Input
                required
                type="number"
                min="0.01"
                step="0.01"
                inputMode="decimal"
                value={openingBillTotalRupees}
                onChange={(event) => setOpeningBillTotalRupees(event.target.value)}
                className="h-10 border-slate-200 tabular-nums"
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Adjustment type
              <select
                value={openingAdjustmentType}
                onChange={(event) =>
                  setOpeningAdjustmentType(event.target.value as OpeningAdjustment)
                }
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
              >
                <option value="PAYMENT">Already paid</option>
                <option value="PURCHASE_RETURN">Credit note</option>
              </select>
            </label>
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Already paid / CN amount (₹)
              <Input
                required
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={openingBillAdjustmentRupees}
                onChange={(event) => setOpeningBillAdjustmentRupees(event.target.value)}
                className="h-10 border-slate-200 tabular-nums"
              />
            </label>
            {openingAdjustmentType === "PAYMENT" &&
              Number(openingBillAdjustmentRupees) > 0 && (
                <label className="block space-y-1.5 text-sm font-medium text-slate-700">
                  Payment mode
                  <select
                    value={openingPaymentMode}
                    onChange={(event) =>
                      setOpeningPaymentMode(event.target.value as PaymentMode)
                    }
                    className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
                  >
                    <option value="CASH">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="BANK">Bank</option>
                  </select>
                </label>
              )}
            {openingBillError && (
              <p role="alert" className="text-sm text-red-700">{openingBillError}</p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={isSavingOpeningBill}
                onClick={() => setOpeningBillSupplier(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={isSavingOpeningBill}
                className="bg-slate-950 text-white hover:bg-slate-800"
              >
                {isSavingOpeningBill ? "Recording…" : "Record due bill"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={returnSupplier !== null}
        onOpenChange={(open) => {
          if (!open && !isReturning) {
            setReturnSupplier(null);
            setReturnError("");
          }
        }}
      >
        <DialogContent className="mx-auto max-h-[85dvh] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto rounded-2xl p-5 pb-28 sm:w-full sm:p-6 sm:pb-6">
          <DialogHeader>
            <DialogTitle>Return Sarees / Credit Note</DialogTitle>
            <DialogDescription>
              {returnSupplier
                ? `Return in-stock sarees or record a manual credit note for ${returnSupplier.name}. The credit is applied to the selected bill only.`
                : "Select a target bill and eligible stock to return."}
            </DialogDescription>
          </DialogHeader>
          <form className="space-y-4" onSubmit={submitPurchaseReturn}>
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Target bill
              <select
                required
                value={returnTargetBillId}
                onChange={(event) => {
                  setReturnTargetBillId(event.target.value);
                  setSelectedReturnItemIds([]);
                  setReturnSearch("");
                  setReturnError("");
                }}
                disabled={!returnSupplier || returnSupplier.openBills.length === 0}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm"
              >
                <option value="">Select bill</option>
                {returnSupplier?.openBills
                  .filter((bill) => bill.balancePaise > 0)
                  .map((bill) => (
                    <option key={bill.id} value={bill.id}>
                      {bill.billNumber} · Due {formatINR(bill.balancePaise)}
                    </option>
                  ))}
              </select>
              {returnTargetBill && (
                <span className="block text-xs font-normal text-slate-500">
                  Maximum return credit to this bill: {formatINR(returnTargetBill.balancePaise)}
                </span>
              )}
              {returnSupplier?.openBills.length === 0 && (
                <span className="block text-xs font-normal text-amber-700">
                  This supplier has no outstanding bill to credit.
                </span>
              )}
            </label>

            <div className="max-h-[45dvh] overflow-y-auto rounded-xl border border-slate-200">
              {isLoadingReturnItems ? (
                <p className="p-5 text-sm text-slate-500">Loading eligible stock…</p>
              ) : returnableItemsForBill.length === 0 ? (
                <p className="p-5 text-sm text-slate-500">
                  No in-stock sarees are linked to this bill. You can still enter a manual credit note.
                </p>
              ) : (
                <div>
                  <div className="sticky top-0 border-b border-slate-200 bg-white p-3">
                    <Input
                      aria-label="Search or scan a saree to return"
                      value={returnSearch}
                      onChange={(event) => setReturnSearch(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter") return;
                        event.preventDefault();
                        const exactMatches = returnableItemsForBill.filter((item) => {
                          const code = returnSearch.trim().toUpperCase();
                          return (
                            item.internalCode.toUpperCase() === code ||
                            item.vendorQrCode?.toUpperCase() === code
                          );
                        });
                        if (exactMatches.length === 1) {
                          const itemId = exactMatches[0].id;
                          setSelectedReturnItemIds((current) =>
                            current.includes(itemId) ? current : [...current, itemId],
                          );
                          setReturnSearch("");
                          setReturnError("");
                        } else {
                          setReturnError(
                            exactMatches.length > 1
                              ? "This vendor QR is reused; select the correct matching saree below."
                              : "No exact stock code matched this bill.",
                          );
                        }
                      }}
                      placeholder="Search or scan internal code / vendor QR…"
                      className="h-10 border-slate-200"
                    />
                  </div>
                  {visibleReturnItems.length === 0 ? (
                    <p className="p-4 text-sm text-slate-500">No matching sarees for this bill.</p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {visibleReturnItems.map((item) => {
                    const checked = selectedReturnItemIds.includes(item.id);
                    return (
                      <label
                        key={item.id}
                        className="flex cursor-pointer items-center gap-3 px-4 py-3 hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(event) => {
                            setSelectedReturnItemIds((current) =>
                              event.target.checked
                                ? [...current, item.id]
                                : current.filter((id) => id !== item.id),
                            );
                          }}
                          className="size-4 accent-slate-900"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-slate-900">
                            {item.description}
                          </span>
                          <span className="block text-xs text-slate-500">
                            {item.internalCode}
                            {item.vendorQrCode ? ` · QR ${item.vendorQrCode}` : ""}
                            {item.supplierBill ? ` · Bill ${item.supplierBill.billNumber}` : ""}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="block text-xs text-slate-500">Return credit</span>
                          <span className="tabular-nums text-sm font-semibold text-slate-900">
                            {formatINR(item.baseRatePaise + item.gstPaise)}
                          </span>
                        </span>
                      </label>
                    );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Manual credit note amount (₹)
              <Input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={manualCnRupees}
                onChange={(event) => setManualCnRupees(event.target.value)}
                placeholder="0.00"
                className="h-10 border-slate-200 tabular-nums"
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Reference note <span className="font-normal text-slate-400">optional</span>
              <Input
                value={returnNote}
                onChange={(event) => setReturnNote(event.target.value)}
                maxLength={500}
                placeholder="Damaged / unsold stock"
                className="h-10 border-slate-200"
              />
            </label>
            <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3">
              <span className="text-sm text-slate-600">
                {selectedReturnItemIds.length} sarees selected
              </span>
              <span className="tabular-nums font-semibold text-slate-950">
                {formatINR(
                  selectedReturnTotalPaise + (manualCnPaise ?? 0),
                )}
              </span>
            </div>
            {returnError && (
              <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {returnError}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={isReturning}
                onClick={() => setReturnSupplier(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={
                  isReturning ||
                  isLoadingReturnItems ||
                  !returnTargetBill ||
                  manualCnPaise === null ||
                  (selectedReturnItemIds.length === 0 && manualCnPaise <= 0) ||
                  selectedReturnTotalPaise + (manualCnPaise ?? 0) >
                    (returnTargetBill?.balancePaise ?? 0)
                }
                className="bg-slate-950 text-white hover:bg-slate-800"
              >
                {isReturning ? "Recording…" : "Confirm return / credit note"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
