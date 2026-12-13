// The kit does not know which router the application uses. The application hands its own link component to
// LinkProvider once; every kit component that navigates (Button with `to`, PageHeader's back link, Menu items,
// KpiTile…) renders through it. Without a provider a plain <a href> is used.
import { createContext, useContext, type AnchorHTMLAttributes, type ComponentType, type ReactNode } from 'react';

export interface AppLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  /** An address inside the application ('/hotels/12') or a full URL. */
  to: string;
}

export type LinkComponent = ComponentType<AppLinkProps>;

function PlainLink({ to, ...rest }: AppLinkProps) {
  return <a href={to} {...rest} />;
}

const LinkContext = createContext<LinkComponent>(PlainLink);

export function LinkProvider({ component, children }: { component: LinkComponent; children: ReactNode }) {
  return <LinkContext.Provider value={component}>{children}</LinkContext.Provider>;
}

/** A link that navigates the way the application does (client-side when a router is plugged in). */
export function AppLink(props: AppLinkProps) {
  const Component = useContext(LinkContext);
  return <Component {...props} />;
}
