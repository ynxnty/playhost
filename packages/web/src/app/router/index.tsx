import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
} from "@tanstack/react-router";
import { LibraryPage } from "@/pages/library";
import { PinPage } from "@/pages/pin";

function NotFoundPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-4 text-center">
      <h1 className="text-xl font-semibold">ページが見つかりませんでした</h1>
      <Link
        to="/"
        className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
      >
        ライブラリへ戻る
      </Link>
    </main>
  );
}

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
  defaultNotFoundComponent: NotFoundPage,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
