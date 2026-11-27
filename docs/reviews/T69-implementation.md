# T69 實作紀錄(worker)

環境檢查(開工第一步輸出):`UNSET`、`UNSET`、`ls: cannot access '.env': No such file or directory`。

## 做了什麼

- `apps/teach-card/src/teach-session.ts`:加問 AI 的狀態(`asking`、`canAsk`、`ask`、`askLit`)與 `ask(question)`:`teachAsk` 回 `{asking:true}` 後,每 `POLL_INTERVAL_MS`(500 ms,同 deepen)用 `teachAskPoll` 輪詢;`askGeneration` 讓換卡後晚到的回答作廢;`run()`(下一個、換類別、先備、open)與任何 `apply` 的卡不同時 `clearAsk()`;按任何動作 `dismissLit()`(亮收掉、回答留著);四種錯誤固定字樣;壞掉的 ask 回應一律當 `failed`。`client` 型別用 `Partial<Pick<…,'teachAsk'|'teachAskPoll'>>`,既有測試的假 client 不用改。
- `apps/teach-card/src/AskPanel.svelte`(新):輸入列(`HudField` + `HudButton`「問」)、`.ask-panel`(純文字回答、「暫定」、「AI 建議先複習基礎。」、追問按鈕最多 3 個逐字送出)。「問中…」與「正在產生更深入的卡片,好了再問。」畫在輸入框裡面(絕對定位,不佔高度),所以不推動任何按鈕。Enter 送出、組字中不送、空白不送。
- `apps/teach-card/src/App.svelte`:掛 `AskPanel`(`.lc-scale` 之後、黏底塊之前);亮按鈕用 `span.slot.lit`(`display: contents`)包住按鈕,只改 `::before` 框線色與標籤底色,值為 `var(--hud-accent)`、`var(--hud-accent-wash)`。

## 測試結果(筆電,Chrome 真渲染)

- `VITEST_MAX_WORKERS=1 CARGO_BUILD_JOBS=2 npx vitest run apps/teach-card/src/t69-ask-render.test.ts`:`Test Files  1 passed (1)`、`Tests  44 passed (44)`(亮按鈕調成 `--hud-accent-wash` 之後;第一輪 3 條紅是 color-mix 不在設計色)。
- 整個 `apps/teach-card`(最後一次改動「輸入列下緣吃進按鈕列 margin」之後):`Test Files  1 failed | 23 passed (24)`、`Tests  6 failed | 414 passed (420)`。6 條紅全在 `t48-fold-rerender-render.test.ts` f 組,原因見待協調。
- 上一輪(改 margin 前)T47/T49/T50/T67 渲染測試:T47 短卡 c 超出 60 px 一條紅,已修(單跑 `-t 短卡` 11 passed);最後整個資料夾那次它是綠的。
- `npx tsc --noEmit`:無輸出(過)。`npm run boundaries`:`gate=boundaries result=PASS scanned=420`。`npm run check:steps`:`gate=step-dup result=PASS scanned=2771`。
- `npx svelte-check`:5 個 error 全是既有的(HpBar、HudPanel、window-controls 解析),無一個在 T69 三個檔。
- 沒跑:cucumber、變異、`check:all`、`--live`。

## 待協調

1. **`apps/teach-card/src/t48-fold-rerender-render.test.ts` 第 367 行**:前提 `Object.keys(first.rects).sort()` 要剛好 `['下一個','換類別','深入這個']`,它量 `document.querySelectorAll('button')` 全部按鈕(第 161 行),新的「問」按鈕(T69 測試規定必須存在)進了清單,6 條 f 場景紅。T69 的 `t69-render-support.ts` 的 `rects` 已排除「問」。需要測試 agent 在 t48 的量法裡排除 `.ask-panel` 外的「問」按鈕(同 T69 做法);實作這邊無法避免。
2. 版面取捨:T47 c(短卡按鈕列離內文下緣 ≤ 60 px)讓輸入列下緣在「還沒有回答」時用負 margin(-0.75rem)吃進按鈕列上方的間距;有回答時不吃(避免最後一行被黏底塊蓋住)。`@manual` 觀感請前端確認短卡有回答前後的跳動。
3. 沒在 i9 跑,全在筆電跑完(load < 1)。

