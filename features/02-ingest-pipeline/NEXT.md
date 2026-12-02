# 02 · ingest-pipeline — 下一步

## 目前

| 欄位 | 值 |
|---|---|
| 已完成 | phase-5(2026-12-03:`--outline` 只印 8–12 個由淺到深的主題、一個位元組都不寫;`--topics-file` 逐行逐主題生成、已生成過略過、新分類 `require_raw: false`、離線與日上限呼叫前攔下;工單 T72,-1d 驗收兩輪,變異 88.59%〔outline.ts 91.06、topics-file.ts 87.40〕,cucumber @phase-5 8/8,golden ingest.outline 顧問評 5/4×3,`@manual` 網路概論大綱顧問判通過;證據見 docs/reviews/acceptance-T72.md;連帶修 t69/t70 渲染測試的 Chrome 洩漏〔單檔峰值 838→14〕)。phase-3(2026-10-26:require_raw 拒絕、掃描與增量、stale / source_missing 旗標、`--file` 不覆寫、無 raw 時從主題生成;工單 T53 與 T55,-5b 驗收,變異 T53 87.48%、T55 85.01%〔全分母〕,真 cucumber phase-3 8/8,golden ingest.topic 顧問評 5/5、5/4、4/5;證據見 docs/reviews/acceptance-T53.md 與 acceptance-T55.md)。phase-4(2026-10-17:子卡生成時看得到同分類其他卡 `already_covered`、`--overlap-siblings`、非資安泛化 golden 輸入;工單 T18,-ed 驗收無阻擋項,真 cucumber @phase-4 5/5,Stryker 93.04%,golden 第 1 輪六個輸入技術顧問評 5/5,證據見 docs/reviews/acceptance-T18.md 與 T18-2026-10-17.md)。phase-1(2026-09-03)、phase-2(2026-09-03) |
| 進行中 | 無 |
| 下一個 | 無(02 全部 phase done) |

## Gate

**phase-1**:無 gate。用 `FakeLlmRouter` 與自己的最小字數檢查,不等任何人。

**phase-2** 需要:
- [x] 自身:phase-1 `done`
- [x] 跨資料夾:01 phase-2 與 phase-3 `done`、03 phase-2 `done`
- [x] 整合:無(phase-2 **就是** I1 的一部分)

**phase-3** 需要:
- [x] 自身:phase-2 `done`(2026-09-03)
- [x] 整合:**I1 通過**(tag 2026-09-04)
- [x] 契約:無

**phase-4** 需要:
- [x] 自身:phase-2 `done`
- [x] 跨資料夾:12 phase-2 `done`,而且 T12(`children.md` 的子卡不得重述父卡,量法見 ADR-043)已合併(2026-10-17)
- [x] 契約:無(摘要由 body 算出,不新增欄位,見 `docs/tickets/T18-children-sees-sibling-cards.md`)

**phase-5** 需要:
- [x] 自身:phase-4 `done`(phase-3 的主題生成路徑已在;大綱的每個主題都走它)
- [x] 整合:不綁(I4 的第 1 天改成「第一次生成出網路概論卡片那天」,見 `docs/reviews/I4-human-checklist.md`)
- [x] 契約:無(沿用 `ingest.cards` 路由、不落新磁碟格式,見 ADR-087)

## Gate 未滿足時

**phase-2 卡住**:代表 01 或 03 還沒做完。這段時間**不要**先寫 phase-2 的實作——
你會照著猜測的介面寫,然後全部重寫。可以做的是:讀 `contracts/types.md` §3 §8,
把考題與圖的 prompt 草稿先寫進 `packages/core/prompts/ingest/`,那不依賴任何人。

**phase-3 不再卡住**(I1 已通過,2026-09-04)。phase-3 處理增量與 stale,而「增量」的意義要建立在
一個真的跑過的完整管線上,提前做會做錯。

## 開放問題(待辦,不阻擋任何 phase)

- **給 `scripts/ingest.ts` 一個 `--deps-only` 入口**,讓「只重生依賴圖」不用整篇重
  ingest。動機:ADR-038 決定「丟邊達上限就移除該分類的過期圖資料」,代價是上一次
  成功的圖會被丟掉,要重跑才回得來;有 `--deps-only` 就只需要一次 `ingest.deps`
  呼叫,不用重跑卡片與考題生成。**現在不做**,記著。

## 完成後

phase-2 完成是 I1 的最後一塊。I1 通過後你就能把真的素材餵進去了——**立刻去做**,
不要等 I2。真實資料會暴露一堆 fixture 蓋不到的問題。
