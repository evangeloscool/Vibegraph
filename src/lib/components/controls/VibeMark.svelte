<script lang="ts">
  /** The Vibegraph spiral. Spinning, it is the one sign that the AI is at work. */
  const logo = new URL('../../../assets/logo.png', import.meta.url).href;
  let { size = 16, spin = false }: { size?: number; spin?: boolean } = $props();
</script>

<img src={logo} alt="" aria-hidden="true" draggable="false" width={size} height={size} class="mark" class:spin />

<style>
  .mark {
    display: block;
    flex-shrink: 0;
    transform: rotate(0deg);
  }
  .spin {
    animation: mark-spin 1.5s linear infinite;
  }
  @keyframes mark-spin {
    to {
      transform: rotate(-360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spin {
      animation: mark-breathe 1.6s ease-in-out infinite alternate;
    }
    @keyframes mark-breathe {
      from {
        opacity: 0.45;
      }
      to {
        opacity: 1;
      }
    }
  }
</style>
