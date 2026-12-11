"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { formatINR, rupeesToPaise } from "@/lib/money";

type PaymentMode = "CASH" | "UPI" | "BANK";
type LedgerType = "DEBIT" | "CREDIT";

interface CustomerLedgerEntry {
  id: string;
  type: LedgerType;
  amountPaise: number;
  paymentMode: PaymentMode | null;
  note: string | null;
  createdAt: string;
  invoice: { invoiceNumber: string; totalPaise: number } | null;
}

interface KhataCustomer {
  id: string;
  name: string;
  phone: string;
  villageOrArea: string | null;
  duePaise: number;
  ledgerEntries: CustomerLedgerEntry[];
}

interface KhataData {
  totalReceivablePaise: number;
  totalCollectionsTodayPaise: number;
  collectionsTodayPaise: Record<PaymentMode, number>;
  customers: KhataCustomer[];
}

const PAYMENT_MODES: Array<{ value: PaymentMode; label: string }> = [
  { value: "CASH", label: "Cash / నగదు" },
  { value: "UPI", label: "UPI / యూపీఐ" },
  { value: "BANK", label: "Bank / బ్యాంక్" },
];

async function fetchKhataData(): Promise<KhataData> {
  const response = await fetch("/api/khata", { cache: "no-store" });
  const data = (await response.json()) as KhataData & { error?: string };
  if (!response.ok || !Array.isArray(data.customers)) {
    throw new Error(data.error ?? "Could not load customer accounts.");
  }

  return data;
}

function rupeesInput(paise: number): string {
  const whole = Math.floor(paise / 100);
  const remainder = paise % 100;
  return remainder === 0
    ? String(whole)
    : `${whole}.${String(remainder).padStart(2, "0")}`;
}

function formatLedgerDate(date: string): string {
  return new Date(date).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function whatsappPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) {
    return `91${digits}`;
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    return `91${digits.slice(1)}`;
  }
  return digits;
}

