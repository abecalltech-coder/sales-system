-- HP制作情報(要望): 全項目に薄い色の記入例を表示。「該当しない項目のみ『なし』…」の注意書きは項目から外す。
UPDATE "HpTemplate" SET "fields" = COALESCE((
  SELECT jsonb_agg((e - 'hint' - 'example') || jsonb_build_object(
    'hint', CASE WHEN e->>'hint' = '該当しない項目のみ「なし」「掲載不要」。未確認のまま提出しないでください。' THEN '' ELSE COALESCE(e->>'hint','') END,
    'example', CASE e->>'label'
    WHEN '選んだデザイン(事例番号)' THEN '例：No.12(トップ画像を大きく、色は紺に変更)'
    WHEN '店舗名(正式名称・フリガナ)' THEN '例：焼肉 太郎(ヤキニク タロウ)'
    WHEN '電話番号' THEN '例：03-1234-5678'
    WHEN '住所(郵便番号から)' THEN '例：〒150-0001 東京都渋谷区神宮前1-2-3 〇〇ビル2F'
    WHEN 'アクセス・駐車場・最寄り駅など' THEN '例：JR原宿駅 徒歩3分／駐車場なし'
    WHEN '営業時間(平日)' THEN '例：11:00〜22:00(L.O.21:30)'
    WHEN '営業時間(土日祝)' THEN '例：11:00〜23:00'
    WHEN '定休日' THEN '例：毎週水曜日(祝日の場合は営業)'
    WHEN '席数・個室・貸切の有無' THEN '例：30席(個室2室・貸切20名〜可)'
    WHEN '支払い方法' THEN '例：現金・各種クレジットカード・PayPay'
    WHEN 'お店のこだわり・特徴(1〜2文章)' THEN '例：国産牛を一頭買いし、新鮮な部位をお手頃な価格で提供しています。'
    WHEN 'ご利用シーン' THEN '例：宴会・飲み会、ファミリー'
    WHEN 'Web予約URL' THEN '例：https://example.com/reserve'
    WHEN 'Instagram' THEN '例：https://www.instagram.com/example/'
    WHEN 'LINE公式アカウント' THEN '例：@example123'
    WHEN 'GoogleマップまたはビジネスID名' THEN '例：焼肉 太郎 渋谷店'
    ELSE CASE
      WHEN e->>'label' LIKE '%｜名称' THEN '例：ランチコース'
      WHEN e->>'label' LIKE '%｜料金・条件' THEN '例：3,000円(税込)／2名様〜'
      WHEN e->>'label' LIKE '%｜説明文' THEN '例：国産牛のカルビ・ロースなど全6品。ご予約でお席をご用意します。'
      ELSE COALESCE(e->>'example','') END
  END
  ) ORDER BY ord)
  FROM jsonb_array_elements("fields") WITH ORDINALITY AS t(e, ord)
), '[]'::jsonb);
UPDATE "HpProject" SET "fields" = COALESCE((
  SELECT jsonb_agg((e - 'hint' - 'example') || jsonb_build_object(
    'hint', CASE WHEN e->>'hint' = '該当しない項目のみ「なし」「掲載不要」。未確認のまま提出しないでください。' THEN '' ELSE COALESCE(e->>'hint','') END,
    'example', CASE e->>'label'
    WHEN '選んだデザイン(事例番号)' THEN '例：No.12(トップ画像を大きく、色は紺に変更)'
    WHEN '店舗名(正式名称・フリガナ)' THEN '例：焼肉 太郎(ヤキニク タロウ)'
    WHEN '電話番号' THEN '例：03-1234-5678'
    WHEN '住所(郵便番号から)' THEN '例：〒150-0001 東京都渋谷区神宮前1-2-3 〇〇ビル2F'
    WHEN 'アクセス・駐車場・最寄り駅など' THEN '例：JR原宿駅 徒歩3分／駐車場なし'
    WHEN '営業時間(平日)' THEN '例：11:00〜22:00(L.O.21:30)'
    WHEN '営業時間(土日祝)' THEN '例：11:00〜23:00'
    WHEN '定休日' THEN '例：毎週水曜日(祝日の場合は営業)'
    WHEN '席数・個室・貸切の有無' THEN '例：30席(個室2室・貸切20名〜可)'
    WHEN '支払い方法' THEN '例：現金・各種クレジットカード・PayPay'
    WHEN 'お店のこだわり・特徴(1〜2文章)' THEN '例：国産牛を一頭買いし、新鮮な部位をお手頃な価格で提供しています。'
    WHEN 'ご利用シーン' THEN '例：宴会・飲み会、ファミリー'
    WHEN 'Web予約URL' THEN '例：https://example.com/reserve'
    WHEN 'Instagram' THEN '例：https://www.instagram.com/example/'
    WHEN 'LINE公式アカウント' THEN '例：@example123'
    WHEN 'GoogleマップまたはビジネスID名' THEN '例：焼肉 太郎 渋谷店'
    ELSE CASE
      WHEN e->>'label' LIKE '%｜名称' THEN '例：ランチコース'
      WHEN e->>'label' LIKE '%｜料金・条件' THEN '例：3,000円(税込)／2名様〜'
      WHEN e->>'label' LIKE '%｜説明文' THEN '例：国産牛のカルビ・ロースなど全6品。ご予約でお席をご用意します。'
      ELSE COALESCE(e->>'example','') END
  END
  ) ORDER BY ord)
  FROM jsonb_array_elements("fields") WITH ORDINALITY AS t(e, ord)
), '[]'::jsonb);
