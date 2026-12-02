# 驗收證據:T72 02 phase-5 大綱與主題檔(實作 t72-start 2b559f1)

- 工單:`docs/tickets/T72-ingest-outline.md`;被驗分支 `t72-start` = `2b559f1acdc67c8a951a5d515a05434f2dde4a88`(基底 `t72-red` e7bbead → origin/main a738c4c);被驗 tree sha `511659f4bc1ba67d97d10f85c8e3b3bee58a6d8c`(i9 `/data/python/wt/t72i`,`git status` 乾淨,無 `.env`)。
- 日期:2026-12-02;機器:i9(ssh mint),`unset DBUS_SESSION_BUS_ADDRESS DISPLAY`、`VITEST_MAX_WORKERS=1`;驗收者 -1d。開跑前 `pgrep -c chrome` = 0、load 1.07。
- **結論(第一輪,被驗 2b559f1):有阻擋項。** 變異分數 67.90%(< 80%);功能與其他條件都過(§10)。
- **結論(第二輪,被驗 `t72-red2` 5f5f598 = t72-start 加 -ff 的補測檔):通過。** 變異分數 **88.59%(≥ 80%)**,見 §11。

## 1. 測試作者(非作者反向驗證)

- `git diff --name-only e7bbead t72-start`:8 個檔,全是實作:`packages/core/prompts/ingest/outline.md`、`packages/core/src/ingest/{index,outline,topic,topics-file}.ts`、`packages/core/src/prompt-quality/golden-sets/registry.ts`、`packages/core/src/prompt-quality/types.ts`、`scripts/ingest.ts`(+458/−2)。**無任何 `*.test.ts`、`features/`、fixtures、`contracts/`。** 4 個 commit(7316106、f296dcb、f2916bb、2b559f1)都有 `Co-Authored-By`。
- 紅測試 `t72-red` e7bbead 由測試角色(-ff)寫;我在交件前已非作者核過:main 基底 90 紅 / 68 綠(158),原因都是「還沒匯出 runIngestOutline / runIngestTopicsFile / parseTopicsFile、登記表沒有 ingest.outline」;測試只寫暫存目錄,沒有指向 `learning/ state/ raw/` 的 rm/writeFile。
- 受保護檔 diff(工單「不動的地方」那條,對 e7bbead):`git diff e7bbead t72-start -- contracts features standalone.json packages/core/prompts/ingest/{cards,questions,children,regenerate,deps,topic}.md packages/core/src/schema packages/core/src/scheduler | wc -l` = **0**。

## 2. 基準(未改壞)

| 項目 | 結果 |
|---|---|
| `npx tsc --noEmit` | rc=0,無輸出 |
| `npm run boundaries` | PASS(scanned=432) |
| `npm run check:steps` | PASS(2817 句、1443 個定義) |
| `VITEST_MAX_WORKERS=1 npx vitest run packages/core/src/ingest/ packages/core/src/prompt-quality/` | **Test Files 67 passed (67);Tests 1233 passed (1233)**;39 s |
| `NODE_OPTIONS=--import=tsx npx cucumber-js --tags "@ingest-pipeline and @phase-5 and not @manual" --format summary` | **8 scenarios (8 passed);40 steps (40 passed)**(`lc-fs` 開跑時重編) |
| 不退步 `--tags "@ingest-pipeline and not @phase-5"` | 37 scenarios (37 passed);229 steps (229 passed) |
| 12p2 `--tags "@prompt-quality and @phase-2"` | 22 scenarios (22 passed);85 steps (85 passed) |
| golden(假)`npx tsx scripts/prompt-check.ts --golden --set ingest.outline --fake --out <暫存>` | 處理 3 個 golden 輸入;三個輸出各 10 個主題、title 無重複(我另外驗了 8–12 與不重複) |

## 3. 改壞(i9,在 t72-start 的 `outline.ts`/`topics-file.ts`/`scripts/ingest.ts`/`registry.ts` 各改一處)

指令:`python3 ~/t72-mut.py`(throwaway 腳本,不進 git;每個改壞先確認被替換的字串恰好出現 1 次,跑完還原並確認 `git status` 乾淨)。第一層跑 `npx vitest run packages/core/src/ingest/ packages/core/src/prompt-quality/`(1233 條);第一層存活者再跑第二層 cucumber `@ingest-pipeline and @phase-5 and not @manual`(8 場景)。**共 55 個:49 個抓到、6 個兩層都存活。**

