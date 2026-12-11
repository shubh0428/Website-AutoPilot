import { describe, expect, it } from "vitest";
import { componentsForPage, localImports, rendersMarkup, resolveModule, routesFrom } from "./component-for-page";

// The shape a real client repo uses: a lazy route table, which is the common React router form.
const ROUTES = `
import { page } from "./lib/page";
export const routes = [
  {
    path: "/",
    children: [
      { index: true, lazy: page(() => import("./pages/Home")) },
      { path: "contact", lazy: page(() => import("./pages/Contact")) },
      { path: "projects/:slug", lazy: page(() => import("./pages/ProjectDetail")) },
    ],
  },
];
`;

const JSX_ROUTES = `
import Home from "./pages/Home";
import About from "@/pages/About";
export const App = () => (
  <Routes>
    <Route path="/" element={<Home />} />
    <Route path="/about" element={<About />} />
  </Routes>
);
`;

const files = [
  "src/routes.tsx",
  "src/pages/Home.tsx",
  "src/pages/Contact.tsx",
  "src/pages/About.tsx",
  "src/pages/ProjectDetail.tsx",
  "src/components/Hero.tsx",
  "src/components/Footer.tsx",
];

const reader = (map: Record<string, string>) => async (p: string) => map[p] ?? null;

describe("reading a route table", () => {
  it("finds the path and the file for each lazy route", () => {
    const routes = routesFrom(ROUTES);
    expect(routes).toContainEqual({ path: "contact", module: "./pages/Contact" });
    expect(routes.some((r) => r.module.endsWith("ProjectDetail"))).toBe(true);
  });

  it("reads routes written as JSX with a named component", () => {
    const routes = routesFrom(JSX_ROUTES);
    expect(routes).toContainEqual({ path: "/about", module: "@/pages/About" });
  });

  it("returns nothing for a file that is not a route table", () => {
    expect(routesFrom("export const x = 1;")).toEqual([]);
  });

  // A real route table nests and some entries run to a dozen lines. Matching a path to an import
  // within a window of characters paired each route with the next route's file, so /contact
  // resolved to the About page: a wrong answer, which is worse than no answer.
  it("keeps a path with its own file when an entry in between is long", () => {
    const routes = routesFrom(`
      { path: "projects/:slug",
        lazy: page(() => import("./pages/ProjectDetail")),
        getStaticPaths: async () =>
          (await import("./data/projects")).projects.map((p) => \`/projects/\${p.slug}\`),
      },
      { path: "contact", lazy: page(() => import("./pages/Contact")) },
      { path: "about", lazy: page(() => import("./pages/About")) },
    `);
    expect(routes).toContainEqual({ path: "contact", module: "./pages/Contact" });
    expect(routes).toContainEqual({ path: "about", module: "./pages/About" });
  });

  it("reads an index route, which has no path of its own", () => {
    expect(routesFrom(`{ index: true, lazy: page(() => import("./pages/Home")) }`)).toContainEqual({
      path: "",
      module: "./pages/Home",
    });
  });
});

describe("turning an import into a file", () => {
  it("resolves a relative import to a real file", () => {
    expect(resolveModule("./pages/Contact", files, "src/routes.tsx")).toBe("src/pages/Contact.tsx");
  });
  it("resolves the @ alias to src", () => {
    expect(resolveModule("@/pages/About", files, "src/routes.tsx")).toBe("src/pages/About.tsx");
  });
  it("gives nothing for a file that is not there", () => {
    expect(resolveModule("./pages/Missing", files, "src/routes.tsx")).toBeNull();
  });
});

