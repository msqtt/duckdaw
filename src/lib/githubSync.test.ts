import { describe, expect, it, vi, afterEach } from 'vitest';
import JSZip from 'jszip';
import {
  GitHubApiError, GitHubConflictError, decodeBase64Chunked, encodeBase64Chunked, getRemoteFileInfo,
  mapGitHubError, resolveLayout, uploadGitHubPackage,
} from './githubSync';

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body,
    text: async () => typeof body === 'string' ? body : JSON.stringify(body),
    arrayBuffer: async () => new Uint8Array(body as ArrayBuffer).buffer,
  } as unknown as Response;
}

async function makePackage(): Promise<Blob> {
  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify({
    format: 'duckdaw', version: '1.2.0', projectId: 'p', name: 'Proj', bpm: 120,
    timeSignature: [4, 4], resources: { samples: ['kick.wav'], presets: [] },
  }));
  zip.file('project.json', JSON.stringify({
    meta: { version: '1.2.0', projectId: 'p' },
    clips: [{ id: 'c', trackId: 't', type: 'audio', bufferUrl: 'samples/kick.wav', start: 0, duration: 1 }],
  }));
  zip.file('samples/kick.wav', new Uint8Array([1, 2, 3, 4, 5]));
  return zip.generateAsync({ type: 'blob' });
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('chunked base64 encoding', () => {
  it('round-trips multi-chunk payloads and reports progress', async () => {
    const bytes = new Uint8Array(500_000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
    const phases: number[] = [];
    const encoded = await encodeBase64Chunked(bytes, {
      onProgress: info => phases.push(info.loaded),
    });
    expect(phases.length).toBeGreaterThan(1);
    expect(phases[phases.length - 1]).toBe(bytes.length);
    const decoded = decodeBase64Chunked(encoded);
    expect(decoded.length).toBe(bytes.length);
    expect(decoded[0]).toBe(0);
    expect(decoded[bytes.length - 1]).toBe((bytes.length - 1) % 251);
  });

  it('supports cancellation while encoding', async () => {
    const controller = new AbortController();
    const bytes = new Uint8Array(400_000);
    const promise = encodeBase64Chunked(bytes, {
      signal: controller.signal,
      onProgress: () => controller.abort(),
    });
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('decodes base64 in chunks across boundaries', () => {
    const source = new Uint8Array(200_000).map((_, i) => (i * 7) % 256);
    let binary = '';
    for (let i = 0; i < source.length; i++) binary += String.fromCharCode(source[i]);
    const encoded = btoa(binary);
    const decoded = decodeBase64Chunked(encoded);
    expect(decoded.length).toBe(source.length);
    expect(decoded[123_456]).toBe(source[123_456]);
  });
});

describe('GitHub error mapping', () => {
  it('maps status codes to actionable messages', () => {
    expect(mapGitHubError(401)).toMatch(/token/i);
    expect(mapGitHubError(403)).toMatch(/permission|rate limit/i);
    expect(mapGitHubError(404)).toMatch(/not found/i);
    expect(mapGitHubError(409)).toMatch(/conflict/i);
    expect(mapGitHubError(422)).toMatch(/protected|path invalid/i);
    expect(mapGitHubError(429)).toMatch(/rate limit/i);
    expect(mapGitHubError(503)).toMatch(/unavailable/i);
  });

  it('reports missing remote files as exists=false', async () => {
    const fetchMock = vi.fn(async () => response({ message: 'Not Found' }, 404));
    vi.stubGlobal('fetch', fetchMock);
    const info = await getRemoteFileInfo({ token: 't', repo: 'o/r', path: 'song.duckdaw', branch: 'main', strategy: 'single' });
    expect(info.exists).toBe(false);
  });

  it('throws mapped errors for invalid tokens', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response({ message: 'Bad credentials' }, 401)));
    await expect(getRemoteFileInfo({ token: 'bad', repo: 'o/r', path: 'song.duckdaw', branch: 'main', strategy: 'single' }))
      .rejects.toMatchObject({ status: 401 });
    await expect(uploadGitHubPackage(new Blob(['x']), { token: 'bad', repo: 'o/r', path: 'song.duckdaw', branch: 'main', strategy: 'single' }))
      .rejects.toBeInstanceOf(GitHubApiError);
  });
});

describe('layout selection', () => {
  it('defaults audio projects to folder layout and strips .duckdaw', async () => {
    const layout = await resolveLayout({ token: 't', repo: 'o/r', path: 'audio/song.duckdaw', strategy: 'auto' }, await makePackage());
    expect(layout).toMatchObject({ folder: true, path: 'audio/song/', branch: 'main' });
  });

  it('uses single layout for explicit single strategy', async () => {
    const layout = await resolveLayout({ token: 't', repo: 'o/r', path: 'song.duckdaw', branch: 'dev', strategy: 'single' }, await makePackage());
    expect(layout).toMatchObject({ folder: false, path: 'song.duckdaw', branch: 'dev' });
  });
});

