# T70 實作報告(第二輪,裁 B)

## 做了什麼
- `App.svelte`:`.dock > .controls` 內加 `{#if view.generating}<p class="deepen-status" role="status">`;`.controls` 設 `position:relative`,狀態行 `position:absolute; inset:0; z-index:1; background:var(--hud-solid)`,剛好蓋在按鈕列那一列(`.status-slot` 的 T44 生成訊息與「取消」在它下面,不被蓋)。不改 dock 大小、按鈕列位置、內容區 scrollHeight。
- `AskPanel.svelte`:拿掉舊 `.status` 與其樣式;placeholder 維持「問這張卡…」且 disabled。
- `teach-session.ts` 沒動。
- 嘗試過:`下一個` 加 `|| view.generating`,card-static 釘住 `disabled={finished}` 字面而紅,已還原;不需要,因為 `finished` 已含 `!view.canNext`,生成中 canNext=false,按鈕本來就 disabled。

## 測試原文
t70 單檔(兩次一致):
```
 Test Files  1 failed (1)
      Tests  1 failed | 146 passed (147)
```
`npx vitest run apps/teach-card packages/ui-shared`(排除 t70,含我當時多加的 disabled 改動前後):除 card-static 那一次(已還原)外全綠;還原後 card-static/phase2-static/t48-static 3 files 23 tests 綠。
tsc 無輸出;check:steps PASS;boundaries PASS。

## 位置量測(測試輸出原文)
- 唯一一條紅:360x400 短卡 縮放 1.1 捲到頂:「例子<summary>」中心 (180.5, 277.2) 被狀態行蓋住;summary 矩形 [34.8, 264.7, 326.2, 289.7];狀態行矩形 [16.2, 249.9, 343.8, 284.0];.dock 上緣 237.9。
- 其餘 g4 情況:被狀態行蓋 0、.dock 內沒點到自己 0、取消 點到自己。

## 待協調
1. 上述那條紅我認為是測試問題,未改測試:summary 中心 y=277.2 > .dock 上緣 237.9,在狀態行出現前就已被 .dock 蓋住(工單 O1:短卡 summary 本來就伸進 dock),狀態行只是改蓋同一塊,沒有新增遮蓋。狀態行必須蓋住整列按鈕(含 y 249.9–284.0),無法在 CSS 上避開這一點。建議測試的「被狀態行蓋」判斷排除「出現前 elementFromPoint 就不是該元素」者。