## 第二輪(版型丙,協調者 -13 / 顧問裁)

- `teach-session.ts`:`deepen()` 開始時 `clearAsk()`(作廢在途 ask、收掉問答與「問中…」,有東西才通知畫面),不會出現「沒問成」。ask 被拒(bad-request,丟錯)走 catch → failed 字樣、`asking=false`,輸入恢復。
- `AskPanel.svelte`/`App.svelte`:輸入列與固定高度(4.5rem、overflow-y 捲)的答案槽合成一塊,放在黏底塊裡、按鈕列下面、status-slot 上面。沒有負 margin。「問中…」「正在產生…好了再問」畫在輸入框內,不佔高度。
- 實測(筆電,整個 `apps/teach-card`):`Test Files  4 failed | 20 passed (24)`、`Tests  35 failed | 385 passed (420)`。T47 c(60 px)過。

### 撞到新互斥(依指示沒動測試,停下回報)

1. **T49 a 全家(12 條)**:黏底塊(扣掉按鈕與字樣行)要每個像素跟面板色差 ≤ 1。問答區在黏底塊裡,輸入框的切角細黑框與字就是不同色的像素(`1301 / 49084` 個,例如 `(89,248) #7f7f7f`)。只要輸入框在黏底塊裡就會紅。
2. **T46 d(高圖 60×240)、T48 g(5 條)、T48 h**:黏底塊多了約 125 px(輸入列 45 + 答案槽 72 + 間距),480 高視窗的可見內文變小,測試前提「圖在畫面裡」失敗(`top -82.8`、`body 1–471`)。
3. T48 f(6 條):前提量到「問」按鈕(之前就回報,測試角色處理)。
4. T69 舊測試的位置前提(輸入框在捲動區、不在黏底塊)——丙之後本來就要改,屬 t69-red2。
- 沒拿到 `t69-red2`(`git fetch /data/python/llm_learning-cards t69-red2` 回 couldn't find remote ref),沒 merge。
- 要同時過 T49 a 與 T46 d,問答區不能在黏底塊裡也不能讓黏底塊變高。可選:(甲)問答區放在可捲內容的最後(不黏底,按鈕列不動,但要捲到底才看得到,且要在 dock 之後的流裡避開被 sticky 蓋住);(乙)問答區放進 status-slot 原本保留的 81 px 內(輸入列加答案槽共 ≤ 81 px,T49 a 的像素規則要放寬或排除輸入框)。請顧問裁。

## 第三輪(最終:問答區在內文與按鈕列之間、答案槽平時 0 高)

- `AskPanel.svelte`:輸入列在捲動區、按鈕列之前;答案槽平時不存在(0 高),送出那一刻(`asking || ask`)展開成固定 4.5rem,之後等待、答案、錯誤、再問都不再變高,換卡(`clearAsk`)才收;`.ask-panel` 自己 `overflow-y: auto` 捲動。輸入列壓到約 30 px(欄位 min-height 0、輸入框與「問」按鈕上下 padding 縮小;沒有負 margin),因為內文最後一段 margin 16 px + 按鈕列 margin 12 px 已佔 28 px,T47 c 要 ≤ 60 px。
- `teach-session.ts`:`deepen()` 開頭 `clearAsk()`;ask 被拒走 failed。
- 已 merge `t69-red2`(`git merge --no-ff`,只含測試)。
- 測試(筆電):`npx vitest run apps/teach-card packages/ui-shared` → `Test Files  51 passed (51)`、`Tests  964 passed (964)`。`npx tsc --noEmit` 無輸出;`npm run boundaries` PASS。
