-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('CUSTOMER_ADMIN', 'CUSTOMER_USER');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('INVITED', 'ACTIVE', 'DEACTIVATED');

-- CreateEnum
CREATE TYPE "ShipmentStatus" AS ENUM ('TENDERED', 'DISPATCHED', 'AT_PICKUP', 'IN_TRANSIT', 'AT_DELIVERY', 'DELIVERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TokenPurpose" AS ENUM ('INVITE', 'RESET');

-- CreateEnum
CREATE TYPE "AlertEvent" AS ENUM ('PICKED_UP', 'LATE', 'DELIVERED');

-- CreateEnum
CREATE TYPE "BackfillStatus" AS ENUM ('PENDING', 'RUNNING', 'DONE', 'FAILED', 'NOT_NEEDED');

-- CreateEnum
CREATE TYPE "ActorType" AS ENUM ('STAFF', 'CUSTOMER', 'SYSTEM');

-- CreateEnum
CREATE TYPE "AlertDeliveryStatus" AS ENUM ('SENT', 'SKIPPED', 'FAILED');

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "accent_color" TEXT NOT NULL,
    "time_zone" TEXT NOT NULL,
    "invoices_enabled" BOOLEAN NOT NULL DEFAULT true,
    "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "logo_key" TEXT,
    "logo_content_type" TEXT,
    "logo_updated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "status_changed_at" TIMESTAMP(3),

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tms_codes" (
    "code" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "tms_customer_name" TEXT,
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "added_by" TEXT NOT NULL,
    "sync_cursor" TIMESTAMP(3),
    "last_synced_at" TIMESTAMP(3),
    "last_sync_error" TEXT,
    "backfill_status" "BackfillStatus" NOT NULL DEFAULT 'PENDING',
    "backfill_from" TIMESTAMP(3),
    "backfill_next_page" INTEGER,
    "backfill_completed_at" TIMESTAMP(3),

    CONSTRAINT "tms_codes_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "tms_code_assignments" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "assigned_by" TEXT NOT NULL,
    "unassigned_at" TIMESTAMP(3),
    "unassigned_by" TEXT,

    CONSTRAINT "tms_code_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'CUSTOMER_USER',
    "status" "UserStatus" NOT NULL DEFAULT 'INVITED',
    "password_hash" TEXT,
    "password_changed_at" TIMESTAMP(3),
    "invited_at" TIMESTAMP(3),
    "invited_by" TEXT,
    "activated_at" TIMESTAMP(3),
    "deactivated_at" TIMESTAMP(3),
    "last_sign_in_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessions" (
    "id" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "ip" TEXT,
    "user_agent" TEXT,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_tokens" (
    "id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "purpose" "TokenPurpose" NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" TEXT,

    CONSTRAINT "password_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipments" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "tms_load_id" TEXT NOT NULL,
    "tms_customer_code" TEXT NOT NULL,
    "load_number" TEXT NOT NULL,
    "po_number" TEXT,
    "bol_number" TEXT,
    "customer_reference" TEXT,
    "status" "ShipmentStatus" NOT NULL,
    "tms_status" TEXT NOT NULL,
    "origin_name" TEXT,
    "origin_city" TEXT NOT NULL,
    "origin_state" TEXT NOT NULL,
    "origin_postal_code" TEXT,
    "destination_name" TEXT,
    "destination_city" TEXT NOT NULL,
    "destination_state" TEXT NOT NULL,
    "destination_postal_code" TEXT,
    "pickup_appointment_start" TIMESTAMP(3),
    "pickup_appointment_end" TIMESTAMP(3),
    "delivery_appointment_start" TIMESTAMP(3),
    "delivery_appointment_end" TIMESTAMP(3),
    "picked_up_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "eta" TIMESTAMP(3),
    "is_late" BOOLEAN NOT NULL DEFAULT false,
    "last_location_city" TEXT,
    "last_location_state" TEXT,
    "last_location_at" TIMESTAMP(3),
    "equipment_type" TEXT,
    "weight_lbs" INTEGER,
    "pieces" INTEGER,
    "tms_updated_at" TIMESTAMP(3) NOT NULL,
    "first_synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shipments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipment_events" (
    "id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "tms_event_id" TEXT NOT NULL,
    "status" "ShipmentStatus",
    "description" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "city" TEXT,
    "state" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alert_settings" (
    "account_id" UUID NOT NULL,
    "event" "AlertEvent" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "recipient_user_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "external_emails" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updated_at" TIMESTAMP(3) NOT NULL,
    "updated_by" TEXT,

    CONSTRAINT "alert_settings_pkey" PRIMARY KEY ("account_id","event")
);

-- CreateTable
CREATE TABLE "alert_deliveries" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "event" "AlertEvent" NOT NULL,
    "status" "AlertDeliveryStatus" NOT NULL,
    "recipients" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "detail" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alert_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "actor_type" "ActorType" NOT NULL,
    "actor_email" TEXT,
    "action" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "details" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_users" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "google_sub" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_sign_in_at" TIMESTAMP(3),

    CONSTRAINT "staff_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_sessions" (
    "id" TEXT NOT NULL,
    "staff_user_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_runs" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "codes_synced" INTEGER NOT NULL DEFAULT 0,
    "loads_upserted" INTEGER NOT NULL DEFAULT 0,
    "api_calls" INTEGER NOT NULL DEFAULT 0,
    "errors" JSONB,

    CONSTRAINT "sync_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "accounts_slug_key" ON "accounts"("slug");

-- CreateIndex
CREATE INDEX "tms_codes_account_id_idx" ON "tms_codes"("account_id");

-- CreateIndex
CREATE INDEX "tms_code_assignments_code_idx" ON "tms_code_assignments"("code");

-- CreateIndex
CREATE INDEX "users_email_idx" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_account_id_email_key" ON "users"("account_id", "email");

-- CreateIndex
CREATE UNIQUE INDEX "users_id_account_id_key" ON "users"("id", "account_id");

-- CreateIndex
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");

-- CreateIndex
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "password_tokens_token_hash_key" ON "password_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "password_tokens_user_id_idx" ON "password_tokens"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "shipments_tms_load_id_key" ON "shipments"("tms_load_id");

-- CreateIndex
CREATE INDEX "shipments_account_id_pickup_appointment_start_idx" ON "shipments"("account_id", "pickup_appointment_start" DESC);

-- CreateIndex
CREATE INDEX "shipments_account_id_status_idx" ON "shipments"("account_id", "status");

-- CreateIndex
CREATE INDEX "shipments_account_id_tms_updated_at_idx" ON "shipments"("account_id", "tms_updated_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "shipments_id_account_id_key" ON "shipments"("id", "account_id");

-- CreateIndex
CREATE INDEX "shipment_events_shipment_id_occurred_at_idx" ON "shipment_events"("shipment_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "shipment_events_shipment_id_tms_event_id_key" ON "shipment_events"("shipment_id", "tms_event_id");

-- CreateIndex
CREATE INDEX "alert_deliveries_account_id_created_at_idx" ON "alert_deliveries"("account_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "alert_deliveries_shipment_id_event_key" ON "alert_deliveries"("shipment_id", "event");

-- CreateIndex
CREATE INDEX "audit_events_account_id_created_at_idx" ON "audit_events"("account_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "staff_users_email_key" ON "staff_users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "staff_users_google_sub_key" ON "staff_users"("google_sub");

-- CreateIndex
CREATE INDEX "staff_sessions_staff_user_id_idx" ON "staff_sessions"("staff_user_id");

-- CreateIndex
CREATE INDEX "sync_runs_started_at_idx" ON "sync_runs"("started_at" DESC);

-- AddForeignKey
ALTER TABLE "tms_codes" ADD CONSTRAINT "tms_codes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tms_code_assignments" ADD CONSTRAINT "tms_code_assignments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_account_id_fkey" FOREIGN KEY ("user_id", "account_id") REFERENCES "users"("id", "account_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_tokens" ADD CONSTRAINT "password_tokens_user_id_account_id_fkey" FOREIGN KEY ("user_id", "account_id") REFERENCES "users"("id", "account_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_tokens" ADD CONSTRAINT "password_tokens_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_shipment_id_account_id_fkey" FOREIGN KEY ("shipment_id", "account_id") REFERENCES "shipments"("id", "account_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_settings" ADD CONSTRAINT "alert_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_deliveries" ADD CONSTRAINT "alert_deliveries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alert_deliveries" ADD CONSTRAINT "alert_deliveries_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_sessions" ADD CONSTRAINT "staff_sessions_staff_user_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "staff_users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- =============================================================================
-- Rules Prisma cannot express. Prisma Migrate leaves CHECK constraints, triggers,
-- roles and row-level security policies alone, so later migrations keep them.
-- =============================================================================

-- Slugs: 3-30 lowercase letters, digits or hyphens; DNS-safe; not reserved.
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_slug_format"
  CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$');
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_slug_not_reserved"
  CHECK (slug NOT IN ('www', 'admin', 'api', 'app', 'mail', 'status'));
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_accent_color_format"
  CHECK (accent_color ~ '^#[0-9a-f]{6}$');
ALTER TABLE "tms_codes" ADD CONSTRAINT "tms_codes_code_format"
  CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$');
ALTER TABLE "users" ADD CONSTRAINT "users_email_lowercase" CHECK (email = lower(email));
ALTER TABLE "staff_users" ADD CONSTRAINT "staff_users_email_lowercase" CHECK (email = lower(email));

-- -----------------------------------------------------------------------------
-- Columns that can never change once a row exists.
-- -----------------------------------------------------------------------------
CREATE FUNCTION portal_forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  col text := TG_ARGV[0];
BEGIN
  IF to_jsonb(NEW) -> col IS DISTINCT FROM to_jsonb(OLD) -> col THEN
    RAISE EXCEPTION '%.% cannot be changed', TG_TABLE_NAME, col
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;

-- A slug cannot be changed once the account is created.
CREATE TRIGGER accounts_slug_immutable BEFORE UPDATE OF slug ON "accounts"
  FOR EACH ROW EXECUTE FUNCTION portal_forbid_change('slug');
-- A shipment's account is stamped at first sync. If its code moves to another account,
-- past loads stay with the old account.
CREATE TRIGGER shipments_account_immutable BEFORE UPDATE OF account_id ON "shipments"
  FOR EACH ROW EXECUTE FUNCTION portal_forbid_change('account_id');
CREATE TRIGGER shipment_events_account_immutable BEFORE UPDATE OF account_id ON "shipment_events"
  FOR EACH ROW EXECUTE FUNCTION portal_forbid_change('account_id');
-- A user belongs to one account.
CREATE TRIGGER users_account_immutable BEFORE UPDATE OF account_id ON "users"
  FOR EACH ROW EXECUTE FUNCTION portal_forbid_change('account_id');

-- -----------------------------------------------------------------------------
-- Change history is append-only: nobody can edit or delete it.
-- -----------------------------------------------------------------------------
CREATE FUNCTION portal_audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'change history is append-only' USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER audit_events_append_only BEFORE UPDATE OR DELETE ON "audit_events"
  FOR EACH ROW EXECUTE FUNCTION portal_audit_append_only();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON "audit_events"
  FOR EACH STATEMENT EXECUTE FUNCTION portal_audit_append_only();

-- -----------------------------------------------------------------------------
-- Row-level security: the second, independent separation layer.
--
-- Customer requests run inside a transaction that does
--   set_config('role', 'portal_tenant', true), set_config('app.account_id', <id>, true)
-- (see src/db/tenant.ts). Every policy compares the row's account with app.account_id, so
-- a query that forgets its account filter returns nothing rather than another customer's
-- rows. The application's own role owns the tables and is not subject to these policies;
-- it is used only by the sync job, the admin dashboard and tenant resolution.
--
-- Tables added by later migrations need their own GRANT and POLICY statements.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'portal_tenant') THEN
    CREATE ROLE portal_tenant NOLOGIN;
  END IF;
END
$$;
GRANT portal_tenant TO CURRENT_USER;

CREATE FUNCTION portal_current_account_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.account_id', true), '')::uuid
$$;

GRANT USAGE ON SCHEMA public TO portal_tenant;
GRANT SELECT ON "accounts", "shipments", "shipment_events" TO portal_tenant;
GRANT SELECT, INSERT, UPDATE, DELETE ON "users", "sessions", "password_tokens", "alert_settings"
  TO portal_tenant;
GRANT SELECT, INSERT ON "audit_events" TO portal_tenant;
-- No grants at all on tms_codes, tms_code_assignments, alert_deliveries, staff_users,
-- staff_sessions and sync_runs: customer requests never touch them.

ALTER TABLE "accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "password_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shipments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shipment_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "alert_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tms_codes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tms_code_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "alert_deliveries" ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "accounts" TO portal_tenant
  USING (id = portal_current_account_id());
CREATE POLICY tenant_isolation ON "users" TO portal_tenant
  USING (account_id = portal_current_account_id())
  WITH CHECK (account_id = portal_current_account_id());
CREATE POLICY tenant_isolation ON "sessions" TO portal_tenant
  USING (account_id = portal_current_account_id())
  WITH CHECK (account_id = portal_current_account_id());
CREATE POLICY tenant_isolation ON "password_tokens" TO portal_tenant
  USING (account_id = portal_current_account_id())
  WITH CHECK (account_id = portal_current_account_id());
CREATE POLICY tenant_isolation ON "shipments" TO portal_tenant
  USING (account_id = portal_current_account_id());
CREATE POLICY tenant_isolation ON "shipment_events" TO portal_tenant
  USING (account_id = portal_current_account_id());
CREATE POLICY tenant_isolation ON "alert_settings" TO portal_tenant
  USING (account_id = portal_current_account_id())
  WITH CHECK (account_id = portal_current_account_id());
CREATE POLICY tenant_isolation ON "audit_events" TO portal_tenant
  USING (account_id = portal_current_account_id())
  WITH CHECK (account_id = portal_current_account_id());
