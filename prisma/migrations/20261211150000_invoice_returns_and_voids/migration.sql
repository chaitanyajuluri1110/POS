CREATE TYPE "InvoiceReturnMode" AS ENUM ('CASH', 'KHATA');

ALTER TABLE "Invoice"
ADD COLUMN "voidedAt" TIMESTAMP(3);

ALTER TABLE "InvoiceItem"
ADD COLUMN "returnedAt" TIMESTAMP(3),
ADD COLUMN "returnMode" "InvoiceReturnMode";

DROP INDEX "InvoiceItem_sareeItemId_key";

CREATE UNIQUE INDEX "InvoiceItem_invoiceId_sareeItemId_key"
ON "InvoiceItem"("invoiceId", "sareeItemId");

CREATE INDEX "InvoiceItem_sareeItemId_idx"
ON "InvoiceItem"("sareeItemId");

CREATE INDEX "Invoice_voidedAt_createdAt_idx"
ON "Invoice"("voidedAt", "createdAt");
