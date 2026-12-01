# 驗收證據 T69(07 phase-6 下半「問 AI」畫面)

> 驗收角色(-01)。被驗:`t69-impl` = `2852c39288bdcfe3004fbb299eef5f85f6e05df0`(已含測試分支 `t69-red2` = `b1d506b`)。
> 開跑與跑完的 tree sha:`8de8a4027ae8ffb8d9b4950d24fdafbf09fea77e`(i9 乾淨簽出,無 `.env`)。日期 2026-11-27。
> 紅測試驗收(基底):`t69-red` = `5f5e20b`,tree `9c056a58c3f7bd3051a0dbe2c23b03b724ce769f`。
> 我不合併、不 push。結論由顧問裁。

## 1. 基底紅(t69-red 5f5e20b)

`t69-ask-render.test.ts` 在沒有「問 AI」畫面的基底上:44 條 → **40 紅、4 綠**。綠的 4 條是「不退步」類:沒回答時區塊是空的、學完了沒有輸入框、沒在生成時沒有那行字、App.svelte 只有一個 `{@html}`。紅因都是「畫面上找不到 placeholder 是『問這張卡…』的輸入框 / `.ask-panel` / `AskPanel.svelte`」,不是比字串。
cucumber dry-run:`@teach-card and @phase-6 and not @manual` 12 場景、53 步、0 undefined。`check:steps`、`boundaries`、`tsc` 在紅分支上全過。

## 2. 全綠實證(t69-impl,i9)

| 項目 | 結果 |
|---|---|
| `npx tsc --noEmit` | 0 |
| `npm run boundaries` | PASS(422 檔) |
| `npm run check:steps` | PASS(1413 個定義、無重複) |
| `VITEST_MAX_WORKERS=1 npx vitest run apps/teach-card packages/ui-shared` | **51 檔全過**(678 s);其中 t69-ask-render 44、t48-fold 15、t69-ask-states 6、t69-ask-flow 4 |
| cucumber `@teach-card and not @manual`(含 p1–p5 回歸) | **44 場景 / 201 步全過** |
| cucumber `@teach-card and @phase-6 and not @manual` | **12 場景 / 53 步全過** |

事故(如實記):第一次 cucumber 跑出 13 條紅(EMFILE:`watch` 開檔數用盡)。原因是我先前中止 Stryker 時 Chrome 變孤兒(Stryker 的 command runner 逾時殺 vitest,不殺它開的 Chrome),累積約 700 個行程,i9 load 到 388。我只用「行程 cwd 在 `/data/python/wt/t69*`」清我自己的行程後重跑,**44/44 全綠**。不是功能問題。

## 3. 測試作者檢查

`git diff --name-only t69-start...t69-impl` 的測試檔:`t48-fold-rerender-render.test.ts`、`t69-ask-flow-render.test.ts`、`t69-ask-render.test.ts`、`t69-ask-states-render.test.ts`、`t69-render-support.ts`。逐檔 `git log t69-start..t69-impl -- <檔>`:**只有 `b1d506b`(測試角色的 `t69-red2` commit)**;實作的 commit(30cb381 … 2852c39)沒有碰任何測試檔。本專案所有 session 共用 git 使用者,作者欄位分不出人,以「哪個 commit 碰測試檔」判。
實作 diff 的檔:`App.svelte`、`AskPanel.svelte`、`teach-session.ts`、`docs/reviews/T69-implementation.md`,無受保護檔。

### 既有測試被改的兩處(`t69-red2` 做的,顧問裁定)
1. `t48-fold-rerender-render.test.ts`:f 組量按鈕矩形,現在多了「問」按鈕,前提斷言與迴圈都把「問」納入(**更嚴**:多量一顆,位移門檻不變)。
2. `t69-ask-render.test.ts`:撤回「輸入框在黏底塊之前 / 問答區塊不在黏底塊」兩條位置限制(顧問 11-27 裁:問答區放內文與按鈕列之間),並把「沒回答時高 0」改為「沒有字、沒有按鈕」(答案槽改成送出才展開)。**這是放寬**,理由寫在 commit 與測試註解;位移規則改由新檔 `t69-ask-states-render.test.ts`(送出後第一幀為基準,各狀態矩形差 0、`.hud-body.scrollHeight` 不變)管。

