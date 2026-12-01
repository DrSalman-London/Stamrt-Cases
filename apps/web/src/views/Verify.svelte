<script lang="ts">
  import { api } from "../lib/api";
  let receipt = $state("");
  let result = $state<any>(null);
  let busy = $state(false);
  async function check() {
    busy = true;
    try {
      result = await api("/api/receipts/verify", { method: "POST", body: { receipt } });
    } catch (e) {
      result = { valid: false, reason: (e as Error).message };
    } finally {
      busy = false;
    }
  }
</script>

<section class="card narrow">
  <h1>Verify a SmartCase receipt</h1>
  <p class="muted">Paste a receipt to confirm that SmartCase issued it and that it matches the attempt record held on the server. The check reveals no personal information.</p>
  <label for="rc">Receipt</label>
  <textarea id="rc" bind:value={receipt} style="font-family:ui-monospace,monospace;font-size:13px"></textarea>
  <div class="actions"><button class="primary" onclick={check} disabled={busy || receipt.trim().length < 10}>Verify</button></div>
  {#if result}
    {#if result.valid}
      <div class="notice good" role="status"><strong>Valid receipt.</strong> Issued and held by SmartCase.</div>
      <dl class="kv">
        <dt>Reference</dt><dd><code>{result.reference}</code></dd>
        <dt>Case</dt><dd>{result.case_title} ({result.case_id} v{result.case_version})</dd>
        <dt>Objective score</dt><dd>{result.auto_score} / {result.auto_max} (scoring {result.scoring_version})</dd>
        <dt>Submitted</dt><dd>{new Date(result.submitted_at).toLocaleString("en-GB")}</dd>
        <dt>Marking</dt><dd>{result.marking_status === "marked" ? "Marked by lecturer" : "Awaiting lecturer marking"}</dd>
      </dl>
      <p class="muted"><small>A valid receipt proves the record was issued by SmartCase. It does not prove who made the decisions or that no assistance was used.</small></p>
    {:else}
      <div class="notice error" role="alert"><strong>Not valid.</strong> {result.reason}</div>
    {/if}
  {/if}
</section>
