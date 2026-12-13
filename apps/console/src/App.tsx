import { AppFrame, makeQueryClient } from './core/AppFrame';
import { router } from './core/router';

const queryClient = makeQueryClient();

export function App() {
  return <AppFrame router={router} queryClient={queryClient} />;
}
