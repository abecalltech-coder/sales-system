-- アポ実績の進捗の色を元シートに合わせる(ET=青 / 成約=薄い青 / 保留=緑 / 失注系=グレー / リスケ=ピンク / 新規ほか=白)
UPDATE "StatusMaster" SET "color" = '#4a86e8' WHERE "category" = 'APPOINTMENT_PROGRESS' AND "internalCode" = 'PROG_ET';
UPDATE "StatusMaster" SET "color" = '#c9daf8' WHERE "category" = 'APPOINTMENT_PROGRESS' AND "internalCode" = 'PROG_CONTRACTED';
UPDATE "StatusMaster" SET "color" = '#b7e1cd' WHERE "category" = 'APPOINTMENT_PROGRESS' AND "internalCode" IN ('PROG_HOLD_A', 'PROG_HOLD_B');
UPDATE "StatusMaster" SET "color" = '#999999' WHERE "category" = 'APPOINTMENT_PROGRESS' AND "internalCode" LIKE 'PROG_LOST_%';
UPDATE "StatusMaster" SET "color" = '#ead1dc' WHERE "category" = 'APPOINTMENT_PROGRESS' AND "internalCode" = 'PROG_RESCHEDULE';
