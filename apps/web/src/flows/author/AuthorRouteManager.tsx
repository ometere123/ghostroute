// Manage one route as its author (task 30, Requirements 13.4, 14.1 to 14.4). Route: /author/:routeId.
//
// Needs the AUTHOR credential saved on this device. The token goes only into the Authorization header (via
// the API client), never into a URL or a log. Everything shown here comes from the server: offline there is
// no cached copy of reports, so the page says so instead of showing anything old.
//
//   load           getRoute (route + revision) and listReports, with the author token
//   dismiss        PATCH report DISMISSED with a justification
//   resolve        PATCH report RESOLVED
//   publish        POST versions with If-Match: the revision loaded here. 409 means someone else published first.
//   rotate         new recipient link (older links stop working)
//   revoke         route is closed for everyone
import type { Checkpoint, Report, RouteSnapshot } from '@ghostroute/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  ApiError,
  createApiClient,
  isApiError,
  isNetworkError,
  newIdempotencyKey,
  type ApiClient,
} from '../../api/client';
import { Badge, Button, Card, Dialog, Input, Spinner } from '../../components/ui';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import {
  deleteAuthorCredential,
  getAuthorCredential,
  saveAuthorCredential,
  type AuthorCredential,
} from '../../store/authorCredentials';
import { CONFLICT_MESSAGE, FORBIDDEN_MESSAGE, OFFLINE_MESSAGE } from './authorModel';
import { CorrectionEditor } from './CorrectionEditor';
import { humanizePublishFields } from '../publish/publishIssues';
import { ReportsPanel } from './ReportsPanel';

export type AuthorApi = Pick<
  ApiClient,
  'getRoute' | 'listReports' | 'updateReport' | 'publishVersion' | 'rotateRecipientToken' | 'revokeRoute'
>;

export interface CredentialStore {
  get(routeId: string): Promise<AuthorCredential | undefined>;
  save(credential: AuthorCredential): Promise<void>;
  remove(routeId: string): Promise<void>;
}

const defaultApi: AuthorApi = createApiClient();
const defaultCredentials: CredentialStore = {
  get: getAuthorCredential,
  save: saveAuthorCredential,
  remove: deleteAuthorCredential,
};

export const NO_CREDENTIAL_MESSAGE =
  'This device does not have the author key for this route. Only the device that published a route can manage it.';

type Load =
  | { kind: 'loading' }
  | { kind: 'no-credential' }
  | { kind: 'offline' }
  | { kind: 'forbidden' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; credential: AuthorCredential; route: RouteSnapshot; revision: number; reports: Report[] }
  | { kind: 'revoked' };

type ShareLink = { label: string; url: string };

const messageFor = (e: unknown): string => {
  if (isNetworkError(e)) return e.kind === 'offline' ? OFFLINE_MESSAGE : 'Could not reach the GhostRoute server. Please try again.';
  if (isApiError(e)) return e.status === 403 ? FORBIDDEN_MESSAGE : e.message;
  return 'Something went wrong. Please try again.';
};

