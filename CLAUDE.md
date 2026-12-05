# sales-system(画面上のシステム名は「CH system」) — 作業の決まりごと

営業管理システム(トス → アポ詳細 → エントリー → 案件管理)。利用者は日本語、返答・UI文言・コメントはすべて日本語。

## 構成
- pnpm モノレポ: `apps/api`(NestJS + Prisma/PostgreSQL)、`apps/web`(React + Vite + TanStack Query)、`apps/worker`
- Prisma スキーマ/マイグレーション: リポジトリ直下の `prisma/`(`prisma/schema.prisma`、`prisma/migrations/<日時>_<名前>/migration.sql`)
- 型チェック: `cd apps/api && npx tsc --noEmit -p .` / `cd apps/web && npx tsc --noEmit -p .`
- テスト: `cd apps/api && npx jest <パス>`(ESLint は未導入)

## デプロイ(依頼されたら確認なしで最後まで進めてよい)
- 実装 → コミット → `main` へ push → 本番反映まで進めてよい(main 運用)。push できない環境ならブランチ+PRを作り、main へのマージが必要なことをユーザーに伝える。
- 本番は Railway。`main` への push で自動ビルド・デプロイ(`railway.json` → `Dockerfile.api`、web も同梱配信)。
- DB マイグレーションは起動時に `scripts/release.sh` が `prisma migrate deploy` で自動適用。スキーマ変更時はマイグレーション SQL を手書きで追加する。
- 反映確認: `https://chpartners.up.railway.app/health` の `commit` が push した SHA と一致すれば反映済み(`status: ok` = DB接続OK)。
- 起動前(onModuleInit 等)に重い処理を await しない(ヘルスチェック 300 秒に間に合わずデプロイ失敗した前例あり)。
- 本番データの削除など不可逆で影響の大きい操作は事前にユーザーへ確認する。
- 本番の TZ は Asia/Tokyo。期間計算は `apps/api/src/common/utils/period.util.ts`(JST)。

