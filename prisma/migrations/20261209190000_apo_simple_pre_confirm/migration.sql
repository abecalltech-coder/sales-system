-- アポ実績に「簡易前確」列を追加(元データの列名のまま取り込む)
ALTER TABLE "Appointment" ADD COLUMN "simplePreConfirm" TEXT;