## 4. 自選改壞(24 個,在 t69-impl 的獨立簽出,每個改一處、跑 t69 三個渲染檔 `--bail 1`、還原)

結果:**抓到 17、存活 7**。腳本在驗收分支 `docs/reviews/` 以外,未進版控。
還原後 `git status --porcelain` 乾淨(`RESTORED-CLEAN`)。

| # | 改了什麼 | 結果 | 失敗訊息(節錄) |
|---|---|---|---|
| Z1 | 亮 continue 後自己按「下一個」 | 抓到 | `亮的按鈕要剛好是「下一個」: expected [ '預檢請求', '下一個', '換類別', '深入這個' ] to deeply equal [ '下一個' ]` |
| Z2 | 亮時標籤加左右 padding(推動版面) | 抓到 | `亮的方式不推動版面: expected '「下一個」動了:前 [16.19, 329.86, 71.58, 34.1…' to be ''` |
| Z3 | 錯誤字樣加 style 屬性 | 抓到 | `expected [ Array(1) ] to deeply equal []`(paletteProblems) |
| Z4 | 暫定底色寫死 `rgb(...)` | 抓到 | `expected [ Array(1) ] to deeply equal []`(paletteProblems 抓到非 --hud-* 色) |
| Z5 | 追問送出前 trim(不逐字) | 抓到 | `expected [ { question: '第一個問題' }, …(1) ] to deeply equal [ { question: '第一個問題' }, …(1) ]`(第二筆不是原字,含前後空白的追問被 trim) |
| Z6 | 拿掉送出中兩道防線 | 抓到 | `送出中輸入框停用: expected false to be true` |
| Z7 | 拿掉換卡時兩處 clearAsk | 抓到 | `晚到的舊回答不能出現在新卡: expected '資安\n原始\nLevel 0\n跨來源資源共享…' not to contain 'LATE-ANSWER-OLD'` |
| Z8 | 出錯時「下一個」被停用 | 抓到 | `unreadable:不亮: expected [ '下一個' ] to deeply equal []`(「下一個」被停用,計算後樣式與沒亮時不同) |
| Z9 | deepen 進行中沒停用輸入 | 抓到 | `生成中輸入框停用: expected false to be true` |
| Z10 | 拿掉所有世代檢查(晚到進新卡) | 抓到 | `晚到的舊回答不能出現在新卡: expected '資安…' not to contain 'LATE-ANSWER-OLD'` |
| Z11 | 答案槽高度不固定 | 抓到 | `expected '送出後第一幀 → 答案出現後:內容總高度(.hud-body.scroll…' to be ''` |
| Z16 | catch 沒收尾(「問中…」卡住) | 抓到 | `被拒絕之後輸入框不能卡著;畫面文字:資安…` |
| Z25 | 輪詢不等(pause 0) | 抓到 | `三秒內不超過 8 次(間隔照 deepen,不狂打):3880: expected 3880 to be less than or equal to 8` |
| Z26 | 任何先備都亮 | 抓到 | 亮的按鈕要剛好是那一顆(Z26 在第 218 秒才紅:整組先備亮的測試較慢) |
| Z28 | 拿掉三處 dismissLit | 抓到 | `按過別的按鈕之後亮要收掉: expected [ '下一個' ] to deeply equal []` |
| Z29 | deepen 開始沒清 ask | 抓到 | `深入開始時舊的 ask 丟掉,晚到的回答不能出現: expected '資安\n原始\nLevel 0\n同源政策…' not to contain …` |
| Z30 | 四種錯誤字樣其中兩句改成一樣 | 抓到 | `budget:要顯示「今天的 AI 額度用完了,明天再問。」;畫面文字:資安…` |
| Z31 | 追問上限 5 | 抓到 | `最多 3 個: expected [ '五一', '五二', '五三', '五四', '五五' ] to deeply equal [ '五一', '五二', '五三' ]` |
| Z32 | 暫定永遠顯示 | 抓到 | `雲端的回答不標暫定: expected '暫定 CLOUD-ANSWER  ' not to contain '暫定'` |
| **Z12** | `.ask-panel` `overflow-y:auto → visible` | **存活 — 等價** | `overflow-x:hidden` 已讓 `overflow-y` 的計算值變 `auto`(CSS 規則),實際沒變 |
| **Z14** | 追問按鈕不加 `disabled` | **存活 — 近等價** | `follow()` 內有同一道 `if (disabled) return`,行為相同;只差 DOM 的 disabled 屬性(視覺/無障礙) |
| **Z21** | 打的問題不 trim 就送 | **存活 — 規格沒寫** | 工單只說「空白不送」;追問逐字有測,打字輸入是否 trim 規格沒定 |
| **Z22** | 送出後輸入框不清 | **存活 — 規格沒寫** | 同上 |
| **Z15** | 輪詢回「沒在問、也沒結果」不當失敗(拿掉 throw) | **存活 — 測試缺口** | 側車放棄 ask 後(例如別的視窗 deepen)window 會永遠「問中…」每 500 ms 輪詢;實作目前有 throw(當 failed),**只是沒測試鎖住** |
| **Z17** | 再問時,舊的亮沒立刻收(等答案回來才換) | **存活 — 測試缺口(輕)** | 規格「再問一次,亮就收掉」;測試只在答案回來後量 |
| **Z18** | 錯誤字樣顏色 = 一般字色 | **存活 — 測試缺口(輕)** | 規格要「錯誤色」;測試只驗顏色落在 `--hud-*` 色盤內,沒驗錯誤字樣不同於一般字 |