async function copy(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export interface AuthorRouteManagerProps {
  routeId: string;
  api?: AuthorApi;
  credentials?: CredentialStore;
}

export function AuthorRouteManager({ routeId, api = defaultApi, credentials = defaultCredentials }: AuthorRouteManagerProps) {
  const online = useOnlineStatus();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [editing, setEditing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<{ message: string; details: string[]; conflict: boolean } | null>(null);
  const [link, setLink] = useState<ShareLink | null>(null);
  const [copied, setCopied] = useState<'copied' | 'failed' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'rotate' | 'revoke' | null>(null);
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    const stale = () => id !== requestId.current;
    setLoad({ kind: 'loading' });
    let credential: AuthorCredential | undefined;
    try {
      credential = await credentials.get(routeId);
    } catch {
      if (!stale()) setLoad({ kind: 'error', message: 'Could not read the author key saved on this device.' });
      return;
    }
    if (stale()) return;
    if (!credential) {
      setLoad({ kind: 'no-credential' });
      return;
    }
    try {
      const [snapshot, list] = await Promise.all([
        api.getRoute(routeId, credential.authorToken),
        api.listReports(routeId, credential.authorToken),
      ]);
      if (stale()) return;
      setLoad({ kind: 'ready', credential, route: snapshot.route, revision: snapshot.revision, reports: list.reports });
    } catch (e) {
      if (stale()) return;
      if (isNetworkError(e)) setLoad({ kind: 'offline' });
      else if (isApiError(e) && e.status === 403) setLoad({ kind: 'forbidden' });
      else setLoad({ kind: 'error', message: messageFor(e) });
    }
  }, [api, credentials, routeId]);

  useEffect(() => {
    void refresh();
    return () => {
      requestId.current++;
    };
  }, [refresh]);

  // Coming back online while the offline notice is showing reloads the data. Nothing else reloads on a
  // connectivity change, so edits in progress are never thrown away.
  const loadKind = useRef(load.kind);
  loadKind.current = load.kind;
  useEffect(() => {
    if (online && loadKind.current === 'offline') void refresh();
  }, [online, refresh]);

  if (load.kind === 'loading') {
    return (
      <p role="status" className="flex items-center gap-2 text-lg">
        <Spinner decorative className="h-5 w-5" /> Loading route…
      </p>
    );
  }

  if (load.kind === 'no-credential') {
    return (
      <div role="alert" data-testid="no-credential" className="flex flex-col items-start gap-3">
        <p className="text-lg font-semibold">{NO_CREDENTIAL_MESSAGE}</p>
        <Link to="/author" className="font-semibold underline underline-offset-4">
          Back to your routes
        </Link>
      </div>
    );
  }

  if (load.kind === 'offline') {
    return (
      <div role="status" data-testid="author-offline" className="flex flex-col items-start gap-3">
        <h2 className="font-display text-2xl font-bold">Reports unavailable offline</h2>
        <p className="text-lg">{OFFLINE_MESSAGE}</p>
        <Button variant="secondary" onClick={() => void refresh()}>
          Try again
        </Button>
      </div>
    );
  }

  if (load.kind === 'forbidden' || load.kind === 'revoked') {
    return (
      <div role="alert" data-testid="author-forbidden" className="flex flex-col items-start gap-3">
        <p className="text-lg font-semibold">
          {load.kind === 'revoked' ? 'This route is revoked. Nobody can open it any more.' : FORBIDDEN_MESSAGE}
        </p>
        <Button
          variant="secondary"
          onClick={() => {
            void credentials.remove(routeId).then(() => setLoad({ kind: 'no-credential' }));
          }}
        >
          Remove from this device
        </Button>
        <Link to="/author" className="font-semibold underline underline-offset-4">
          Back to your routes
        </Link>
      </div>
    );
  }

  if (load.kind === 'error') {
    return (
      <div role="alert" className="flex flex-col items-start gap-3">
        <p className="text-lg font-semibold">{load.message}</p>
        <Button variant="secondary" onClick={() => void refresh()}>
          Try again
        </Button>
      </div>
    );
  }

  const { credential, route, revision, reports } = load;
  const token = credential.authorToken;

  const patchReport = (updated: Report) =>
    setLoad((prev) =>
      prev.kind === 'ready' ? { ...prev, reports: prev.reports.map((r) => (r.id === updated.id ? updated : r)) } : prev,
    );

  const onResolve = async (report: Report): Promise<string | null> => {
    try {
      const res = await api.updateReport(routeId, token, report.id, { status: 'RESOLVED' });
      patchReport(res.report);
      return null;
    } catch (e) {
      return messageFor(e);
    }
  };

  const onDismiss = async (report: Report, justification: string): Promise<string | null> => {
    try {
      const res = await api.updateReport(routeId, token, report.id, { status: 'DISMISSED', justification });
      patchReport(res.report);
      return null;
    } catch (e) {
      if (isApiError(e) && e.status === 422) {
        return e.fields[0]?.message ?? 'The reason was not accepted. Write 3 to 500 characters.';
      }
      return messageFor(e);
    }
  };

  const showLink = (label: string, url: string) => {
    setLink({ label, url });
    setCopied(null);
  };

  const publish = async (checkpoints: Checkpoint[]) => {
    const body = JSON.stringify({ checkpoints, revision });
    if (!attempt.current || attempt.current.body !== body) attempt.current = { body, key: newIdempotencyKey() };
    setPublishing(true);
    setPublishError(null);
    try {
      const res = await api.publishVersion(routeId, token, { checkpoints }, revision, attempt.current.key);
      attempt.current = null;
      setEditing(false);
      setNotice(`Version ${res.version} is published. Travelers who saved this route will see "Route Updated".`);
      showLink('New share link', res.shareUrl);
      try {
        await credentials.save({ ...credential, version: res.version, shareUrl: res.shareUrl });
      } catch {
        /* the author key is still saved; only the stored link is out of date */
      }
      await refresh();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setPublishError({ message: CONFLICT_MESSAGE, details: [], conflict: true });
      } else if (e instanceof ApiError && e.status === 422) {
        setPublishError({ message: e.message, details: humanizePublishFields(e.fields), conflict: false });
      } else if (isNetworkError(e)) {
        setPublishError({
          message: `${e.kind === 'offline' ? 'You are offline.' : 'Could not reach the server.'} Publishing needs a connection. Your edits are kept.`,
          details: [],
          conflict: false,
        });
      } else {
        setPublishError({ message: messageFor(e), details: [], conflict: false });
      }
    } finally {
      setPublishing(false);
    }
  };

  const runConfirmed = async () => {
    if (!confirm) return;
    setBusy(true);
    setActionError(null);
    try {
      if (confirm === 'rotate') {
        const res = await api.rotateRecipientToken(routeId, token);
        showLink('New share link', res.shareUrl);
        setNotice('A new share link was created. Links you shared before no longer work.');
        try {
          await credentials.save({ ...credential, shareUrl: res.shareUrl });
        } catch {
          /* see above */
        }
      } else {
        await api.revokeRoute(routeId, token);
        setLink(null);
        setConfirm(null);
        setLoad({ kind: 'revoked' });
        return;
      }
      setConfirm(null);
    } catch (e) {
      setActionError(messageFor(e));
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="font-display text-2xl font-bold" data-testid="author-route-name">
          {route.name}
        </h2>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-base">
          <span>Version {route.version}</span>
          <Badge status={route.status === 'PUBLISHED' ? 'confirmed' : 'info'}>
            {route.status === 'PUBLISHED' ? 'Published' : route.status}
          </Badge>
        </p>
      </div>

      {notice ? (
        <p role="status" className="font-semibold">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <p role="alert" className="font-semibold text-coral-ink">
          {actionError}
        </p>
      ) : null}

      {link ? (
        <Card tone="sunshine" data-testid="share-link-card">
          <Input label={link.label} readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} />
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              onClick={() => void copy(link.url).then((ok) => setCopied(ok ? 'copied' : 'failed'))}
            >
              Copy link
            </Button>
            <span role="status" className="text-base">
              {copied === 'copied' ? 'Copied.' : copied === 'failed' ? 'Could not copy. Select the link and copy it by hand.' : ''}
            </span>
          </div>
          <p className="mt-2 text-sm">This link carries access to the route. Share it only with people you trust.</p>
        </Card>
      ) : null}

      {editing ? (
        <CorrectionEditor
          initial={route.checkpoints}
          error={publishError?.message}
          errorDetails={publishError?.details}
          onReload={
            publishError?.conflict
              ? () => {
                  setEditing(false);
                  setPublishError(null);
                  attempt.current = null;
                  void refresh();
                }
              : undefined
          }
          publishing={publishing}
          onPublish={(cps) => void publish(cps)}
          onCancel={() => {
            setEditing(false);
            setPublishError(null);
          }}
        />
      ) : (
        <>
          <ReportsPanel reports={reports} onResolve={onResolve} onDismiss={onDismiss} />
          <section aria-labelledby="manage-heading" className="flex flex-col gap-3 border-t-2 border-inkCharcoal pt-5">
            <h2 id="manage-heading" className="font-display text-2xl font-bold">
              Manage this route
            </h2>
            <div className="flex flex-wrap gap-3">
              <Button onClick={() => setEditing(true)}>Publish correction</Button>
              <Button variant="secondary" onClick={() => setConfirm('rotate')}>
                Rotate recipient link
              </Button>
              <Button variant="danger" onClick={() => setConfirm('revoke')}>
                Revoke route
              </Button>
            </div>
          </section>
        </>
      )}

      <Dialog
        open={confirm !== null}
        onClose={() => (busy ? undefined : setConfirm(null))}
        title={confirm === 'revoke' ? 'Revoke this route?' : 'Create a new recipient link?'}
        description={
          confirm === 'revoke'
            ? 'Nobody will be able to open, resume or restart this route, and every link and key for it stops working. This cannot be undone.'
            : 'Links you shared before stop working. Only people you send the new link to can open the route.'
        }
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button variant="danger" loading={busy} onClick={() => void runConfirmed()}>
              {confirm === 'revoke' ? 'Revoke route' : 'Create new link'}
            </Button>
          </>
        }
      />
    </div>
  );
}