| 代號 | 改法 | 結果 | 失敗訊息原文(第一條) |
|---|---|---|---|
| O1 | 離線檢查拿掉 | 紅 1 | AssertionError: expected 'bad_response' to be 'offline' // Object.is equality |
| O2 | 日上限已達不擋 | 紅 1 | AssertionError: expected 'spend_unknown' to be 'spend_reached' // Object.is equality |
| O2b | 算不出來不擋 | 紅 1 | AssertionError: expected +0 to be 1 // Object.is equality |
| O2c | 完全不查日上限 | 紅 | AssertionError: expected +0 to be 1 // Object.is equality |
| O3a | 下限 7 | 紅 1 | AssertionError: expected +0 to be 1 // Object.is equality |
| O3b | 上限 13 | 紅 1 | AssertionError: expected +0 to be 1 // Object.is equality |
| O3c | 下限 9 | 紅 | AssertionError: 8 個:大綱產生失敗(重試一次仍不合格):大綱要 9–12 個主題,實際 8 個 |
| O3d | 上限 11 | 紅 2 | AssertionError: 12 個:大綱產生失敗(重試一次仍不合格):大綱要 8–11 個主題,實際 12 個 |
| O4 | 重複不擋 | 紅 2 | AssertionError: expected +0 to be 1 // Object.is equality |
| O5 | 空 title 不擋 | 紅 2 | AssertionError: expected +0 to be 1 // Object.is equality |
| O6 | title 長度不擋 | 紅 1 | AssertionError: expected +0 to be 1 // Object.is equality |
| O6b | title 長度 >= 200 擋 | 紅 1 | AssertionError: 大綱產生失敗(重試一次仍不合格):大綱第 8 筆的 title 超過 200 字元 |
| O7a | 不重試 | 紅 |  FAIL packages/core/src/ingest/t72-outline.test.ts > T72 A2. 大綱:壞回應重試一次,仍壞就失敗、什麼都不寫 > 7 個(少於 8):兩次都這樣 → 共 2 次呼叫、exitCode 1、refused bad_response、stdout 空、目錄前後相同 |
| O7b | 重試兩次 | 紅 |  FAIL packages/core/src/ingest/t72-outline.test.ts > T72 A2. 大綱:壞回應重試一次,仍壞就失敗、什麼都不寫 > 7 個(少於 8):兩次都這樣 → 共 2 次呼叫、exitCode 1、refused bad_response、stdout 空、目錄前後相同 |
| O8 | 輸出順序倒過來 | 紅 2 | AssertionError: expected [ Array(10) ] to deeply equal [ '1. Z 最後學', '2. B 第二', …(8) ] |
| O9 | 說明混進 stdout | 紅 | AssertionError: expected [ …(11) ] to deeply equal [ '1. Z 最後學', '2. B 第二', …(8) ] |
| O10a | 科目空白不擋 | 紅 3 | AssertionError: expected '大綱呼叫失敗:FakeLlmRouter: 沒有預錄回應符合 task=i…' not to match /預錄回應/FakeLlmRouter/ |
| O10b | 科目超長不擋 | 紅 2 | AssertionError: expected '大綱呼叫失敗:FakeLlmRouter: 沒有預錄回應符合 task=i…' not to match /預錄回應/FakeLlmRouter/ |
| O11 | 大綱偷寫目錄 | 紅 1 | AssertionError: expected 'a94bb6ef10b75b0aa0e9af043db9fe56963b8…' to be 'e3b0c44298fc1c149afbf4c8996fb92427ae4…' // Object.is equality |
| O11b | 大綱偷建分類 | 紅 |  FAIL packages/core/src/ingest/t72-outline.test.ts > T72 A2. 大綱:壞回應重試一次,仍壞就失敗、什麼都不寫 > 7 個(少於 8):兩次都這樣 → 共 2 次呼叫、exitCode 1、refused bad_response、stdout 空、目錄前後相同 |
| O12 | 呼叫失敗與格式不對同一句 | 存活 |  |
| O13 | 呼叫失敗也重試 | 存活 |  |
| O14 | 科目不正規化 | 紅 | AssertionError: expected '大綱呼叫失敗:FakeLlmRouter: 沒有預錄回應符合 task=i…' not to match /預錄回應/FakeLlmRouter/ |
| O16 | title 不正規化 | 紅 3 | AssertionError: expected ' 主題 A1 ' to be '主題 A1' // Object.is equality |
| O17 | 離線訊息改成別句同日上限 | 紅 1 | AssertionError: expected '今日花費已達日上限,不呼叫模型。\n' to match /大綱需要連線的模型/ |
| T1a | 不去 1) 編號 | 紅 2 | AssertionError: expected [ '甲', '2) 乙', '丙', '丁', '戊', '己' ] to deeply equal [ '甲', '乙', '丙', '丁', '戊', '己' ] |
| T1b | 不去數字編號 | 紅 | AssertionError: expected [ '1. 3D 列印與 2024 年 A1', …(7) ] to deeply equal [ '3D 列印與 2024 年 A1', …(7) ] |
| T1c | 不去 * 項目符號 | 紅 2 | AssertionError: expected [ '甲', '乙', '丙', '* 丁', '戊', '己' ] to deeply equal [ '甲', '乙', '丙', '丁', '戊', '己' ] |
| T1d | 不去 - 項目符號 | 紅 | AssertionError: expected [ '甲', '乙', '- 丙', '丁', '戊', '己' ] to deeply equal [ '甲', '乙', '丙', '丁', '戊', '己' ] |
| T2 | 不略過 # 行 | 紅 | AssertionError: expected ' 失敗:# 都刪光了(主題生成失敗: FakeLlmRouter: 沒有…' not to match /預錄回應/FakeLlmRouter/ |
| T3 | 不略過空行 | 存活 |  |
| T3b | 空主題不略過 | 紅 1 | AssertionError: 只有編號沒有內容: expected undefined to be 'empty' // Object.is equality |
| T4a | 上限 21 | 紅 | AssertionError: expected ' 失敗:主題 1(主題生成失敗: FakeLlmRouter: 沒有預錄…' not to match /預錄回應/FakeLlmRouter/ |
| T4b | 上限 19 | 紅 | AssertionError: expected '主題檔的有效主題超過上限 19 個,整份拒絕,不呼叫模型。請刪減後再跑。\n' to match /20/ |
| T5 | > 改 >= | 紅 | AssertionError: expected 'too_many' to be undefined |
| T5b | 超過上限不拒絕只截 20 | 紅 | AssertionError: expected ' 失敗:主題 1(主題生成失敗: FakeLlmRouter: 沒有預錄…' not to match /預錄回應/FakeLlmRouter/ |
| T6 | 不去重 | 紅 | AssertionError: expected [ '甲', '乙', '甲', '乙', '丙' ] to deeply equal [ '甲', '乙', '丙' ] |
| T7a | 超長 >=200 當超長 | 紅 1 | AssertionError: expected +0 to be 2 // Object.is equality |
| T7b | 超長行不標 | 紅 | AssertionError: expected [ '甲', …(2) ] to deeply equal [ '甲', '丙' ] |
| T8 | 分類 id 不驗 | 紅 | Error: 分類 "../evil" 不合法(rule: separator,見契約 §1 與 §13) |
| T9 | require_raw 分類不擋 | 紅 1 | AssertionError: expected undefined to be 'requires_raw' // Object.is equality |
| T10 | 離線不擋 | 紅 2 | AssertionError: 離線: expected true to be false // Object.is equality |
| T11 | 開頭不查日上限 | 紅 2 | AssertionError: 日上限已達: expected true to be false // Object.is equality |
| T12 | 中途不查日上限 | 紅 2 | AssertionError: expected +0 not to be +0 // Object.is equality |
| T13 | 新分類 require_raw true | 紅 1 | AssertionError: expected true to be false // Object.is equality |
| T13b | 新分類不建 | 紅 1 | AssertionError: 分類要寫進 categories.yaml: expected undefined to be defined |
| T15 | 已生成不略過 | 存活 |  |
| T17 | 順序倒過來 | 紅 | AssertionError: expected [ [ 'DNS 做什麼', 'generated' ], …(3) ] to deeply equal [ [ '網路是什麼', 'generated' ], …(3) ] |
| T18 | 有失敗退出碼仍 0 | 紅 | AssertionError: expected +0 not to be +0 // Object.is equality |
| T19 | 失敗就擋後面 | 紅 | AssertionError: expected [ 'generated', 'failed', …(2) ] to deeply equal [ 'generated', 'failed', …(2) ] |
| T20 | 全部略過訊息拿掉 | 存活 |  |
| T21 | 超長行不列報告(不推 entries) | 紅 2 | AssertionError: expected +0 to be 1 // Object.is equality |
| C1 | CLI 說明寫 stdout | 紅 2 | AssertionError: expected '科目無效:正規化後是空的,或超過 200 個字元\n' to be '' // Object.is equality |
| C2 | CLI 沒給 category 不報錯照跑 | 存活 |  |
| G1 | 登記表指錯檔 | 紅 | AssertionError: expected 1 to be +0 // Object.is equality |

