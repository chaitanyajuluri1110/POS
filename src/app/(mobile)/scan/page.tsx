"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { QrScanner } from "@/components/QrScanner";
import { InvoiceReceiptModal } from "@/components/InvoiceReceiptModal";
import {
  cacheInStockSarees,
  findSareeByInternalCode,
  findSareesByQrCode,
  listPendingCheckouts,
  localDb,
  queuePendingCheckout,
  removePendingCheckout,
  type CachedSareeItem,
  type CheckoutPayload,
  type SareeItemSyncRecord,
} from "@/lib/local-db";
import { evaluateBargainPrice } from "@/lib/margin-status";
import { formatINR, rupeesToPaise } from "@/lib/money";

const POSTGRES_INTEGER_MAX = 2_147_483_647;
const POSTGRES_INTEGER_MAX_BIGINT = BigInt(POSTGRES_INTEGER_MAX);

interface InventorySaree extends CachedSareeItem {
  isOldStock: boolean;
}

interface CartLine {
  key: string;
  sareeItemId: string | null;
  manualLabel: string | null;
  description: string;
  askingPaise: number;
  minFloorPaise: number | null;
  isOldStock: boolean;
  finalPriceRupees: string;
}

interface CustomerOption {
  id: string;
  name: string;
  phone: string;
  villageOrArea: string | null;
}

interface CheckoutInvoice {
  id: string;
  invoiceNumber: string;
  totalPaise: number;
  paidCashPaise: number;
  paidUpiPaise: number;
  paidBankPaise: number;
  creditPaise: number;
  createdAt: string;
  replayed: boolean;
}

type ManualCategory = "Pattu" | "Cotton" | "Fancy" | "Dress/Kurti";
type CustomerMode = "existing" | "new";

function parseRupeesInput(value: string): number | null {
  if (!value.trim()) {
    return null;
  }

  try {
    const paise = rupeesToPaise(value);
    return paise >= 0 ? paise : null;
  } catch (error) {
    if (error instanceof RangeError) {
      return null;
    }

    throw error;
  }
}

function paiseToRupeesInput(paise: number): string {
  const wholeRupees = Math.floor(paise / 100);
  const remainingPaise = paise % 100;
  return remainingPaise === 0
    ? String(wholeRupees)
    : `${wholeRupees}.${String(remainingPaise).padStart(2, "0")}`;
}

function markOldStock(items: CachedSareeItem[]): InventorySaree[] {
  const now = Date.now();
  const oneDayMs = 24 * 60 * 60 * 1000;

  return items.map((item) => ({
    ...item,
    isOldStock: Math.floor((now - item.createdAt.getTime()) / oneDayMs) > 120,
  }));
}

