---
id: T72
deps: [T55]
touches: [packages/core/src/ingest/, scripts/ingest.ts, packages/core/prompts/ingest/outline.md, packages/core/src/prompt-quality/golden-sets/registry.ts, packages/core/src/prompt-quality/types.ts]
cpu: light
budget_usd: 3
status: review
owner: worker-claude
must_catch:
  - 只印大綱的那一步寫了任何東西(分類目錄、categories.yaml、state/、log 以外的檔):場景 2 與單元測試必須紅(跑前跑後整個輸出目錄比對)
  - 只印大綱的那一步在分類不存在時建了分類:場景 2 必須紅
  - 大綱少於 8 個或多於 12 個還算成功、有空主題、有重複主題:場景 1 與單元測試必須紅
  - 輸出順序與模型回傳順序不同:單元測試必須紅(假 router 回固定順序,輸出要同序)
  - stdout 混進說明文字,或原樣餵給 --topics-file 解析不出同樣的 N 個主題:場景 1 與單元測試必須紅
  - 同一份主題檔重跑又呼叫 LLM 或又寫卡:場景(重跑)必須紅
  - 離線(沒有雲端也沒有本機)還是印出東西、或呼叫了 LLM:場景 5 必須紅
  - 今日花費已達上限或算不出來(llm-spend 退出碼 1 或 2)還是呼叫了 LLM:場景 6 必須紅
  - 主題檔刪掉的行還是被生成、主題檔的順序被改:場景 3、4 必須紅
  - 主題檔的編號、項目符號、空行、`#` 註解行沒去掉就當主題送去生成:單元測試必須紅
  - 主題檔 0 個有效主題、或超過 20 個有效主題卻照跑:單元測試必須紅,LLM 呼叫數 = 0
  - 單一主題超過 200 字元(T55 的上限)時整份檔都拒絕或整份都跑,而不是照 T55 拒絕那一行:單元測試必須紅
  - 主題生成中途一個主題失敗,後面的主題被丟掉、或前面已寫的卡被回滾:單元測試必須紅(失敗的列在報告、其餘照寫、退出碼非 0)
  - 分類不存在時建出來的分類 require_raw 是 true(之後主題生成被拒絕):場景 7(新分類)必須紅
  - 重跑同一個主題檔又生成一批:單元測試必須紅(T55 的 topic: 鍵要擋得住)
  - 改了 outline.md 卻沒跑 golden run,或拿有未提交修改的 prompt 把結果寫進 golden 基準目錄:驗收必須擋下
  - 真呼叫前後沒有記 llm-spend,或今日花費加上預估會超過日上限還照跑:驗收必須擋下
  - 實作動到 touches 以外的檔(含 contracts/、其他 prompt 檔、features/、standalone.json):不動的地方那條 diff 必須有輸出
  - packages/core/src/ingest/ 新寫的程式變異分數低於 80%
---

# 工單 T72:02-ingest-pipeline phase-5 —— 無 raw 的科目先出大綱、使用者確認、再逐主題生成

> 狀態:**顧問 2026-12-02 審過**(改 4 點已併入:stdout/stderr 分流、順序場景改驗模型順序、加重跑場景、ADR accepted;超過 20 個整份拒絕、不靜默拿掉)。2026-12-02 協調者起草。顧問的取捨與使用者的 `/feature`(選 A)見 ADR-087。起草者只寫規格,不寫程式。
> 實作:開發 worker(Claude sonnet,見 SKILL §4g 第 21 條與 2026-11-25 記憶);紅測試(步驟定義、單元測試、golden 輸入與 `--fake` 回應):測試 agent(-ff);驗收含變異:驗收 agent(-1d);**真呼叫的 golden run:協調者在主簽出跑,顧問評分。**
> 依據:`../../features/02-ingest-pipeline/phase-5.feature`;`T55-ingest-topic-generation.md`(主題生成、`topic:` 鍵、主題正規化與 200 字元上限);`../../contracts/types.md` §7(`LlmTask` 不動)、§12(不新增 `state/` 檔);CLAUDE.md 硬規則 4(ADR-032)。
> 基底:main。**這張會花真錢,見「花費」。**
> 優先於 T71。

## 為什麼有這張

