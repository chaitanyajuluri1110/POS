"use client";

import Dexie, { type Table } from "dexie";

export interface CachedSareeItem {
  id: string;
  vendorQrCode: string | null;
  internalCode: string;
  description: string;
  minFloorPaise: number;
  askingPaise: number;
  createdAt: Date;
}

export type SareeItemSyncRecord = Omit<CachedSareeItem, "createdAt"> & {
  createdAt: Date | string;
};

export interface CheckoutPayload {
  idempotencyKey: string;
  items: Array<{
    sareeItemId: string | null;
    manualLabel: string | null;
    soldPaise: number;
  }>;
  paidCashPaise: number;
  paidUpiPaise: number;
  paidBankPaise: number;
  customerId?: string;
  newCustomer?: {
    name: string;
    phone: string;
    villageOrArea: string | null;
  };
}

export interface PendingCheckout {
  idempotencyKey: string;
  payload: CheckoutPayload;
  queuedAt: Date;
}

class SareeShopDatabase extends Dexie {
  sareeItems!: Table<CachedSareeItem, string>;
  pendingCheckouts!: Table<PendingCheckout, string>;

  constructor() {
    super("saree-shop-pos");

    this.version(1).stores({
      sareeItems: "id, vendorQrCode, &internalCode, createdAt",
    });
    this.version(2).stores({
      sareeItems: "id, vendorQrCode, &internalCode, createdAt",
      pendingCheckouts: "&idempotencyKey, queuedAt",
    });
  }
}

export const localDb = new SareeShopDatabase();

export async function cacheInStockSarees(
  items: SareeItemSyncRecord[],
): Promise<void> {
  const records = items.map((item) => {
    const createdAt =
      item.createdAt instanceof Date
        ? new Date(item.createdAt.getTime())
        : new Date(item.createdAt);

    if (Number.isNaN(createdAt.getTime())) {
      throw new RangeError(`Invalid createdAt for saree item ${item.id}.`);
    }

    return { ...item, createdAt };
  });

  await localDb.transaction(
    "rw",
    localDb.sareeItems,
    localDb.pendingCheckouts,
    async () => {
    const pending = await localDb.pendingCheckouts.toArray();
    const reservedItemIds = new Set(
      pending.flatMap((checkout) =>
        checkout.payload.items.flatMap((item) =>
          item.sareeItemId ? [item.sareeItemId] : [],
        ),
      ),
    );
    await localDb.sareeItems.clear();
    await localDb.sareeItems.bulkPut(
      records.filter((item) => !reservedItemIds.has(item.id)),
    );
    },
  );
}

export async function queuePendingCheckout(
  payload: CheckoutPayload,
): Promise<void> {
  await localDb.transaction(
    "rw",
    localDb.pendingCheckouts,
    localDb.sareeItems,
    async () => {
      await localDb.pendingCheckouts.put({
        idempotencyKey: payload.idempotencyKey,
        payload,
        queuedAt: new Date(),
      });
      const reservedItemIds = payload.items.flatMap((item) =>
        item.sareeItemId ? [item.sareeItemId] : [],
      );
      if (reservedItemIds.length > 0) {
        await localDb.sareeItems.bulkDelete(reservedItemIds);
      }
    },
  );
}

export function listPendingCheckouts(): Promise<PendingCheckout[]> {
  return localDb.pendingCheckouts.orderBy("queuedAt").toArray();
}

export async function removePendingCheckout(
  idempotencyKey: string,
): Promise<void> {
  await localDb.pendingCheckouts.delete(idempotencyKey);
}

export function findSareesByQrCode(
  vendorQrCode: string,
): Promise<CachedSareeItem[]> {
  return localDb.sareeItems
    .where("vendorQrCode")
    .equals(vendorQrCode)
    .toArray();
}

export function findSareeByInternalCode(
  internalCode: string,
): Promise<CachedSareeItem | undefined> {
  return localDb.sareeItems
    .where("internalCode")
    .equals(internalCode)
    .first();
}
