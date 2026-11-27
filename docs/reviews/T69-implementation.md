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