(改壞代號對應工單 must_catch:O1/O17 離線、O2/O2b/O2c/T11/T12 日上限、O3a–O3d 8–12、O4/O5/O6/O6b 重複/空/超長、O7a/O7b 重試一次、O8/T17 順序、O9/C1 stdout/stderr 分流、O10a/O10b 科目、O11/O11b 唯讀、O14/O16 正規化、T1a–T1d 編號與項目符號、T2 `#`、T4a/T4b/T5/T5b 20 個上限、T6 去重、T7a/T7b 超長行、T8 分類 id、T9/T13/T13b 分類與 require_raw、T18/T19/T21 失敗不回滾與退出碼、G1 登記表。)

### 存活者分類(6 個)

| 代號 | 判定 | 說明 |
|---|---|---|
| T3 不略過空行 | **等效(多餘的守衛)** | `trimmed === ''` 的下一步 `normalizeTopic` 後 `topic === ''` 同樣 return;兩者同時拿掉(T3b)才紅。 |
| T15 已生成不略過 | **小缺口(報告層)** | 不預先略過時,已生成的主題改由 `generateFromTopic` 的 `topicAlready` 當 `already`,LLM 呼叫 0 一樣;差別只在「日上限中途達到」時,已生成的主題會被報成「未生成」而不是「已略過」。沒有測試釘「中途停下時,已生成過的主題仍標已略過」。 |
| T20 全部略過的那句話拿掉 | **缺口(使用者看到的字)** | 場景「重跑」只驗 LLM 次數與沒新增卡,沒驗「每個主題都已經生成過…」那句。 |
| O12 呼叫失敗與格式不對同一句 | **缺口(顧問新增要求)** | 沒有任何測試釘「大綱呼叫失敗」與「重試後仍壞」是兩句不同的字;實作目前分得出來(§9),但測試擋不住日後被合併成同一句。 |
| O13 呼叫失敗也重試 | **缺口** | 沒有測試讓 router 在 `call` 丟錯(網路/預算/雲端不可用),也沒釘「丟錯只呼叫 1 次、不重試」。實作選擇(不重試、`refused: 'bad_response'`)是顧問已裁定收下的,但沒有測試。 |
| C2 `--topics-file` 沒給 `--category` 不報錯 | **缺口** | CLI 層沒有「缺 `--category`」那條;拿掉那段後 `validateCategoryId(undefined)` 仍會 exit 1(只是訊息不同)。顧問已裁定要直接報錯,但沒有測試釘訊息與退出碼。 |

