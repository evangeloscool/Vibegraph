<script lang="ts">
  /**
   * Per-character halftone dot mask reveal for AI-generated text.
   * Groups characters by word so multi-line text never breaks inside a word.
   */
  let {
    text = '',
    staggerMs = 36,
    prism = false,
    class: className = '',
  }: {
    text: string;
    staggerMs?: number;
    prism?: boolean;
    class?: string;
  } = $props();

  type WordToken = { word: string; startIdx: number; trailingSpace: boolean };

  let words = $derived.by<WordToken[]>(() => {
    const out: WordToken[] = [];
    const parts = text.split(' ');
    let idx = 0;
    for (let p = 0; p < parts.length; p++) {
      const word = parts[p];
      if (word.length > 0) {
        out.push({ word, startIdx: idx, trailingSpace: p < parts.length - 1 });
        idx += word.length;
      }
      if (p < parts.length - 1) idx += 1;
    }
    return out;
  });
</script>

<span class="txt-halftone-dot-reveal {className}" style="--ht-stagger: {staggerMs}ms;" aria-label={text}>
  {#each words as tok, wi (wi)}
    <span class="ht-word" aria-hidden="true">
      {#each Array.from(tok.word) as ch, ci (ci)}<span
          class="ht-ch"
          style="--i: {tok.startIdx + ci};{prism ? ` color: hsl(${205 + (tok.startIdx + ci) * 10}, 88%, 79%);` : ''}"
        >
          {ch}
        </span>{/each}
    </span>{#if tok.trailingSpace}{' '}{/if}
  {/each}
</span>