使用者想從零學「網路概論」,沒有素材。`--topic` 一次只拆 1–5 張。這張讓使用者:先看 AI 列的大綱、自己刪減、再生成。

## 要的結果

### 1. 看大綱(第一步,只讀)

- 指令:`npx tsx scripts/ingest.ts --out <learning 目錄> --category <id> --outline "<科目>"`。
- 科目:套 T55 的正規化(trim、NFC、空白併一個);空的或超過 200 字元 → 拒絕,退出碼 1,LLM 呼叫 0。
- 順序的檢查(任一不成立就不呼叫 LLM、退出碼 1、不寫東西):
  1. 離線且沒有本機模型 → 拒絕,訊息說「大綱需要連線的模型」(照 `Offline ingest refuses rather than degrading` 那條的做法與措辭風格)。
  2. `llm-spend` 退出碼 1(已達上限)或 2(算不出來)→ 拒絕,訊息說日上限已達 / 算不出今日花費。
- LLM:task `ingest.cards`,模板 `packages/core/prompts/ingest/outline.md`(新)。
- 回應:JSON 陣列,每個元素 `{ "title": "<主題,一行>" }`(只要一個欄位;內部格式是軟約定,zod 驗)。
  - 8–12 個。少於 8 或多於 12、有空字串、(NFC 與空白正規化後)重複 → 視為壞回應,**重試一次**(用既有的重試機制,不新造),仍壞 → 失敗,退出碼 1,什麼都不寫。
  - 每個 title 照 T55 的上限(≤ 200 字元),超過算壞回應。
- 輸出:**說明那一行印到 stderr**(「存檔:加上 > topics.txt,刪掉不要的行,再用 --topics-file topics.txt」);**stdout 只放** `1. <主題>` … `N. <主題>`,每行一項,順序就是模型回傳的順序。stdout 原樣存成檔就是可用的主題檔(單元測試:把 stdout 原樣餵給 --topics-file 的解析,得到同樣的 N 個主題)。「由淺到深」由 prompt 要求、golden 與 @manual 判,不在自動場景驗。
- **一個位元組都不寫**:不建分類、不寫 categories.yaml、不寫 state/、不寫卡。(帳本的 `llm_call` 行由 router 照舊追加,那是花費紀錄,不算「寫東西」,測試要把它排除並寫明。)

### 2. 確認後生成(第二步)

- 指令:`npx tsx scripts/ingest.ts --out <learning 目錄> --category <id> --topics-file <檔>`。
- 解析檔案:每行一個主題;去掉開頭的 `1.`、`1)`、`-`、`*`;空行與 `#` 開頭的行略過;每行套 T55 的正規化。
  - 0 個有效主題 → 拒絕,退出碼 1,LLM 呼叫 0。
  - **最多 20 個**有效主題,超過 → 拒絕,退出碼 1,LLM 呼叫 0(防止貼錯大檔燒錢)。
  - 某一行超過 200 字元 → 只有那一行照 T55 被拒絕,列在報告裡,其他行照跑。
  - 檔案中重複的主題(正規化後同一個)只算一個。
- 檢查順序與第一步相同(離線、日上限),**在第一個 LLM 呼叫前一次做完**。每個主題呼叫前再查一次日上限(中途達到就停,剩下的列為「未生成」,退出碼非 0)。
- 分類:
  - 已存在且 `require_raw: false` → 照用。
  - 已存在且 `require_raw: true` → 拒絕(T53 的訊息),0 呼叫。
  - **不存在 → 建立,`require_raw: false`,印「新建分類 <id>(require_raw: false)」。** 只在確定要生成第一個主題時才建(前面的檢查都過了之後)。分類 id 驗證照 T6 的收窄規則。
- 每個主題**照檔案的順序**,各自走 T55 的主題生成(`topic.md`、1–5 張、字數重試與暫緩、後半管線、`ingested.json` 的 `topic:` 鍵)。**不複製 T55 的邏輯,呼叫它。**
- 失敗的主題:不影響前面已寫的卡(不回滾),也不擋後面的主題;報告列出每個主題的結果(生成 N 張 / 已生成過略過 / 失敗原因 / 未生成),任一失敗退出碼非 0。
- 重跑同一份檔:已生成的主題由 T55 的 `topic:` 鍵略過,不再呼叫 LLM。

### 3. prompt(`outline.md`)