## 4. 工單要求的字樣分辨(顧問追加:呼叫失敗 vs 格式不對 vs 呼叫前攔下)

用假 router 實際觸發(`runIngestOutline`,與 CLI 印的 `result.stderr` 同一個字串);另外用真 CLI(`scripts/ingest.ts --fake`)各跑一次。**stderr 原文:**

| 情況 | exit | refused | LLM 次數 | stderr 原文 |
|---|---|---|---|---|
| A 大綱呼叫丟錯(網路) | 1 | bad_response | 1 | `大綱呼叫失敗:fetch failed: ECONNRESET` |
| B 模型回的大綱格式不對(只回 3 個,重試後仍壞) | 1 | bad_response | 2 | `大綱產生失敗(重試一次仍不合格):大綱要 8–12 個主題,實際 3 個` |
| B2 模型回非 JSON(重試後仍壞) | 1 | bad_response | 2 | `大綱產生失敗(重試一次仍不合格):大綱回應不是合法 JSON: Unexpected token '好', "好的,以下是大綱" is not valid JSON` |
| C 離線(沒有雲端也沒有本機) | 1 | offline | 0 | `大綱需要連線的模型,目前偵測不到可用的雲端或本機模型,沒有產生任何大綱。` |
| D 日上限已達 | 1 | spend_reached | 0 | `今日花費已達日上限,不呼叫模型。` |
| E 算不出今日花費 | 1 | spend_unknown | 0 | `算不出今日花費,不呼叫模型。` |
| 真 CLI `--fake --outline "網路概論"`(fake 沒有預錄回應 → 呼叫丟錯) | 1 | — | — | `大綱呼叫失敗:FakeLlmRouter: 沒有預錄回應符合 task=ingest.cards。忘記錄某個情境要立刻爆,不要靜默回空字串。`(目錄 0 個檔) |
| 真 CLI `--fake --topics-file /dev/null`(沒給 `--category`) | 1 | — | — | `--topics-file 需要 --category <id>` |

