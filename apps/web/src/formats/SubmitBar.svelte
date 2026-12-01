<script lang="ts">
  let { ready, hint, preview, onsubmit }: { ready: boolean; hint: string; preview: boolean; onsubmit: () => Promise<void> } = $props();
  let confirming = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  async function go() {
    busy = true;
    error = null;
    try {
      await onsubmit();
    } catch (e) {
      error = (e as Error).message;
      confirming = false;
    } finally {
      busy = false;
    }
  }
</script>

<div class="card tight">
  {#if error}<div class="notice error" role="alert">{error}</div>{/if}
  {#if preview}
    <p class="muted">Submission is disabled in preview.</p>
  {:else if confirming}
    <p><strong>Submit now?</strong> You can submit this activity once. SmartCase will score it on the server and give you an attempt reference.</p>
    <div class="actions">
      <button class="primary" onclick={go} disabled={busy}>{busy ? "Submitting…" : "Confirm and submit"}</button>
      <button class="ghost" onclick={() => (confirming = false)} disabled={busy}>Keep working</button>
    </div>
  {:else}
    <div class="actions">
      <button class="primary" disabled={!ready} onclick={() => (confirming = true)}>Submit</button>
      <span class="muted" aria-live="polite">{hint}</span>
    </div>
  {/if}
</div>
