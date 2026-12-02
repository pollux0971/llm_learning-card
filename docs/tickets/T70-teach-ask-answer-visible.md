---
id: T70
deps: [T69]
touches: [apps/teach-card/src/App.svelte, apps/teach-card/src/AskPanel.svelte, apps/teach-card/src/teach-session.ts]
cpu: heavy
budget_usd: 3
status: merged
owner: worker-claude
must_catch:
  - 答案或錯誤字樣出現的那一刻,答案槽(.ask-panel)沒有完整落在「視窗頂到黏底塊頂」之間 可見那條必須紅(六級縮放 × 360×400 與 360×480 × 長卡與短卡,量 getBoundingClientRect)
  - 讀不懂、沒模型、額度、沒問成四種錯誤字樣其中任何一種出現時槽仍在黏底塊後面 錯誤字樣可見那條必須紅
  - 「問中…」出現時槽不在可見區 問中可見那條必須紅
  - 為了讓答案可見而移動黏底塊或按鈕列(按鈕列 y 位移不是 0) 版面那條必須紅(照 T69 與 T49、T50 的量法)
  - 使用者自己捲走之後,同一次回答的第二次輪詢又把畫面捲回來 不搶捲動那條必須紅
  - 槽高不等於 clamp(72px, 40vh, 240px) 的計算值,或同一視窗大小下各狀態(空、問中、答案、錯誤)槽高不同 槽高那條必須紅
  - 槽內捲動時下緣切在字中間而沒有漸層、或槽底沒有 padding(兩個都要) 槽下緣那條必須紅
  - deepen 進行中輸入框 placeholder 仍是長句、或輸入框與狀態行兩句同義同時顯示 deepen 那條必須紅(只留狀態行那句,placeholder 回「問這張卡…」且 disabled)
  - T46、T47、T48、T49、T50、T69 既有測試被改動或變紅 不退步那條必須紅(既有測試檔 diff 要為空)
  - 實作動到 touches 以外的檔 不動的地方那條 diff 必須有輸出
---

# 工單 T70:「問 AI」的答案要看得到

> 狀態:起草 2026-12-01(協調者 -16),依技術顧問 -a4 2026-12-01 對 T69 @manual 的裁決。**依賴 T69(已合,origin/main 3ee2ea2)。** 決策見 ADR-086;證據 `docs/reviews/T69-manual-2026-12-01.md`(分支 `t69-manual` a26cd69)的 F1、F2、F3。
> 實作:worker(Claude);紅測試與渲染測試:測試 agent(-ff);驗收:驗收 agent(-1d);`@manual`:前端(-59)量、顧問判。
> **擋 07 phase-6 done**:問了卻看不到答案,等於功能沒做成。使用者在等這個功能(I4 試用因此暫停),優先序最高。

## 問題(T69 @manual F1)

照人實際用法(捲到底 → 打字 → 按「問」),答案槽長在輸入列下面,捲動位置沒變,整個落在不透明的黏底塊後面。回答剛出來時槽露出的高度:長卡 360×400 與 360×480 六級縮放全是 0 px;短卡 360×400 z1 以上 0、360×480 部分可見。使用者只看到「下一個」變橘;讀不懂、沒模型、沒問成連亮都沒有,看起來什麼都沒發生,要自己再往下捲。自動測試只量了版面不動,沒量「回答出來時看不看得到」。

## 範圍(顧問裁,全部照做)

