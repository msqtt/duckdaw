export interface AppBuildInfo {
  version: string;
  branch: string;
  commit: string;
  commitFull: string;
  tag: string | null;
  dirty: boolean;
  commitDate: string;
  commitSubject: string;
  builtAt: string;
  repositoryUrl: string;
  authorName: string;
  authorAvatarUrl: string;
  authorUrl: string;
}

const fallback: AppBuildInfo = {
  version: '0.0.0',
  branch: 'unknown',
  commit: 'unknown',
  commitFull: '',
  tag: null,
  dirty: false,
  commitDate: '',
  commitSubject: '',
  builtAt: '',
  repositoryUrl: 'https://github.com/msqtt/duckdaw',
  authorName: 'msqtt',
  authorAvatarUrl: 'https://github.com/msqtt.png?size=160',
  authorUrl: 'https://github.com/msqtt',
};

export const BUILD_INFO: AppBuildInfo = typeof __APP_BUILD_INFO__ !== 'undefined' ? __APP_BUILD_INFO__ : fallback;