export default function KhataPage() {
  const [khata, setKhata] = useState<KhataData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [amountRupees, setAmountRupees] = useState("");
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("CASH");
  const [note, setNote] = useState("");
  const [paymentError, setPaymentError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [customerFormOpen, setCustomerFormOpen] = useState(false);
  const [customerFormMode, setCustomerFormMode] = useState<"create" | "edit">("create");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerArea, setCustomerArea] = useState("");
  const [openingDueRupees, setOpeningDueRupees] = useState("");
  const [customerFormError, setCustomerFormError] = useState("");
  const [isSavingCustomer, setIsSavingCustomer] = useState(false);

  const refreshKhata = useCallback(async () => {
    try {
      setKhata(await fetchKhataData());
      setLoadError("");
    } catch (error) {
      setLoadError(
        error instanceof Error ? error.message : "Could not load customer accounts.",
      );
    }
  }, []);

  useEffect(() => {
    let active = true;

    fetchKhataData()
      .then((data) => {
        if (active) {
          setKhata(data);
          setLoadError("");
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setLoadError(
            error instanceof Error
              ? error.message
              : "Could not load customer accounts.",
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

  const selectedCustomer = khata?.customers.find(
    (customer) => customer.id === selectedCustomerId,
  );
  const filteredCustomers = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!khata || !query) {
      return khata?.customers ?? [];
    }

    return khata.customers.filter((customer) =>
      [
        customer.name,
        customer.phone,
        customer.villageOrArea ?? "",
      ].some((value) => value.toLowerCase().includes(query)),
    );
  }, [khata, search]);

  const reminderMessage = selectedCustomer
    ? selectedCustomer.duePaise > 0
      ? `Namaste ${selectedCustomer.name}, this is a gentle reminder from Saree Shop. Your current Khata balance is ${formatINR(selectedCustomer.duePaise)}. Please pay whenever convenient. Thank you. / నమస్కారం, మీ ఖాతా బాకీ ${formatINR(selectedCustomer.duePaise)}. మీకు వీలైనప్పుడు చెల్లించండి. ధన్యవాదాలు.`
      : `Namaste ${selectedCustomer.name}, we have received your payment. Your current Khata balance is ${formatINR(selectedCustomer.duePaise)}. Thank you for shopping with us. / నమస్కారం, మీ చెల్లింపు అందింది. ధన్యవాదాలు.`
    : "";
  const whatsappHref = selectedCustomer
    ? `https://wa.me/${whatsappPhone(selectedCustomer.phone)}?text=${encodeURIComponent(reminderMessage)}`
    : "#";

  function openPaymentSheet() {
    if (!selectedCustomer || selectedCustomer.duePaise <= 0) {
      return;
    }
    setAmountRupees("");
    setPaymentMode("CASH");
    setNote("");
    setPaymentError("");
    setPaymentOpen(true);
  }

  function openNewCustomerForm() {
    setCustomerFormMode("create");
    setCustomerName("");
    setCustomerPhone("");
    setCustomerArea("");
    setOpeningDueRupees("");
    setCustomerFormError("");
    setCustomerFormOpen(true);
  }

  function openEditCustomerForm() {
    if (!selectedCustomer) {
      return;
    }

    setCustomerFormMode("edit");
    setCustomerName(selectedCustomer.name);
    setCustomerPhone(selectedCustomer.phone);
    setCustomerArea(selectedCustomer.villageOrArea ?? "");
    setOpeningDueRupees("");
    setCustomerFormError("");
    setCustomerFormOpen(true);
  }

  async function saveCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCustomerFormError("");

    const name = customerName.trim();
    const phone = customerPhone.trim();
    if (!name || !phone) {
      setCustomerFormError("Name and phone are required.");
      return;
    }

    let openingDuePaise = 0;
    if (customerFormMode === "create" && openingDueRupees.trim()) {
      try {
        openingDuePaise = rupeesToPaise(openingDueRupees);
      } catch (error) {
        setCustomerFormError(
          error instanceof Error ? error.message : "Enter a valid opening balance.",
        );
        return;
      }

      if (!Number.isSafeInteger(openingDuePaise) || openingDuePaise < 0) {
        setCustomerFormError("Opening balance must be a non-negative amount.");
        return;
      }
    }

    setIsSavingCustomer(true);
    try {
      const isEditing = customerFormMode === "edit";
      const response = await fetch(
        isEditing ? `/api/customers/${selectedCustomerId}` : "/api/customers",
        {
          method: isEditing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            phone,
            villageOrArea: customerArea.trim() || null,
            ...(isEditing ? {} : { openingDuePaise }),
          }),
        },
      );
      const result = (await response.json()) as {
        customer?: { id: string };
        error?: string;
      };

      if (!response.ok || !result.customer) {
        throw new Error(result.error ?? "Could not save this customer.");
      }

      setCustomerFormOpen(false);
      setSelectedCustomerId(result.customer.id);
      setSuccessMessage(
        isEditing ? "Customer details updated." : "Customer added successfully.",
      );
      await refreshKhata();
    } catch (error) {
      setCustomerFormError(
        error instanceof Error ? error.message : "Could not save this customer.",
      );
    } finally {
      setIsSavingCustomer(false);
    }
  }

  function setFullBalance() {
    if (selectedCustomer) {
      setAmountRupees(rupeesInput(selectedCustomer.duePaise));
    }
  }

  async function recordPayment() {
    if (!selectedCustomer) {
      return;
    }

    let amountPaise: number;
    try {
      amountPaise = rupeesToPaise(amountRupees);
    } catch (error) {
      if (error instanceof RangeError) {
        setPaymentError("Enter a valid payment amount / సరైన మొత్తం నమోదు చేయండి");
        return;
      }
      throw error;
    }

    if (
      !Number.isSafeInteger(amountPaise) ||
      amountPaise < 1 ||
      amountPaise > selectedCustomer.duePaise
    ) {
      setPaymentError("Amount must be positive and no more than the due balance.");
      return;
    }

    setIsSaving(true);
    setPaymentError("");
    try {
      const response = await fetch("/api/khata/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerId: selectedCustomer.id,
          amountPaise,
          paymentMode,
          note: note.trim() || null,
        }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(data.error ?? "Could not record payment.");
      }

      setPaymentOpen(false);
      setSuccessMessage(`Payment recorded for ${selectedCustomer.name}.`);
      await refreshKhata();
    } catch (error) {
      setPaymentError(
        error instanceof Error ? error.message : "Could not record payment.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <main className="min-h-dvh bg-slate-50 pb-28 text-slate-900">
      <header className="border-b border-slate-200 bg-white px-4 py-4 sm:px-6">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.16em] text-slate-500">
              Saree Shop
            </p>
            <h1 className="text-xl font-semibold tracking-tight">
              Customer Khata / కస్టమర్ ఖాతా
            </h1>
          </div>
          <Link
            href="/scan"
            className="min-h-11 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white"
          >
            POS / అమ్మకాలు
          </Link>
        </div>
      </header>

      <div className="mx-auto max-w-6xl space-y-5 px-4 py-5 sm:px-6">
        <section className="grid gap-4 sm:grid-cols-2">
          <article className="rounded-3xl bg-slate-900 p-5 text-white shadow-sm sm:p-6">
            <p className="text-sm font-medium text-slate-300">
              Total Market Receivable / మొత్తం ఖాతా బాకీ
            </p>
            <p className="tabular-nums mt-3 text-3xl font-semibold sm:text-4xl">
              {khata ? formatINR(khata.totalReceivablePaise) : "—"}
            </p>
            <p className="mt-2 text-xs text-slate-400">
              Live balance across all customer ledgers
            </p>
          </article>
          <article className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <p className="text-sm font-medium text-slate-500">
              Collected Today / ఈరోజు వసూళ్లు
            </p>
            <p className="tabular-nums mt-3 text-3xl font-semibold text-slate-900 sm:text-4xl">
              {khata ? formatINR(khata.totalCollectionsTodayPaise) : "—"}
            </p>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
              {PAYMENT_MODES.map(({ value, label }) => (
                <span key={value}>
                  {label.split(" / ")[0]}{" "}
                  <span className="tabular-nums font-semibold text-slate-700">
                    {khata
                      ? formatINR(khata.collectionsTodayPaise[value])
                      : "—"}
                  </span>
                </span>
              ))}
            </div>
          </article>
        </section>

        {loadError && (
          <div className="flex items-center justify-between gap-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            <p role="alert">{loadError}</p>
            <button
              type="button"
              onClick={() => void refreshKhata()}
              className="shrink-0 font-semibold underline"
            >
              Retry
            </button>
          </div>
        )}
        {successMessage && (
          <p role="status" className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {successMessage}
          </p>
        )}

        <div className="grid gap-5 md:grid-cols-[minmax(18rem,0.8fr)_minmax(0,1.2fr)]">
          <section
            className={`overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-sm ${
              selectedCustomer ? "hidden md:block" : "block"
            }`}
          >
            <div className="border-b border-slate-100 p-4 sm:p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-semibold">Customers / కస్టమర్లు</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    Search name, area or phone
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                    {khata?.customers.length ?? 0}
                  </span>
                  <button
                    type="button"
                    onClick={openNewCustomerForm}
                    className="min-h-10 rounded-xl bg-slate-900 px-3 text-xs font-semibold text-white"
                  >
                    + New Customer / కొత్త కస్టమర్
                  </button>
                </div>
              </div>
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search customers / వెతకండి"
                aria-label="Search customers"
                className="mt-4 min-h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm outline-none focus:border-slate-400 focus:bg-white"
              />
            </div>
            <div className="max-h-[65dvh] divide-y divide-slate-100 overflow-y-auto">
              {isLoading && !khata ? (
                <p className="p-5 text-sm text-slate-500">Loading accounts…</p>
              ) : filteredCustomers.length === 0 ? (
                <p className="p-5 text-sm text-slate-500">
                  No customers found / కస్టమర్లు దొరకలేదు
                </p>
              ) : (
                filteredCustomers.map((customer) => (
                  <button
                    type="button"
                    key={customer.id}
                    onClick={() => {
                      setSelectedCustomerId(customer.id);
                      setSuccessMessage("");
                    }}
                    className={`flex min-h-[4.5rem] w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-50 ${
                      customer.id === selectedCustomerId ? "bg-slate-50" : ""
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-slate-800">
                        {customer.name}
                        {customer.villageOrArea
                          ? ` — ${customer.villageOrArea}`
                          : ""}
                      </span>
                      <span className="mt-1 block text-xs text-slate-500">
                        {customer.phone}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-[10px] uppercase tracking-wide text-slate-400">
                        Due
                      </span>
                      <span className="tabular-nums text-sm font-semibold text-slate-900">
                        {formatINR(customer.duePaise)}
                      </span>
                    </span>
                  </button>
                ))
              )}
            </div>
          </section>

          <section
            className={`min-h-[24rem] rounded-3xl border border-slate-200 bg-white shadow-sm ${
              selectedCustomer ? "block" : "hidden md:block"
            }`}
          >
            {selectedCustomer ? (
              <>
                <div className="border-b border-slate-100 p-4 sm:p-5">
                  <button
                    type="button"
                    onClick={() => setSelectedCustomerId("")}
                    className="mb-3 text-sm font-medium text-slate-500 md:hidden"
                  >
                    ← Customers / కస్టమర్లు
                  </button>
                  <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                    <div className="min-w-0">
                      <h2 className="truncate text-xl font-semibold">
                        {selectedCustomer.name}
                      </h2>
                      <p className="mt-1 text-sm text-slate-500">
                        {selectedCustomer.phone}
                        {selectedCustomer.villageOrArea
                          ? ` · ${selectedCustomer.villageOrArea}`
                          : ""}
                      </p>
                    </div>
                    <div className="sm:text-right">
                      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                        Current due / బాకీ
                      </p>
                      <p className="tabular-nums mt-1 text-2xl font-semibold">
                        {formatINR(selectedCustomer.duePaise)}
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                    <button
                      type="button"
                      disabled={selectedCustomer.duePaise <= 0}
                      onClick={openPaymentSheet}
                      className="min-h-12 flex-1 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Record Payment / జమ చేయండి
                    </button>
                    <button
                      type="button"
                      onClick={openNewCustomerForm}
                      className="min-h-12 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700"
                    >
                      + New Customer
                    </button>
                    <button
                      type="button"
                      onClick={openEditCustomerForm}
                      className="min-h-12 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700"
                    >
                      Edit
                    </button>
                    <a
                      href={whatsappHref}
                      target="_blank"
                      rel="noreferrer"
                      className="flex min-h-12 flex-1 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 px-4 text-center text-sm font-semibold text-emerald-800"
                    >
                      WhatsApp Reminder / Receipt
                    </a>
                  </div>
                </div>

                <div className="p-4 sm:p-5">
                  <h3 className="font-semibold">Passbook / ఖాతా వివరాలు</h3>
                  <div className="mt-4 space-y-3">
                    {selectedCustomer.ledgerEntries.length === 0 ? (
                      <p className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-500">
                        No ledger entries yet / లావాదేవీలు లేవు
                      </p>
                    ) : (
                      selectedCustomer.ledgerEntries.map((entry) => {
                        const isDebit = entry.type === "DEBIT";
                        return (
                          <article
                            key={entry.id}
                            className={`flex items-start justify-between gap-4 rounded-2xl border p-4 ${
                              isDebit
                                ? "border-red-100 bg-red-50/60"
                                : "border-emerald-100 bg-emerald-50/60"
                            }`}
                          >
                            <div className="min-w-0">
                              <p
                                className={`text-sm font-semibold ${
                                  isDebit ? "text-red-800" : "text-emerald-800"
                                }`}
                              >
                                {isDebit ? "Sale / Debit" : "Payment / Credit"}
                                {entry.paymentMode
                                  ? ` · ${entry.paymentMode}`
                                  : ""}
                              </p>
                              <p className="mt-1 text-xs text-slate-600">
                                {entry.invoice?.invoiceNumber ??
                                  entry.note ??
                                  "Khata transaction"}
                              </p>
                              <p className="mt-1 text-xs text-slate-500">
                                {formatLedgerDate(entry.createdAt)}
                              </p>
                              {entry.note &&
                                entry.invoice?.invoiceNumber !== entry.note && (
                                  <p className="mt-1 text-xs text-slate-500">
                                    {entry.note}
                                  </p>
                                )}
                            </div>
                            <span
                              className={`tabular-nums shrink-0 text-base font-semibold ${
                                isDebit ? "text-red-800" : "text-emerald-800"
                              }`}
                            >
                              {isDebit ? "+" : "−"}
                              {formatINR(entry.amountPaise)}
                            </span>
                          </article>
                        );
                      })
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className="flex min-h-[24rem] flex-col items-center justify-center px-6 text-center">
                <div className="grid size-12 place-items-center rounded-2xl bg-slate-100 text-lg text-slate-500">
                  ₹
                </div>
                <h2 className="mt-4 font-semibold">Customer passbook</h2>
                <p className="mt-1 max-w-xs text-sm text-slate-500">
                  Select a customer to view their balance and ledger history.
                </p>
              </div>
            )}
          </section>
        </div>
      </div>

      {paymentOpen && selectedCustomer && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 backdrop-blur-sm transition-opacity sm:items-center sm:p-4">
          <button
            type="button"
            aria-label="Close payment sheet"
            onClick={() => setPaymentOpen(false)}
            className="absolute inset-0 cursor-default"
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="payment-title"
            className="relative mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white px-5 pt-5 pb-28 shadow-2xl sm:rounded-2xl sm:p-6 sm:pb-6"
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-slate-200 sm:hidden" />
            <h2 id="payment-title" className="text-xl font-semibold">
              Record Payment / జమ చేయండి
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {selectedCustomer.name} · Due{" "}
              <span className="tabular-nums font-semibold text-slate-700">
                {formatINR(selectedCustomer.duePaise)}
              </span>
            </p>

            <label className="mt-5 block">
              <span className="mb-1 block text-sm font-medium text-slate-700">
                Amount (₹) / మొత్తం
              </span>
              <div className="flex gap-2">
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={amountRupees}
                  onChange={(event) => setAmountRupees(event.target.value)}
                  className="tabular-nums min-h-14 min-w-0 flex-1 rounded-xl border border-slate-200 px-4 text-xl font-semibold outline-none focus:border-slate-400"
                  placeholder="0"
                />
                <button
                  type="button"
                  onClick={setFullBalance}
                  className="min-h-14 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-700"
                >
                  Full Balance
                </button>
              </div>
            </label>

            <fieldset className="mt-4">
              <legend className="mb-2 text-sm font-medium text-slate-700">
                Payment mode / చెల్లింపు విధానం
              </legend>
              <div className="grid grid-cols-3 gap-2">
                {PAYMENT_MODES.map((mode) => (
                  <button
                    type="button"
                    key={mode.value}
                    aria-pressed={paymentMode === mode.value}
                    onClick={() => setPaymentMode(mode.value)}
                    className={`min-h-12 rounded-xl border px-2 text-xs font-semibold ${
                      paymentMode === mode.value
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 text-slate-700"
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </fieldset>

            <label className="mt-4 block">
              <span className="mb-1 block text-sm font-medium text-slate-700">
                Note (optional) / గమనిక
              </span>
              <input
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={500}
                className="min-h-12 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
                placeholder="Reference or short note"
              />
            </label>

            {paymentError && (
              <p role="alert" className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">
                {paymentError}
              </p>
            )}
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void recordPayment()}
              className="mt-5 min-h-14 w-full rounded-2xl bg-slate-900 text-base font-semibold text-white disabled:opacity-50"
            >
              {isSaving ? "Saving… / సేవ్ అవుతోంది" : "Confirm Payment / చెల్లింపు నిర్ధారించండి"}
            </button>
          </section>
        </div>
      )}

      {customerFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm transition-opacity">
          <button
            type="button"
            aria-label="Close customer form"
            onClick={() => !isSavingCustomer && setCustomerFormOpen(false)}
            className="absolute inset-0 cursor-default"
          />
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="customer-form-title"
            onSubmit={(event) => void saveCustomer(event)}
            className="relative mx-auto max-h-[82dvh] w-[calc(100vw-2rem)] max-w-lg space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:w-full sm:p-6"
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-slate-200 sm:hidden" />
            <div>
              <h2 id="customer-form-title" className="text-xl font-semibold">
                {customerFormMode === "edit"
                  ? "Edit Customer / వివరాలు మార్చండి"
                  : "New Customer / కొత్త కస్టమర్"}
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Keep customer contact details and Khata balance together.
              </p>
            </div>

            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Name
              <input
                required
                maxLength={120}
                autoFocus
                value={customerName}
                onChange={(event) => setCustomerName(event.target.value)}
                className="min-h-12 w-full rounded-xl border border-slate-200 px-3 outline-none focus:border-slate-400"
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Phone
              <input
                required
                maxLength={40}
                value={customerPhone}
                onChange={(event) => setCustomerPhone(event.target.value)}
                inputMode="tel"
                className="min-h-12 w-full rounded-xl border border-slate-200 px-3 outline-none focus:border-slate-400"
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium text-slate-700">
              Village / Area
              <input
                maxLength={160}
                value={customerArea}
                onChange={(event) => setCustomerArea(event.target.value)}
                className="min-h-12 w-full rounded-xl border border-slate-200 px-3 outline-none focus:border-slate-400"
              />
            </label>
            {customerFormMode === "create" && (
              <label className="block space-y-1.5 text-sm font-medium text-slate-700">
                Opening due (₹) · optional
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={openingDueRupees}
                  onChange={(event) => setOpeningDueRupees(event.target.value)}
                  className="tabular-nums min-h-12 w-full rounded-xl border border-slate-200 px-3 outline-none focus:border-slate-400"
                  placeholder="0"
                />
              </label>
            )}

            {customerFormError && (
              <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">
                {customerFormError}
              </p>
            )}
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                disabled={isSavingCustomer}
                onClick={() => setCustomerFormOpen(false)}
                className="min-h-12 flex-1 rounded-xl border border-slate-200 font-semibold text-slate-700 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSavingCustomer}
                className="min-h-12 flex-1 rounded-xl bg-slate-900 font-semibold text-white disabled:opacity-50"
              >
                {isSavingCustomer ? "Saving…" : "Save Customer"}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
