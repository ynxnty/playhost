import ael
import ael.impl
import ael.ref

ael.Component("web_app") {
    title = "Web app layer"
    statement = "Mounts the React root, Tailwind stylesheet, and code-based TanStack Router definitions."
    parent = ref.component("web")
    uses = [
        ael.Use(ref.component("web_pages")) {purpose = "Renders library and PIN page components inside app/router"},
        ael.Use(ref.component("web_widgets")) {purpose = "May compose widgets"},
        ael.Use(ref.component("web_features")) {purpose = "May compose features"},
        ael.Use(ref.component("web_entities")) {purpose = "May read entity helpers"},
        ael.Use(ref.component("web_shared")) {purpose = "Uses shared API client and helpers"},
        ael.Use(ref.component("web_shared_ui")) {purpose = "Uses shared UI primitives"},
        ael.Use(ref.component("contract")) {purpose = "Uses shared contract types"},
        ael.Use(ref.component("ext_web_ui_frameworks")) {purpose = "Uses React runtime packages"},
    ]
    forbids = [
        ael.Forbid(ref.component("host_http")) {per = [ref.decision("web_fsd_architecture")]},
    ]
}

ael.Component("web_pages") {
    title = "Web pages layer"
    statement = "Implements route-level Library and PIN screens composing widgets, features, and entities."
    parent = ref.component("web")
    uses = [
        ael.Use(ref.component("web_widgets")) {purpose = "Composes page-level widgets"},
        ael.Use(ref.component("web_features")) {purpose = "Composes user interaction features"},
        ael.Use(ref.component("web_entities")) {purpose = "Loads session and game data"},
        ael.Use(ref.component("web_shared")) {purpose = "Uses shared API client and helpers"},
        ael.Use(ref.component("web_shared_ui")) {purpose = "Uses shared UI primitives"},
        ael.Use(ref.component("contract")) {purpose = "Uses shared contract types"},
        ael.Use(ref.component("ext_web_ui_frameworks")) {purpose = "Uses React and lucide-react icons"},
    ]
    forbids = [
        ael.Forbid(ref.component("web_app")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("host_http")) {per = [ref.decision("web_fsd_architecture")]},
    ]
}

ael.Component("web_widgets") {
    title = "Web widgets layer"
    statement = "Provides self-contained UI blocks such as LibraryShelf and HostPanel."
    parent = ref.component("web")
    uses = [
        ael.Use(ref.component("web_features")) {purpose = "Embeds feature forms and panels"},
        ael.Use(ref.component("web_entities")) {purpose = "Renders game cards and sorting"},
        ael.Use(ref.component("web_shared")) {purpose = "Uses shared helpers"},
        ael.Use(ref.component("web_shared_ui")) {purpose = "Uses shared UI primitives"},
        ael.Use(ref.component("contract")) {purpose = "Uses shared contract types"},
    ]
    forbids = [
        ael.Forbid(ref.component("web_app")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("web_pages")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("host_http")) {per = [ref.decision("web_fsd_architecture")]},
    ]
}

ael.Component("web_features") {
    title = "Web features layer"
    statement = "Implements user actions for PIN authentication, path registration, and relinking."
    parent = ref.component("web")
    uses = [
        ael.Use(ref.component("web_entities")) {purpose = "Uses entity types and helpers"},
        ael.Use(ref.component("web_shared")) {purpose = "Calls host endpoints via Hono RPC client"},
        ael.Use(ref.component("web_shared_ui")) {purpose = "Uses shared UI primitives"},
        ael.Use(ref.component("contract")) {purpose = "Uses shared contract types"},
        ael.Use(ref.component("ext_web_ui_frameworks")) {purpose = "Uses React and lucide-react icons"},
    ]
    forbids = [
        ael.Forbid(ref.component("web_app")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("web_pages")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("web_widgets")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("host_http")) {per = [ref.decision("web_fsd_architecture")]},
    ]
}