結論:六句**各自不同、分得出來**(呼叫失敗 = 「大綱呼叫失敗:…」;格式不對 = 「大綱產生失敗(重試一次仍不合格):…」;攔下 = 離線/日上限已達/算不出各一句)。**但目前沒有測試把「呼叫失敗」與「格式不對」兩句分開釘住(O12、O13 存活)**,見 §3 與 §8。兩者共用 `refused: 'bad_response'`(型別由測試固定,顧問已裁定收下)。

## 5. 變異(Stryker,指令與設定)

- 設定檔 `stryker.t72-ingest-outline.json`(**驗收者新增,本分支 commit**;只放這張新寫的 `ingest/` 檔):`mutate: ["packages/core/src/ingest/outline.ts", "packages/core/src/ingest/topics-file.ts"]`;`testRunner: command`:`MUTATE_TEST_GLOB='packages/core/src/ingest/t72-{outline,topics-file}.test.ts' VITEST_MAX_WORKERS=1 npx vitest run --bail=1 --config vitest.mutate.config.ts`;`concurrency 2`;`dryRunTimeoutMinutes 15`;`timeoutMS 120000`。
- 指令:`cd /data/python/wt/t72i && unset DBUS_SESSION_BUS_ADDRESS DISPLAY && npm run mutate -- ~/stryker.t72-ingest-outline.json`。
- 結果:`All files | 67.90 | 67.90 | 255 killed | 1 timeout | 121 survived | 0 no cov | 0 errors`;`outline.ts` 72.36%(88 殺 + 1 timeout / 34 存活)、`topics-file.ts` 65.75%(167 殺 / 87 存活)。**< 80% = 阻擋。**(timeout 1 個照 Stryker 慣例算殺。)
- 存活者(121 個)分類:**沒有一個我敢說是等效**。大致成四類(逐條清單在我 i9 的 `~/t72-stryker.clean`,不貼進證據以免過長):
  1. **使用者看到的字沒被釘住(約 70 個)**:`topics-file.ts` 的 `describeEntry` 每種狀態的那一行、「共 N 個主題:生成 M 個」、「新建分類」那句、`SPEND_STOP_MESSAGE`、全部已生成過那句、`allAlready` 判斷(12 個)、停下時的日上限字;`outline.ts` 的各種壞回應訊息(不是 JSON / 不是陣列 / 缺 title / 空 / 重複 / 超長 / 8–12)與「呼叫失敗」「產生失敗」兩句、`firstLine`。測試只驗 `entries`、`exitCode`、`refused`,**沒驗 `message` 與 `stderr` 的內容**。
  2. **探測丟錯當離線沒測**:`outline.ts` 的 `hasUsableModel` 的 try/catch(`probeOnline`/`probeLocal` 丟錯 → 當離線;改成回 true 沒被抓到)與 `topics-file.ts` 的 `isOnline` 的 catch。
  3. **傳給 T55 的參數沒測**:`topics-file.ts` 第 180–181 行 `today`、`levelZeroOnly` 有沒有帶下去(改成永遠/永不帶都存活);`ensureInitialized` 拿掉也存活(`setCategory` 可能自己會初始化,未驗)。
  4. **解析細節**:`LIST_PREFIX` 的 `^` 錨點與 `\s+`(2 個 regex 變異)、`parseLines` 的 `line: index + 1` 行號、空 title 的 `parseTopicsFile` 回傳 `topics: [...]`、`items.push` 的 `tooLong` 與 `already`/`invalid` 的 `cardIds`。
