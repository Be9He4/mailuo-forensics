import { onScopeDispose, ref, shallowRef, watch } from 'vue';

/** A renderer read belongs to one selection and one request, even when IPC cannot be cancelled. */
export function usePreviewRead<T>(selection: () => readonly unknown[]) {
  const result = shallowRef<T>();
  const error = ref('');
  const busy = ref(false);
  let token = 0;

  function clear() {
    token++;
    result.value = undefined;
    error.value = '';
    busy.value = false;
  }

  watch(selection, clear, { flush: 'sync' });
  onScopeDispose(clear);

  async function read(request: () => Promise<T>) {
    clear();
    const current = token;
    busy.value = true;
    try {
      const response = await request();
      if (current === token) result.value = response;
    } catch (reason) {
      if (current === token) error.value = String(reason);
    } finally {
      if (current === token) busy.value = false;
    }
  }

  return { result, error, busy, clear, read };
}
