/**
 * Does `action` and moves the mouse over the toast it brings up as soon as the toast is there.
 * A toast closes by itself after 4 seconds, which is less than the checks before a click on its
 * button can take on a busy machine; it stays open while the mouse is on it. The hover is started
 * first so that none of those 4 seconds are lost.
 */
export async function holdToast (toast, action, timeout = 60000) {
  await Promise.all([toast.hover({ timeout }), action()])
}