- 就算把 41 個純 StringLiteral 全部當成「不用管的訊息字」排除,分數也只有 `(255+1)/(377−41)` ≈ 76% < 80%,所以不是單靠補訊息測試能過,要連 2、3、4 類一起補。

## 6. golden(假)與 12p2

見 §2:`--golden --set ingest.outline --fake` 三個輸出、機器檢查(合法 JSON、8–12、title 非空且 ≤200、無重複)我另外量過都過;12p2 步驟 22/22 綠(`outline.md` 已登記,prompt 檔集合對得上)。golden **真呼叫**由協調者在主簽出跑,不在我這步;在變異分數過之前不排。

## 7. learning/ 前後(唯一量法)

| | 檔案數 | 整體雜湊 | 帳本行數 | `~/.cache/llm-learning-cards` |
|---|---|---|---|---|
| 前(開工) | 68 | a28107244be0840a | 130 | 498 |
| 後(收工) | 68 | a28107244be0840a | 130 | 498 |

前後相同(基準已是 2026-12-02 `teach.ask` 兩行 `llm_call` 之後的新基準,見我給協調者的前一則)。我的測試與變異全部用假 router 與暫存目錄,真呼叫 0。

## 8. 建議補測(給測試角色 -ff;補完我重跑 Stryker)

1. 大綱**呼叫丟錯**一條:router.call 丟錯 → LLM 次數 1、`refused: 'bad_response'`、exitCode 1、stderr 含「大綱呼叫失敗」且**不含**「重試一次仍不合格」;壞回應重試後仍壞那條:stderr 含「重試一次仍不合格」且不含「呼叫失敗」(釘 O12、O13)。
2. 各種壞回應的 stderr 帶原因(不是 JSON、不是陣列、缺 title、空、重複、超長、8–12):`stderr` 內容斷言,而不只 `exitCode`。
3. 離線:`probeOnline` 丟錯、`probeLocal` 丟錯,各當離線(釘 `hasUsableModel` 與 `isOnline` 的 catch)。
4. `runIngestTopicsFile` 的 `message`:每種 entry 狀態(生成 N 張 / 已生成過略過 / 失敗原因 / 超長被拒 / 未生成)那一行、「共 N 個主題:生成 M 個」、「新建分類 X(require_raw: false)」、全部已生成過那句、日上限停下那句(含已生成過的主題在停下時仍標已略過,釘 T15)。
5. `today`、`levelZeroOnly` 真的被帶進 T55(例如 `today` 決定新卡的到期日)。
6. `--topics-file` 沒給 `--category`:CLI stderr 與 exitCode(釘 C2)。
7. 解析:行首編號必須在行首(例如 `abc 1. 甲` 不去掉中間的 `1.`)、`1.` 後沒空格的行、`line` 行號(超長行列在報告時用)。

## 9. 沒有阻擋的功能面(自動場景與單元層)

- 8 個自動場景全綠;must_catch 逐條在 §3 有紅(離線、日上限、8–12、重複、空、超長、順序、stdout/stderr 分流、唯讀、編號、`#`、20 個上限、超長行單行拒絕、失敗不回滾、新分類 `require_raw: false`、重跑略過、登記表)。
- **兩個存活的場景層缺口(O13、C2)與兩個報告層缺口(T15、T20)都只影響使用者看到的字或日後的回歸,不是現在的功能錯誤。**

## 10. 花費與結論

- LLM 真呼叫 0;i9 CPU:基準約 3 分、55 個改壞約 45 分(各約 45 秒)+ 6 個 cucumber 補跑約 4 分、Stryker 約 30 分。驗收端美元:不知道。工單預算 `budget_usd: 3`(worker/真呼叫 golden 另算)。
- **結論:有阻擋項(變異 67.90% < 80%,存活者主要是使用者看到的字與探測/參數沒測)。** 功能面無已知錯誤:基準全綠、must_catch 逐條有紅、字樣分辨過關、受保護檔 0 行、learning/ 前後相同。補測(§8)後重跑 Stryker 與整鏈,再給結論。

