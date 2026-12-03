import type { ReactNode } from 'react';
import { Link, Route, Routes, useParams } from 'react-router-dom';

function Page({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6">
      <h1 className="mb-4 text-2xl font-bold text-inkCharcoal">{title}</h1>
      {children}
    </main>
  );
}

function Home() {
  return (
    <Page title="GhostRoute">
      <p className="mb-4">Follow landmark-based directions, one checkpoint at a time.</p>
      <nav aria-label="Main" className="flex flex-wrap gap-3">
        <Link
          to="/create"
          className="inline-flex min-h-[44px] min-w-[44px] items-center rounded-lg bg-tangerine px-4 font-semibold text-inkCharcoal"
        >
          Create a route
        </Link>
        <Link
          to="/saved"
          className="inline-flex min-h-[44px] min-w-[44px] items-center rounded-lg border-2 border-inkCharcoal px-4 font-semibold"
        >
          Saved routes
        </Link>
      </nav>
    </Page>
  );
}

function Create() {
  return <Page title="Create a route" />;
}

function RoutePage() {
  const { id } = useParams();
  return <Page title="Route">{id ? <p>Route id: {id}</p> : null}</Page>;
}

function Saved() {
  return <Page title="Saved routes" />;
}

function Author() {
  return <Page title="Author" />;
}

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/create" element={<Create />} />
      <Route path="/route/:id" element={<RoutePage />} />
      <Route path="/saved" element={<Saved />} />
      <Route path="/author" element={<Author />} />
      <Route path="*" element={<Page title="Page not found" />} />
    </Routes>
  );
}