describe("finding the component that draws a page", () => {
  it("follows the router rather than guessing", async () => {
    const found = await componentsForPage("/contact", files, reader({ "src/routes.tsx": ROUTES }));
    expect(found[0]!.path).toBe("src/pages/Contact.tsx");
    expect(found[0]!.reason).toContain("router");
  });

  it("finds the home page, which has no name to match on", async () => {
    const found = await componentsForPage("/", files, reader({ "src/routes.tsx": ROUTES }));
    expect(found[0]!.path).toBe("src/pages/Home.tsx");
  });

  it("matches a route that takes a parameter", async () => {
    const found = await componentsForPage("/projects/parx-laureate", files, reader({ "src/routes.tsx": ROUTES }));
    expect(found[0]!.path).toBe("src/pages/ProjectDetail.tsx");
  });

  it("falls back to the file name when there is no router to read", async () => {
    const found = await componentsForPage("/contact", files, reader({}));
    expect(found[0]!.path).toBe("src/pages/Contact.tsx");
    expect(found[0]!.reason).toContain("name");
  });

  it("also offers what the page itself uses, because the fault is often one level down", async () => {
    const home = `import { Hero } from "@/components/Hero";\nexport default function Home() { return <Hero />; }`;
    const hero = `export const Hero = () => <section><h1>Hi</h1></section>;`;
    const found = await componentsForPage(
      "/",
      files,
      reader({ "src/routes.tsx": ROUTES, "src/pages/Home.tsx": home, "src/components/Hero.tsx": hero }),
    );
    expect(found.map((f) => f.path)).toContain("src/components/Hero.tsx");
  });

  it("gives nothing rather than a wrong answer for a page it cannot place", async () => {
    expect(await componentsForPage("/nothing-like-this", files, reader({}))).toEqual([]);
  });
});

describe("only offering files that draw something", () => {
  it("knows a component renders and a data module does not", () => {
    expect(rendersMarkup(`export default function Hero() { return <section>hi</section>; }`)).toBe(true);
    expect(rendersMarkup(`const Row = () => <li>x</li>;`)).toBe(true);
    expect(rendersMarkup(`export const posts = [{ title: "x" }];`)).toBe(false);
  });

  // A generic is not markup. Reading it as markup let data modules into the few slots a fix gets,
  // which on a blog post pushed out the component that renders the images being complained about.
  it("does not mistake a type parameter for a tag", () => {
    expect(rendersMarkup(`export function first<T>(xs: T[]): T { return xs[0]!; }`)).toBe(false);
  });

  it("leaves the data module out and keeps the component that renders", async () => {
    const detail = `import { posts } from "@/data/blog/index";\nimport { Body } from "@/components/Body";\nexport default function BlogDetail() { return <article><Body /></article>; }`;
    const data = `export const posts = [];\nexport function bySlug<T>(xs: T[]): T { return xs[0]!; }`;
    const body = `export const Body = () => <div><img src="x" /></div>;`;
    const found = await componentsForPage(
      "/blog/anything",
      ["src/routes.tsx", "src/pages/BlogDetail.tsx", "src/data/blog/index.ts", "src/components/Body.tsx"],
      reader({
        "src/routes.tsx": `{ path: "blog/:slug", lazy: page(() => import("./pages/BlogDetail")) }`,
        "src/pages/BlogDetail.tsx": detail,
        "src/data/blog/index.ts": data,
        "src/components/Body.tsx": body,
      }),
    );
    const paths = found.map((f) => f.path);
    expect(paths).toContain("src/components/Body.tsx");
    expect(paths, "a list of data cannot fix something that is drawn").not.toContain("src/data/blog/index.ts");
  });
});

describe("the shell every page is drawn inside", () => {
  // A logo in the navigation bar appears on every page and belongs to none of them, so the fault is
  // reported against whichever page it was seen on. Offering only that page's files meant the one
  // file that could be changed was never in the list.
  it("offers the navigation and footer as well as the page", async () => {
    const found = await componentsForPage(
      "/contact",
      [...files, "src/App.tsx", "src/components/Navigation.tsx", "src/components/Footer.tsx"],
      reader({
        "src/routes.tsx": ROUTES,
        "src/pages/Contact.tsx": `export default function Contact() { return <main>hi</main>; }`,
        "src/App.tsx": `export const Layout = () => <div><Outlet /></div>;`,
        "src/components/Navigation.tsx": `export const Navigation = () => <nav><img src="/logo.png" /></nav>;`,
        "src/components/Footer.tsx": `export const Footer = () => <footer>x</footer>;`,
      }),
    );
    const paths = found.map((f) => f.path);
    expect(paths[0], "the page itself still comes first").toBe("src/pages/Contact.tsx");
    expect(paths).toContain("src/components/Navigation.tsx");
  });
});

describe("what a file pulls in", () => {
  it("lists only the project's own files", () => {
    const source = `import React from "react";\nimport { Hero } from "@/components/Hero";\nimport { Footer } from "./Footer";`;
    expect(localImports(source, files, "src/pages/Home.tsx")).toEqual([
      "src/components/Hero.tsx",
      "src/components/Footer.tsx",
    ]);
  });
});
