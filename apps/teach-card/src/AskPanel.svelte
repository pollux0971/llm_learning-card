<script lang="ts">
  import HudButton from '@learning/ui-shared/hud/HudButton.svelte';
  import HudField from '@learning/ui-shared/hud/HudField.svelte';
  import { ASKING_MESSAGE, ASK_DEEPEN_MESSAGE, ASK_PROVISIONAL, ASK_REVIEW_BASICS, type TeachView } from './teach-session.js';

  let { view, onask }: { view: TeachView; onask: (question: string) => void } = $props();

  let draft = $state('');
  const disabled = $derived(!view.canAsk);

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
  <!-- 固定高度的槽:「問中…」與「正在產生…」出現、消失都不推動下面的東西。 -->
  <div class="slot">
    {#if view.generating}
      <p class="status">{ASK_DEEPEN_MESSAGE}</p>
    {:else if view.asking}
      <p class="status">{ASKING_MESSAGE}</p>
    {/if}
  </div>
  {#if view.ask}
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
</section>

<style>
  .ask {
    margin-top: 0.75rem;
    min-width: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .field {
    flex: 1 1 auto;
    min-width: 0;
  }
  .slot {
    height: 1.25rem;
    margin-top: 0.25rem;
    overflow: hidden;
  }
  .status {
    margin: 0;
    height: 1.25rem;
    line-height: 1.25rem;
    font-size: 0.85rem;
    color: var(--hud-text);
    white-space: nowrap;
    overflow: hidden;
  }
  .ask-panel {
    min-width: 0;
    margin-top: 0.4rem;
    padding-top: 0.4rem;
    border-top: 1px solid var(--hud-line);
    color: var(--hud-text);
    overflow-wrap: anywhere;
  }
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
