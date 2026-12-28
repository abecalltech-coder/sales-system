-- 座席表: 役職ごとの編集権限と、席ごとの着席
ALTER TABLE "Role" ADD COLUMN "canEditSeatChart" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "SeatAssignment" (
    "seatKey" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SeatAssignment_pkey" PRIMARY KEY ("seatKey")
);

CREATE UNIQUE INDEX "SeatAssignment_userId_key" ON "SeatAssignment"("userId");
