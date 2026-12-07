const LOCAL_CHANGE_DELAY_MS = 2500;

/**
 * Coalesces successive workspace writes. Changes arriving after an in-flight
 * sync reads its local snapshot stay pending for the next run.
 */
export function createLocalChangeSchedule({ isRunning, synchronize, delayMs = LOCAL_CHANGE_DELAY_MS }) {
  let pending = false;
  let timer;

  function clearTimer() {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
  }

  function schedule() {
    clearTimer();
    timer = setTimeout(() => {
      timer = undefined;
      if (pending && !isRunning()) synchronize();
    }, delayMs);
  }

  function request() {
    pending = true;
    schedule();
  }

  function snapshotTaken() {
    clearTimer();
    pending = false;
  }

  function operationFinished() {
    if (pending && timer === undefined) schedule();
  }

  return { request, snapshotTaken, operationFinished };
}
