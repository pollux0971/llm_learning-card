# 驗收證據:T70 問 AI 的答案要看得到(實作 t70-impl 9b30db3)——第一輪(阻擋)與第二輪(§10 起)

- 工單:`docs/tickets/T70-teach-ask-answer-visible.md`;被驗分支 `t70-impl` = `9b30db3`(基底 `ccf4d34` = 本地 main 13d061d + `t70-red2` f8d23fa);被驗 tree sha `752220316621bc8133a15749bc1721aa6aad23b0`。
- 日期:2026-12-01;機器:i9(ssh mint),`unset DBUS_SESSION_BUS_ADDRESS DISPLAY`、`VITEST_MAX_WORKERS=1`;驗收者 -1d。
- **結論(第一輪):有阻擋項。** 深入進行中的狀態行被黏底塊完全蓋住(72/72 點看不到),測試 g 沒抓到。顧問已裁(狀態行放進 `.dock` 按鈕列上方),實作退回 worker 重做;**本輪的 Stryker 與改壞結果對新實作作廢,新實作交來要重驗**(見 §8)。

## 1. 測試作者(非作者反向驗證)

- `git diff --name-only ccf4d34..9b30db3`:只有 `apps/teach-card/src/AskPanel.svelte`、`docs/reviews/T70-implementation.md`。無 `*.test.ts`、`features/`、`.feature`、`contracts/`、`prompts/`;`App.svelte`、`teach-session.ts` 0 行。
- 基底裡的 T70 測試檔 `apps/teach-card/src/t70-ask-visible-render.test.ts` 只來自測試角色(-ff)的兩個 commit:`4e4f3c9`(t70-red)與 `f8d23fa`(t70-red2),`ebb239b..ccf4d34` 之間沒有其他測試檔變動。
- 工單 `git diff --stat` 受保護檔:0 行。

## 2. 基準(未改壞,t70-impl 乾淨簽出,node_modules 由主 repo 複製,無 `.env`)