describe('upload strategies', () => {
  it('uploads single packages through Contents API as chunked base64 with branch', async () => {
    const requests: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
      requests.push({ url, init });
      if (init?.method === 'PUT') return response({ content: { sha: 'new-sha' }, commit: { html_url: 'https://github.com/o/r/commit/1' } });
      return response({ message: 'Not Found' }, 404);
    }));
    const blob = new Blob([new Uint8Array([1, 2, 3, 4])]);
    const result = await uploadGitHubPackage(blob, { token: 't', repo: 'o/r', path: 'song.duckdaw', branch: 'dev', strategy: 'single' });
    expect(result).toMatchObject({ layout: 'single', sha: 'new-sha', commitUrl: 'https://github.com/o/r/commit/1' });
    const put = requests.find(r => r.init?.method === 'PUT');
    const body = JSON.parse(put.init.body);
    expect(body.branch).toBe('dev');
    expect(body.sha).toBeUndefined();
    expect(Array.from(decodeBase64Chunked(body.content))).toEqual([1, 2, 3, 4]);
  });

  it('raises a conflict error with remote metadata on 409', async () => {
    let contentsCalls = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any) => {
      if (init?.method === 'PUT') return response({ message: 'sha does not match' }, 409);
      contentsCalls++;
      if (url.includes('/commits')) return response([{ commit: { message: 'remote edit', author: { name: 'A', date: '2026-01-01T00:00:00Z' } }, html_url: 'u' }]);
      if (contentsCalls === 1) return response({ message: 'Not Found' }, 404);
      return response({ sha: 'remote-sha', size: 123 });
    }));
    const promise = uploadGitHubPackage(new Blob(['hello']), { token: 't', repo: 'o/r', path: 'song.duckdaw', branch: 'main', strategy: 'single' });
    await expect(promise).rejects.toBeInstanceOf(GitHubConflictError);
    await expect(promise).rejects.toMatchObject({ remote: { sha: 'remote-sha', size: 123 } });
  });

  it('reuses unchanged content-addressed samples in folder layout via Git Data API', async () => {
    const sampleHash = await sha256Hex(new Uint8Array([1, 2, 3, 4, 5]));
    const blobPosts: any[] = [];
    let treePatch: any = null;
    const fetchMock = vi.fn(async (url: string, init: any) => {
      const method = init?.method ?? 'GET';
      if (url.endsWith('/git/ref/heads/main')) return response({ object: { sha: 'head-commit' } });
      if (url.includes('/git/commits/head-commit')) return response({ tree: { sha: 'base-tree' } });
      if (url.includes('/git/trees/base-tree')) {
        return response({
          tree: [
            { path: `proj/samples/${sampleHash}.wav`, type: 'blob', sha: 'existing-sample-sha' },
            { path: 'proj/samples/stale.wav', type: 'blob', sha: 'stale-sha' },
          ],
        });
      }
      if (url.endsWith('/git/blobs') && method === 'POST') {
        const body = JSON.parse(init.body);
        blobPosts.push(body);
        return response({ sha: `blob-${blobPosts.length}` });
      }
      if (url.endsWith('/git/trees') && method === 'POST') {
        treePatch = JSON.parse(init.body);
        return response({ sha: 'new-tree' });
      }
      if (url.endsWith('/git/commits') && method === 'POST') {
        return response({ sha: 'new-commit', html_url: 'https://github.com/o/r/commit/2' });
      }
      if (url.includes('/git/refs/heads/main') && method === 'PATCH') return response({});
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await uploadGitHubPackage(await makePackage(), {
      token: 't', repo: 'o/r', path: 'proj/', branch: 'main', strategy: 'folder',
    });
    expect(result).toMatchObject({ layout: 'folder', skippedUnchanged: 1, commitUrl: 'https://github.com/o/r/commit/2' });
    // Only manifest.json and project.json need new blobs; the sample was reused.
    expect(blobPosts).toHaveLength(2);
    const entries = treePatch.tree as any[];
    expect(entries).toContainEqual({ path: `proj/samples/${sampleHash}.wav`, mode: '100644', type: 'blob', sha: 'existing-sample-sha' });
    expect(entries).toContainEqual({ path: 'proj/samples/stale.wav', mode: '100644', type: 'blob', sha: null });
    expect(entries.map(entry => entry.path)).toContain('proj/manifest.json');
    expect(entries.map(entry => entry.path)).toContain('proj/project.json');
  });
});
