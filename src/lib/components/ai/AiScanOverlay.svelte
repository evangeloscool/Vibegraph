<script lang="ts">
  /**
   * The AI is working on this photo: light in the logo's colours runs round its edge.
   * The picture itself stays clear. Only mounted while active, and only a transform animates.
   */
  import { fade } from 'svelte/transition';
  let { active = false }: { active?: boolean } = $props();
</script>

{#if active}
  <div
    aria-hidden="true"
    class="pointer-events-none absolute inset-0 z-20 overflow-hidden"
    transition:fade={{ duration: 220 }}
  >
    <div class="soft-wrap"><div class="edge soft"><div class="light"></div></div></div>
    <div class="edge line"><div class="light"></div></div>
  </div>
{/if}

<style>
  .edge {
    position: absolute;
    inset: 0;
    overflow: hidden;
    /* only the frame shows, not the middle */
    mask:
      linear-gradient(#000 0 0) content-box exclude,
      linear-gradient(#000 0 0);
    -webkit-mask:
      linear-gradient(#000 0 0) content-box,
      linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask-composite: exclude;
  }
  .line {
    padding: 2px;
  }
  .soft-wrap {
    position: absolute;
    inset: 0;
    filter: blur(7px);
    opacity: 0.75;
  }
  .soft {
    padding: 7px;
  }
  .light {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 160vmax;
    height: 160vmax;
    margin: -80vmax 0 0 -80vmax;
    background: conic-gradient(
      transparent 0deg,
      #2078e1 40deg,
      #1cb8be 75deg,
      #facc28 110deg,
      #fa543e 145deg,
      #e8388c 175deg,
      #7848f6 205deg,
      transparent 250deg 360deg
    );
    animation: edge-run 2.8s linear infinite;
    will-change: transform;
  }
  @keyframes edge-run {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .light {
      animation: none;
    }
  }
</style>
