ALTER TYPE "ItemStatus" ADD VALUE 'RETURNED_TO_SUPPLIER';

ALTER TABLE "SareeItem"
ADD COLUMN "stickerPrinted" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "PastBillReference" (
    "id" TEXT NOT NULL,
    "supplierName" TEXT NOT NULL,
    "billNumber" TEXT NOT NULL,
    "billDate" TIMESTAMP(3) NOT NULL,
    "vendorQrCode" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL DEFAULT 'PCS',
    "qty" INTEGER NOT NULL,
    "baseRatePaise" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PastBillReference_pkey" PRIMARY KEY ("id")
);

WITH ranked_items AS (
    SELECT
        item."id" AS "invoiceItemId",
        item."sareeItemId",
        saree."description",
        ROW_NUMBER() OVER (
            PARTITION BY item."sareeItemId"
            ORDER BY (invoice."voidedAt" IS NULL) DESC, invoice."createdAt" DESC, item."id"
        ) AS occurrence
    FROM "InvoiceItem" AS item
    JOIN "Invoice" AS invoice ON invoice."id" = item."invoiceId"
    JOIN "SareeItem" AS saree ON saree."id" = item."sareeItemId"
    WHERE item."sareeItemId" IS NOT NULL
)
UPDATE "InvoiceItem" AS item
SET
    "sareeItemId" = NULL,
    "manualLabel" = COALESCE(item."manualLabel", ranked_items."description")
FROM ranked_items
WHERE item."id" = ranked_items."invoiceItemId"
  AND ranked_items.occurrence > 1;

DROP INDEX "InvoiceItem_invoiceId_sareeItemId_key";
DROP INDEX "InvoiceItem_sareeItemId_idx";
CREATE UNIQUE INDEX "InvoiceItem_sareeItemId_key" ON "InvoiceItem"("sareeItemId");

CREATE INDEX "PastBillReference_vendorQrCode_idx" ON "PastBillReference"("vendorQrCode");
CREATE UNIQUE INDEX "PastBillReference_supplierName_billNumber_vendorQrCode_baseRatePaise_key"
ON "PastBillReference"("supplierName", "billNumber", "vendorQrCode", "baseRatePaise");
