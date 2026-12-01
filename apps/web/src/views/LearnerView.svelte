<script lang="ts">
  import { onMount } from "svelte";
  import { api } from "../lib/api";
  import CaseHeader from "./CaseHeader.svelte";
  import Player from "../formats/Player.svelte";
  import ResultPanel from "./ResultPanel.svelte";

  let { me }: { me: any } = $props();
  let c = $state<any>(null);
  let attempts = $state<any[]>([]);
  let error = $state<string | null>(null);

  onMount(async () => {
    try {
      [c, attempts] = await Promise.all([api("/api/case"), api("/api/attempts/mine")]);
    } catch (e) {
      error = (e as Error).message;
    }
  });

  async function submit(submission: unknown) {
    const res = await api("/api/attempts", { method: "POST", body: { submission } });
    attempts = [res, ...attempts];
    scrollTo({ top: 0 });
  }
  const used = $derived(attempts.length >= (me.assignment?.attempt_limit ?? 1));
</script>

{#if error}
  <div class="notice error" role="alert">{error}</div>
{:else if !c}
  <p class="muted">Loading the case&hellip;</p>
{:else}
  <CaseHeader {c} />
  {#if attempts.length}
    {#each attempts as a (a.reference)}
      <ResultPanel attempt={a} {c} />
    {/each}
  {/if}
  {#if !used}
    <Player {c} {submit} />
  {/if}
{/if}