- 輸入一行科目(繁體中文為主,可夾英文術語)。
- 要:8–12 個主題;**由淺到深**;第一個主題不需要任何先備知識;後面的建立在前面的上面;每個主題是「一張卡到幾張卡能講完的範圍」,不是整章;只寫一般公認的內容,不確定的不寫;**不要主題之間重複**。
- 只回 JSON 陣列 `[{"title": "..."}]`,不加說明、不加圍欄。
- 其他 prompt 檔一個位元組都不動。

### 4. golden

- 登記表加一組 `ingest.outline`:`task` 是 `ingest.cards`,`promptFile` 是 `outline.md`。`types.ts` 的 `GoldenSetId` 加 `'ingest.outline'`。照 T55 的寫法自己組 header,**不 import `ingest/`**。
- 三個輸入(**非資安**、公開常識;輸入與 `--fake` 回應由**測試 agent** 寫,不取自 `raw/`、`learning/`、帳本):
  - 一個技術科目(例如「網路概論」),一個自然科學,一個生活或理財。
- 機器檢查:合法 JSON、8–12 個、每個 title 非空且 ≤ 200 字元、無重複。
- 人的評分:技術顧問照 `golden/ingest.topic/` 的 `SCORES.md` 格式評(由淺到深、第一項不需先備、沒有明顯缺漏、主題大小合適、沒有重複)。

## 花費(真呼叫只在這一節)

| 項目 | 值 |
|---|---|
| 誰跑、在哪裡跑 | **協調者,只在主簽出**。worker、測試 agent、驗收 agent 只跑 `--fake` |
| golden 指令 | `npx tsx scripts/prompt-check.ts --golden --set ingest.outline --live --out <golden 基準目錄以外的暫存目錄>` |
| golden 一輪呼叫數 | 3 次(三個輸入各 1 次)。**最多 3 輪、共 9 次**,要第 4 輪先問顧問 |
| golden 預估 | 一輪約 0.03 美元(同 task 的 `meta.json` 估計值);三輪約 0.10 美元 |
| 實際生成「網路概論」一次 | 1 次大綱 + 約 8–12 次主題生成 ≈ 9–13 次呼叫,**約 0.3–0.4 美元**(依 T55 一次約 0.03 的估計);由使用者的流程觸發,不算工單驗收 |
| 日上限 | `LLM_DAILY_CAP_USD` = 1 美元 |
| 跑之前 | `npx tsx scripts/llm-spend.ts --today`,記金額與筆數;退出碼 1 或 2 不跑;**今日已花 + 預估 ≥ 1 美元就不跑,問使用者** |
| 跑之後 | 再跑一次 `llm-spend.ts --today`,記金額、筆數、差額,對得上 `meta.json` 的 `estimated_cost_usd` |
| 證據 | 每一輪前後金額、呼叫數、`meta.json`、`prompt.snapshot.md` 寫進驗收證據 |

- 合併前一輪:協調者在乾淨主簽出暫時套上 worker 的 `outline.md`,`--out` 放基準目錄以外,跑完還原(T12、T55 的做法;`meta.json` 的 commit 會是 `-dirty`,不寫進基準)。
- 合併後:乾淨 main 重跑一次存成 `golden/ingest.outline/<日期>/` 的基準,顧問寫 `SCORES.md`。
- 每改一次 `outline.md` 就再跑一輪,算進 3 輪上限。
- 主簽出有真的 `.env` 與真的 learning/:只跑上面那一行指令;learning/ 前後用 SKILL §4g 第 9 條的唯一量法量(帳本只多 `llm_call`)。

## 驗收條件

