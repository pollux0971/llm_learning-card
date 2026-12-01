# T70 實作報告

## 做了什麼
只改 `apps/teach-card/src/AskPanel.svelte`(App.svelte、teach-session.ts 沒動)。

| 規則 | 作法 |
|---|---|
| 1 出現時捲到可見 | `$effect` 在狀態轉換時對 `.answer-slot` 呼叫 `scrollIntoView({ block: 'nearest', behavior: 'instant' })`;只捲 `.hud-body`,黏底塊與按鈕列沒動。`.hud-body` 既有 `scroll-padding-bottom: 200px`,沒另設 scroll-margin。 |
| 「問中…」 | 問中字樣改放進槽裡(`.ask-panel > .asking`),槽與字都在可見區。 |
| 2 只捲一次 | 以內容鑰匙(錯誤:kind+text;答案:answer)與 `asking` 旗標比對;只有「asking 由假轉真」或「鑰匙改變」才捲。不用物件身分:每次重拉 view 都是新代理物件,第一版用身分比對導致重拉又捲(t70 d 第二條紅),已改。 |
| 3 槽高 | `.answer-slot { height: clamp(72px, 40vh, 240px) }`,各狀態相同;`.ask-panel` 加 `padding-bottom: .8rem`;槽加 `::after` 漸層 `linear-gradient(to bottom, var(--hud-panel), var(--hud-solid))`,只用 `--hud-*`。 |
| 4 deepen | placeholder 固定「問這張卡…」、disabled;狀態行是輸入列外的獨立一行,`position:absolute; top:100%`,不佔版面高度(見待協調 1)。 |

## 測試輸出(原文)
t70 單檔:
```
 Test Files  1 passed (1)
      Tests  77 passed (77)
```
`VITEST_MAX_WORKERS=1 npx vitest run apps/teach-card packages/ui-shared`:
```
 Test Files  54 passed (54)
      Tests  1052 passed (1052)
```
`npx tsc --noEmit` 無輸出(通過);`npm run check:steps` PASS;`npm run boundaries` PASS(無違規)。

## 嘗試過、放棄的做法
狀態行放在流裡(固定高度保留):T45/T47/T48 紅(按鈕列位移 27 px、T47 c 內文到按鈕列 78 > 60)。改成絕對定位、不佔高度後全綠。

## 待協調
1. 狀態行不佔流高度,是疊在輸入列下方、內文與按鈕列之間原本的間隙;工單說「固定保留高度」,但 T47 c 的 60 px 上限放不下額外一行。這條間隙是否夠高(深入進行中文字不被黏底塊蓋住)測試沒量,@manual 請看。
2. 漸層端點用 `var(--hud-panel)` → `var(--hud-solid)`(因為不能寫 transparent 色名);觀感請 @manual 判。
3. 未跑 cucumber、變異(依指示)。

## 花費
約 US$1(主要是重跑 Chrome 測試的等待與讀檔)。
