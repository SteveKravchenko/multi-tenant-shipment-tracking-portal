-- Staff-only table: the customer role (portal_tenant) has no grant on it.

-- CreateTable
CREATE TABLE "staff_oauth_states" (
    "id" TEXT NOT NULL,
    "binding_hash" TEXT NOT NULL,
    "nonce" TEXT NOT NULL,
    "verifier" TEXT NOT NULL,
    "return_to" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_oauth_states_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "staff_oauth_states_expires_at_idx" ON "staff_oauth_states"("expires_at");