必擋條目(must_catch)逐條都有對應的「抓到」:亮了就按(Z1)、推動矩形(Z2)、style/非 `--hud-*`(Z3、Z4)、追問不逐字(Z5)、可連送(Z6)、舊問答殘留(Z7)、沒模型時下一個被停用(Z8)、deepen 進行中沒停用(Z9)、晚到進新卡(Z10)。

**缺口清單(請測試角色補,不需改實作):** Z15(輪詢拿到「沒在問也沒結果」要收成失敗字樣、輸入框恢復)、Z17(再問送出那一刻舊亮就收)、Z18(錯誤字樣的計算後顏色不等於一般答案字色)。

## 5. 位移量測(短卡 / 長卡 × 360×480 / 360×400)

量法:`rects`(含「問」)在捲到頂與捲到底各量一次。fixture 的「短卡」內容高度 732 px(比視窗高),所以短卡也是捲動版面。

| 比較 | 黏底三顆按鈕(下一個/換類別/深入這個) | 「問」按鈕 |
|---|---|---|
| 送出前 → 送出後第一幀(捲到頂) | 0 px | 0 px |
| 送出前 → 送出後第一幀(捲到底) | 0.39 px(捲動小數) | **78 px**(答案槽在它下面展開,內容變高,它在畫面上往上移;不是黏底塊) |
| 第一幀 → 答案 / 再問等待 / 錯誤 / 長答案(頂與底) | **0 px** | **0 px** |

- 內容總高度(`.hud-body.scrollHeight`):送出前 732(短)/2204(長)→ 送出後 810/2282(+78),之後各狀態不變。
- 內文到按鈕列距離:送出前 45.2 px(T47 c ≤ 60 成立)→ 送出後 123.6 px(答案槽 4.5rem 展開的結果;T47 c 量的是沒有問答時的畫面)。
- 橫向捲動 0;黏底距離(捲到底)0.1–0.5 px,不超過 T50 的 ≤ 2。
- 與測試角色的結果一致:它的基準是送出後第一幀,各狀態矩形差 0。**我多量的是「送出前 → 第一幀」:黏底按鈕 0 px,不推動;但內文到按鈕列的距離在送出那一刻拉長 78 px(設計選擇,顧問 11-27 裁定接受)。**

## 6. 變異(Stryker)

設定 `stryker.t69-ask.json`:`AskPanel.svelte` 全檔 + `teach-session.ts` 問答段(125–160、262–284、309–312、336–344、412–452、468–480)+ `App.svelte` 118–126(亮先備函式);測試 = t69 三個渲染檔(`--bail=1`,`MUTATE_TEST_GLOB`),concurrency 2、`VITEST_MAX_WORKERS=1`。命令 `npm run mutate -- stryker.t69-ask.json`,跑在 `t69-impl` 2852c39 的乾淨簽出(`reports/mutation/2852c39-t69-ask.json`,i9)。
(第一輪跑到 40/268 時我中止並清了孤兒 Chrome;第二輪加每 45 秒回收 6 分鐘以上殘留的腳本重跑,**11-27 12:45 起、11-28 06:13 結束,歷時 1048 分**——期間 i9 連線中斷,未受影響。)

