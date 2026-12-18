import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {defineConfig, loadEnv} from 'vite';

function readGit(args: string[]): string {
  try {
    return execFileSync('git', args, {
      cwd: __dirname,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

function createBuildInfo(env: Record<string, string>) {
  let version = '0.0.0';
  try {
    version = JSON.parse(readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')).version || version;
  } catch {
    // package metadata is optional in non-standard build environments
  }

  const branch = readGit(['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown';
  const commitFull = readGit(['rev-parse', 'HEAD']);
  const commit = readGit(['rev-parse', '--short', 'HEAD']) || commitFull.slice(0, 7) || 'unknown';
  const tag = readGit(['describe', '--tags', '--exact-match', 'HEAD']) || null;
  const dirty = Boolean(readGit(['status', '--porcelain']));
  const remote = readGit(['config', '--get', 'remote.origin.url']);
  const cleanedRemote = remote.replace(/\.git$/, '');
  const remoteMatch = cleanedRemote.match(/github\.com[:/]([^/]+)\/([^/]+)$/i);
  const repositoryUrl = env.VITE_APP_REPOSITORY_URL
    || (remoteMatch ? `https://github.com/${remoteMatch[1]}/${remoteMatch[2]}` : 'https://github.com/msqtt/duckdaw');
  const authorName = env.VITE_APP_AUTHOR_NAME
    || readGit(['log', '-1', '--format=%an'])
    || (remoteMatch ? remoteMatch[1] : 'msqtt');
  const authorAvatarUrl = env.VITE_APP_AUTHOR_AVATAR
    || `https://github.com/${remoteMatch ? remoteMatch[1] : authorName}.png?size=160`;
  const authorUrl = env.VITE_APP_AUTHOR_URL
    || `https://github.com/${remoteMatch ? remoteMatch[1] : authorName}`;

  return {
    version,
    branch,
    commit,
    commitFull,
    tag,
    dirty,
    commitDate: readGit(['log', '-1', '--format=%cI']),
    commitSubject: readGit(['log', '-1', '--format=%s']),
    builtAt: new Date().toISOString(),
    repositoryUrl,
    authorName,
    authorAvatarUrl,
    authorUrl,
  };
}

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [react(), tailwindcss()],
    // ffmpeg spawns a module worker via new URL("./worker.js", import.meta.url);
    // pre-bundling relocates classes.js and breaks that resolution.
    optimizeDeps: {
      exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'],
    },
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
      '__APP_BUILD_INFO__': JSON.stringify(createBuildInfo(env)),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
        // Replace standardized-audio-context with native Web Audio nodes; its
        // cycle detection makes dense Tone.js graphs freeze during playback.
        'standardized-audio-context': path.resolve(__dirname, 'src/lib/nativeWebAudio.ts'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