1. **出現時捲到可見**:答案、四種錯誤字樣(讀不懂、沒模型、額度、沒問成)出現的那一刻,把**可捲內容區**捲到讓答案槽整個可見(`scrollIntoView({ block: 'nearest' })` 或等效)。槽要設 `scroll-margin-bottom` = 黏底塊的實際高度,不能停在黏底塊後面。**只捲內容**:黏底塊與按鈕列的位置不動(T69 規則「按鈕列 y 位移 0」照舊)。**不選「黏底區上移」**(會動到按鈕列,違反 T69 裁決與 T49、T50)。
2. **「問中…」也一樣**:「問中…」出現時(狀態行在槽裡)同樣捲到可見。
3. **不搶捲動**:使用者自己捲走之後,同一次回答不再搶捲動。**只在狀態轉換那一刻捲一次**(空 → 問中、問中 → 答案或錯誤);輪詢第二次拿到同樣狀態不捲。
4. **槽高固定(F2)**:槽高改成隨視窗高的固定值 `clamp(72px, 40vh, 240px)`。同一視窗大小下固定,不隨內容變,所以不跳(T69 的「送出後固定、按鈕列 y 位移 0」精神照舊;原本的 4.5rem 取代為這個 clamp)。360×400 視窗 = 160px。內容超出仍在槽內捲,但**下緣要有漸層或 padding,不切在字中間**。
5. **deepen 進行中只留一句(F3)**:輸入框 placeholder 回「問這張卡…」並 `disabled`;只留狀態行那句「正在產生更深入的卡片,好了再問。」(T69 已定),兩句同義不並存(指問答區裡輸入框 placeholder 與狀態行都在說「深入中,等等再問」這兩句)。**整頁另有 T44 的生成訊息(「可能要等幾十秒」加取消),屬不同用途,保留**(顧問 2026-12-01 裁 A);既有 T44、T45、T69 的測試不動。**位置(顧問 2026-12-01 裁 B,取代 A 與 C):deepen 進行中,狀態行疊在 .dock 範圍內、蓋住當時已停用的按鈕列,不改 dock 大小與按鈕列位置。條件:(1) 狀態行矩形整個在 .dock 矩形內(容差 ≤1px),不伸進內容區;不透明底、字不被切,elementFromPoint(矩形中心) 回到那個 <p>;(2) 版面不變——dock 高、按鈕列 y、內容區 scrollHeight 在狀態行出現與消失前後都不變(容差照 T69);(3) 不排除任何元素:顯示期間畫面上每個可用(非 disabled)的按鈕、連結、輸入,elementFromPoint(它的中心) 要回到它自己(含 T44 生成訊息的「取消」);另外狀態行矩形底下的每顆按鈕在那一刻都必須是 disabled(要量,不能以「本來就停用」為前提;有一顆不是 disabled 就停下回報);(4) 六級縮放 × 360×400/480/700 × 長短卡 × 捲到底/頂都量;(5) 讀屏:狀態行本身 role="status"(等於 aria-live=polite),整頁 live 區 ≤1 且沒有 assertive,加一條紅測試;(6) T45/T46/T47/T48/T49/T50/T69 既有測試檔 diff 為空且全綠。位置類結論一律附量測數字。**

## 紅測試(-ff 寫,開發 worker 不改)

用真 Chrome 渲染(照 T69 的 `t69-render-support.ts` 與 `openApp` 加假 client),不收原始碼字串比對(SKILL §4g 第 29 條)。

| 代號 | 量什麼 | 基底上 |
|---|---|---|
| a | 六級縮放 × 360×400、360×480 × 長卡、短卡:答案出現後槽的 `getBoundingClientRect` 完全落在「視窗頂 ~ 黏底塊頂」之間 | 紅 |
| b | 四種錯誤字樣各一次,同 a | 紅 |
| c | 按鈕列 y 位移仍 0(捲動內容造成的黏底小數位移 0.38–0.48 px 是 T67 就有的,量法照 T69 的容差,不放寬) | 綠 |
| d | 使用者自己捲走後,poll 到第二次狀態不再捲(只在狀態轉換那刻捲一次) | 紅 |
| e | 槽高 = clamp 值,同視窗大小下空、問中、答案、錯誤各狀態相同 | 紅 |
| f | 槽內內容超出時,下緣要有 padding(捲到底最後一行離下緣至少 4px)且有漸層(兩個都要;顧問 2026-12-01 同意)(量法由測試 agent 定,例如最後一行文字不被槽下緣裁到一半) | 紅 |
| g | deepen 進行中 placeholder 為「問這張卡…」且 disabled,畫面上只有一句狀態行 | 紅 |
| h | 不退步:T46–T50、T67、T69 既有測試原樣綠(既有測試檔 diff 為空) | 綠 |

**既有測試如與新規則衝突**(例如 T69 寫死 4.5rem 的斷言):由測試 agent 在紅測試 commit 裡改並說明,標「待顧問覆核」;**開發 worker 不改任何測試檔。**

## 驗收條件

1. `VITEST_MAX_WORKERS=1 npx vitest run apps/teach-card packages/ui-shared` 全綠。
2. `NODE_OPTIONS=--import=tsx npx cucumber-js --tags "@teach-card and @phase-6 and not @manual" --format summary` 全過(`.feature` 0 行改動)。
3. T46–T50、T67、T69 既有測試與場景全綠。
4. must_catch 每一條:在驗收 worktree 做那個改壞,對應測試紅,記失敗訊息原文,還原再綠。**變異**:`teach-session.ts` 與 `AskPanel.svelte` 中新增的捲動與狀態轉換邏輯要跑目標變異(`npm run mutate`,驗收者跑,附完整指令),存活者分類。
5. `@manual`(前端量、顧問判):照 T69 @manual 的流程(捲到底 → 打字 → 按「問」),答案或錯誤字樣出現時使用者看得到;六級縮放 × 兩種視窗 × 長短卡;按鈕列 y 位移 0;槽下緣不切字。證據放 `docs/reviews/T70-manual-<日期>.md`。
6. `git diff --stat <基底>...<分支>` 只有 touches 列的檔加測試檔。`.feature`、`contracts/`、`prompts/` 0 行。
7. learning/ 開工、收工各量一次(唯一量法),前後相同。

