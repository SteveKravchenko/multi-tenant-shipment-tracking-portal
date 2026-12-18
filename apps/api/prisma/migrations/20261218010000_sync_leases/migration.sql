-- CreateTable
CREATE TABLE "job_leases" (
    "name" TEXT NOT NULL,
    "holder" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_leases_pkey" PRIMARY KEY ("name")
);

-- AlterTable
ALTER TABLE "shipments" ADD COLUMN     "late_flagged_at" TIMESTAMP(3);


-- Customer requests never touch job leases.
ALTER TABLE "job_leases" ENABLE ROW LEVEL SECURITY;