ael.Component("web_entities") {
    title = "Web entities layer"
    statement = "Owns game and session domain models, API loaders, and GameCard presentation."
    parent = ref.component("web")
    uses = [
        ael.Use(ref.component("web_shared")) {purpose = "Calls host endpoints via Hono RPC client"},
        ael.Use(ref.component("web_shared_ui")) {purpose = "Uses shared UI primitives"},
        ael.Use(ref.component("contract")) {purpose = "Uses shared contract types"},
        ael.Use(ref.component("ext_web_ui_frameworks")) {purpose = "Uses React and lucide-react icons"},
    ]
    forbids = [
        ael.Forbid(ref.component("web_app")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("web_pages")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("web_widgets")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("web_features")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("host_http")) {per = [ref.decision("web_fsd_architecture")]},
    ]
}

ael.Component("web_shared") {
    title = "Web shared layer"
    statement = "Hosts the Hono RPC client typed with HostApp and shared utility helpers."
    parent = ref.component("web")
    uses = [
        ael.Use(ref.component("contract")) {purpose = "Uses shared contract types"},
        ael.Use(ref.component("host_entry")) {purpose = "Imports only type HostApp for Hono RPC typing"},
        ael.Use(ref.component("host_http")) {purpose = "Imports only type HostApp re-exported via @playhost/host for Hono RPC"},
        ael.Use(ref.component("ext_web_ui_frameworks")) {purpose = "Uses tailwind-merge class utility"},
    ]
    forbids = [
        ael.Forbid(ref.component("web_app")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("web_pages")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("web_widgets")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("web_features")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("web_entities")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("web_shared_ui")) {per = [ref.decision("web_fsd_architecture")]},
    ]
}

ael.Component("web_shared_ui") {
    title = "Web shared UI primitives"
    statement = "Contains all shadcn/ui components isolated under shared/ui."
    parent = ref.component("web")
    uses = [
        ael.Use(ref.component("web_shared")) {purpose = "Uses cn class utility helper"},
        ael.Use(ref.component("contract")) {purpose = "May reference shared contract types"},
        ael.Use(ref.component("ext_web_ui_frameworks")) {purpose = "Uses Radix UI and class-variance-authority"},
    ]
    forbids = [
        ael.Forbid(ref.component("web_app")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("web_pages")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("web_widgets")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("web_features")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("web_entities")) {per = [ref.decision("web_fsd_architecture")]},
        ael.Forbid(ref.component("host_http")) {per = [ref.decision("web_fsd_architecture")]},
    ]
}

ael.Component("web_tooling") {
    title = "Web build and FSD lint config"
    statement = "Configures Vite, Tailwind v4, and Steiger for the web package."
    parent = ref.component("web")
    uses = [
        ael.Use(ref.component("ext_node_core")) {purpose = "Resolves paths in vite.config.ts"},
        ael.Use(ref.component("ext_web_ui_frameworks")) {purpose = "Loads @tailwindcss/vite plugin"},
    ]
    forbids = [
        ael.Forbid(ref.component("host_http")) {per = [ref.decision("web_fsd_architecture")]},
    ]
}

impl.Bind(ref.component("web_app")) {owns = [impl.glob("packages/web/src/app/**")]}
impl.Bind(ref.component("web_pages")) {owns = [impl.glob("packages/web/src/pages/**")]}
impl.Bind(ref.component("web_widgets")) {owns = [impl.glob("packages/web/src/widgets/**")]}
impl.Bind(ref.component("web_features")) {owns = [impl.glob("packages/web/src/features/**")]}
impl.Bind(ref.component("web_entities")) {owns = [impl.glob("packages/web/src/entities/**")]}
impl.Bind(ref.component("web_shared")) {
    owns = [
        impl.glob("packages/web/src/shared/api/**"),
        impl.glob("packages/web/src/shared/lib/**"),
    ]
}
impl.Bind(ref.component("web_shared_ui")) {owns = [impl.glob("packages/web/src/shared/ui/**")]}
impl.Bind(ref.component("web_tooling")) {
    owns = [
        impl.glob("packages/web/vite.config.ts"),
        impl.glob("packages/web/steiger.config.ts"),
    ]
}