## UI の方針
- 高密度: 文字小さめ・余白を詰め、1画面に多くの情報を出す(基準 `body` 13px、一覧は `DataTable` の文字すべて 9px・行の高さは文字に合わせて最小(セル余白 上下1px・行間1.2)(セル内の入力欄も継承)、見出しは濃紺(#073763)に白文字・行の高さはET実績にそろえる(入力欄の上下余白なし))。大きな見出しや広い padding を足さない。ただしユーザーが特定の画面で「余白を増やして」と言った場合はそれに従う。
- 色・影・ボタン・モーダルは `apps/web/src/styles/global.css` のトークン/クラスを使う(`--color-*`、`.btn-primary`、`.modal-backdrop` + `.modal`、`.popover`)。色の直書きはしない。
- サイドバーのアイコンは `components/NavIcon.tsx` の SVG。
- タブは大ジャンル(営業 / 顧客管理 / 数値管理)にまとめる。タスクは一番上(スマホは右端)に固定、チャット・メモ・稼働ルールはジャンルに入れず独立したタブ。ジャンルの定義は `AppLayout.tsx` の `NAV_GENRES`。最終報告は削除済み(画面・API・19時の未入力アラート。DB のテーブルは部署サマリーの集計が読むため残している)。
- アプリを開いたときの最初の画面は、前回開いていた画面(`navTabs.ts` の `rememberLastPath` / `landingPath`)。無い・見られない場合はタスク。
- 新しいタブは `apps/web/src/lib/navTabs.ts`(役職ごとのタブ表示設定の唯一の正)と `components/AppLayout.tsx` の両方に追加する。
  さらに、タブを絞っている役職(`Role.visibleTabs` が配列)には新しいタブが出ないため、既存の配列へタブを足すマイグレーションも追加する(例: `20261027090000_close_reports_tab`)。

## 用語・仕様
- **アポ詳細** = `Appointment` レコード(UI・会話ではこの呼び方で統一)。本文 = `Appointment.memo`。
  - トス進捗を「前確OK」にすると自動生成。本文はマスタ管理「アポ詳細FMT」(system-settings `tossAppointmentMemoTemplate`=HPZOOM/オンライン用、`...Visit`=訪問用)から作る。差し込み項目は `{{店舗名}}` のような日本語名(API `TEMPLATE_FIELD_ALIASES` と web `MastersAdminPage` の `TEMPLATE_FIELDS` を揃える)。
  - フック = 商談形式(マスタ `MEETING_FORMAT`)。HPZOOM ならオンライン扱い、Google 連携済みなら Meet URL を自動発行。
  - CLカレンダーの題名は「部署 CL名字 都道府県頭文字 【フック】店舗名」を自動組み立て(api `toss-appointment-automation.util.ts` と web `lib/calendarTitle.ts` の規則を揃える)。提案場所が自宅なら【の前に★。
- **アポ登録**(`/appointments/new`): トスを通さずアポ詳細を単品作成。項目は `TossFormField`(`form='APPOINTMENT'`)、管理画面「アポフォーム設定」。使える役職はユーザー管理の「役職ごとのタブ表示」で制御(サーバーも visibleTabs で判定)。作成分は `idempotencyKey` が `apo-form:` で始まり、部署別サマリーの前確OKにも数える。
- アポ登録の入力欄は、単位のある項目の右に単位を出す(`TossEntryPage.tsx` の `FIELD_UNITS`: 徒歩分数=分/担当者の年齢=歳/料金=円/地点数(従量・動力)=地点)。新しく単位付きの項目を足すときはここにも足す。
- **トス登録**(`/toss/new`): 同じ `TossFormField`(`form='TOSS'`)、管理画面「トスフォーム設定」。
- **マスタ**: `StatusMaster`(category + internalCode)が全プルダウンの選択肢。部署 `DEPARTMENT_BRANCH`、前確 `TOSS_PRE_CONFIRM`、CL `APPOINTMENT_CLOSER` など。共通 ON/OFF があり、OFF だとアポ側は `<カテゴリ>@APPOINTMENT` を使う。
- **組織**: 会社 CH partners > 部署(CH東 / CH西 / CT東 / モバイル / クオリティ / バックヤード の順)> チーム。部署は「組織管理」(`Department`)が唯一の正で、マスタの部署 `DEPARTMENT_BRANCH`(トス/アポ詳細の部署・カレンダー題名・色・月次サマリー)は `Department.branchStatusId` で紐づけ `OrganizationsService.syncBranch` が名前・並び・有効を同期する。マスタ管理側は色だけ編集可。
- **稼働ルール**(`/work-rules`): グループ別のルール一覧(`WorkRuleGroup`/`WorkRule`、`apps/api/src/work-rules/`)。閲覧は全員(管理者以外もナビの「管理」/スマホの「設定」に出す)、編集は `Role.canEditWorkRules`(ユーザー管理の役職ごとの設定)、管理者は常に可。
- **画像(メモ・稼働ルール)**: `NoteImage`(`apps/api/src/note-images/`、ownerType MEMO=本人だけ / WORK_RULE=閲覧は全員・追加削除は稼働ルールの編集権限)。画面で長辺1800pxの JPEG に縮めて data URL で送り、表示は `<img src="/api/note-images/:id">`(画像そのものを返す)。部品は `components/NoteImages.tsx`(PC はファイル選択・ドロップ、携帯は 写真を撮る/写真から選ぶ/ファイルから選ぶ)。操作ログには画像データを残さない。
- **クローズ報告**(`/close-reports`): 商談後のクローズ結果を入力し、決まった書式の報告テキストをコピー(`lib/closeReport.ts` の `buildText`。ユーザー指定の書式を厳守)。項目の並び・種類は `FIELD_DEFS`、項目名・必須・選択肢・管理費の範囲などはマスタ管理「クローズ報告」(system-settings `closeReportConfig`)。報告は本人分だけ `CloseReport` に保存。スマホ中心(少ない選択肢はボタン、作成ボタンは画面下に固定)。画面は 上=「新しい報告を始める」、下=「報告履歴」ボタン。「報告テキストを作成」を押すとポップアップで文面を表示し、編集(文面を直せる)・一時保存(コピーせず履歴へ保存)・保存/コピーのボタンがある(報告テキストの常時表示は無し)。
- **個人別数値**(`/personal-stats`): すべての入力は誰でもできる(シート・週目標・部署ストーリー)。月初予算は月末まで入力。実績は今日までの日だけ入力(過去の月も可、未来日はシステム実績も手入力も画面に出さない)。自動の数字もその場で直せる(消すと0、手入力を消すと自動の数字に戻る)。着地見込みは今日までは実績と同じ、明日以降は手入力(未入力は0)。
- **個人別数値 › 通過率**(APシート上部、`pages/personal-stats/FunnelTable.tsx`・`apStats.ts` の `FUNNEL`/`ENTRY_ITEMS`/`computePass`): 日々の入力はコール数/有効数/オーナー接触数/アプローチ/主旨/テスクロ/デモサイト/クロージング/電気(キー `CALLS`/`VALID`/`CONTACT`/`APPROACH_NG`/`SHUSHI_NG`/`TESCRO_NG`/`DEMO_NG`/`CLOSING_NG`/`DENKI_NG`。キー名に NG が残るが意味は「通過数」、画面に NG の語は出さない)+トスアップ/アポイントの実績。各項目は「通過した数」で、率は一つ前の項目に対する通過率(自動、全10個)。表示は デイリー(今日)/週間(日曜〜今日)/累計(月初〜今日)のボタンで切替。指標は管理者だけが入力する全員共通の値で、各項目に「1日の目標件数(数字)」を入れる(11個、system-settings `personalStatsBenchmarks3`、`GET/PUT /personal-stats/benchmarks`)。指標の%は 数字÷一つ前の項目の数字 で自動、指標比=通過率÷指標の%(100%以上で達成)。表は中央揃え。表の上に「アポイントランキング」(`ApRanking.tsx`、全部署のAP・APリーダー、デイリー/週間/累計。出勤日数・トス・アポ・平均値=アポ数÷稼働日数(稼働時間が入っている日)を出し、平均値の高い順)。必要件数の逆算・率の一覧タブは廃止。日別の表は「実績の入力/ストーリー(旧: 予算の入力)」のタブで切り替える。
- 個人別数値の「部署ストーリー」タブは廃止(画面は削除。`DepartmentStoryValue` の `d:`/`w:`/`m:` セルとAPIは残っている)。月間の合計表は数値管理の「ストーリー」に移した。
- **ストーリー**(数値管理の新タブ `/story`。部署ごとに色分け(`STORY_COLORS`)、各部署の上に月間表=月目標(下の表の一番下の枠)・実績(前日まで)・達成率・残り。実績の2列は赤枠、週が終わったら実績・ストーリーの列を部署色で塗りつぶし。ページは `AppLayout` で包むこと、`pages/StoryPage.tsx` + `pages/SummaryStory.tsx` の `StoryTable`。サマリーからは移動): 上から 直販ALL → CH東 → CH西 → CT東。直販ALLは3部署の数字を足した表示専用(あるべき姿は部署ごとに計算して足す)。日曜始まりの週表・5項目 トスアップ/アポイント/商談実施/重説OK/ET、日付の数字はすべて手打ち(前日まで=実績・数字があれば緑、今日以降=同じ欄に予定、数字が無い日は白)。灰色の日は休み(部署・月・日付ごと。土日が初期で灰色、日付を押して切替。灰色の日の数字も集計には入れるが稼働日数には数えない)。実績=週小計(前日まで)/合計、ストーリー=週小計(実績+予定)/当初合計(累計)/あるべき姿(=一番下の週の枠に打つ月の目標÷月の稼働日数×その週までの稼働日数、四捨五入)。保存は個人別数値の部署ストーリーと同じ `DepartmentStoryValue` を別のセル(`sd:日付:項目`/`sg:日付`=1灰色・0稼働日/`st:項目`)で使う。2026年11月のCT東の数字は migration `20261127100000_story_tab_ct_east` で投入(部署名が「CT東」のときだけ)。
- **CB管理**(`/cb-cases`): CB案件の一覧(`CbCase`、`apps/api/src/cb-cases/`)。案件名・申込番号・区分(社販/エネパル違約金/既契約違約金/クレーム/紹介CB)・成約日・MC日・CB金額・ステータス(MC待ち/MC済み/情報回収中/申請済み。申請済みの行はグレーアウト)・備考(金額内訳)、すべて任意。全員で共有、使える役職はタブ表示で制御(API も判定)。PC は一覧でその場編集、携帯はカードを押して編集。
- **トークスクリプト**(`/talk-scripts`、`apps/api/src/talk-scripts/`): APランク(ブロンズ/シルバー/ゴールド。ユーザー管理の `User.talkRank`、最初に開くランク)ごとのベーストーク(`TalkStep`)とアウト返し(`TalkOut`)。全ランク閲覧可。トークの中でアウトを押すとその場に開き、「アウト返し集」タブで単体でも見られる。アウト返しはベーストークの項目ごと(`TalkOut.stepId`)。作成時に項目をチェックで複数選ぶと項目ごとに別々に作り、以後は項目ごとに編集(共有しない)。`stepId` が null のものは項目に紐づかない以前のアウト(`ranks` で表示)。編集画面の「ランクのトークを複製して作成」(`POST /talk-scripts/steps/copy`)で、複製元のランク・トークと作成先のランクを選んでそのまま作成でき、アウト返しも一緒に複製(複製後は別々)。アウト返しには戻るトーク(`TalkOut.returnStepId`、null はアウトが出たトーク。作成時は 出たトーク/次のトーク/トーク指定)を持ち、アウト返しの「〇〇に戻る」でそのトークへ動かして光らせる(`.talk-flash`)。トークの下には「よく出る」(`TalkOut.pinned`、編集画面で切り替え、最大5つ)だけを出し、他は「アウトを探す」(検索・分類で絞り込み、検索時はランク内の全トークから)にまとめる。題名・文面・アウト名・アウト返しは選んだ文字ごとに文字色・塗りつぶしを付けられる(`pages/talk-scripts/richText.tsx`。HTML は保存せず `nameRich`/`bodyRich`/`labelRich` に `[{t,c?,b?}]` で持ち、API の `cleanRich` で #rrggbb だけ受け付ける。プレーンの `name`/`body`/`label` も同じ文字にそろえて検索に使う)。編集は `Role.canEditTalkScripts`(ユーザー管理の役職ごとの設定)、管理者は常に可。
- **トス実績**(`/toss-cases`)の列は元シートの並びに合わせる: トス日/トス時間/次回対応日/対応時間/AP/前確/部署/対応中/店舗名/備考/担当者名/店舗連絡先/地域/住所/提案/進捗/NG理由/リスト/架電or入電/業種/フック/アポ実績入力(アポ詳細の有無で 済/未 を自動表示)/既契約/転送(`TossCase.forwardNote`)/アポFMT(アポ詳細の本文、表示のみ)。「前確FMT生成」は前確OKで自動生成するため列なし。一括投入はこの見出しの表をそのまま貼る(`BulkImportTossCasesModal.tsx`、転送は取り込む・アポ実績入力は取り込まない)。
- **アポ実績**(`/appointments`)は元シートの見た目に合わせる: 見出しは濃い紺(#073763)に白文字(`Column.headerColor`)、自動の並びは ET → 成約 → 保留A/B → 失注系 → リスケ → 新規(その他は新規の後)(`lib/progressPriority.ts`)、進捗の行色はマスタ(ET #4a86e8 / 成約 #c9daf8 / 保留 #b7e1cd / 失注系 #999999 / リスケ #ead1dc / 新規ほか 白。migration `20261201230000_apo_progress_colors`)。一括投入(アポ・トスとも)は店舗名が無い行を取り込まない。アポは店舗名が一致する行も取り込まない。一括投入した案件は、アポ日が前月でも画面で開いている月に入れる(`bulk-create` の `periodMonth`。シートの月に合わせるため。これが無いと前月扱いになり、ETなどエントリー済みの行は前月繰越にも出ない)。進捗の「取次不可」は失注系、「AP戻し」は失注系の次の独立グループ(並び)。アポの一括投入は「内容を確認」で件数(取り込む/重複/空行)と案件の一覧を見てから取り込む(確認ではマスタに選択肢を作らない)。文字色は全部黒(マスタの文字色・セルごとの文字色は使わない)、左の№の列には行の色を付けない(`DataTable plainGutter`)、前月からの未完了もはじめから表示(「前月の未完了も表示」は初期オン)。進捗がETになってもET実績へは自動で反映しない(ET実績側の一括投入で入れる)。進捗の「新規」は「新規訪問」に統一(白。migration `20261201233000_apo_progress_new_visit`、一括投入でも「新規」は新規訪問として扱う)。
- **月単位運用**: トス/アポ/エントリーは `periodMonth`("YYYY-MM"、JST)で月ごとに管理。画面の対象月(`lib/usePeriodMonth.ts`)は開いたとき(再読み込みを含む)必ず当月で、切り替えた月は開いている間だけ他画面へ引き継ぐ(保存しない)。
- **役割別数値**(旧サマリー、`/summary`、`pages/SummarySheetsPage.tsx`): 上から ■前確数値関連(前確担当ごと。マスタ「前確担当者」×トスの前確担当) → ■クローザー数値関連(役職CLのアカウント) → 部署ごとの ■アポインター数値関連(AP・APリーダー)。前確・クローザーの表の上の「該当者の選択」ボタンで、登録アカウント全員からチェックボックスで表示する人を選び、確定で切替(選択は見る人ごとにその端末の localStorage `roleStats.pick.pre:/cl:<ユーザーID>` に保存。未選択のうちは 前確=マスタの前確担当者と同名のアカウント / クローザー=役職CL)。各表の最下行はALL(黄色)。算出方法が未定の列は空欄のまま(ランク・評価・対象外数・成約法人・予算など。指示があり次第、API `department-summary.module.ts` と画面に足す)。API `/department-summary`、名前照合は NFKC + 空白除去。
- **部署別数値**(数値管理の `/dept-metrics`、`pages/DeptMetricsPage.tsx`、API `GET /department-summary/metrics`・`PUT /department-summary/metric-target`): 直販ALL・CH東・CH西・CT東ごとの 項目×指標×実績 の表(見出しはストーリーの部署色、実績の列は赤枠)。指標は手打ちか `=` で始まる関数(R<n>=n行目の指標、A<n>=n行目の実績、+ - * / ( ) %。eval は使わず自前の小さな計算)。割合の行は 95 と打つと95%。指標は `SummaryBudget` に userId=`dept:<部署ID>`(直販ALLは `dept:ALL`)で保存。実績は自動で取れるものだけ(コール数・有効数=個人別数値の流れ `PersonalDailyStat` CALLS/VALID、トスアップ数・前確通過数・商談数=AP・APリーダーのトス/アポ実績)。率は 分子÷分母(分母0は0%): 有効率=有効数÷コール数、トスアップ率=トスアップ÷有効数、前確通過率=前確通過数÷トスアップ数、商談実施率=商談数÷前確通過数。法人成約率=ET法人数÷商談数(ET法人数の実績が未定のため今は空欄)。ET拠点数・複数拠点比率・後確通過率・ET法人数・有効商談数・有効商談実施率の実績も算出方法が未定のため空欄。直販ALLの実績は3部署の合計から計算。
- **申込情報/明細**(`/application-sheets`): 従量・動力を選ばなくても申込情報だけで保存できる。作成したアカウント本人だけが見られる(管理者も他の人の分は見られない。API も `createdBy` で判定)。全体コピーの書式は `lib/applicationSheet.ts` の `sheetText`(ユーザー指定の書式を厳守)。明細写真の OCR はブラウザ内 Tesseract(完全無料方針、有料 API は使わない)。`lib/ocr.ts` は写真を2通りに整えて読み(① 影・色付き背景を均した白黒を自動レイアウトで ② 2値化+表の罫線を消した画像を1ブロックで。拾えた項目が7未満なら加工なしでも)、項目ごとに「もっともらしい」ほうを採用して従量・動力の項目(契約電力会社・供給地点特定番号・お客様番号・住所・契約容量・名義とフリガナ・明細月・料金・使用量・使用期間・力率)へ入れる。読み崩れやすい年・月・「量」は補正、使用期間は約1か月になるよう月を補正。名義が読めなかった・崩れたときは、名前の行だけを加工なしの画像から切り出して大きさを変えながら数回読み直し(`rereadName`)、一致の多い読みを採用する(斜めの写真向け)。東電の払込票(項目名が値の上)は数字の並びで お客さま番号・年月分(8-7=令和8年7月)・金額・契約容量を拾う(写真が荒いと読めない項目あり)。写真は複数同時選択でき、保存した写真は二本指で拡大縮小できる。会社ごとの書式の違いは `extractBillFields` に足していく。作成画面は背景を押しても閉じず、入力中の内容は端末の下書き(`applicationSheet.draft:<ユーザーID>`)に残して、画面を開くと復元する。
- **案件管理の自動タスク**(`apps/api/src/deals/deal-auto-tasks*.ts`、担当はCL、1案件1種類 `Task.sourceKey`): 店サポ解約誘導=有 かつ SW日あり → SW日の月から4ヶ月目の1日10:00(11月→2月1日)/ ファクタ回収期日 → その日の10:00。条件から外れたら自動のタスクは物理削除(人が削除したものは作り直さない)。
- **ET実績**(`/contracts`、`pages/contracts/ContractsListPage.tsx`): 月ごとのシート(`EtEntry`、API `apps/api/src/et-entries/`、1行=貼った表の1行=1地点、値は `values` JSON に見出し名キーで持つ)。列は元シートの見出しのまま(`lib/etColumns.ts` の `ET_COLUMNS`。見出しが空の列は取り込まない、2つ目の「使用量」は `使用量(2)`)。見出し濃紺(#073763)・文字黒・№に色なし、進捗の行色はマスタ管理「ET実績」(カテゴリ `ET_PROGRESS`、ET #4a86e8 / 成約 #c9daf8。migration `20261206040000_et_entries`)。**一括投入はET実績にある**(`EtImportModal`): 見出し行ごと貼り、何月シートに入れるか選ぶ(貼った行は全部その月)。見出し名で列を合わせ、地点番号が同じ行(同じ月)は更新、貼った表で空の欄は既存値を消さない。**案件管理(Deal)には入らない**(SW日の反映は案件管理側の申込番号一致のまま)。**アポ実績の進捗がETになってもET実績へは自動で移さない**。携帯はアポ・トスと同じカード表示(`mobileCard`)。**解約金補填(列「解約金補填（既契約）＋CB」→区分=既契約違約金/「解約金補填（エネパル）」→エネパル違約金)に金額がある行は、CB管理に案件を自動作成**(`EtEntriesService.syncCbCases`、一括投入・セル編集のたびに実行。1行1区分1案件=`CbCase.sourceKey` `et:<EtEntry.id>:<existing|enepal>`、migration `20261206050000_cb_case_source_key`)。案件名=店舗名/申込番号/成約日=重説OK日(無ければET日)/MC日=MCOK日(あればMC済み、無ければMC待ち)/CB金額/備考=自動作成の旨。既存案件は人が直した値を残し、空の項目とCB金額だけ ET実績に合わせる。金額が消えても案件は消さず、人が削除した案件は作り直さない。
  上の集計表(`EtSummary.tsx`): 部署名(CH東/CH西/CT 固定、表記ゆれは会社と東/西で見分ける)/予算/ET/ET進捗/重説OK/重説OK進捗/席数/席生産/ET残件数/デジ着/日々必要件数+直販ALL。ET・重説OKは**ET実績の行を地点番号ごとに数える**(同じ地点番号は1件、地点番号が無い行は行ごとに1件。開いている月のシートだけ)。ET=進捗が「ET」、重説OK=進捗が「ET」+「成約」。予算は手打ち(`DepartmentStoryValue` のセル `eb`、部署・月ごと)。ET進捗・重説OK進捗=件数÷予算(22日稼働終わりが100%、小数第1位)。席数=部署の個人別数値の稼働時間の月間合計÷176h(小数第1位)、席生産=ET÷席数(小数第2位)、ET残件数=予算−ET、デジ着=(ET÷稼働日数)×22(小数なし。稼働日数=ストーリーの灰色でない日のうち今日まで)。日々必要件数は計算式が未定のため空欄。
- **案件管理**の一括投入は、手打ちの値を絶対に上書きしない(`Deal.importedKeys`、`apps/api/src/deals/import-merge.ts`)。
- 案件管理の「SW日を反映」(`BulkSwDateModal.tsx`): 「申込番号」「SW日」列の表を貼ると、申込番号(NFKC・空白除去・大文字化)が一致する案件の SW日 へ反映。新規作成なし、`POST /deals/bulk-create` の updates のみ使うので手打ちは上書きしない。反映と同時に店サポ解約誘導タスク(解約連絡月の1日=SW日の月から4ヶ月目)の有無を確認して無ければ作成し、結果は `bulk-create` の `taskCheck` で返す。 店サポ解約誘導日(`shop_support_cancel_date`)には表の「解約連絡月」の月の1日を入れる。
- 一覧表は共通の `components/DataTable.tsx`(範囲選択・コピー/貼り付け・手動並び替え・行の非表示。複数セルを選ぶと右下に数値の合計・平均・個数を出す)。セル選択中の Enter は 入力 → 確定 → 下へ の順(押して開いたセルも同じ)。移るのは常に1行だけ。入力できないセルは `data-cell-readonly` を付けると、そのセルでの Enter は1回で下へ移る。
- 通知は Web Push(VAPID)。開くたびに購読をサーバーへ登録し直す(`usePushNotifications`)、SW の `pushsubscriptionchange` でも登録し直す。タスク通知は取りこぼしても後から必ず送る(起点は system-settings `taskNotifyCatchupFrom`、それより前の回は送らない)。
- ログインはリフレッシュトークン(ローテーション式)で 1 年保持。端末ごとの系列 `RefreshToken.familyId` で管理し、交換直後(5分以内)の古いトークンは出し直し、それ以外の異常もその端末の系列だけ失効(他の端末はログインしたまま)。更新はタブ間で Web Locks により順番待ち。

## コード
- 周りのコードに合わせる。コメントは日本語で「なぜそうしたか(要望)」を短く書く既存の書き方に倣う。
- リアルタイム反映は Socket(`RealtimeService.emitCaseUpdated` など)。作成・更新時は emit を忘れない。
- 操作ログ(監査)・案件履歴(`CaseHistoryService`)の記録も既存処理に倣う。
- タスク通知: ボタンは 完了 / 10分後通知 / 未完了(通知を閉じるだけで未完了のまま)。`POST /tasks/:id/not-done` 追加、SNOOZE は10分。端末へ1台も送れなかった回は通知済みにせず次の分に再送(24時間で打ち切り)、urgency=high。Web は接続・画面復帰・オンライン復帰で `['tasks']` を再取得(PC/スマホの完了状態のズレ対策)。
