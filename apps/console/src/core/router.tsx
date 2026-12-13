import { createBrowserRouter } from 'react-router-dom';
import { appRoutes } from './routes';

// '/' on the back office's own host; '/console' when the build was made for a development server (vite.config.ts).
const basename = import.meta.env.BASE_URL.replace(/\/+$/, '') || '/';

export const router = createBrowserRouter(appRoutes, { basename });
