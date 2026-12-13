import type { ReactNode } from 'react';
import { LinkProvider, type LinkComponent } from './AppLink';
import { ConfirmProvider } from './ConfirmDialog';
import { ToastProvider } from './Toasts';

export interface KitProviderProps {
  /** The application's router link, so kit components navigate without reloading the page. */
  link?: LinkComponent;
  children: ReactNode;
}

/** Everything the kit needs around the application, in one wrapper: toasts, the confirmation dialog, the link component. Place it inside I18nProvider. */
export function KitProvider({ link, children }: KitProviderProps) {
  const inner = (
    <ToastProvider>
      <ConfirmProvider>{children}</ConfirmProvider>
    </ToastProvider>
  );
  return link ? <LinkProvider component={link}>{inner}</LinkProvider> : inner;
}
