<script lang="ts">
  import AuditPlayer from "./AuditPlayer.svelte";
  import SprintPlayer from "./SprintPlayer.svelte";
  import TriagePlayer from "./TriagePlayer.svelte";
  import TwinPlayer from "./TwinPlayer.svelte";
  let { c, submit, preview = false }: { c: any; submit?: (s: unknown) => Promise<void>; preview?: boolean } = $props();
</script>

{#if preview}
  <div class="notice warn">Preview mode. Learners see exactly this; nothing is submitted.</div>
{/if}
{#if c.format === "ai_audit"}
  <AuditPlayer {c} {submit} {preview} />
{:else if c.format === "decision_sprint"}
  <SprintPlayer {c} {submit} {preview} />
{:else if c.format === "evidence_triage"}
  <TriagePlayer {c} {submit} {preview} />
{:else if c.format === "twin_region"}
  <TwinPlayer {c} {submit} {preview} />
{/if}
