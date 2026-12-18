export type GitHubStrategy = 'auto' | 'single' | 'folder';

export interface GitHubSyncConfig {
  token: string;
  repo: string;
  path: string;
  branch?: string;
  strategy?: GitHubStrategy;
}

export interface GitHubProgress {
  onProgress?: (info: { phase: string; loaded: number; total: number }) => void;
  signal?: AbortSignal;
}

export interface RemoteFileInfo {
  exists: boolean;
  sha?: string;
  size?: number;
  branch?: string;
  path?: string;
  layout?: 'single' | 'folder';
  updatedAt?: string;
  commitAuthor?: string;
  commitMessage?: string;
  commitUrl?: string;
  isFolder?: boolean;
}

export class GitHubApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'GitHubApiError';
    this.status = status;
  }
}

export class GitHubConflictError extends Error {
  remote?: RemoteFileInfo;
  constructor(message: string, remote?: RemoteFileInfo) {
    super(message);
    this.name = 'GitHubConflictError';
    this.remote = remote;
  }
}

export function mapGitHubError(status: number, detail?: string): string {
  const suffix = detail ? ` (${detail})` : '';
  switch (status) {
    case 401:
      return 'GitHub token is invalid or expired. Sign in again with a valid personal access token.';
    case 403:
      return `GitHub denied access or the rate limit was hit. Check token permissions (repo scope) and try again later${suffix}.`;
    case 404:
      return `Repository, branch, or path was not found. Check the repository name and branch${suffix}.`;
    case 409:
      return 'The remote file changed since it was last loaded. Resolve the conflict before saving.';
    case 422:
      return `GitHub rejected the request. The branch may be protected or the path invalid${suffix}.`;
    case 429:
      return 'GitHub rate limit reached. Wait a moment and retry.';
    default:
      if (status >= 500) return `GitHub is temporarily unavailable (HTTP ${status}). Retry shortly.`;
      return `GitHub request failed (HTTP ${status})${suffix}.`;
  }
}

export function abortError(): Error {
  const error = new Error('Operation cancelled');
  error.name = 'AbortError';
  return error;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

function splitRepo(repo: string): { owner: string; name: string } {
  const [owner, name, ...extra] = repo.split('/');
  if (!owner || !name || extra.length > 0) throw new Error('Repository must use owner/repo format');
  return { owner, name };
}

function normalizePath(path: string, folder: boolean): string {
  let normalized = path.trim().replace(/^\/+/, '').replace(/\\/g, '/');
  if (!normalized) throw new Error('GitHub file path is required');
  if (folder && !normalized.endsWith('/')) normalized += '/';
  return normalized;
}

function contentsUrl(repo: string, path: string): string {
  const { owner, name } = splitRepo(repo);
  const encoded = path.split('/').filter(Boolean).map(encodeURIComponent).join('/');
  return `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/contents/${encoded}`;
}

function repoUrl(repo: string, suffix: string): string {
  const { owner, name } = splitRepo(repo);
  return `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}${suffix}`;
}

function headers(token: string, extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...extra,
  };
}

