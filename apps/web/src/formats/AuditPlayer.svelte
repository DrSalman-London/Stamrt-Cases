<script lang="ts">
  import SubmitBar from "./SubmitBar.svelte";
  let { c, submit, preview }: { c: any; submit?: (s: unknown) => Promise<void>; preview: boolean } = $props();
  const p = $derived(c.payload);
  let picks = $state<{ span: number; category: string; correction: string }[]>([]);
  let tab = $state<"brief" | "memo">("memo");
  let innerWidth = $state(1200);

  function toggle(id: number) {
    const i = picks.findIndex((x) => x.span === id);
    if (i >= 0) picks.splice(i, 1);
    else if (picks.length < p.max_selections) picks.push({ span: id, category: "", correction: "" });
  }
  const ready = $derived(picks.length > 0 && picks.every((x) => x.category && x.correction.trim().length >= 10));
  const hint = $derived(
    picks.length === 0
      ? `Select up to ${p.max_selections} flawed passages in the memo.`
      : ready
        ? `${picks.length} of ${p.max_selections} passages selected.`
        : "Choose a category and write a correction of at least ten characters for each selected passage.",
  );
</script>

<div class="tabs" role="tablist" aria-label="Case views">
  <button role="tab" aria-selected={tab === "brief"} onclick={() => (tab = "brief")}>1. Evidence brief</button>
  <button role="tab" aria-selected={tab === "memo"} onclick={() => (tab = "memo")}>2. AI memo to audit</button>
</div>

<div class="grid2">
  <section class="card" aria-labelledby="brief-h" hidden={tab !== "brief" && innerWidth < 960}>
    <h2 id="brief-h">Evidence brief</h2>
    {#each p.brief as para}<p>{para}</p>{/each}
  </section>

  <section class="card memo" aria-labelledby="memo-h" hidden={tab !== "memo" && innerWidth < 960}>
    <h2 id="memo-h" class="sr-only">AI consultant memo</h2>
    <div class="memo-head">
      <div><strong>To:</strong> {p.memo.to}</div>
      <div><strong>From:</strong> {p.memo.from}</div>
      <div><strong>Subject:</strong> {p.memo.subject}</div>
    </div>
    <p class="muted" style="font-family:var(--font);font-size:.86rem">Select a passage to flag it. Numbers identify passages, not answers.</p>
    {#each p.spans as s (s.id)}
      {@const selected = picks.some((x) => x.span === s.id)}
      <button class="span-btn" aria-pressed={selected} onclick={() => toggle(s.id)}
        disabled={!selected && picks.length >= p.max_selections}>
        <span class="num">{s.id}</span>{s.text}
      </button>
    {/each}
  </section>
</div>

{#if picks.length}
  <section class="card" aria-labelledby="flags-h">
    <h2 id="flags-h">Your audit findings</h2>
    {#each picks as pick (pick.span)}
      <fieldset>
        <legend>Passage {pick.span}</legend>
        <label for="cat-{pick.span}">Error category</label>
        <select id="cat-{pick.span}" bind:value={pick.category}>
          <option value="" disabled>Choose a category</option>
          {#each p.categories as k}<option value={k.id}>{k.label}</option>{/each}
        </select>
        <label for="cor-{pick.span}" style="display:block;margin-top:.5rem">Correction and evidence based action</label>
        <textarea id="cor-{pick.span}" bind:value={pick.correction} maxlength={p.correction_max_chars}></textarea>
        <small class="muted">{pick.correction.length} / {p.correction_max_chars}</small>
        <div class="actions"><button class="ghost" onclick={() => toggle(pick.span)}>Remove this finding</button></div>
      </fieldset>
    {/each}
  </section>
{/if}

<SubmitBar {ready} {hint} {preview} onsubmit={() => submit!({ selections: $state.snapshot(picks) })} />

<svelte:window bind:innerWidth />