| 檔 | 分數 | 抓到 | 逾時 | 存活 |
|---|---|---|---|---|
| App.svelte | 100.00 | 15 | 0 | 0 |
| AskPanel.svelte | 100.00 | 42 | 2 | 0 |
| teach-session.ts | 99.52 | 200 | 8 | 1 |
| **全部** | **99.63%**(標準級門檻 ≥ 80%) | 257 | 10 | 1 |

存活 1 個(逐個分類):
- `teach-session.ts:475`(`deepen()`):`const hadAsk = asking || askShown !== undefined` → `&&`。**測試缺口(顧問 -a4 裁定,不算等價)**:`hadAsk` 決定 clearAsk 之後要不要立刻 `emitChange()`;在「只在問中(無答案)」或「只有答案(不在問)」時,`&&` 會讓深入一按下去畫面不立刻通知,要等 `teachDeepen` 回來才更新。(我原先判近等價,理由是 deepen 之後自己會 emit,但那是 `teachDeepen` 回來之後,不是按下的當下——更正。)待 `-ff` 補兩條測試(深入按下的當下:問中 → 「問中…」立刻收;只有答案 → 答案立刻收),之後只重跑受影響行的變異。

逾時 10 個(分數已把逾時算作抓到;Stryker 的逾時 = 變異讓測試卡住或超過 240 s):`AskPanel.svelte:21`(`event.key === 'Enter'` / `true`:每個鍵都送出,輸入框立刻清空,輸入類測試卡住)、`teach-session.ts:126, 133, 150, 265`(恆真條件 / 把 `asking`、`generating` 改成 `true` → 輸入永遠停用,等輸入的測試等不到)。**這些是「會卡住的變異」,屬真抓到的類型;但要註明:這一輪 i9 的 load 當時不明,逾時型不能證明是被某條斷言抓到。** 若要更嚴,可把這 10 個個別在低 load 時重跑;不影響 ≥ 80% 的結論(把 10 個逾時全部當存活,分數是 (257)/(268) = 95.9%)。

注意:Z15 / Z17 / Z18 的缺口(第 4 節)不會讓這個分數變差,也不會被它看見 —— Stryker 的存活只算「這些測試沒抓到的變異」;`t69-red3` 補測會加進它們。

## 7. 使用者資料前後(learning/,唯一量法)

前(2026-11-27 12:0x,筆電主簽出):**68 檔 / `f2f12943f07610f1` / 帳本 128 行**;`~/.cache/llm-learning-cards` 498。
後(2026-11-30,筆電主簽出,收尾量):**68 檔 / `f2f12943f07610f1` / 帳本 128 行**;`~/.cache/llm-learning-cards` 498。**前後相同。**(我全程只從自己的簽出跑,i9 與筆電的測試用暫存目錄,沒碰真的 learning/。)

## 8. 花費

LLM 真呼叫 0(測試全用假側車)。CPU:i9 約 3 小時(含一次我造成的 load 事故)。預算 3 美元不適用於我。

## 9. 結論

**功能面通過,有 4 處測試缺口待補(Z15、Z17、Z18、teach-session.ts:475;不阻擋實作)。**
- 全綠實證:tsc 0、boundaries/check:steps PASS、teach-card + ui-shared 51 檔全過、cucumber @teach-card 44 場景(含 phase-6 12 條、p1–p5 回歸)全過。
- 測試作者:測試檔只來自測試角色 b1d506b;實作 commit 沒碰測試;既有測試被改兩處(t48 更嚴、t69-ask-render 位置限制撤回〔放寬〕,均為顧問裁定)。
- 必擋 9 類改壞全部抓到;自選 24 個抓 17、存活 7(等價 2、規格沒寫 2、缺口 3:Z15、Z17、Z18)。
- 變異 99.63%(≥ 80%),唯一存活(teach-session.ts:475)是測試缺口,待補測。
- 位移:第一幀之後各狀態、頂與底、短/長卡、360×480 / 360×400,黏底按鈕與「問」 0 px;送出那一刻「問」(捲到底時)移 78 px、內文到按鈕列距離 45.2 → 123.6 px(答案槽展開,顧問已裁定接受)。
- learning/ 前後相同(68 / `f2f12943f07610f1` / 128 行)。
- 缺口請測試角色補(`t69-red3` 已在處理):Z15、Z17、Z18,加上變異存活 `teach-session.ts:475`(深入按下當下要立刻清掉問中/答案)。實作是否在 Z15 的情境把「沒在問也沒結果」收成失敗字樣,現行實作有 throw 已做到,只缺測試鎖。
- 事故:我中止 Stryker 時 Chrome 孤兒造成 i9 load 事故(已清我自己的行程、cucumber 重跑全綠);**之後停 Stryker 一律附回收腳本:殺整個行程群組,並只清「cwd 在我自己簽出底下」的行程(不碰別人的),再確認 load 回正常**(協調者 -16 要求)。