async function githubFetch(
  url: string,
  init: RequestInit,
  options: { signal?: AbortSignal; retries?: number } = {},
): Promise<Response> {
  const retries = options.retries ?? 2;
  for (let attempt = 0; ; attempt++) {
    throwIfAborted(options.signal);
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: options.signal });
    } catch (error: any) {
      if (error?.name === 'AbortError') throw abortError();
      if (attempt < retries) {
        await new Promise(resolve => setTimeout(resolve, 300 * (attempt + 1)));
        continue;
      }
      throw new Error(`Network error contacting GitHub: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (response.ok) return response;
    if ((response.status === 429 || response.status >= 500) && attempt < retries) {
      const retryAfter = Number(response.headers.get('retry-after'));
      const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 2000) : 300 * (attempt + 1);
      await new Promise(resolve => setTimeout(resolve, delay));
      continue;
    }
    let detail = '';
    try {
      const body = await response.json();
      detail = body?.message;
    } catch {
      // ignore non-JSON error bodies
    }
    const message = mapGitHubError(response.status, detail);
    if (response.status === 409) throw new GitHubConflictError(message);
    throw new GitHubApiError(message, response.status);
  }
}

export async function validateGitHubToken(token: string, signal?: AbortSignal): Promise<{ login: string; name?: string }> {
  if (!token.trim()) throw new Error('Personal access token is required');
  const response = await githubFetch('https://api.github.com/user', { headers: headers(token) }, { signal, retries: 0 });
  const body = await response.json();
  return { login: body.login, name: body.name };
}

const WORKER_SOURCE = `
self.onmessage = function(event) {
  var bytes = new Uint8Array(event.data.buffer);
  var chunkSize = event.data.chunkSize || 393216;
  var parts = [];
  for (var offset = 0; offset < bytes.length; offset += chunkSize) {
    var end = Math.min(offset + chunkSize, bytes.length);
    var binary = '';
    for (var i = offset; i < end; i++) binary += String.fromCharCode(bytes[i]);
    parts.push(btoa(binary));
    self.postMessage({ type: 'progress', loaded: end, total: bytes.length });
  }
  self.postMessage({ type: 'done', result: parts.join('') });
};
`;

function encodeBase64MainThread(bytes: Uint8Array, progress?: GitHubProgress): Promise<string> {
  const chunkSize = 3 * 1024 * 64; // multiple of 3 so chunks concatenate cleanly
  const parts: string[] = [];
  let offset = 0;
  return new Promise((resolve, reject) => {
    const step = () => {
      try {
        throwIfAborted(progress?.signal);
        const end = Math.min(offset + chunkSize, bytes.length);
        let binary = '';
        for (let i = offset; i < end; i++) binary += String.fromCharCode(bytes[i]);
        parts.push(btoa(binary));
        offset = end;
        progress?.onProgress?.({ phase: 'encoding', loaded: offset, total: bytes.length });
        if (offset < bytes.length) {
          setTimeout(step, 0);
        } else {
          resolve(parts.join(''));
        }
      } catch (error) {
        reject(error);
      }
    };
    step();
  });
}

export async function encodeBase64Chunked(bytes: Uint8Array, progress?: GitHubProgress): Promise<string> {
  throwIfAborted(progress?.signal);
  if (bytes.length === 0) return '';
  if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
      try {
        const copy = new Uint8Array(bytes);
        const result = await new Promise<string>((resolve, reject) => {
          const worker = new Worker(url);
          const cleanup = () => {
            worker.terminate();
            progress?.signal?.removeEventListener('abort', onAbort);
          };
          const onAbort = () => {
            cleanup();
            reject(abortError());
          };
          progress?.signal?.addEventListener('abort', onAbort, { once: true });
          worker.onmessage = (event: MessageEvent) => {
            if (event.data?.type === 'progress') {
              progress?.onProgress?.({ phase: 'encoding', loaded: event.data.loaded, total: event.data.total });
            } else if (event.data?.type === 'done') {
              cleanup();
              resolve(event.data.result);
            } else if (event.data?.type === 'error') {
              cleanup();
              reject(new Error(event.data.message));
            }
          };
          worker.onerror = (event) => {
            cleanup();
            reject(new Error(event.message || 'Base64 worker failed'));
          };
          worker.postMessage({ buffer: copy.buffer, chunkSize: 3 * 1024 * 64 }, [copy.buffer]);
        });
        return result;
      } finally {
        URL.revokeObjectURL(url);
      }
    } catch (error: any) {
      if (error?.name === 'AbortError') throw error;
      // Fall through to chunked main-thread encoding if worker setup fails.
    }
  }
  return encodeBase64MainThread(bytes, progress);
}

export function decodeBase64Chunked(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const result = new Uint8Array(Math.floor((clean.length * 3) / 4) - padding);
  const chunk = 4 * 1024 * 16;
  let targetOffset = 0;
  for (let offset = 0; offset < clean.length; offset += chunk) {
    const section = clean.slice(offset, offset + chunk);
    const binary = atob(section);
    for (let i = 0; i < binary.length; i++) result[targetOffset++] = binary.charCodeAt(i);
  }
  return result;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest('SHA-256', bytes as unknown as BufferSource);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  }
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i++) {
    h1 = Math.imul(h1 ^ bytes[i], 0x01000193);
    h2 = Math.imul(h2 ^ bytes[i], 0x85ebca6b);
  }
  return `${bytes.length.toString(16)}-${(h1 >>> 0).toString(16)}-${(h2 >>> 0).toString(16)}`;
}

export async function resolveLayout(config: GitHubSyncConfig, blob?: Blob): Promise<{ folder: boolean; path: string; branch: string }> {
  const branch = config.branch?.trim() || 'main';
  const strategy = config.strategy ?? 'auto';
  let folder = strategy === 'folder';
  if (strategy === 'auto') {
    folder = config.path.trim().endsWith('/');
    if (!folder && blob) {
      const hasAudio = /"type"\s*:\s*"audio"/.test(await blob.slice(0, Math.min(blob.size, 2 * 1024 * 1024)).text());
      folder = blob.size > 2 * 1024 * 1024 || hasAudio;
    }
  }
  let path = normalizePath(config.path, folder);
  if (strategy === 'auto' && folder && path.endsWith('.duckdaw/')) path = `${path.slice(0, -'.duckdaw/'.length)}/`;
  return { folder, path, branch };
}

interface PreparedEntry {
  name: string;
  bytes: Uint8Array;
}

async function prepareFolderEntries(blob: Blob, progress?: GitHubProgress): Promise<PreparedEntry[]> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const manifestEntry = zip.file('manifest.json');
  const projectEntry = zip.file('project.json');
  if (!manifestEntry || !projectEntry) throw new Error('Project package is missing manifest.json or project.json');
  const manifest = JSON.parse(await manifestEntry.async('text'));
  const project = JSON.parse(await projectEntry.async('text'));
  const entries: PreparedEntry[] = [];
  const encoder = new TextEncoder();

  // Content-addressed sample names let Git keep unchanged audio objects across saves.
  const sampleNames: string[] = Array.isArray(manifest.resources?.samples) ? manifest.resources.samples : [];
  const renames = new Map<string, string>();
  const total = sampleNames.length;
  for (let index = 0; index < sampleNames.length; index++) {
    throwIfAborted(progress?.signal);
    const name = sampleNames[index];
    const file = zip.file(`samples/${name}`);
    if (!file) throw new Error(`Package sample is missing: ${name}`);
    const bytes = new Uint8Array(await file.async('arraybuffer'));
    const hash = await sha256Hex(bytes);
    const extension = name.includes('.') ? name.slice(name.lastIndexOf('.')) : '';
    const hashed = `${hash}${extension}`;
    renames.set(name, hashed);
    entries.push({ name: `samples/${hashed}`, bytes });
    progress?.onProgress?.({ phase: 'preparing', loaded: index + 1, total });
  }
  if (renames.size > 0) {
    manifest.resources = { ...manifest.resources, samples: [...renames.values()] };
    for (const clip of project.clips ?? []) {
      if (clip.type === 'audio' && typeof clip.bufferUrl === 'string' && clip.bufferUrl.startsWith('samples/')) {
        const original = clip.bufferUrl.slice('samples/'.length);
        const renamed = renames.get(original);
        if (renamed) clip.bufferUrl = `samples/${renamed}`;
      }
    }
  }
  entries.push({ name: 'manifest.json', bytes: encoder.encode(JSON.stringify(manifest, null, 2)) });
  entries.push({ name: 'project.json', bytes: encoder.encode(JSON.stringify(project, null, 2)) });
  return entries;
}

export async function getRemoteFileInfo(config: GitHubSyncConfig, signal?: AbortSignal): Promise<RemoteFileInfo> {
  const { folder, path, branch } = await resolveLayout(config);
  const info: RemoteFileInfo = { exists: false, branch, path, layout: folder ? 'folder' : 'single' };
  try {
    const response = await githubFetch(`${contentsUrl(config.repo, path)}?ref=${encodeURIComponent(branch)}`, {
      headers: headers(config.token),
    }, { signal, retries: 1 });
    if (folder) {
      const listing = await response.json();
      info.exists = Array.isArray(listing) && listing.some((entry: any) => entry.name === 'manifest.json');
      info.isFolder = true;
    } else {
      const body = await response.json();
      info.exists = true;
      info.sha = body.sha;
      info.size = body.size;
    }
  } catch (error) {
    if (!(error instanceof GitHubApiError && error.status === 404)) throw error;
  }
  try {
    const commitsRes = await githubFetch(
      `${repoUrl(config.repo, `/commits?path=${encodeURIComponent(path.replace(/\/$/, ''))}&sha=${encodeURIComponent(branch)}&per_page=1`)}`,
      { headers: headers(config.token) },
      { signal, retries: 0 },
    );
    const commits = await commitsRes.json();
    if (Array.isArray(commits) && commits[0]) {
      const commit = commits[0];
      info.updatedAt = commit.commit?.committer?.date ?? commit.commit?.author?.date;
      info.commitAuthor = commit.commit?.author?.name;
      info.commitMessage = commit.commit?.message;
      info.commitUrl = commit.html_url;
    }
  } catch {
    // Commit metadata is optional.
  }
  return info;
}

async function fetchRawContent(config: GitHubSyncConfig, path: string, branch: string, signal?: AbortSignal): Promise<Uint8Array> {
  const response = await githubFetch(`${contentsUrl(config.repo, path)}?ref=${encodeURIComponent(branch)}`, {
    headers: headers(config.token, { Accept: 'application/vnd.github.raw+json' }),
  }, { signal });
  return new Uint8Array(await response.arrayBuffer());
}

export async function downloadGitHubPackage(config: GitHubSyncConfig, progress?: GitHubProgress): Promise<Blob> {
  const { folder, path, branch } = await resolveLayout(config);
  if (!folder) {
    progress?.onProgress?.({ phase: 'downloading', loaded: 0, total: 1 });
    const bytes = await fetchRawContent(config, path, branch, progress?.signal);
    progress?.onProgress?.({ phase: 'downloading', loaded: 1, total: 1 });
    return new Blob([bytes as unknown as BlobPart], { type: 'application/zip' });
  }
  const manifestBytes = await fetchRawContent(config, `${path}manifest.json`, branch, progress?.signal);
  const manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  zip.file('manifest.json', manifestBytes);
  const projectBytes = await fetchRawContent(config, `${path}project.json`, branch, progress?.signal);
  zip.file('project.json', projectBytes);
  const samples: string[] = Array.isArray(manifest.resources?.samples) ? manifest.resources.samples : [];
  for (let index = 0; index < samples.length; index++) {
    throwIfAborted(progress?.signal);
    const sample = samples[index];
    const bytes = await fetchRawContent(config, `${path}samples/${sample}`, branch, progress?.signal);
    zip.file(`samples/${sample}`, bytes);
    progress?.onProgress?.({ phase: 'downloading', loaded: index + 1, total: samples.length });
  }
  return zip.generateAsync({ type: 'blob' });
}

async function uploadViaContents(blob: Blob, config: GitHubSyncConfig, branch: string, path: string, progress?: GitHubProgress, expectedSha?: string): Promise<{ commitUrl?: string; sha?: string }> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const content = await encodeBase64Chunked(bytes, progress);
  let sha = expectedSha;
  if (sha === undefined) {
    try {
      const existing = await githubFetch(`${contentsUrl(config.repo, path)}?ref=${encodeURIComponent(branch)}`, {
        headers: headers(config.token),
      }, { signal: progress?.signal, retries: 0 });
      const body = await existing.json();
      if (body?.sha) sha = body.sha;
    } catch (error) {
      if (!(error instanceof GitHubApiError && error.status === 404)) throw error;
    }
  }
  try {
    const response = await githubFetch(contentsUrl(config.repo, path), {
      method: 'PUT',
      headers: headers(config.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        message: `Save DuckDAW project ${config.path}`,
        content,
        branch,
        ...(sha ? { sha } : {}),
      }),
    }, { signal: progress?.signal });
    const body = await response.json();
    return { commitUrl: body.commit?.html_url, sha: body.content?.sha };
  } catch (error) {
    if (error instanceof GitHubConflictError) {
      const remote = await getRemoteFileInfo({ ...config, branch }, progress?.signal).catch(() => undefined);
      throw new GitHubConflictError('The remote file changed since it was last loaded. Resolve the conflict before saving.', remote);
    }
    throw error;
  }
}

async function uploadViaGitData(blob: Blob, config: GitHubSyncConfig, branch: string, path: string, progress?: GitHubProgress): Promise<{ commitUrl?: string; skippedUnchanged: number }> {
  const entries = await prepareFolderEntries(blob, progress);
  const refPath = `/git/ref/heads/${branch.split('/').map(encodeURIComponent).join('/')}`;
  const refRes = await githubFetch(repoUrl(config.repo, refPath), { headers: headers(config.token) }, { signal: progress?.signal, retries: 0 });
  const ref = await refRes.json();
  const parentSha: string = ref.object.sha;
  const commitRes = await githubFetch(repoUrl(config.repo, `/git/commits/${parentSha}`), { headers: headers(config.token) }, { signal: progress?.signal, retries: 0 });
  const parentCommit = await commitRes.json();
  const baseTreeSha: string = parentCommit.tree.sha;
  const treeRes = await githubFetch(repoUrl(config.repo, `/git/trees/${baseTreeSha}?recursive=1`), { headers: headers(config.token) }, { signal: progress?.signal, retries: 0 });
  const baseTree = await treeRes.json();
  const existingPaths = new Set<string>((baseTree.tree ?? []).filter((entry: any) => entry.type === 'blob').map((entry: any) => entry.path));
  const newTree: Array<{ path: string; mode: string; type: string; sha: string }> = [];
  let skippedUnchanged = 0;
  for (let index = 0; index < entries.length; index++) {
    throwIfAborted(progress?.signal);
    const entry = entries[index];
    const targetPath = `${path}${entry.name}`;
    // Content-addressed sample paths may already exist in the tree with identical content.
    if (entry.name.startsWith('samples/') && existingPaths.has(targetPath)) {
      const existingEntry = baseTree.tree.find((item: any) => item.path === targetPath);
      if (existingEntry?.sha) {
        newTree.push({ path: targetPath, mode: '100644', type: 'blob', sha: existingEntry.sha });
        skippedUnchanged++;
        progress?.onProgress?.({ phase: 'uploading', loaded: index + 1, total: entries.length });
        continue;
      }
    }
    const base64 = await encodeBase64Chunked(entry.bytes, progress);
    const blobRes = await githubFetch(repoUrl(config.repo, '/git/blobs'), {
      method: 'POST',
      headers: headers(config.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ content: base64, encoding: 'base64' }),
    }, { signal: progress?.signal });
    const blobBody = await blobRes.json();
    newTree.push({ path: targetPath, mode: '100644', type: 'blob', sha: blobBody.sha });
    progress?.onProgress?.({ phase: 'uploading', loaded: index + 1, total: entries.length });
  }
  // Remove stale files from previous saves in the same project folder.
  const oldPaths = (baseTree.tree ?? [])
    .filter((entry: any) => entry.type === 'blob' && entry.path.startsWith(path))
    .map((entry: any) => entry.path);
  const nextPaths = new Set(newTree.map(entry => entry.path));
  const deletions: Array<{ path: string; mode: string; type: 'blob'; sha: null }> = oldPaths
    .filter((oldPath: string) => !nextPaths.has(oldPath))
    .map((oldPath: string) => ({ path: oldPath, mode: '100644', type: 'blob', sha: null }));
  const treeCreateRes = await githubFetch(repoUrl(config.repo, '/git/trees'), {
    method: 'POST',
    headers: headers(config.token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ base_tree: baseTreeSha, tree: [...newTree, ...deletions] }),
  }, { signal: progress?.signal });
  const newTreeBody = await treeCreateRes.json();
  const commitCreateRes = await githubFetch(repoUrl(config.repo, '/git/commits'), {
    method: 'POST',
    headers: headers(config.token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ message: `Save DuckDAW project ${path}`, tree: newTreeBody.sha, parents: [parentSha] }),
  }, { signal: progress?.signal });
  const newCommit = await commitCreateRes.json();
  try {
    await githubFetch(repoUrl(config.repo, `/git/refs/heads/${branch.split('/').map(encodeURIComponent).join('/')}`), {
      method: 'PATCH',
      headers: headers(config.token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ sha: newCommit.sha, force: false }),
    }, { signal: progress?.signal, retries: 0 });
  } catch (error) {
    if (error instanceof GitHubApiError && error.status === 422) {
      const remote = await getRemoteFileInfo({ ...config, branch }, progress?.signal).catch(() => undefined);
      throw new GitHubConflictError('The branch moved while saving. Reload remote state and try again.', remote);
    }
    throw error;
  }
  return { commitUrl: newCommit.html_url, skippedUnchanged };
}

export async function uploadGitHubPackage(
  blob: Blob,
  config: GitHubSyncConfig,
  options: GitHubProgress & { force?: boolean; expectedSha?: string } = {},
): Promise<{ commitUrl?: string; sha?: string; layout: 'single' | 'folder'; skippedUnchanged?: number }> {
  const { folder, path, branch } = await resolveLayout(config, blob);
  if (folder) {
    const result = await uploadViaGitData(blob, config, branch, path, options);
    return { ...result, layout: 'folder' };
  }
  let expectedSha = options.force ? undefined : options.expectedSha;
  if (!options.force && expectedSha === undefined) {
    try {
      const remote = await getRemoteFileInfo({ ...config }, options.signal);
      expectedSha = remote.sha;
    } catch {
      expectedSha = undefined;
    }
  }
  const result = await uploadViaContents(blob, config, branch, path, options, expectedSha);
  return { ...result, layout: 'single' };
}
