import type { ToggleEvent } from 'react';

const editable = 'input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled)';

export function focusForm(region: HTMLElement | null) {
  if (!region) return;
  const frame = requestAnimationFrame(() => {
    if (!region.isConnected || !region.getClientRects().length) return;
    const target = region.matches(editable) ? region : region.querySelector<HTMLElement>(editable) ?? region;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  return () => cancelAnimationFrame(frame);
}

export function focusDetailsForm(event: ToggleEvent<HTMLDetailsElement>) {
  const details = event.currentTarget;
  if (details.open) focusForm(details.querySelector(':scope > form'));
}