| 項目 | 結果 |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npm run boundaries` | 無違規(納管 483/483),`gate=boundaries result=PASS scanned=425` |
| `npm run check:steps` | `無重複定義(1413 個定義每種形狀恰好 1 個)`,PASS |
| `VITEST_MAX_WORKERS=1 npx vitest run apps/teach-card packages/ui-shared` | `Test Files 54 passed (54)`、`Tests 1052 passed (1052)`、Duration 907 s |
| `NODE_OPTIONS=--import=tsx npx cucumber-js --tags "@teach-card and not @manual" --format summary` | `44 scenarios (44 passed)`、`201 steps (201 passed)`;lc-fs 已重編(`Finished dev profile … 33.37s`) |

t70 檔本身(worker 報 77/77)在這次全套裡過;被改壞時單檔是 77 條。

## 3. 自選改壞(在 t70-impl 的 `AskPanel.svelte` 上各改一處,`vitest run --bail=1 apps/teach-card`,跑完還原並 diff 確認)

| 編號 | 改了什麼 | 結果 | 失敗訊息原文 |
|---|---|---|---|
| Z2 | 錯誤字樣不算「出現」→ 不捲 | 抓到 | `T70 a3 … 錯誤 unreadable:送出 → 使用者捲到頂 → 放行 → 槽與錯誤字樣整個在可見區` / `expected '360×400:捲走後 unreadable 出現:槽下緣 2217.8 …' to be ''` |
| Z3 | `block: 'nearest'` → `'start'` | **存活**(518 passed) | **等價/工單允許**:工單寫「`scrollIntoView({block:'nearest'})` 或等效」,`start` 槽仍完整可見 |
| Z4 | 槽高上限 240px → 200px | 抓到 | `T70 e2 … 360×700(40vh = 280,上限 240)` / `槽高要是 240;各狀態實際:問中 200.0、答案 200.0、錯誤 200.0` |
| Z5 | 槽高下限 72px → 60px | 抓到 | `T70 e2 … 360×150(40vh = 60,下限 72)` / `槽高要是 72;各狀態實際:問中 60.0、答案 60.0、錯誤 60.0` |
| Z6 | 答案與錯誤出現都不捲(只有問中捲) | 抓到 | `T70 a3 … 答案:送出(已捲到可見)→ 使用者捲到頂 → 放行答案` / `expected '360×400:捲走後答案出現:槽下緣 2217.8 落在黏底塊上緣 23…' to be ''` |
| Z7 | 拿掉槽底 padding | 抓到 | `T70 f … ` / `捲到底,最後一行離槽下緣 ≥ 4 px(實際 -0.2;ask-panel padding-bottom=0px): expected -0.1875 to be greater than or equal to 4` |
| Z8 | 拿掉槽底漸層 | 抓到 | `T70 f … ` / `槽下緣要有漸層(mask-image 或偽元素 linear-gradient),padding 與漸層都要(捲動途中有 170 個位置字被下緣切到一半): expected false to be true` |
| Z9 | 深入時 placeholder 換成長句 | 抓到 | `T70 g … ` / `深入中輸入框 placeholder 要是「問這張卡…」(找不到這樣的輸入框): expected false to be true` |
| Z10 | 每次重拉都捲(拿掉狀態轉換判斷) | 抓到 | `T70 d … 360×400 長卡:問中時捲到頂` / `使用者捲到頂(0)之後,輪詢不能把畫面捲回去;現在 scrollTop = 1980: expected 1980 to be +0` |
| Z11 | 拿掉「asking 時重設鑰匙」(再問得到**完全相同**的答案時不捲) | **存活**(518 passed) | **小缺口**:再問後答案文字一樣,而使用者在問中時捲走,就不會再捲回。送出那刻(asking 轉換)已捲過,實際影響小;建議 -ff 補一條「同一個答案連問兩次,第二次問中時捲走後放行,槽仍可見」 |
| Z12 | `behavior: 'instant'` → `'smooth'` | 抓到 | `T70 a/b … 縮放 0.8:a2 問中 → a 答案` / `expected '360×400 長卡 縮放 0.8:問中:槽下緣 401.4 落在黏底塊上…' to be ''`(規格要立刻到位) |
| Z13 | 深入狀態行文字永遠空 | 抓到 | `T70 g … ` / `進入深入狀態要顯示「正在產生更深入的卡片,好了再問。」` |
| Z14 | 槽高改回 4.5rem | 抓到 | `T70 e … 360×400` / `槽高要等於 clamp(72px, 40vh, 240px) = 160.0;各狀態實際:問中 72.0、答案 72.0、錯誤 72.0、長答案 72.0` |
| Z15 | 狀態行改在流內(`position:static`) | 抓到 | `t47-zoom-layout-render.test.ts … c. 短卡 … 按鈕列在內容後面` / `expected 77.953125 to be less than or equal to 60`(證實 worker 所說的衝突) |
| Z16 | 不呼叫 `scrollIntoView`(從不捲) | 抓到 | `T70 a/b … 縮放 0.8:a2 問中 → a 答案` / `expected '360×400 長卡 縮放 0.8:問中:槽下緣 404.4 落在黏底塊上…' to be ''` |

16 個裡抓到 14、存活 2(Z3 等價、Z11 小缺口)。Z1(`scroll-margin-bottom` = 0)不在本實作,收為等價:`.dock` 高度量 360 點(3 視窗 × 6 縮放 × 4 卡 × 5 狀態)全部 153.14 px ≤ `.hud-body` 的 `scroll-padding-bottom: 200px`。

## 4. 阻擋項:深入進行中的狀態行被黏底塊完全蓋住

- 量法:t70-impl 簽出,拋棄式量測測試(不進 git,已刪)。視窗 360×400、360×480、360×700 × 縮放 0.8 0.9 1 1.1 1.25 1.5 × 短卡/長卡 × 捲到底/捲到頂 = 72 點;量狀態行 `<p>` 的 `getBoundingClientRect`、`.dock` 矩形、狀態行中心點的 `elementFromPoint`。
- 結果:**72/72 點「完全可見」= 0。** 例:360×400 短卡 z1 捲到底:狀態行 top 239.0、bottom 258.1,`.dock` 上緣 237.4,重疊 19.2 px(100%),該點最上層元素是黏底塊裡的 BUTTON;360×700 短卡 z1 捲到頂:重疊 19.2,最上層是 `DIV.status-slot`。截斷(ellipsis)0 點。
- 原因:`.status{position:absolute; top:100%}` 相對 `.ask`,落在 `.ask` 下緣之下,正好是黏底塊起點;輸入列下緣到黏底塊上緣的間隙只有 0–1.6 px,放不下 19.2 px 的一行。實作報告「落在內文與按鈕列的間隙」不成立。
- 為什麼沒被測試抓到:t70 g 只量 placeholder 文字、不透明、`disabled`、「好了再問」整頁一次(`innerText`)、不壓在輸入框上;`innerText` 看得到被蓋住的字。
- 顧問裁:狀態行放進 `.dock` 按鈕列上方(A);實作退回 worker 重做。測試 g 需加「狀態行矩形整個在可見區(可捲區頂 ~ 黏底塊頂,或在 `.dock` 內且 `elementFromPoint` 回到該 `<p>`)」。

## 5. 變異(Stryker,**對 9b30db3 的結果,新實作作廢**)

- 指令:`cd /data/python/wt/t70i && unset DBUS_SESSION_BUS_ADDRESS DISPLAY MUTATE_TEST_GLOB && VITEST_MAX_WORKERS=1 npm run mutate -- ~/stryker.t70.json`;設定:command runner,`MUTATE_TEST_GLOB=apps/teach-card/src/t70-ask-visible-render.test.ts`、`--bail=1`、`mutate: apps/teach-card/src/AskPanel.svelte:8-28`、concurrency 2、`timeoutMS 900000`、`dryRunTimeoutMinutes 25`。
- 結果:38 個變異,**Killed 38、Survived 0、Timeout 0、NoCoverage 0、Errors 0,100.00%**;耗時 4 分 1 秒。報告 i9 `~/t70-stryker-raw.json`。
- 回收腳本 `~/t70-reaper.sh`:每 45 秒,逐行程看 `/proc/PID/cwd`,只殺 cwd 在 `/data/python/wt/t70i` 底下、超過 6 分鐘的 chrome/vite/esbuild;不用 pkill -f。跑完已停。

## 6. 紅測試驗收(前一步,t70-red 4e4f3c9,摘要)

基底 ebb239b:`Tests 58 failed | 3 passed`(綠的是 c 兩視窗按鈕列位移 0 與前提檢查)。丟棄式實作 61/61 綠,已刪。當時指出的缺口(答案/錯誤出現那刻要捲、槽高上下限)已由 t70-red2 補上:Z2/Z4/Z5/Z6 在本輪被抓到。

## 7. learning/ 前後(唯一量法)

前:68 檔 / `f2f12943f07610f1` / 128 行;後:68 檔 / `f2f12943f07610f1` / 128 行;筆電 `~/.cache/llm-learning-cards` 498 夾前後相同。

## 8. 待新實作交來後重做

基準全綠(tsc、boundaries、check:steps、vitest 全套、cucumber @teach-card);must_catch 逐條改壞(含狀態行可見性〔新 g〕、`.dock` 高度 ≤ 200 與 `scroll-padding-bottom` 的關係、按鈕列 y 位移 0 在兩個時刻);Stryker `AskPanel.svelte` 變異;新增的「同答案連問兩次」(Z11)若 -ff 補了也驗。i9 的 `/data/python/wt/t70i`(t70-impl)我保留不刪,新實作交來可 `git checkout` 後重驗。

## 9. 花費

LLM 真呼叫 0;主要是 i9 CPU 時間(全套 vitest 15 分、cucumber 1.5 分、改壞約 1 小時含一次我的腳本語法錯重跑、Stryker 4 分、量測各約 5 分)。工單預算 US$3 是 worker 的;我這邊不知道算不算,不寫 0。

---

# 第二輪:被驗 `t70-impl` = `be5634d4d90b165fb44f2e186df677b53fce5dd7`(裁 B 實作 95bc418 + t70-red4 bd47c96 的合併)

- 被驗 tree sha:`5799225a8b553796458031e9ffc1fe4f960e8b63`(i9 `/data/python/wt/t70i`,`git checkout --detach`,`git status` 乾淨,無 `.env`)。日期 2026-12-02;驗收者 -1d。
- 環境:i9;`unset DBUS_SESSION_BUS_ADDRESS DISPLAY`;`VITEST_MAX_WORKERS=1`;跑前 `pgrep -c chrome` = 0、load 0.84。

## 10. 測試作者(第二輪)

- `git diff --name-only main t70-impl`:`apps/teach-card/src/App.svelte`、`AskPanel.svelte`、`t70-ask-visible-render.test.ts`、`docs/reviews/T70-implementation.md`。`teach-session.ts`、`.feature`、`contracts/`、`prompts/`、`features/steps/` 0 行;既有測試檔 diff 為空。
- `t70-ask-visible-render.test.ts` 的 commit 只有 4 個:`4e4f3c9`(red)、`f8d23fa`(red2)、`2b145e2`(red3)、`bd47c96`(red4),全是測試角色(-ff)的;worker 沒碰測試檔。

## 11. 基準(未改壞)

| 項目 | 結果 |
|---|---|
| `npx tsc --noEmit` | rc=0,無輸出 |
| `npm run boundaries` | PASS(scanned=425) |
| `npm run check:steps` | PASS(2771 句、1413 個定義) |
| `VITEST_MAX_WORKERS=1 npx vitest run apps/teach-card packages/ui-shared` | **Test Files 54 passed (54);Tests 1122 passed (1122)**;Duration 1330 s(含 t70 檔 147 條) |
| `NODE_OPTIONS=--import=tsx npx cucumber-js --tags "@teach-card and not @manual" --format summary` | 44 scenarios (44 passed);201 steps (201 passed) |

cucumber 開跑時 `lc-fs` 重編(`lc-fs rebuilt`)。

## 12. 改壞(在 i9 的 `AskPanel.svelte` / `App.svelte` 各改一處,只跑 `t70-ask-visible-render.test.ts`,跑完 `git checkout -- apps` 還原,`git status` 確認 0 筆)

指令:`python3 ~/t70j-mut.py <代號…>`(throwaway 腳本,不進 git;每個改壞前先確認要替換的字串在檔內恰好出現 1 次)。「紅數」= 該檔 147 條中失敗條數。

| 代號 | 改法 | 結果 | 失敗訊息原文(第一條) |
|---|---|---|---|
| B1 | 狀態行改 `inset:auto 0 100% 0; height:2rem`(上移到按鈕列上方) | **紅 44** | `T70 g2 深入狀態行整個在 .dock 矩形內…` `expected '360×400 縮放 0.8 捲到底:狀態行 [16.2, 217.9, …' to be ''` |
| B2 | 拿掉狀態行 `z-index:1` | **存活 147/147 綠** | (見 §13,判等效) |
| B3 | 拿掉 `role="status"` | **紅 3** | `T70 g5 …` `狀態行本身要 role="status" 或 aria-live="polite"(實際 p[|]): expected false to be true` |
| B4 | 狀態行 `inset:-10px 0 0 0`(往上多伸 10px) | **存活 147/147 綠** | (見 §13,仍在 .dock 內) |
| B4b | 同上改 `-40px` | **紅 44** | `T70 g2 …` `expected '360×400 縮放 0.8 捲到底:狀態行 [16.2, 209.9, …' to be ''` |
| B4c | 同上改 `-100px` | **紅 44** | `T70 g2 …` `expected '360×400 縮放 0.8 捲到底:狀態行 [16.2, 149.9, …' to be ''` |
| B5 | 狀態行改 `position:static`(出現時推開按鈕列) | **紅 12** | `T70 g3 …` `expected '長卡 縮放 0.8 捲到底 出現:「下一個」動了:前 [16.19, 24…' to be ''` |
| B6 | 「下一個」`disabled={finished}` 改 `disabled={false}` | **紅 12** | `T70 g4 深入狀態行不蓋住任何可用的按鈕…` `expected '縮放 0.8 捲到底:「下一個<button>」(中心 52.0, 266…' to be ''` |
| B7 | 輪詢重捲:`seenKey = key` 改 `seenKey = ''` | **紅 2** | `T70 d …` `答案出現之後不再自動捲: expected 1980 to be +0` |
| B8a | 槽高改 `4.5rem` | **紅 3** | `T70 e …` `槽高要等於 clamp(72px, 40vh, 240px) = 160.0;各狀態實際:問中 72.0、答案 72.0、錯誤 72.0、長答案 72.0` |
| B8b | 槽高上限 240 改 200 | **紅 1** | `T70 e2 …` `槽高要是 240;各狀態實際:問中 200.0、答案 200.0、錯誤 200.0` |
| B9a | 拿掉槽下緣漸層 | **紅 2** | `T70 f …` `槽下緣要有漸層(mask-image 或偽元素 linear-gradient),padding 與漸層都要(…170 個位置字被下緣切到一半): expected false to be true` |
| B9b | 拿掉 `.ask-panel` 的 `padding-bottom` | **紅 2** | `T70 f …` `捲到底,最後一行離槽下緣 ≥ 4 px(實際 -0.2;… padding-bottom=0px): expected -0.1875 to be greater than or equal to 4` |
| B10 | 深入中 placeholder 改回長句 | **紅 2** | `T70 g …` `深入中輸入框 placeholder 要是「問這張卡…」(找不到這樣的輸入框): expected false to be true` |
| S3(自選) | 問中那一刻不捲(只留 becameShown) | **紅 26** | `T70 a/b … 縮放 0.8:a2 問中 → …` `360×400 長卡 縮放 0.8:問中:槽下緣 404.4 落在黏底塊上…` |
| S5(自選) | 錯誤鑰匙不含文字(`e:${error}`) | **存活 147/147 綠** | 同種錯誤換一句話再問,不會再捲;小缺口(§13) |
| S6(自選,= 上輪 Z11) | 問中再進入不清 `seenKey` | **存活 147/147 綠** | 同一個答案再問一次不會再捲;上輪已建議補 |
| S7(自選) | 狀態行背景改 `transparent` | **紅 36** | `T70 g2 …` `…狀態行自己的底色不透明度 0(要不透…` |
| S8(自選) | 狀態行 `white-space:nowrap`+ellipsis 改 `normal` | **存活 147/147 綠** | 見 §13 |

另外:`-ff` 的限制「捲到底時內容區沒有可用元素在狀態行附近,g4 抓不到 summary 被蓋」,我獨立確認 g4c/g2 在捲到底格子的行為:狀態行往上伸 40px(B4b)、100px(B4c)都在「捲到底」格子紅 44 條(訊息開頭都是 `360×400 縮放 0.8 捲到底:狀態行 […`),**不是只靠 g4**;往上只伸 10px(B4)沒紅,因為仍在 `.dock` 範圍內(g2 的規則就是「狀態行整個在 .dock 矩形內,容差 1 px」)。

## 13. 存活者分類

- **B2(拿掉 z-index:1)= 等效(依賴 DOM 順序),不補測。** 依據:`HudButton` 的 `<button data-hud="button">`(packages/ui-shared/src/hud/HudButton.svelte 第 15 行)在 `hud.css:256` 起 `position:relative`,其 `::before` 用 `clip-path: polygon(...)`(`hud.css` 同段 `[data-hud="button"]::before`,`z-index:1`);`clip-path` 非 `none` 會讓元素自成堆疊層,所以按鈕內部的 z-index 被關在按鈕自己的層裡(z-index:auto 的定位元素,同層級)。狀態行在 `.controls` 裡排在所有按鈕**後面**,同層級後者在上,所以有沒有 `z-index:1` 畫面一樣。若有人把狀態行搬到按鈕前面,才會需要 `z-index:1`;對照:協調者轉述的丟棄式第一版(狀態行在按鈕前面、沒有 z-index)g2 紅 36。這一條我**沒有**用量測證明 clip-path 成層,只有原始碼依據。
- **B4(往上多伸 10px)= 等效。** 仍在 `.dock` 內,沒蓋到內容區東西;B4b/B4c 伸出 .dock 上緣即紅(測試有管)。
- **S5、S6 = 小缺口(內容相同再問不重捲)。** 使用者捲走後,再問得到完全相同的答案或同種錯誤換字,畫面不會再捲回;工單範圍寫「空→問中、問中→答案或錯誤」每次都捲,這兩個違反字面。建議 -ff 補一條(S6 上輪已提)。
- **S8(狀態行可換行)= 缺口候選,不是硬阻擋。** 狀態行高度固定、`overflow:hidden`:允許換行時,窄視窗/大縮放下第二行會被切掉(字被裁),但所有現有格子在 360 寬下那句仍可放在一行內,所以測試沒紅。目前沒有證據說會在實際視窗出現,**我沒量**,標「未量」。

## 14. 第二輪補充:M7b、S5/S6 的依據、Stryker、OOM 事件

**M7b(-ff 的正式改壞,顧問要求補)**:刪 `AskPanel.svelte` 第 22 行(`if (becameAsking) seenKey = '';`),並把第 25 行 `seenKey = key;` 改成 `if (key !== '') seenKey = key;`。i9 重跑結果:**紅 4**(`Tests 4 failed | 143 passed (147)`),四條都是 `T70 Z11 再問得到完全相同的回答也要捲到可見`:360×400、360×480 各「同一個答案問兩次」與「同一個錯誤(沒問成)問兩次」。訊息原文例:`expected '360×400:第二次(完全相同的回答):槽下緣 2217.8 落在黏底塊…' to be ''`。還原後 `git status` 乾淨。
**注意:Z11 測試在這一輪的 t70 檔裡已存在**(上一輪 §3 我建議補的缺口,red3 補了),所以上輪的 S6/Z11 缺口已由 `-ff` 關閉。

**S5、S6 判等效(顧問裁,不寫 red5)**,依據:
- S5(錯誤鑰匙不含 text):`key` 的 `text` 來自 `teach-session.ts` 第 18–23 行的固定字表 `ASK_ERROR_TEXT`;`text` 只在第 140、145、449 行產生(`parseAsk` 的 failed 預設、`ASK_ERROR_TEXT[error]`、catch 分支都用該字表),所以「同種錯誤換字」不會發生,`e:${error}` 與 `e:${error}:${text}` 對 error 一對一。
- S6(單刪第 22 行):`teach-session.ts` 第 419–420 行不變式:`asking = true; askShown = undefined;`(asking 為真時 askShown 必為 undefined)→ 問中那段 `key` 必為 `''`,第 25 行 `seenKey = key` 已把 `seenKey` 設成 `''`,第 22 行重設是多餘的,單刪行為不變。**之後誰動第 419–420 行(讓 asking 與 askShown 可同時有值),S6 要重新判。** 這個等效也是 M7b 要同時改第 25 行才會紅的原因。
- S8(狀態行可換行):交前端 -59 做 @manual;我沒量。

**`teach-session.ts` 未改**:`git diff main t70-impl -- apps/teach-card/src/teach-session.ts | wc -l` = `0`(git diff 為空),所以變異範圍只有 `AskPanel.svelte`。

**Stryker**(AskPanel.svelte 新增捲動與狀態轉換邏輯,第 8–28 行):
- 指令:`npm run mutate -- ~/stryker.t70.json`(設定:`testRunner: command`,`MUTATE_TEST_GLOB=apps/teach-card/src/t70-ask-visible-render.test.ts VITEST_MAX_WORKERS=1 npx vitest run --bail=1 --config vitest.mutate.config.ts`;`concurrency 2`;`dryRunTimeoutMinutes 25`;`timeoutMS 900000`;`mutate: ["apps/teach-card/src/AskPanel.svelte:8-28"]`;跑前 `unset DBUS_SESSION_BUS_ADDRESS DISPLAY`)。報告 JSON 的 `commit` 欄 = `be5634d`。
- 結果:**38 個變異全殺**(killed 38、timeout 0、survived 0、no coverage 0、errors 0),分數 100.00%(`All files | 100.00 | 100.00 | 38 | 0 | 0 | 0 | 0`)。約 15 分鐘(10:30 開始,10:55 前完成)。

**OOM 事件與重跑範圍**:2026-12-02 11:22:43 i9 發生 `global_oom`(殺了一個 chrome)。原因是 Stryker 結束後留下約 234 個我的 chrome 孤兒,我隨即開了 M7b 首版,load 到 600+。受影響的只有 **M7b 首版**(輸出為空,作廢,不當證據);我 11:23 用「cwd 在 `/data/python/wt/t70i` 底下」逐行程清掉,`pgrep -c chrome` = 0,load 回落後 11:26 重跑 M7b(上面的紅 4 就是重跑結果)。其他 19 個改壞與 Stryker 都在 OOM 之前、各自序列完成、輸出完整,不受影響。改壞腳本全程序列(一次一個 vitest)。跑完 chrome 清到 0,`git status` 乾淨。
**我的疏失**:跑 Stryker 前 `rm -rf reports/mutation` 誤刪了 worktree 內被追蹤的歷史報告檔(32 個),已 `git checkout -- reports` 還原,與本次交件無關(證據分支只改本檔)。

## 15. learning/ 前後(唯一量法)

| | 檔案數 | 整體雜湊 | 帳本行數 | `~/.cache/llm-learning-cards` |
|---|---|---|---|---|
| 前 | 68 | f2f12943f07610f1 | 128 | 498 |
| 後 | 68 | f2f12943f07610f1 | 128 | 498 |

前後相同。

## 16. 花費

- LLM 真呼叫 0;主要是 i9 CPU:基準約 25 分(vitest 22 分 + cucumber 2 分)、19 個改壞各約 10 分(共約 3.5 小時)、Stryker 約 15 分、M7b 重跑約 10 分。工單預算 `budget_usd: 3`(worker 的);驗收端美元花費:不知道。

## 17. 結論(第二輪)

**通過。** 無硬阻擋項:基準全綠(54 檔 1122 條;cucumber 44/201)、must_catch 逐條有紅(§12)、Stryker 38/38、learning/ 前後相同、`teach-session.ts` 與受保護檔 0 行。存活者:B2、B4(等效)、S5、S6(等效,顧問裁)、S8(交 @manual)。
