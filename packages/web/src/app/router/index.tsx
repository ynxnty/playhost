import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
} from "@tanstack/react-router";
import { LibraryPage } from "@/pages/library";
import { PinPage } from "@/pages/pin";

const rootRoute = createRootRoute({
  component: () => <Outlet />,
});

const libraryRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: LibraryPage,
});

const pinRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/pin",
  component: PinPage,
});

const routeTree = rootRoute.addChildren([libraryRoute, pinRoute]);

export const router = createRouter({
  routeTree,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