## 10. 第二輪:t69-red3(031ff8f)補測後的收口

**4 處缺口全部關閉;teach-session.ts:475 被殺(5 個變異全 Killed,逾時型 0)。**

- 測試作者:`git diff --name-only t69-impl...t69-red3` 只有 3 個測試檔(`t69-ask-z-render.test.ts`、`t69-deepen-clears-ask.test.ts`、步驟檔),作者全是測試角色;實作 0 行。
- 綠:tsc 0、boundaries 424 PASS、check:steps PASS、vitest 53 檔、cucumber @teach-card 44/44(i9);協調者另回報 -ff 在 impl 上 apps/teach-card 28 檔 441 條全綠。
- 缺口收口(在 impl 上改壞,新測試轉紅,原文):
  - Z15:「要顯示「沒問成,請再問一次。」,不能永遠「問中…」」
  - Z17:「再問、新答案還沒回來:舊的亮已經收掉: expected [ '下一個' ] to deeply equal []」
  - Z18:「unreadable:錯誤字樣的字色要是 --hud-fail(rgb(179, 29, 40)),不是一般字色(rgb(51, 51, 51))」
  - 475:「深入一開始(回應之前)就要通知畫面重拉,否則「問中…」會掛到深入回應: expected 1 to be greater than 1」
- 只對受影響行重跑 Stryker(i9 重開機後,16:11–16:17,並行 2、VITEST_MAX_WORKERS=1、timeoutMS 900000、dryRunTimeoutMinutes 25,5 個 t69 測試檔,範圍 teach-session.ts:473–477,共 9 個變異):**9/9 Killed、存活 0、逾時 0、無覆蓋 0,分數 100.00%。**
  - 第 475 行的 5 個:ConditionalExpression true / false / false、LogicalOperator `asking && askShown !== undefined`、EqualityOperator `askShown === undefined`,全 Killed(原本存活的就是這一行)。
  - 476 CallExpression、477 ConditionalExpression ×2、CallExpression,全 Killed。
  - 報告:i9 `~/…/reports/mutation/.raw-t69-475.json`(簽出 031ff8f);輸出 `~/t69-475-stryker.out`。
- 之前 23:36 起的較大範圍(125–160、262–284、412–452、468–480)重跑被 i9 15:02 重開機中斷(進度 86/189,0 存活、2 逾時型,未完成),**不計入結果**;協調者改要求只看 475。
- 環境教訓:i9 上跑 Chrome 渲染測試前要 `unset DBUS_SESSION_BUS_ADDRESS DISPLAY`,否則頁面載不進(`等不到 Page.loadEventFired`,Stryker 乾跑 5 分鐘逾時,前三次失敗都是這個)。單跑 t69-ask-flow 檔 unset 後 15 秒過。
- 回收腳本:`~/t69k-reaper.sh`(每 45 秒,逐行程看 /proc/PID/cwd,只殺 cwd 在 `/data/python/wt/t69k` 底下、超過 6 分鐘的 chrome/vite/esbuild;不用 pkill -f)。結束後收掉。
- learning/ 前後相同:68 / `f2f12943f07610f1` / 128 行;筆電 `~/.cache/llm-learning-cards` 498 夾,前後不變。

結論(更新):**通過。** 4 處測試缺口(Z15、Z17、Z18、475)已由 t69-red3 補上並以改壞證實;變異 99.63% 全域 + 受影響行重跑 100%。
