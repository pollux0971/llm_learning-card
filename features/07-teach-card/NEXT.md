# 07 · teach-card — 下一步

## 目前

| 欄位 | 值 |
|---|---|
| 已完成 | phase-6(2026-12-02:T68 核心與側車〔驗收 [acceptance-T68-red.md](../../docs/reviews/acceptance-T68-red.md)、[acceptance-T68-impl.md](../../docs/reviews/acceptance-T68-impl.md),變異 ask 84.44%、routing 97.73%〕、T69 問 AI 面板、T70 答案要看得到〔顧問裁 B;變異 AskPanel.svelte 38/38 100%〕;@manual [T69](../../docs/reviews/T69-manual-2026-12-01.md)、[T70](../../docs/reviews/T70-manual-2026-12-02.md) 顧問判通過;已知限制:360×400 子卡的問答區比可見區高 2.3–2.6px 並要往上捲約 37px 才能再問〔T71 草稿,低優先〕)、phase-5(2026-11-22:T67 今日負擔提示〔側車 `teach.load`、共用 `estimateTomorrowFrom`、頁尾提示〕;@manual `docs/reviews/T67-manual-2026-11-21.md` 顧問判通過,O1〔最小視窗黏底塊佔內文高度 43%〕照現狀收,另一種做法記低優先)、phase-4(2026-10-25:T46 折疊與圖片放大、T47 縮放與黏底與視窗、T48 修補〔圖片放大層〕、T49 修補〔黏底塊不透明、不留縫〕;@manual `docs/reviews/T46-manual-2026-10-24.md`、`docs/reviews/T47-manual-2026-10-24.md`、`docs/reviews/T49-manual-2026-10-25.md` 顧問判通過;F2〔捲到底按鈕上移 1.29 px〕交 T50 小票)、phase-3(2026-10-24:T43 實作〔背景生成、可取消〕、T44 修補〔生成中的畫面跟著更新〕;@manual `docs/reviews/T43-manual-2026-10-24.md`〔F1/F2 不過〕與重做 `docs/reviews/T44-manual-2026-10-24.md`〔全過〕顧問判通過)、phase-2(2026-10-23:T37 實作、T40 修補〔兩視窗共用側車〕;@manual 重做 `docs/reviews/T40-manual-2026-10-23.md` 顧問判通過)、phase-1(2026-09-03) |
| 進行中 | 無 |
| 下一個 | I4 人工確認(使用者試用,顧問重排);T71(低優先,不派) |

## Gate

**phase-1**:無 gate。

**phase-2** 需要:
- [ ] 自身:phase-1 `done`
- [ ] 跨資料夾:01 phase-3 `done`、10 phase-2 `done`
- [x] 整合:無(桌面複習的自動驗收已通過,理由見下)

理由:2026-10-21 技術顧問判 I3 自動驗收通過(ADR-073,不打 tag;證據 `docs/reviews/T34-manual-2026-10-21.md`)。

**phase-3** 需要:phase-2 `done`、03 phase-2 `done`、02 phase-2 `done`
**phase-4** 需要:phase-1 `done` 即可

**phase-5** 需要:
- [x] 自身:phase-4 `done`
- [x] 整合:無

(2026-11-22 已 `done`。)理由:頁尾的提示跟黏底的按鈕列放在一起,版面是 phase-4 定的。數字由側車算,不用等別的資料夾:「今天學了幾張」讀 `state/reviews.json` 的 `learned_at`,「明天約幾張」用考試卡小結的同一個函式(ADR-085)。週目標不在這裡,留給 08 phase-2。

**phase-6** 需要:
- [x] 自身:phase-5 `done`
- [x] 跨資料夾:03 phase-2 `done`(router 與真的雲端呼叫)
- [x] 契約:1.6.0 的 `teach.ask`(使用者 2026-11-25 選 A,ADR-086)
- [x] 整合:無(屬 I5,但不等 I4 的人工確認:只加一塊面板,不改下一個、換類別、深入的行為)

(2026-12-02 已 `done`。)

做法的界線(ADR-086):
- 側車加一個動作 `teach.ask`,跟 `teach.*` 其他動作同一條路(ADR-075、ADR-077);不收路徑、不收任意卡 id,只對側車目前那張卡。
- 呼叫前照 `LLM_DAILY_CAP_USD` 擋(到上限就不呼叫);`CAP=0` 是沒有上限。
- 新 prompt 放 `prompts/`,改了就跑 golden run(硬規則 4、ADR-032),golden 集由顧問評。
- AI 的回答格式在模組內部定、zod 驗,不是契約:`answer`、`suggestion`(`continue` | `deepen` | `back`)、`followups`(0–3 個)。看不懂就整個當失敗,不猜。
- 討論只存在記憶體,不寫卡、`reviews.json`、order 檔;router 照舊記 `llm_call`。


## Gate 未滿足時

**phase-4 是例外——它不必等。** 範例折疊、縮放、圖片放大都只依賴 phase-1 的渲染,
不碰任何其他模組。如果 phase-2 卡住而你想推進這個資料夾,**做 phase-4**。

**phase-2 卡住**:等桌面複習的自動驗收(ADR-073)。這段時間把 fence 插件的解析測到 80% 變異分數——
那是唯一會被兩張卡共用的邏輯,錯了會錯兩次。

## 完成後

五個 phase 完成(phase-5 是 2026-10-27 補的,ADR-085),再加上 i4 驗收檔的整合層步驟(T66),即 I4。到這裡兩張卡完整運作,Obsidian 可以關掉了。