---

# 第二輪:被驗 `t72-red2` = `5f5f598b700283c9c299ae42706253ab5c5245ea`(t72-start 2b559f1 + `t72-supplement.test.ts`)

- 被驗 tree sha `16177e0b7e8489e1ec5e4739d58c59c551895bce`(i9 `/data/python/wt/t72i`,`git checkout --detach t72-red2`,`git status` 乾淨)。日期 2026-12-02;驗收者 -1d。跑前 `pgrep -c chrome` = 0、load 0.87。
- 作者檢查:`git diff --stat t72-start t72-red2` 只有一個檔 `packages/core/src/ingest/t72-supplement.test.ts`(+530,49 條);commit `5f5f598` 作者是測試角色(-ff);實作與既有測試 0 行。
- 非作者核新檔:檔內唯一的寫入是 `writeFileSync(file, numbered(four))`,目標是 `mkdtempSync(join(tmpdir(), 'lc-t72-supp-'))` 的暫存目錄;`makeLearning` 都是 mkdtemp;CLI 子行程用 `--fake` 且 `--out` 指暫存目錄。沒有 `rmSync`/`unlink`/`rename`,沒有指向 `learning/`、`state/`、`raw/` 的路徑,沒有讀 `process.env` 的金鑰(只有拿掉 `NODE_OPTIONS` 後傳給子行程)。

## 11. 第二輪結果

| 項目 | 結果 |
|---|---|
| `npx tsc --noEmit` | rc=0 |
| `VITEST_MAX_WORKERS=1 npx vitest run packages/core/src/ingest/ packages/core/src/prompt-quality/` | **Test Files 68 passed (68);Tests 1282 passed (1282)**(第一輪 67/1233;多 1 檔 49 條) |
| cucumber `@ingest-pipeline and @phase-5 and not @manual` | 8 scenarios (8 passed);40 steps (40 passed) |
| cucumber `@ingest-pipeline and not @phase-5` | 37 scenarios (37 passed);229 steps (229 passed) |
| cucumber `@prompt-quality and @phase-2` | 22 scenarios (22 passed);85 steps (85 passed) |
| **Stryker** `npm run mutate -- ~/stryker.t72-ingest-outline.json` | `All files | 88.59 | 88.59 | 333 killed | 1 timeout | 43 survived | 0 no cov | 0 errors`;`outline.ts` **91.06%**(111 殺 + 1 timeout / 11 存活)、`topics-file.ts` **87.40%**(222 殺 / 32 存活) |

**我的疏失(要寫清楚):** 第一次重跑 Stryker 時,設定檔的測試範圍 `MUTATE_TEST_GLOB='…/t72-{outline,topics-file}.test.ts'` 沒有包含新補的 `t72-supplement.test.ts`,分數原封不動 67.90%(那份結果作廢,存在 i9 `~/t72-stryker-r2-noglob.out`)。我把 glob 改成 `t72-{outline,topics-file,supplement}.test.ts`(**設定檔已更新並在本分支 commit**)重跑,上表是重跑結果。第一輪 §5 的設定描述請以本節為準。

### 存活者分類(43 個,逐條對照)

