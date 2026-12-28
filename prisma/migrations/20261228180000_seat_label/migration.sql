-- 座席表: 手打ちの名前の席(userId なし)を許す
ALTER TABLE "SeatAssignment" ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "SeatAssignment" ADD COLUMN "label" TEXT;