export default function MobileScanPage() {
  const [inventory, setInventory] = useState<InventorySaree[]>([]);
  const [syncStatus, setSyncStatus] = useState("Loading / లోడ్ అవుతోంది");
  const [isManualSyncing, setIsManualSyncing] = useState(false);
  const [inventoryError, setInventoryError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [activeCartKey, setActiveCartKey] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [matchingItems, setMatchingItems] = useState<InventorySaree[]>([]);
  const [showManualSheet, setShowManualSheet] = useState(false);
  const [manualCategory, setManualCategory] = useState<ManualCategory>("Pattu");
  const [manualPrice, setManualPrice] = useState("");
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [paidCashRupees, setPaidCashRupees] = useState("0");
  const [paidUpiRupees, setPaidUpiRupees] = useState("0");
  const [paidBankRupees, setPaidBankRupees] = useState("0");
  const [customerMode, setCustomerMode] = useState<CustomerMode>("existing");
  const [customerId, setCustomerId] = useState("");
  const [newCustomerName, setNewCustomerName] = useState("");
  const [newCustomerPhone, setNewCustomerPhone] = useState("");
  const [newCustomerArea, setNewCustomerArea] = useState("");
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [customersLoaded, setCustomersLoaded] = useState(false);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [customerLoadError, setCustomerLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [completedInvoice, setCompletedInvoice] =
    useState<CheckoutInvoice | null>(null);
  const [offlineSaved, setOfflineSaved] = useState(false);
  const [pendingCheckoutCount, setPendingCheckoutCount] = useState(0);
  const [pendingSyncError, setPendingSyncError] = useState("");
  const idempotencyKeyRef = useRef<string | null>(null);
  const flushingCheckoutsRef = useRef(false);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearch(search), 150);
    return () => window.clearTimeout(timeout);
  }, [search]);

  const flushPendingCheckouts = useCallback(async () => {
    if (flushingCheckoutsRef.current) {
      return;
    }

    flushingCheckoutsRef.current = true;
    let completedCount = 0;
    let syncRejected = false;
    try {
      const pending = await listPendingCheckouts();
      setPendingCheckoutCount(pending.length);
      if (!navigator.onLine || pending.length === 0) {
        return;
      }

      for (const checkout of pending) {
        let response: Response;
        try {
          response = await fetch("/api/checkout", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(checkout.payload),
          });
        } catch (error) {
          if (error instanceof TypeError) {
            break;
          }
          throw error;
        }

        const result = (await response.json()) as { error?: string };
        if (!response.ok) {
          syncRejected = true;
          setPendingSyncError(
            result.error ?? "A saved checkout needs attention before it can sync.",
          );
          break;
        }

        await removePendingCheckout(checkout.idempotencyKey);
        completedCount += 1;
        setPendingCheckoutCount((count) => Math.max(0, count - 1));
      }

      if (completedCount > 0) {
        const response = await fetch("/api/sync", { cache: "no-store" });
        if (!response.ok) {
          throw new Error("Checkout synced, but inventory refresh failed.");
        }
        const records = (await response.json()) as SareeItemSyncRecord[];
        await cacheInStockSarees(records);
        setInventory(markOldStock(await localDb.sareeItems.toArray()));
      }

      if (completedCount > 0 && !syncRejected) {
        setPendingSyncError("");
      }
    } catch (error) {
      setPendingSyncError(
        error instanceof Error ? error.message : "Could not sync saved checkouts.",
      );
    } finally {
      try {
        setPendingCheckoutCount(await localDb.pendingCheckouts.count());
      } catch (error) {
        setPendingSyncError(
          error instanceof Error ? error.message : "Could not read the offline checkout queue.",
        );
      } finally {
        flushingCheckoutsRef.current = false;
      }
    }
  }, []);

  async function handleManualSync() {
    if (isManualSyncing) return;

    setIsManualSyncing(true);
    setSyncStatus("Syncing...");
    setInventoryError(null);
    let syncFailure: unknown = null;
    try {
      const response = await fetch("/api/sync", { cache: "no-store" });
      if (!response.ok) {
        throw new Error("Inventory sync request failed.");
      }

      const records = (await response.json()) as SareeItemSyncRecord[];
      await cacheInStockSarees(records);
    } catch (error) {
      syncFailure = error;
    }

    await flushPendingCheckouts();
    try {
      const refreshedItems = await localDb.sareeItems.toArray();
      setInventory(markOldStock(refreshedItems));
      if (syncFailure) {
        throw syncFailure;
      }
      setSyncStatus(`Synced • ${refreshedItems.length} Sarees`);
      setInventoryError(null);
    } catch (error) {
      let cachedCount = inventory.length;
      try {
        const cachedItems = await localDb.sareeItems.toArray();
        cachedCount = cachedItems.length;
        setInventory(markOldStock(cachedItems));
      } catch (cacheError) {
        console.error("Could not read the offline saree cache.", cacheError);
      }
      setSyncStatus(
        cachedCount > 0
          ? `Offline • ${cachedCount} Sarees`
          : "Sync unavailable / సింక్ అందుబాటులో లేదు",
      );
      setInventoryError(
        error instanceof Error ? error.message : "Could not sync inventory.",
      );
    } finally {
      setIsManualSyncing(false);
    }
  }

  useEffect(() => {
    let active = true;

    async function hydrateInventory() {
      let cachedItems: CachedSareeItem[] = [];

      try {
        cachedItems = await localDb.sareeItems.toArray();
        if (active) {
          setInventory(markOldStock(cachedItems));
          if (cachedItems.length > 0) {
            setSyncStatus(`Offline cache • ${cachedItems.length} sarees`);
          }
        }
      } catch (error) {
        console.error("Could not read the offline saree cache.", error);
        if (active) {
          setInventoryError("Offline inventory is unavailable / ఆఫ్‌లైన్ స్టాక్ లేదు");
        }
      }

      try {
        const response = await fetch("/api/sync", { cache: "no-store" });
        if (!response.ok) {
          throw new Error("Inventory sync request failed.");
        }

        const records = (await response.json()) as SareeItemSyncRecord[];
        await cacheInStockSarees(records);
        const refreshedItems = await localDb.sareeItems.toArray();
        if (active) {
          setInventory(markOldStock(refreshedItems));
          setInventoryError(null);
          setSyncStatus(`Synced • ${refreshedItems.length} Sarees`);
        }
      } catch (error) {
        console.error("Could not sync in-stock sarees.", error);
        if (active) {
          setSyncStatus(
            cachedItems.length > 0
              ? `Offline • ${cachedItems.length} Sarees`
              : "Sync unavailable / సింక్ అందుబాటులో లేదు",
          );
        }
      }
    }

    void hydrateInventory();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      void flushPendingCheckouts();
    };

    const timer = window.setTimeout(() => {
      void flushPendingCheckouts();
    }, 0);
    window.addEventListener("online", handleOnline);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", handleOnline);
    };
  }, [flushPendingCheckouts]);

  const cartTotalBigInt = useMemo(
    () =>
      cart.reduce((total, item) => {
        const amount = parseRupeesInput(item.finalPriceRupees);
        return total + BigInt(amount ?? 0);
      }, BigInt(0)),
    [cart],
  );
  const cartTotalValid =
    cart.every((item) => {
      const amount = parseRupeesInput(item.finalPriceRupees);
      return amount !== null && amount > 0;
    }) &&
    cartTotalBigInt > BigInt(0) &&
    cartTotalBigInt <= POSTGRES_INTEGER_MAX_BIGINT;
  const cartTotalPaise = cartTotalValid ? Number(cartTotalBigInt) : null;
  const cashPaise = parseRupeesInput(paidCashRupees);
  const upiPaise = parseRupeesInput(paidUpiRupees);
  const bankPaise = parseRupeesInput(paidBankRupees);
  const paymentInputsValid =
    cashPaise !== null && upiPaise !== null && bankPaise !== null;
  const paidTotalBigInt =
    BigInt(cashPaise ?? 0) + BigInt(upiPaise ?? 0) + BigInt(bankPaise ?? 0);
  const paymentExceedsTotal =
    cartTotalPaise !== null && paidTotalBigInt > BigInt(cartTotalPaise);
  const creditPaise =
    cartTotalPaise !== null && paymentInputsValid && !paymentExceedsTotal
      ? cartTotalPaise - Number(paidTotalBigInt)
      : null;
  const activeCartItem =
    cart.find((item) => item.key === activeCartKey) ?? cart[cart.length - 1] ?? null;
  const activePricePaise = activeCartItem
    ? parseRupeesInput(activeCartItem.finalPriceRupees)
    : null;
  const activeBargainStatus =
    activePricePaise !== null && activeCartItem?.minFloorPaise !== null &&
    activeCartItem?.minFloorPaise !== undefined
      ? evaluateBargainPrice(activePricePaise, activeCartItem.minFloorPaise)
      : null;
  const glowShadows = {
    GREEN:
      "inset 0 0 28px 6px rgba(16, 185, 129, 0.55), inset 0 0 6px 2px rgba(52, 211, 153, 0.8)",
    YELLOW:
      "inset 0 0 28px 6px rgba(245, 158, 11, 0.6), inset 0 0 6px 2px rgba(251, 191, 36, 0.85)",
    RED:
      "inset 0 0 32px 8px rgba(239, 68, 68, 0.65), inset 0 0 8px 2px rgba(248, 113, 113, 0.9)",
  } as const;

  const searchResults = useMemo(() => {
    const query = debouncedSearch.trim().toLowerCase();
    if (!query) {
      return [];
    }

    return inventory
      .filter((item) => {
        const quoteRupees = paiseToRupeesInput(item.askingPaise);
        return [
          item.vendorQrCode ?? "",
          item.internalCode,
          item.description,
          formatINR(item.askingPaise),
          quoteRupees,
        ].some((value) => value.toLowerCase().includes(query));
      })
      .slice(0, 8);
  }, [inventory, debouncedSearch]);

  function addSareeToCart(item: InventorySaree) {
    if (cart.some((line) => line.sareeItemId === item.id)) {
      setMessage("This saree is already in the cart / ఈ చీర కార్ట్‌లో ఉంది");
      setMatchingItems([]);
      return;
    }

    setCart((current) => [
      ...current,
      {
        key: item.id,
        sareeItemId: item.id,
        manualLabel: null,
        description: item.description,
        askingPaise: item.askingPaise,
        minFloorPaise: item.minFloorPaise,
        isOldStock: item.isOldStock,
        finalPriceRupees: paiseToRupeesInput(item.askingPaise),
      },
    ]);
    setActiveCartKey(item.id);
    setMessage(`${item.description} added / చేర్చబడింది`);
    setMatchingItems([]);
    setSearch("");
  }

  async function handleScan(decodedText: string) {
    setMessage(null);

    try {
      const normalizedCode = decodedText.trim().toUpperCase();
      const scannedItems = await findSareesByQrCode(normalizedCode);
      const availableMatches = markOldStock(
        scannedItems.filter(
          (item) => !cart.some((line) => line.sareeItemId === item.id),
        ),
      );

      if (availableMatches.length > 1) {
        setMatchingItems(availableMatches);
        return;
      }
      if (availableMatches.length === 1) {
        addSareeToCart(availableMatches[0]);
        return;
      }

      const internalMatch = await findSareeByInternalCode(normalizedCode);
      if (
        internalMatch &&
        !cart.some((line) => line.sareeItemId === internalMatch.id)
      ) {
        addSareeToCart(markOldStock([internalMatch])[0]);
        return;
      }

      setMessage("No in-stock saree found / స్టాక్‌లో చీర దొరకలేదు");
    } catch (error) {
      console.error("Could not look up the scanned tag.", error);
      setMessage("Could not read the offline inventory / ఆఫ్‌లైన్ స్టాక్ చదవలేకపోయాం");
    }
  }

  function updateFinalPrice(key: string, value: string) {
    setActiveCartKey(key);
    setCart((current) =>
      current.map((item) =>
        item.key === key ? { ...item, finalPriceRupees: value } : item,
      ),
    );
  }

  function addManualSale() {
    const price = parseRupeesInput(manualPrice);
    if (price === null || price < 1) {
      setMessage("Enter a valid price / సరైన ధర నమోదు చేయండి");
      return;
    }

    const manualLabel = `Unlabeled ${manualCategory} Saree`;
    const key = `manual-${crypto.randomUUID()}`;
    setCart((current) => [
      ...current,
      {
        key,
        sareeItemId: null,
        manualLabel,
        description: `${manualCategory} / చీర`,
        askingPaise: price,
        minFloorPaise: null,
        isOldStock: false,
        finalPriceRupees: manualPrice,
      },
    ]);
    setActiveCartKey(key);
    setShowManualSheet(false);
    setManualPrice("");
    setMessage("No-sticker saree added / స్టిక్కర్ లేని చీర చేర్చబడింది");
  }

  function openManualSheet() {
    setMessage(null);
    setShowManualSheet(true);
  }

  async function loadCustomers() {
    if (customersLoaded || loadingCustomers) {
      return;
    }

    setLoadingCustomers(true);
    setCustomerLoadError(null);
    try {
      const response = await fetch("/api/customers", { cache: "no-store" });
      const data = (await response.json()) as {
        customers?: CustomerOption[];
        error?: string;
      };

      if (!response.ok || !Array.isArray(data.customers)) {
        throw new Error(data.error ?? "Could not load customers.");
      }

      setCustomers(data.customers);
      setCustomersLoaded(true);
      if (data.customers.length === 0) {
        setCustomerMode("new");
      }
    } catch (error) {
      setCustomerLoadError(
        error instanceof Error ? error.message : "Could not load customers.",
      );
    } finally {
      setLoadingCustomers(false);
    }
  }

  async function openCheckout() {
    setCheckoutError(null);
    setCheckoutOpen(true);
    if (!customersLoaded && creditPaise !== null && creditPaise > 0) {
      await loadCustomers();
    }
  }

  async function submitCheckout() {
    setCheckoutError(null);

    if (!cartTotalValid || cartTotalPaise === null) {
      setCheckoutError("Check each final price and cart total / తుది ధరలను తనిఖీ చేయండి");
      return;
    }
    if (
      !paymentInputsValid ||
      paymentExceedsTotal ||
      cashPaise === null ||
      upiPaise === null ||
      bankPaise === null
    ) {
      setCheckoutError("Payment split must not exceed the total / చెల్లింపు మొత్తం బిల్లును మించకూడదు");
      return;
    }
    if (
      creditPaise !== null &&
      creditPaise > 0 &&
      customerMode === "existing" &&
      !customerId
    ) {
      setCheckoutError("Select a customer for Khata / ఖాతా కోసం కస్టమర్‌ను ఎంచుకోండి");
      return;
    }
    if (
      creditPaise !== null &&
      creditPaise > 0 &&
      customerMode === "new" &&
      (!newCustomerName.trim() || !newCustomerPhone.trim())
    ) {
      setCheckoutError("Enter customer name and phone / పేరు, ఫోన్ నమోదు చేయండి");
      return;
    }

    const checkoutItems: CheckoutPayload["items"] = [];
    for (const item of cart) {
      const soldPaise = parseRupeesInput(item.finalPriceRupees);
      if (soldPaise === null || soldPaise <= 0) {
        setCheckoutError("Check each final price / తుది ధరలను తనిఖీ చేయండి");
        return;
      }
      checkoutItems.push({
        sareeItemId: item.sareeItemId,
        manualLabel: item.manualLabel,
        soldPaise,
      });
    }

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = crypto.randomUUID();
    }

    const checkoutPayload: CheckoutPayload = {
      idempotencyKey: idempotencyKeyRef.current,
      items: checkoutItems,
      paidCashPaise: cashPaise,
      paidUpiPaise: upiPaise,
      paidBankPaise: bankPaise,
      ...(creditPaise !== null && creditPaise > 0
        ? customerMode === "existing"
          ? { customerId }
          : {
              newCustomer: {
                name: newCustomerName.trim(),
                phone: newCustomerPhone.trim(),
                villageOrArea: newCustomerArea.trim() || null,
              },
            }
        : {}),
    };

    setSubmitting(true);
    try {
      let response: Response;
      try {
        response = await fetch("/api/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(checkoutPayload),
        });
      } catch (error) {
        if (!(error instanceof TypeError)) {
          throw error;
        }

        await queuePendingCheckout(checkoutPayload);
        const reservedIds = new Set(
          checkoutPayload.items.flatMap((item) =>
            item.sareeItemId ? [item.sareeItemId] : [],
          ),
        );
        setInventory((current) =>
          current.filter((item) => !reservedIds.has(item.id)),
        );
        setPendingCheckoutCount(await localDb.pendingCheckouts.count());
        setOfflineSaved(true);
        setCart([]);
        setCheckoutOpen(false);
        idempotencyKeyRef.current = null;
        return;
      }

      const data = (await response.json()) as
        | CheckoutInvoice
        | { error?: string };

      if (!response.ok || !("invoiceNumber" in data)) {
        throw new Error(
          "error" in data && data.error
            ? data.error
            : "Checkout could not be completed.",
        );
      }

      setCompletedInvoice(data);
      setCart([]);
      setCheckoutOpen(false);
      idempotencyKeyRef.current = null;
    } catch (error) {
      setCheckoutError(
        error instanceof Error ? error.message : "Checkout could not be completed.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const selectedCustomer = customers.find((customer) => customer.id === customerId);
  if (completedInvoice) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-slate-50 px-5 py-10">
        <section className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-7 text-center shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-2xl text-emerald-700">
            ✓
          </div>
          <p className="mt-5 text-sm font-medium text-slate-500">
            Sale complete / అమ్మకం పూర్తయింది
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            {completedInvoice.invoiceNumber}
          </h1>
          <p className="mt-5 text-sm text-slate-500">Cart total / మొత్తం</p>
          <p className="tabular-nums mt-1 text-4xl font-semibold text-slate-900">
            {formatINR(completedInvoice.totalPaise)}
          </p>
          {completedInvoice.creditPaise > 0 && (
            <p className="mt-3 text-sm text-amber-700">
              Khata / ఖాతా:{" "}
              <span className="tabular-nums font-semibold">
                {formatINR(completedInvoice.creditPaise)}
              </span>
            </p>
          )}
          <div className="mt-7 flex justify-center">
            <InvoiceReceiptModal
              invoiceId={completedInvoice.id}
              triggerLabel="View PDF Bill / ప్రింట్ బిల్లు"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setCompletedInvoice(null);
              setPaidCashRupees("0");
              setPaidUpiRupees("0");
              setPaidBankRupees("0");
              setCustomerId("");
              setMessage(null);
            }}
            className="mt-3 min-h-12 w-full rounded-2xl border border-slate-200 px-5 text-sm font-semibold text-slate-700"
          >
            New sale / కొత్త అమ్మకం
          </button>
        </section>
      </main>
    );
  }

  if (offlineSaved) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-slate-50 px-5 py-10">
        <section className="w-full max-w-md rounded-3xl border border-amber-200 bg-white p-7 text-center shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-amber-100 text-2xl text-amber-700">
            ↻
          </div>
          <p className="mt-5 text-sm font-medium text-amber-800">
            Saved Offline — Will Auto-Sync
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
            Checkout is queued
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-600">
            The sale is saved on this device with its original idempotency key.
            Scanned sarees are reserved locally and will sync when this device is online.
          </p>
          <p className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">
            Pending checkouts:{" "}
            <span className="tabular-nums font-semibold text-slate-900">
              {pendingCheckoutCount}
            </span>
          </p>
          {pendingSyncError && (
            <p role="alert" className="mt-3 text-sm text-rose-700">
              {pendingSyncError}
            </p>
          )}
          <button
            type="button"
            onClick={() => void flushPendingCheckouts()}
            className="mt-5 min-h-12 w-full rounded-xl border border-slate-200 font-semibold text-slate-700"
          >
            Try sync now
          </button>
          <button
            type="button"
            onClick={() => {
              setOfflineSaved(false);
              setPaidCashRupees("0");
              setPaidUpiRupees("0");
              setPaidBankRupees("0");
              setCustomerId("");
              setMessage(null);
            }}
            className="mt-3 min-h-12 w-full rounded-xl bg-slate-900 font-semibold text-white"
          >
            New sale / కొత్త అమ్మకం
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-dvh bg-slate-50 pb-28 text-slate-900">
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-40 transition-all duration-300 ${
          activeBargainStatus ? "opacity-100" : "opacity-0"
        }`}
        style={{
          boxShadow: activeBargainStatus
            ? glowShadows[activeBargainStatus.zone]
            : "none",
        }}
      />
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.16em] text-slate-500">
              Saree Shop
            </p>
            <h1 className="text-lg font-semibold">POS / బిల్లింగ్</h1>
          </div>
          <div className="flex min-w-0 flex-col items-end gap-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleManualSync()}
                disabled={isManualSyncing}
                aria-busy={isManualSyncing}
                title="Tap to sync inventory and pending sales"
                className="max-w-[13rem] truncate rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-100 disabled:cursor-wait disabled:opacity-70"
              >
                {isManualSyncing ? "Syncing..." : syncStatus}
              </button>
              <Link
                href="/"
                className="inline-flex min-h-10 shrink-0 items-center rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-600 transition hover:bg-slate-50 hover:text-slate-950"
              >
                Admin
              </Link>
            </div>
            {pendingCheckoutCount > 0 && (
              <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-semibold text-amber-800">
                {pendingCheckoutCount} pending sync
              </span>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-xl space-y-4 px-4 py-4">
        {pendingSyncError && (
          <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            Saved checkout needs attention: {pendingSyncError}
          </p>
        )}
        <section id="scanner" aria-label="Saree scanner">
          <QrScanner onScan={handleScan} />
        </section>

        <section id="inventory" className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold">Find saree / చీర వెతకండి</h2>
              <p className="mt-1 text-xs text-slate-500">
                Tag, code, description or quote price
              </p>
            </div>
            <button
              type="button"
              onClick={openManualSheet}
              className="min-h-12 shrink-0 rounded-xl bg-slate-900 px-3 text-xs font-semibold text-white"
            >
              No Sticker
              <span className="block text-[11px] font-medium text-slate-300">
                స్టిక్కర్ లేదు
              </span>
            </button>
          </div>
          <label htmlFor="saree-search" className="sr-only">
            Search sarees / చీరలు వెతకండి
          </label>
          <input
            id="saree-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search QR, code, style, quote… / వెతకండి"
            className="mt-4 min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50 px-4 text-base outline-none transition placeholder:text-sm placeholder:text-slate-400 focus:border-slate-400 focus:bg-white"
          />

          {search && (
            <div className="mt-2 divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-100">
              {search.trim().toLowerCase() !==
              debouncedSearch.trim().toLowerCase() ? (
                <p className="px-3 py-4 text-sm text-slate-500">
                  Searching… / వెతుకుతోంది
                </p>
              ) : searchResults.length === 0 ? (
                <p className="px-3 py-4 text-sm text-slate-500">
                  No matching sarees / సరిపోలే చీరలు లేవు
                </p>
              ) : (
                searchResults.map((item) => {
                  const alreadyAdded = cart.some(
                    (line) => line.sareeItemId === item.id,
                  );
                  return (
                    <button
                      type="button"
                      key={item.id}
                      disabled={alreadyAdded}
                      onClick={() => addSareeToCart(item)}
                      className="flex min-h-14 w-full items-center justify-between gap-3 px-3 py-2 text-left transition hover:bg-slate-50 disabled:opacity-50"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-slate-800">
                          {item.description}
                          {item.isOldStock && (
                            <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                              Old Stock
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block text-xs text-slate-500">
                          {item.vendorQrCode ?? item.internalCode}
                        </span>
                      </span>
                      <span className="tabular-nums shrink-0 text-sm font-semibold">
                        {formatINR(item.askingPaise)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
          {inventoryError && (
            <p role="alert" className="mt-3 text-sm text-rose-700">
              {inventoryError}
            </p>
          )}
        </section>

        {message && (
          <p
            role="status"
            className="rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700"
          >
            {message}
          </p>
        )}

        <section id="cart" className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-semibold">Cart / కార్ట్</h2>
              <p className="mt-1 text-xs text-slate-500">
                {cart.length} {cart.length === 1 ? "item" : "items"}
              </p>
            </div>
            <span className="tabular-nums text-lg font-semibold">
              {cartTotalPaise === null ? "—" : formatINR(cartTotalPaise)}
            </span>
          </div>

          {cart.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-slate-200 px-4 py-7 text-center text-sm text-slate-500">
              Scan a tag or add a no-sticker sale
              <span className="mt-1 block text-xs">ట్యాగ్ స్కాన్ చేయండి లేదా స్టిక్కర్ లేని అమ్మకం చేర్చండి</span>
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100">
              {cart.map((item) => {
                const finalPricePaise = parseRupeesInput(item.finalPriceRupees);
                const bargainStatus =
                  finalPricePaise !== null && item.minFloorPaise !== null
                    ? evaluateBargainPrice(finalPricePaise, item.minFloorPaise)
                    : null;

                return (
                  <li key={item.key} className="py-4 first:pt-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-800">
                          {item.description}
                          {item.isOldStock && (
                            <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                              Old Stock
                            </span>
                          )}
                        </p>
                        <p className="mt-1 text-xs text-slate-500">
                          Quote / కోట్{" "}
                          <span className="tabular-nums font-medium text-slate-700">
                            {formatINR(item.askingPaise)}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const nextCart = cart.filter(
                            (line) => line.key !== item.key,
                          );
                          setCart(nextCart);
                          if (activeCartKey === item.key) {
                            setActiveCartKey(
                              nextCart[nextCart.length - 1]?.key ?? null,
                            );
                          }
                        }}
                        aria-label={`Remove ${item.description}`}
                        className="min-h-10 min-w-10 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                      >
                        ×
                      </button>
                    </div>

                    <div className="mt-3 flex items-end gap-3">
                      <label className="min-w-0 flex-1">
                        <span className="mb-1 block text-xs font-medium text-slate-600">
                          Final Price (₹) / తుది ధర
                        </span>
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="0.01"
                          value={item.finalPriceRupees}
                          onChange={(event) =>
                            updateFinalPrice(item.key, event.target.value)
                          }
                          className="tabular-nums min-h-12 w-full rounded-xl border border-slate-200 px-3 text-lg font-semibold outline-none focus:border-slate-400"
                        />
                      </label>
                      {bargainStatus ? (
                        <span
                          role="img"
                          aria-label={`${bargainStatus.zone.toLowerCase()} bargaining status`}
                          title={`${bargainStatus.zone.toLowerCase()} bargaining status`}
                          className={`mb-1 h-3 w-3 shrink-0 rounded-full ${
                            bargainStatus.zone === "GREEN"
                              ? "bg-emerald-500"
                              : bargainStatus.zone === "YELLOW"
                                ? "bg-amber-500"
                                : "bg-red-500"
                          }`}
                        />
                      ) : (
                        <span
                          role="img"
                          aria-label="Bargaining status unavailable"
                          className="mb-1 h-3 w-3 shrink-0 rounded-full bg-slate-300"
                        />
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <button
            type="button"
            disabled={cart.length === 0}
            onClick={() => void openCheckout()}
            className="mt-4 min-h-14 w-full rounded-2xl bg-slate-900 text-base font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            Checkout / చెల్లింపు
            {cartTotalPaise !== null && (
              <span className="ml-2 tabular-nums text-slate-300">
                {formatINR(cartTotalPaise)}
              </span>
            )}
          </button>
        </section>
      </div>

      {(matchingItems.length > 0 || showManualSheet || checkoutOpen) && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 backdrop-blur-sm transition-opacity sm:items-center sm:p-4">
          <button
            type="button"
            aria-label="Close dialog"
            onClick={() => {
              setMatchingItems([]);
              setShowManualSheet(false);
              setCheckoutOpen(false);
            }}
            className="absolute inset-0 cursor-default"
          />

          {matchingItems.length > 0 && (
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="matching-title"
              className="relative mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white px-5 pt-5 pb-28 shadow-2xl sm:rounded-2xl sm:p-6 sm:pb-6"
            >
              <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-slate-200" />
              <h2 id="matching-title" className="text-lg font-semibold">
                Choose matching saree / సరైన చీరను ఎంచుకోండి
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                This tag is shared by multiple pieces.
              </p>
              <div className="mt-4 space-y-2">
                {matchingItems.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    onClick={() => addSareeToCart(item)}
                    className="flex min-h-16 w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 px-4 py-3 text-left hover:bg-slate-50"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold">
                        {item.description}
                        {item.isOldStock && (
                          <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                            Old Stock
                          </span>
                        )}
                      </span>
                      <span className="mt-1 block text-xs text-slate-500">
                        {item.internalCode}
                      </span>
                    </span>
                    <span className="tabular-nums shrink-0 text-sm font-semibold">
                      {formatINR(item.askingPaise)}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {showManualSheet && (
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="manual-title"
              className="relative mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white px-5 pt-5 pb-28 shadow-2xl sm:rounded-2xl sm:p-6 sm:pb-6"
            >
              <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-slate-200" />
              <h2 id="manual-title" className="text-lg font-semibold">
                No Sticker / స్టిక్కర్ లేదు
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Choose a style and enter the agreed price.
              </p>
              <div className="mt-4 grid grid-cols-2 gap-2">
                {(["Pattu", "Fancy", "Cotton", "Dress/Kurti"] as const).map((category) => (
                  <button
                    type="button"
                    key={category}
                    aria-pressed={manualCategory === category}
                    onClick={() => setManualCategory(category)}
                    className={`min-h-12 rounded-xl border px-3 text-sm font-semibold ${
                      manualCategory === category
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 text-slate-700"
                    }`}
                  >
                    {category}
                  </button>
                ))}
              </div>
              <label className="mt-4 block">
                <span className="mb-1 block text-sm font-medium text-slate-700">
                  Final Price (₹) / తుది ధర
                </span>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  autoFocus
                  value={manualPrice}
                  onChange={(event) => setManualPrice(event.target.value)}
                  className="tabular-nums min-h-14 w-full rounded-xl border border-slate-200 px-4 text-xl font-semibold outline-none focus:border-slate-400"
                  placeholder="0"
                />
              </label>
              <button
                type="button"
                onClick={addManualSale}
                className="mt-4 min-h-14 w-full rounded-2xl bg-slate-900 text-base font-semibold text-white"
              >
                Add to cart / కార్ట్‌లో చేర్చండి
              </button>
            </section>
          )}

          {checkoutOpen && (
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="checkout-title"
              className="relative mx-auto max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white px-5 pt-5 pb-28 shadow-2xl sm:rounded-2xl sm:p-6 sm:pb-6"
            >
              <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-slate-200" />
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 id="checkout-title" className="text-xl font-semibold">
                    Checkout / చెల్లింపు
                  </h2>
                  <p className="mt-1 text-sm text-slate-500">Cart total / మొత్తం</p>
                </div>
                <span className="tabular-nums text-xl font-bold">
                  {cartTotalPaise === null ? "—" : formatINR(cartTotalPaise)}
                </span>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                {[
                  {
                    name: "Cash ₹ / నగదు",
                    value: paidCashRupees,
                    setValue: setPaidCashRupees,
                  },
                  {
                    name: "UPI ₹ / యూపీఐ",
                    value: paidUpiRupees,
                    setValue: setPaidUpiRupees,
                  },
                  {
                    name: "Bank ₹ / బ్యాంక్",
                    value: paidBankRupees,
                    setValue: setPaidBankRupees,
                  },
                ].map((payment) => (
                  <label key={payment.name}>
                    <span className="mb-1 block text-xs font-semibold text-slate-600">
                      {payment.name}
                    </span>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      step="0.01"
                      value={payment.value}
                      onChange={(event) => payment.setValue(event.target.value)}
                      className="tabular-nums min-h-12 w-full rounded-xl border border-slate-200 px-3 text-base outline-none focus:border-slate-400"
                      placeholder="0"
                    />
                  </label>
                ))}
              </div>

              <div className="mt-4 flex items-center justify-between rounded-2xl bg-slate-50 px-4 py-3">
                <span className="text-sm font-medium text-slate-700">
                  Credit / Khata Balance
                  <span className="ml-1 text-xs text-slate-500">ఖాతా బాకీ</span>
                </span>
                <span className="tabular-nums text-lg font-semibold">
                  {creditPaise === null ? "—" : formatINR(creditPaise)}
                </span>
              </div>

              {paymentExceedsTotal && (
                <p role="alert" className="mt-3 text-sm text-rose-700">
                  Payment exceeds the cart total / చెల్లింపు బిల్లు మొత్తాన్ని మించింది
                </p>
              )}

              {creditPaise !== null && creditPaise > 0 && (
                <div className="mt-5 rounded-2xl border border-slate-200 p-4">
                  <h3 className="font-semibold">Customer for Khata / ఖాతా కస్టమర్</h3>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setCustomerMode("existing")}
                      className={`min-h-11 rounded-xl border text-sm font-semibold ${
                        customerMode === "existing"
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-200 text-slate-700"
                      }`}
                    >
                      Existing / ఉన్నవారు
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomerMode("new")}
                      className={`min-h-11 rounded-xl border text-sm font-semibold ${
                        customerMode === "new"
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-200 text-slate-700"
                      }`}
                    >
                      Quick create / కొత్తవారు
                    </button>
                  </div>

                  {customerMode === "existing" ? (
                    <div className="mt-3">
                      {loadingCustomers ? (
                        <p className="text-sm text-slate-500">Loading customers…</p>
                      ) : customerLoadError ? (
                        <div>
                          <p role="alert" className="text-sm text-rose-700">
                            {customerLoadError}
                          </p>
                          <button
                            type="button"
                            onClick={() => void loadCustomers()}
                            className="mt-2 text-sm font-semibold text-slate-800 underline"
                          >
                            Retry / మళ్లీ ప్రయత్నించండి
                          </button>
                        </div>
                      ) : (
                        <select
                          value={customerId}
                          onChange={(event) => setCustomerId(event.target.value)}
                          className="min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm outline-none focus:border-slate-400"
                        >
                          <option value="">Select customer / ఎంచుకోండి</option>
                          {customers.map((customer) => (
                            <option key={customer.id} value={customer.id}>
                              {customer.name} · {customer.phone}
                              {customer.villageOrArea
                                ? ` · ${customer.villageOrArea}`
                                : ""}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  ) : (
                    <div className="mt-3 space-y-3">
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-slate-600">
                          Name / పేరు
                        </span>
                        <input
                          value={newCustomerName}
                          onChange={(event) => setNewCustomerName(event.target.value)}
                          autoComplete="name"
                          className="min-h-12 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-slate-600">
                          Phone / ఫోన్
                        </span>
                        <input
                          type="tel"
                          value={newCustomerPhone}
                          onChange={(event) => setNewCustomerPhone(event.target.value)}
                          autoComplete="tel"
                          className="min-h-12 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-slate-600">
                          Village / Area / గ్రామం / ప్రాంతం
                        </span>
                        <input
                          value={newCustomerArea}
                          onChange={(event) => setNewCustomerArea(event.target.value)}
                          className="min-h-12 w-full rounded-xl border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
                        />
                      </label>
                    </div>
                  )}
                  {selectedCustomer && customerMode === "existing" && (
                    <p className="mt-2 text-xs text-slate-500">
                      {selectedCustomer.name} · {selectedCustomer.phone}
                    </p>
                  )}
                </div>
              )}

              {checkoutError && (
                <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">
                  {checkoutError}
                </p>
              )}
              <button
                type="button"
                disabled={
                  submitting ||
                  !cartTotalValid ||
                  !paymentInputsValid ||
                  paymentExceedsTotal
                }
                onClick={() => void submitCheckout()}
                className="mt-5 min-h-14 w-full rounded-2xl bg-slate-900 text-base font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                {submitting
                  ? "Saving… / సేవ్ అవుతోంది"
                  : "Complete sale / అమ్మకం పూర్తి చేయండి"}
              </button>
              <p className="mt-2 text-center text-xs text-slate-500">
                Stock is marked sold only after the sale is saved.
              </p>
            </section>
          )}
        </div>
      )}
    </main>
  );
}
