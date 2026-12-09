-- HP制作情報(要望): デザイン番号は後で建てつけるため、項目の一番最後(画像の貼り付けの前)へ移す。
-- 業種テンプレートと作成済みの案件の項目の並びだけを入れ替える(入力済みの内容は項目キーで持っているので変わらない)。
UPDATE "HpTemplate" SET "fields" = (
  SELECT COALESCE(jsonb_agg(e.value ORDER BY ((e.value->>'key') = 'f059900d1' OR (e.value->>'label') LIKE '選んだデザイン%'), e.ord), '[]'::jsonb)
  FROM jsonb_array_elements("fields") WITH ORDINALITY AS e(value, ord)
)
WHERE jsonb_typeof("fields") = 'array' AND EXISTS (
  SELECT 1 FROM jsonb_array_elements("fields") x WHERE (x->>'key') = 'f059900d1' OR (x->>'label') LIKE '選んだデザイン%'
);

UPDATE "HpProject" SET "fields" = (
  SELECT COALESCE(jsonb_agg(e.value ORDER BY ((e.value->>'key') = 'f059900d1' OR (e.value->>'label') LIKE '選んだデザイン%'), e.ord), '[]'::jsonb)
  FROM jsonb_array_elements("fields") WITH ORDINALITY AS e(value, ord)
)
WHERE jsonb_typeof("fields") = 'array' AND EXISTS (
  SELECT 1 FROM jsonb_array_elements("fields") x WHERE (x->>'key') = 'f059900d1' OR (x->>'label') LIKE '選んだデザイン%'
);