| 層 | 指令 | 過的條件 |
|---|---|---|
| 單元 | `VITEST_MAX_WORKERS=1 npx vitest run packages/core/src/ingest/ packages/core/src/prompt-quality/` | 全綠,含新測試 |
| 場景 | `NODE_OPTIONS=--import=tsx npx cucumber-js --tags '@ingest-pipeline and @phase-5 and not @manual' --format summary` | 全綠(8 個自動場景) |
| 不退步 | `--tags '@ingest-pipeline and not @phase-5'` | 全綠(拿位子) |
| golden(假) | `npx tsx scripts/prompt-check.ts --golden --set ingest.outline --fake --out <暫存目錄>` | 3 個輸出,機器檢查都過 |
| golden(真) | 見「花費」 | 機器檢查過;顧問評分過 |
| 12p2 | `npx vitest run` 中 12p2 步驟那條(prompt 檔比集合) | 綠(`outline.md` 已登記) |
| 變異 | `npm run mutate -- stryker.t72-ingest-outline.json`(驗收 agent 加這個設定檔,只放這張新寫或改過的 `ingest/` 檔) | ≥ 80% |
| 不動的地方 | `git diff --stat <紅測試分支的基底>..HEAD -- contracts features standalone.json packages/core/prompts/ingest/cards.md packages/core/prompts/ingest/questions.md packages/core/prompts/ingest/children.md packages/core/prompts/ingest/regenerate.md packages/core/prompts/ingest/deps.md packages/core/prompts/ingest/topic.md packages/core/src/schema packages/core/src/scheduler` | 沒有輸出 |
| 整鏈 | `check:all`(i9,SKILL §4g 第 11 條) | PASS,`check-phase-status` 的 02 phase-5 在 done 前要先釘 `DONE_PHASE_FEATURES` |

**紅測試**(測試 agent):

- 場景 1–8 的步驟定義(含「重跑同一份主題檔」)(假 router,會數呼叫次數;假 `llm-spend`;假離線)。在 main 上紅,紅的原因是「還沒有 `--outline`、`--topics-file`」。
- 單元測試:`must_catch` 每一條至少一個。另加:大綱回應格式(缺欄位、非陣列、非 JSON)壞回應重試一次;主題檔解析(編號、`1)`、`-`、`*`、`#`、空行、全形空白、CRLF);檔案裡 21 個有效主題拒絕、20 個過;跑前跑後輸出目錄比對;每主題呼叫前再查日上限。
- golden:`ingest.outline` 的三個輸入、`--fake` 回應(放 `packages/core/src/prompt-quality/fixtures/llm/`,`prompt_contains` 標記唯一)、登記表測試。
- 紅綠寫進 commit 說明。`.feature` 有錯就回報顧問,不改。

**改壞證明**(驗收 agent):`must_catch` 每一條各做一次(真呼叫那兩條看證據不重跑);另外至少:大綱步驟偷偷建分類 → 場景 2 紅;主題檔不略過 `#` 行 → 那條紅;不去編號 → 那條紅;21 個主題照跑 → 那條紅;新分類建成 `require_raw: true` → 場景 7 紅;第一步忽略離線 → 場景 5 紅。

## 受保護的檔(開發 worker 不改)

- 測試:`*.test.ts`、`features/**`、`.feature`、`contracts/fixtures/`、`packages/core/src/prompt-quality/golden-fake/`、`packages/core/src/prompt-quality/fixtures/`。
- golden 基準目錄 `packages/core/src/prompt-quality/golden/`:只有協調者在合併後寫。
- 實作:`contracts/`、`outline.md` 以外的 prompt 檔、`packages/core/src/schema/`、`packages/core/src/scheduler/`、`standalone.json`。
- 不要使用 autopilot、decision-record 等 skill。不碰 `learning/`、`~/.config/llm-learning-cards`。

## 落點

`packages/core/src/ingest/`、`scripts/ingest.ts`、`packages/core/prompts/ingest/outline.md` → 02-ingest-pipeline;`packages/core/src/prompt-quality/` → 12-prompt-quality(`../../scripts/boundaries.owners.json`)。不新增 import 例外。新增的 `.ts` 要登記 owners。

## 給顧問的待裁(起草時我自己選了,請確認或改)

1. **二選一**:選了「`--topics-file`」(你傾向的後者);理由寫在 ADR-087 第 3 點。
2. **新分類 `require_raw: false`**:與 `--file` 的前例不同(那邊是 true),因為 true 會讓主題生成被拒。
3. **上限 20 個有效主題**、**大綱 8–12 個**:20 是我加的防誤貼燒錢,你覺得多餘就拿掉。
4. **大綱壞回應重試一次**:用既有重試機制;若既有機制只管卡片字數,要不要新造小的?
5. **場景 6(日上限)與場景 7(新分類)是我加的**,你給的 6 個標題之外。
6. 「中途日上限到就停、剩下列未生成」是我加的行為。
