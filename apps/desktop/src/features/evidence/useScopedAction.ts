import { onScopeDispose, ref } from 'vue';

/** Each tool panel is keyed to its evidence, view and target. */
export function useScopedAction() {
  const pending = ref(false);
  const error = ref('');
  let active = true;
  const isActive = () => active;
  onScopeDispose(() => {
    active = false;
  });

  async function act(run: () => Promise<void>) {
    if (!active || pending.value) return;
    pending.value = true;
    error.value = '';
    try {
      await run();
    } catch (cause) {
      if (active) error.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (active) pending.value = false;
    }
  }
  return { pending, error, isActive, act };
}