**等效或不可觀察(約 23):**
- `outline.ts:89` / `topics-file.ts:97` `} catch {` 改成 `return false`(原本就回 `false`/`undefined`,呼叫端 `!(await …)` 看不出差別)。
- `outline.ts:108` `lastError = ''` 初值:迴圈第一次一定先賦值才會用到。
- `topics-file.ts:31` `\s+` → `\s`:前綴後的空白之後 `normalizeTopic` 會 trim 與併空白,結果相同。
- `topics-file.ts:39` 三個(= 第一輪 T3):`trimmed === ''` 是多餘守衛,`topic === ''` 同樣會 return。
- `topics-file.ts:48` `line: index - 1`:非超長行的 `line` 沒有被任何地方使用。
- `topics-file.ts:185:85` `?? r.message`:`split('\n')[0]` 一定有值。
- `topics-file.ts:191` 兩個(`true &&`、`>= 0`):`entries` 不可能是空的(0 個有效主題在更前面就拒絕了)。
- `topics-file.ts:180:13`、`181:13` `true ? {today: …}`:明確傳 `undefined` 與不傳在 T55 裡行為相同(只有型別層 `exactOptionalPropertyTypes` 會不同)。
- `outline.ts:70:19` 把 `?.title` 改成 `.title`:`raw` 為 `null` 時丟 TypeError,同樣落入壞回應重試路徑(只有原因文字不同)。
- `outline.ts:49:10`、`topics-file.ts:103:10/11`、`outline.ts:49:80` 等 `firstLine` 的 `.split('\n')[0]`、trim:多行錯誤只取第一行的美化,功能不變。
- `outline.ts:53:29/59` 與 prompt 組合時的分隔 `---` 字串:模型輸入的格式分隔,mock 回應不看。
- `outline.ts:71:59`、`74:85`、`75:54` 錯誤訊息裡的第幾筆 `i + 1` 改成 `i - 1`:只改訊息裡的序號。

**非阻擋的小缺口(約 20,不影響結論,建議之後順手補):**
1. `topics-file.ts:133:60`:`listCategories(...).find((c) => c.id === opts.category)` 的比較條件改成 `true` 沒被抓到——**沒有測試在「已有別的分類(特別是 `require_raw: true`)」時建立一個新分類**。這條是實質邏輯缺口。
2. `topics-file.ts:186–187`:包 `generateFromTopic` 的 `catch`(丟錯當 `failed` 繼續)整段沒測;目前 T55 失敗是回傳不是丟錯,所以現在不會觸發,但日後會。
3. `topics-file.ts:137:30` 離線訊息的字、`:140:38` `spendStatus` 預設值、`outline.ts:103:17` `spendStatus` 預設值:CLI 一定會傳,預設值是沒人走的路。
4. `topics-file.ts:91/159/163/184/187` 的 `cardIds`/`entries` 內容(拒絕時 `entries: []`、`invalid`/`already` 的 `cardIds: []`):沒有斷言陣列內容。
5. `topics-file.ts:166:9`、`196:7`、`117:46`:中途日上限停下之後,後面的主題是否再次查日上限、停下那句在沒停時是否多一個空行、`原因不明` 備援文字。

## 12. learning/ 前後與花費

| | 檔案數 | 整體雜湊 | 帳本行數 | cache |
|---|---|---|---|---|
| 前(第二輪開工,也等於第一輪收工) | 68 | a28107244be0840a | 130 | 498 |
| 後 | 68 | a28107244be0840a | 130 | 498 |

前後相同。LLM 真呼叫 0;i9:基準約 3 分、Stryker 約 25 分(含錯誤範圍那次約 25 分作廢)。

## 13. 結論(第二輪)

**通過。** 變異 88.59% ≥ 80%;基準、cucumber、12p2 全綠;補測檔只含一個新檔、作者與寫入檢查過;受保護檔與實作 0 行改動;learning/ 前後相同。存活者無一是功能錯誤;§11 的小缺口 1(新分類與既有分類並存)建議之後補一條。golden **真呼叫**可由協調者排(須先確認 `outline.md` 沒有未提交修改、前後記 llm-spend,見工單「花費」)。

## 11. @manual 與 golden 評分(顧問 2026-12-02 判)

- **@manual** 場景 The outline for computer networks reads like a real beginner course:**過**(顧問 2026-12-02 判)。理由:第一項不需要先備知識;IP 在分層模型之後、路由在 IP 之後、TCP/UDP 在路由之後,後面的項目建立在前面的上面;入門該有的區塊(分層、定址、路由、傳輸、應用、安全)都在。
- **golden ingest.outline 2026-12-02**:live 一輪 3 次,gpt-5.6-luna,進 1227 出 1420,約 US$0.0173;評分 5/4、5/4、5/4,不改 `outline.md`。明細見 `packages/core/src/prompt-quality/golden/ingest.outline/2026-12-02/SCORES.md`。
- **之後補(不擋)**:`topics-file.ts` 約 133 行「已有別的 require_raw:true 分類時建新分類」沒測;`generateFromTopic` 丟錯的 catch(約 186–187 行)沒測。
- **之後觀察**:綁在一起的大綱主題,生成卡片後會不會超過 5 張被截掉。