## 受保護的檔

- 任何 `.feature`、`contracts/`、`prompts/`、`raw/`。
- `packages/core/`、`packages/ui-shared/src/hud/`、`apps/test-card/`、`apps/desktop/src/webview/review-client.ts`。
- 所有 `*.test.ts`、`features/steps/**`、`t69-render-support.ts`(測試 agent 的)。

## 怎麼跑

```bash
VITEST_MAX_WORKERS=1 CARGO_BUILD_JOBS=2 npx vitest run apps/teach-card packages/ui-shared
npx tsc --noEmit
npm run check:steps
npm run boundaries
```

- 帶 Chrome 的 vitest 與 cucumber 是重活,先跟協調者拿位子(i9)。跑 Chrome 渲染測試前在 i9 要 `unset DBUS_SESSION_BUS_ADDRESS DISPLAY`(T69 驗收踩過:否則「等不到 Page.loadEventFired」)。
- 不跑 `npm run check:all`、不跑變異(那是驗收者的)、不跑 `tauri dev`。

## 不在範圍

- 側車、協定、prompt、路由(T68)。
- 問答存檔、跨卡討論、自動跳卡(ADR-086)。
- Markdown 渲染 AI 回答。
- 黏底塊與按鈕列的任何位置、大小改動(例外:deepen 進行中,狀態行疊在 .dock 範圍內、蓋住當時已停用的按鈕列,不改 dock 大小與按鈕列位置;顧問 2026-12-01 裁 B)。

## 預算與派工

`budget_usd: 3`,Claude worker 一次一個,超過就停下來回報;額度線(`7d` 比開工漲超過 3 個百分點、`5h` 超過 80%)照舊。LLM 真呼叫:0。
worktree 一個,從 `/data/python/llm_learning-cards-workers` 開,基底是 origin/main 加 T70 紅測試。落點 `apps/teach-card/src/`。派工歸協調者。工單不用 autopilot、decision-record 等 skill。

## 觀察(不擋 T70)

- **O1(顧問 2026-12-02,同日更新)**:短卡縮放 1.1 捲到頂時,「例子」summary 整個在不透明 .dock 底下(既有黏底行為,T47/T69;i9 量到 summary [34.8, 264.7, 326.2, 289.7]、.dock 上緣 237.9),狀態行出現前就點不到,不是 T70 新增。T70 測試:g4 捲到頂以「出現前基線」排除這類元素並把它們列在輸出;**捲到底一律從嚴,每個可用元素(含 summary)都要點到自己**;g4c 照舊要求不新增遮蓋(容差 0.5px)。-59 @manual 的短卡那張改拍「捲到底」,確認 summary 看得到也點得到。
- **實作要點**:狀態行要加 z-index:1(丟棄式第一版沒加,按鈕疊在狀態行上面)。

## @manual 結論補註(顧問 2026-12-02 判通過)

證據 `docs/reviews/T70-manual-2026-12-02.md`(-59,19 輪 970 張)。

- **F1、F2 收**:360×400 加子卡兩排按鈕的極端組合,槽下緣 2.3–2.6px 在黏底塊後面(被蓋的只是槽底漸層,字都在可見區),答案後輸入列被捲出上緣(再問要先往上捲約 37px)。記為已知限制,低優先另開 T71(草稿、不派、不擋)。
- **F3 收**:上面「範圍」第 5 點條件 (2)(dock 高、按鈕列 y 不變)量的是**狀態行出現與消失**。子卡因 `canBack` 變動(深入時「回上一層」被拿掉,T43 既有行為)造成的黏底塊變化不算 T70 的退步。
- **O1 收**:短卡縮放 ≥ 1、視窗 360×400 捲到底時「例子」summary 看不到,是被捲出內容區上緣(z1.1:5.34–30.34 對捲動區上緣 37.97),不是在黏底塊後面;中間位置都點得到。360×480、360×700 捲到底看得到也點得到。
