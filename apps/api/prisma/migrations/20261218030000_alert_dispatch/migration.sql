-- Alert sending: claimed (PENDING) deliveries with retries, the time each alert was turned
-- on, and proof-of-delivery links for "delivered" emails.

-- AlterEnum
ALTER TYPE "AlertDeliveryStatus" ADD VALUE 'PENDING';

-- AlterTable
ALTER TABLE "alert_deliveries" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sent_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "alert_settings" ADD COLUMN     "enabled_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "document_links" (
    "token_hash" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "document_type" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMP(3),

    CONSTRAINT "document_links_pkey" PRIMARY KEY ("token_hash")
);

-- CreateIndex
CREATE INDEX "document_links_shipment_id_idx" ON "document_links"("shipment_id");

-- CreateIndex
CREATE INDEX "document_links_expires_at_idx" ON "document_links"("expires_at");

-- CreateIndex
CREATE INDEX "alert_deliveries_status_created_at_idx" ON "alert_deliveries"("status", "created_at");

-- AddForeignKey
ALTER TABLE "document_links" ADD CONSTRAINT "document_links_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_links" ADD CONSTRAINT "document_links_shipment_id_account_id_fkey" FOREIGN KEY ("shipment_id", "account_id") REFERENCES "shipments"("id", "account_id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Alerts that are already on count as turned on now: nothing older is emailed.
UPDATE "alert_settings" SET "enabled_at" = CURRENT_TIMESTAMP WHERE "enabled" AND "enabled_at" IS NULL;

-- Customer requests open proof-of-delivery links inside the account's tenant transaction.
GRANT SELECT, UPDATE ON "document_links" TO portal_tenant;
ALTER TABLE "document_links" ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "document_links" TO portal_tenant
  USING (account_id = portal_current_account_id())
  WITH CHECK (account_id = portal_current_account_id());
CREATE TRIGGER document_links_account_immutable BEFORE UPDATE OF account_id ON "document_links"
  FOR EACH ROW EXECUTE FUNCTION portal_forbid_change('account_id');
