-- 通過率の並び替え(要望): 有効数の次をアプローチ、その次をオーナー接触数にする。
-- 指標(1日の目標件数)は項目の並び順(配列の番号)で保存しているため、2番目(接触)と3番目(アプローチ)を入れ替える。
UPDATE "SystemSetting"
  SET "value" = jsonb_set(jsonb_set("value", '{2}', "value"->3), '{3}', "value"->2)
  WHERE "key" = 'personalStatsBenchmarks3'
    AND jsonb_typeof("value") = 'array' AND jsonb_array_length("value") >= 4;
