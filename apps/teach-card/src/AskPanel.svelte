<script lang="ts">
  import HudButton from '@learning/ui-shared/hud/HudButton.svelte';
  import HudField from '@learning/ui-shared/hud/HudField.svelte';
  import { ASKING_MESSAGE, ASK_DEEPEN_MESSAGE, ASK_PROVISIONAL, ASK_REVIEW_BASICS, type TeachView } from './teach-session.js';

  let { view, onask }: { view: TeachView; onask: (question: string) => void } = $props();

  let draft = $state('');
  const disabled = $derived(!view.canAsk);
  let slotEl: HTMLElement | undefined = $state();
  // 只在狀態轉換那一刻捲一次:空 → 問中、問中 → 答案或錯誤。輪詢、重拉拿到同樣狀態(同一個 view.ask 物件)不捲。
  let seenAsking = false;
  let seenKey = '';

  $effect(() => {
    const asking = view.asking;
    const shown = view.ask;
    const el = slotEl;
    // view 每次重拉都是新物件(深層代理也不同),所以用內容當鑰匙,不比物件身分。
    const key = shown === undefined ? '' : shown.kind === 'error' ? `e:${shown.error}:${shown.text}` : `a:${shown.answer}`;
    const becameAsking = asking && !seenAsking;
    if (becameAsking) seenKey = '';
    const becameShown = key !== '' && key !== seenKey;
    seenAsking = asking;
    seenKey = key;
    if (el && (becameAsking || becameShown)) el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  });

  function submitDraft(): void {
    if (disabled) return;
    const question = draft.trim();
    if (question === '') return;
    draft = '';
    onask(question);
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter') return;
    // 輸入法組字中的 Enter 是選字,不是送出。
    if (event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    submitDraft();
  }

  function follow(question: string): void {
    if (disabled) return;
    onask(question);
  }
</script>

<section class="ask">
  <div class="row">
    <div class="field">
      <HudField>
        <input type="text" placeholder="問這張卡…" bind:value={draft} {disabled} onkeydown={onKeydown} autocomplete="off" />
      </HudField>
    </div>
    <HudButton onclick={submitDraft} {disabled}>問</HudButton>
  </div>
  <!-- 狀態行:固定保留高度(平時是空的),深入進行中把那一句放在輸入框外面的這一行,出現、消失都不推動按鈕列。 -->
  <p class="status">{view.generating ? ASK_DEEPEN_MESSAGE : ''}</p>
  <!-- 答案槽:平時 0 高(不在畫面上);送出那一刻展開成固定高度,之後等待、回答、錯誤、再問都不再變高,換卡才收。太長在槽裡捲。 -->
  {#if view.asking || view.ask}
  <div class="answer-slot" bind:this={slotEl}>
  {#if view.asking && !view.ask}
    <div class="ask-panel">
      <p class="asking">{ASKING_MESSAGE}</p>
    </div>
  {:else if view.ask}
    <div class="ask-panel">
      {#if view.ask.kind === 'error'}
        <p class="error">{view.ask.text}</p>
      {:else}
        {#if view.ask.provisional}
          <span class="badge">{ASK_PROVISIONAL}</span>
        {/if}
        <p class="answer">{view.ask.answer}</p>
        {#if view.ask.reviewBasics}
          <p class="note">{ASK_REVIEW_BASICS}</p>
        {/if}
        {#if view.ask.followups.length > 0}
          <div class="followups">
            {#each view.ask.followups as question, index (index)}
              <HudButton onclick={() => follow(question)} {disabled}>{question}</HudButton>
            {/each}
          </div>
        {/if}
      {/if}
    </div>
  {/if}
  </div>
  {/if}
</section>

<style>
  .ask {
    /* 輸入列與答案槽都在捲動區、按鈕列之前。 */
    position: relative;
    margin: 0;
    min-width: 0;
  }
  .answer-slot {
    box-sizing: border-box;
    position: relative;
    height: clamp(72px, 40vh, 240px);
    margin-top: 0.4rem;
    min-width: 0;
  }
  /* 槽下緣漸層:內容在槽內捲時不把字切在中間。顏色只用 --hud-* 變數。 */
  .answer-slot::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 1rem;
    background: linear-gradient(to bottom, var(--hud-panel), var(--hud-solid));
    pointer-events: none;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  /* 輸入列壓成 30 px 左右:內文最後一段的 margin(16 px)加上按鈕列的 margin(12 px)已佔 28 px,
     T47 c 要內文到按鈕列 ≤ 60 px,所以輸入列最多 32 px。 */
  .row :global([data-hud='field']) {
    min-height: 0;
  }
  .row :global([data-hud='field'] input) {
    padding-top: 0.15rem;
    padding-bottom: 0.15rem;
  }
  .row > :global([data-hud="button"] .hud-button-label) {
    padding-top: 0.12rem;
    padding-bottom: 0.12rem;
  }
  .field {
    position: relative;
    flex: 1 1 auto;
    min-width: 0;
  }
  .status {
    box-sizing: border-box;
    /* 不佔版面高度:放在輸入列下面、原本就空著的那條間隙(內文與按鈕列之間),出現、消失都不推動按鈕列。 */
    position: absolute;
    left: 0;
    right: 0;
    top: 100%;
    height: 1.2rem;
    line-height: 1.2rem;
    margin: 0.1rem 0 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: 0.85rem;
    color: var(--hud-text);
    overflow-wrap: anywhere;
  }
  .ask-panel {
    box-sizing: border-box;
    height: 100%;
    overflow-x: hidden;
    overflow-y: auto;
    min-width: 0;
    padding-top: 0.4rem;
    padding-bottom: 0.8rem;
    border-top: 1px solid var(--hud-line);
    color: var(--hud-text);
    overflow-wrap: anywhere;
  }
  .asking,
  .answer,
  .error,
  .note {
    margin: 0.3rem 0 0;
    white-space: pre-wrap;
  }
  .error {
    color: var(--hud-fail);
  }
  .note {
    font-size: 0.85rem;
  }
  .badge {
    display: inline-block;
    font-size: 0.85rem;
    color: var(--hud-text);
    background: var(--hud-accent-wash);
    padding: 0 0.4rem;
  }
  .followups {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.5rem;
    margin-top: 0.6rem;
  }
  .followups :global([data-hud='button']) {
    width: fit-content;
    max-width: 100%;
    min-width: 0;
    text-transform: none;
  }
  .followups :global(.hud-button-label) {
    min-width: 0;
    justify-content: flex-start;
    text-align: left;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
</style>
