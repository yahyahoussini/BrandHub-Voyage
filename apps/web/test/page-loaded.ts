import { waitFor } from '@testing-library/react';
import { expect } from 'vitest';

/** Every page is a file of its own (core/module.ts, lazyPage): a test that touches a page at once waits for it first. */
export async function pageLoaded(): Promise<void> {
  await waitFor(() => {
    expect(document.body.textContent !== '' || document.querySelector('input') !== null).toBe(true);
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });
}
