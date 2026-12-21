<script lang="ts">
  /** Privacy, AI and licence notices. The privacy text is PRIVACY.md itself, so the two can't drift apart. */
  import { invoke } from '@tauri-apps/api/core';
  import privacy from '../../../../PRIVACY.md?raw';
  import branding from '../../../../BRANDING.md?raw';
  import licence from '../../../../LICENSE?raw';
  import { isTauriRuntime } from '../../ai/runtime';
  import { parseNotice } from '../../util/notice';
  import { studio } from '../../studio.svelte';
  import PanelSwitch from '../controls/PanelSwitch.svelte';
  import { windowGrip } from '../windowGrip';

  const tabs = [
    ['Privacy', 'Privacy'],
    ['AI pictures', 'AI pictures'],
    ['Licences', 'Licences'],
  ] as const;
  const notice = parseNotice(privacy);
  let tab = $state('Privacy');
  let dialog: HTMLDialogElement;

  $effect(() => {
    if (studio.legalOpen) {
      tab = 'Privacy';
      dialog.showModal();
    } else dialog?.close();
  });

  const open = (what: 'licences' | string) => {
    if (!isTauriRuntime()) {
      if (what !== 'licences') window.open(what, '_blank', 'noopener');
      return;
    }
    void (what === 'licences' ? invoke('open_licences') : invoke('open_link', { url: what })).catch(() =>
      studio.showToast(
        what === 'licences' ? 'Could not open the licence file' : `Open ${what} in your browser`,
        'info',
      ),
    );
  };
</script>

<dialog
  bind:this={dialog}
  class="studio-dialog studio-floating"
  aria-label="Privacy and licences"
  oncancel={() => (studio.legalOpen = false)}
>
  <header use:windowGrip>
    <h2>Privacy &amp; Licences</h2>
    <button aria-label="Close" onclick={() => (studio.legalOpen = false)}>&times;</button>
  </header>
  <nav><PanelSwitch label="Notices" options={tabs} value={tab} choose={(v) => (tab = v)} /></nav>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <main tabindex="0">
    {#if tab === 'Privacy'}
      {#each notice as block, i (i)}
        {#snippet text()}
          {#each block.parts as part, j (j)}
            {#if part.url}<button type="button" class="link" title={part.url} onclick={() => open(part.url!)}>
                {part.text}
              </button>{:else if part.bold}<strong>{part.text}</strong>{:else}{part.text}{/if}
          {/each}
        {/snippet}
        {#if block.kind === 'heading'}<h3>{@render text()}</h3>
        {:else if block.kind === 'item'}<p class="item">{@render text()}</p>
        {:else}<p>{@render text()}</p>{/if}
      {/each}
    {:else if tab === 'AI pictures'}
      <h3>Made with AI</h3>
      <p>
        Vibegraph uses AI to make controls, find objects and, when you ask for it, to paint new parts of a picture.
        Results can be wrong or look real without being real. Check them before you use them.
      </p>
      <h3>When you publish</h3>
      <p>
        If a picture looks like a real person, place or event but was made or changed by AI, say so where you publish
        it. In the EU the AI Act can require this.
      </p>
      <p>Vibegraph does not add a label to exported files by itself.</p>
      <h3>What you are responsible for</h3>
      <p>
        Use photos you have the rights to, and respect the people in them. You also agree to the terms of the AI
        provider whose key you use.
      </p>
    {:else}
      <h3>Vibegraph source code</h3>
      <p>The MIT licence covers the code. The name and logo have separate terms below.</p>
      <pre>{licence}</pre>
      <details>
        <summary>Vibegraph name and logo</summary>
        <pre>{branding}</pre>
      </details>
      <h3>Other people's work</h3>
      <p>
        Vibegraph includes open source software under its own licences. Camera RAW files are decoded with rawler
        (LGPL-2.1), used unmodified.
      </p>
      {#if isTauriRuntime()}
        <p>
          <button type="button" class="link" onclick={() => open('licences')}>Open the full list of licences</button>
        </p>
      {/if}
      <p>
        The beta release includes rawler source and rebuild instructions in the source ZIP.
      </p>
      <h3>Optional model downloads &middot; Apache 2.0</h3>
      <p>
        <button type="button" class="link" onclick={() => open('https://huggingface.co/onnx-community/EdgeTAM-ONNX')}>EdgeTAM</button>
        by Meta and collaborators for object selection, and
        <button type="button" class="link" onclick={() => open('https://huggingface.co/onnx-community/depth-anything-v2-small')}>Depth Anything V2 Small</button>
        by the Depth Anything team for depth estimation. ONNX versions by ONNX Community.
      </p>
      <p>The five sample images were generated with OpenAI image generation.</p>
      <p>Product names belong to their owners. Vibegraph is not affiliated with Google, OpenAI, Adobe or Microsoft.</p>
    {/if}
  </main>
</dialog>

<style>
  dialog {
    margin: auto;
    width: min(560px, 95vw);
    padding: 0;
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
    height: min(620px, 91vh);
  }
  nav {
    padding: 8px 12px;
    border-bottom: 1px solid #28282d;
  }
  main {
    flex: 1;
    overflow: auto;
    padding: 6px 18px 20px;
    font-size: 12px;
    line-height: 1.6;
    color: #c6c6d0;
    user-select: text;
  }
  h3 {
    margin: 18px 0 4px;
    font-size: 12.5px;
    font-weight: 600;
    color: #f0f0f5;
  }
  p {
    margin: 8px 0;
  }
  .item {
    position: relative;
    padding-left: 14px;
  }
  .item::before {
    content: '\2022';
    position: absolute;
    left: 2px;
    color: #7e7e8c;
  }
  strong {
    font-weight: 600;
    color: #ececf2;
  }
  .link {
    display: inline;
    height: auto;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: #7ab8ff;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }
  .link:hover {
    color: white;
  }
  summary {
    cursor: pointer;
    color: #91c5ff;
    margin: 12px 0;
  }
  pre {
    margin: 8px 0;
    font: 10.5px/1.55 monospace;
    white-space: pre-wrap;
    color: #a6a6b2;
  }
</style>
